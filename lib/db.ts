// 学习数据存取：扩展自身源下的 IndexedDB（仅 background 使用）。
// 词条与上下文的保存 / 删除在单一事务中完成；写入内容完全由
// shared/vocab.ts 的 planSave 等纯决策产生（tools/regress.ts 离线回归）。
//
// 兼容 M1 数据（不清库重建）：旧上下文缺 sourceType / video 字段，
// 读取时按 web 处理；词条键与上下文 ID 保持稳定。
// M6 增量新增 conversations，将旧 chats 一条迁为一个独立会话。
// 旧 store 保留作兼容备份；版本升级仅执行一次，材料快照保留原来源。

import {
  buildFormIndex,
  normalizeEntryKey,
  normalizeExpression,
  planForms,
  planSave,
  shouldBackfill,
  type ContextRecord,
  type LearningResult,
  type ContextExplanation,
  type LookupSnapshot,
  type VocabEntryRecord,
  type VocabIndexItem,
  type VocabStatus,
  type SavedSentence,
} from '@/shared/vocab';
import {
  migrateLegacyChat,
  emptyChat,
  pruneChatSnapshots,
  sameChatMaterial,
  type ChatMessageRecord,
  type ChatRecord,
  type QuoteRef,
} from '@/shared/chat';
import type { EntryView, SaveResult } from '@/shared/messages';
import { effectiveEntryLanguage, normalizeLangTag, normalizeExpressionInLanguage, entryKeyOf, parseEntryKey, LANG_UNDETERMINED } from '@/shared/languages';
import { planLegacyLanguage } from '@/shared/vocab';
import { chatToVaultRecord, vaultRecordJson, type VaultChatRecord, type VaultIdentity, type VaultPendingWrite, type VaultStatus, type VaultPreferenceRecord } from '@/shared/vault';
import { entryViewToVaultRecord, sentenceToVaultRecord, vaultRecordToEntry } from './vault/records';
import { contextIdentity, mergeVocabRecord } from './vault/format';
import type { VaultVocabRecord } from '@/shared/vault';
import { knowledgeFromAnswer, knowledgeFromTranslation, mergeKnowledge, translationIdentity, translationBody, type KnowledgeRecord } from '@/shared/knowledge';

export const DB_NAME = 'blc-learning';
export const DB_VERSION = 8;
const ENTRIES = 'entries';
const CONTEXTS = 'contexts';
const CHATS = 'conversations';
const VAULT = 'vault'; // 目录句柄 + 库身份（仅 background 读写）
const VAULT_QUEUE = 'vaultQueue'; // 待写入学习库的队列（幂等键 id）
const DATA_STORES = [ENTRIES, CONTEXTS, CHATS, 'sentences', 'knowledge'] as const;
type LibraryData = { records: Record<string, unknown[]>; preference?: VaultPreferenceRecord };

function px<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** 等待事务完成（原生 IDBTransaction 无 .done 属性）。 */
function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains('knowledge')) db.createObjectStore('knowledge', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sentences')) db.createObjectStore('sentences', { keyPath: 'id' });
      if (!db.objectStoreNames.contains(ENTRIES)) {
        db.createObjectStore(ENTRIES, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(CONTEXTS)) {
        const s = db.createObjectStore(CONTEXTS, { keyPath: 'id', autoIncrement: true });
        s.createIndex('entryKey', 'entryKey');
      }
      if (!db.objectStoreNames.contains(CHATS)) {
        const conversations = db.createObjectStore(CHATS, { keyPath: 'id' });
        if (db.objectStoreNames.contains('chats')) {
          const cursor = req.transaction!.objectStore('chats').openCursor();
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return;
            conversations.put(migrateLegacyChat(row.value));
            row.continue();
          };
        }
      }
      // M11 v5：学习库句柄／身份（out-of-line 键 'handle'/'identity'）与待写入队列。
      // 不迁移旧词条语言 —— 语言赋值由专门迁移批次按证据执行（spec 第 5 节）。
      if (!db.objectStoreNames.contains(VAULT)) db.createObjectStore(VAULT);
      if (!db.objectStoreNames.contains(VAULT_QUEUE)) db.createObjectStore(VAULT_QUEUE, { keyPath: 'id' });
      if (event.oldVersion > 0 && event.oldVersion < 6) {
        const tx = req.transaction!;
        const vault = tx.objectStore(VAULT);
        const identity = vault.get('identity');
        identity.onsuccess = () => {
          const current = identity.result as VaultIdentity | undefined;
          if (!current) return; // Unowned legacy work must never be applied to a newly selected directory.
          vault.put(current, 'lastIdentity');
          const queue = tx.objectStore(VAULT_QUEUE).openCursor();
          queue.onsuccess = () => {
            const row = queue.result;
            if (!row) return;
            const write = row.value as VaultPendingWrite;
            if (!write.vaultId) {
              row.delete();
              tx.objectStore(VAULT_QUEUE).put({ ...write, vaultId: current.vaultId, id: `${current.vaultId}:${write.id}` });
            }
            row.continue();
          };
          const snapshots = vault.openCursor();
          snapshots.onsuccess = () => {
            const row = snapshots.result;
            if (!row) return;
            if (String(row.key).startsWith('sync:')) {
              vault.put(row.value, `base:${current.vaultId}:${String(row.key).slice(5)}`);
              row.delete();
            }
            row.continue();
          };
        };
      }
      if (event.oldVersion > 0 && event.oldVersion < 7) {
        const vault = req.transaction!.objectStore(VAULT);
        const owner = vault.get('identity');
        owner.onsuccess = () => {
          const migrate = (identity: VaultIdentity | undefined) => {
            if (!identity) return;
            const keys = vault.getAllKeys();
            keys.onsuccess = () => {
              for (const key of keys.result.map(String).filter(key => key.startsWith('conflict:'))) {
                const value = vault.get(key);
                value.onsuccess = () => {
                  if (value.result) vault.put(value.result, `conflict:${identity.vaultId}:${key.slice(9)}`);
                  vault.delete(key);
                };
              }
            };
          };
          const previous = vault.get('lastIdentity');
          previous.onsuccess = () => migrate(owner.result ?? previous.result);
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

function toEntryView(e: VocabEntryRecord, contexts: ContextRecord[]): EntryView {
  return {
    key: e.key,
    language: e.language,
    expression: e.expression,
    note: e.note,
    kind: e.kind,
    status: e.status,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    forms: e.forms ?? [],
    contexts: contexts
      .filter((c) => c.entryKey === e.key && typeof c.id === 'number')
      .map((c) => ({
        id: c.id!,
        sentence: c.sentence,
        definition: c.definition,
        result: c.result,
        explanation: c.explanation,
        sourceType: c.sourceType ?? 'web', // 旧记录缺字段按 web 读
        url: c.url,
        title: c.title,
        createdAt: c.createdAt,
        video: c.video ?? null,
      }))
      .sort((a, b) => b.createdAt - a.createdAt),
  };
}

/**
 * 表面词形 / 已知键 → 实际词条：候选键直接命中（裸键 → 唯一匹配的
 * `*::裸键` 作用域词条；查询方不掌握语言时的兜底，跨语言同形不猜）；
 * 否则取唯一词形关联；冲突或无关联返回 undefined（保留独立表达）。
 */
export async function resolveEntry(key: string): Promise<VocabEntryRecord | undefined> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES], 'readonly');
    const entry = await findEntry(tx, key);
    await txDone(tx);
    return entry;
  });
}

/** resolveEntry 的只读事务内实现（getEntry 复用）。 */
async function findEntry(
  tx: IDBTransaction,
  key: string,
  legacySave = false,
): Promise<VocabEntryRecord | undefined> {
  const store = tx.objectStore(ENTRIES);
  const direct = await px(store.get(normalizeEntryKey(key))) as VocabEntryRecord | undefined;
  if (direct) return direct;
  const all = (await px(store.getAll())) as VocabEntryRecord[];
  const parsed = parseEntryKey(key);
  const bare = parsed ? normalizeExpressionInLanguage(parsed.expression, parsed.lang) : normalizeExpression(key);
  const language = parsed?.lang;
  const matching = language ? all.filter(e => effectiveEntryLanguage(e) === language) : legacySave ? all.filter(e => !effectiveEntryLanguage(e)) : all;
  if (parsed) {
    const scoped = matching.find(e => normalizeExpressionInLanguage(parseEntryKey(e.key)?.expression ?? e.expression, parsed.lang) === bare);
    if (scoped) return scoped;
  }
  if (!parsed && !legacySave) {
    // 裸键查询（getEntry 消息只传一个键，无语言）：唯一匹配的作用域词条兜底；
    // 多语言同形词条并存时不猜，保持跨语言分离。
    const scoped = all.filter((e) => e.key.endsWith(`::${bare}`));
    if (scoped.length === 1) return scoped[0];
  }
  const owner = buildFormIndex(matching).get(bare);
  return owner ? matching.find((e) => e.key === owner) : undefined;
}

async function mergeDictionaryForms(store: IDBObjectStore, entry: VocabEntryRecord, result: LearningResult): Promise<void> {
  const language = effectiveEntryLanguage(entry);
  if (result.kind !== 'dictionary' || !result.entry.forms?.length || !language || language === 'und') return;
  const normalize = (word: string) => normalizeExpressionInLanguage(word, language);
  const headword = normalize(entry.expression);
  if (normalize(result.entry.headword) !== headword) return;
  const occupied = new Set<string>();
  for (const other of await px(store.getAll()) as VocabEntryRecord[]) {
    if (other.key === entry.key || effectiveEntryLanguage(other) !== language) continue;
    occupied.add(normalize(other.expression));
    for (const form of other.forms ?? []) occupied.add(normalize(form));
  }
  entry.forms = planForms(headword, entry.forms ?? [], result.entry.forms, occupied, language);
}

/** 保存词条 + 上下文（单一事务）。返回生效状态与上下文 id。
 * 词形关联在此合并：被其它词条占用或本身是独立词条键的词形不并入。 */
export async function saveSnapshot(
  snapshot: LookupSnapshot,
  opts: { status?: VocabStatus; definition?: string; result?: LearningResult; explanation?: ContextExplanation },
  vaultId?: string | null,
): Promise<SaveResult | null> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    const entries = tx.objectStore(ENTRIES);
    const contexts = tx.objectStore(CONTEXTS);
    if (vaultId !== undefined && vaultId !== await dataVaultId(tx)) {
      await txDone(tx);
      return null;
    }

    const requestedKey = snapshot.lang ? entryKeyOf(snapshot.lang, snapshot.expression) : normalizeExpression(snapshot.expression);
    const existingEntry = await findEntry(tx, requestedKey, !snapshot.lang);
    const contextKey = existingEntry?.key ?? requestedKey;
    const allContexts = (await px(
      contexts.index('entryKey').getAll(contextKey),
    )) as ContextRecord[];
    const plan = planSave(existingEntry, allContexts, snapshot, opts);
    if (!plan) return null;

    if (opts.result) {
      await mergeDictionaryForms(entries, plan.entry, opts.result);
      plan.context.result = opts.result;
    }
    if (opts.explanation && opts.explanation.sentence === snapshot.sentence) plan.context.explanation = opts.explanation;

    entries.put(plan.entry);
    let contextId: number;
    if (plan.appended) {
      contextId = (await px(contexts.add(plan.context))) as number;
    } else {
      contextId = plan.context.id!;
      contexts.put({ ...plan.context, id: contextId });
    }
    await queueCurrentRecord(tx, 'vocab', plan.entry.key);
    await txDone(tx);
    return {
      ok: true as const,
      status: plan.status,
      contextId,
      appended: plan.appended,
      key: plan.entry.key,
    };
  });
}

export async function getEntry(key: string): Promise<EntryView | null> {
  return (await getEntryState(key)).entry;
}

async function dataVaultId(tx: IDBTransaction): Promise<string | null> {
  const identity = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
  return identity?.vaultId ?? null;
}

export async function getEntryState(key: string): Promise<{ entry: EntryView | null; vaultId: string | null }> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT], 'readonly');
    const entry = await findEntry(tx, key);
    const vaultId = await dataVaultId(tx);
    if (!entry) {
      await txDone(tx);
      return { entry: null, vaultId };
    }
    const contexts = (await px(
      tx.objectStore(CONTEXTS).index('entryKey').getAll(entry.key),
    )) as ContextRecord[];
    await txDone(tx);
    return { entry: toEntryView(entry, contexts), vaultId };
  });
}

export async function listEntriesState(query?: string, language?: string): Promise<{ entries: EntryView[]; vaultId: string | null }> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS,VAULT], 'readonly');
    const entries = (await px(tx.objectStore(ENTRIES).getAll())) as VocabEntryRecord[];
    const contexts = (await px(tx.objectStore(CONTEXTS).getAll())) as ContextRecord[];
    const owner=await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity|undefined;
    await txDone(tx);
    const contextsByEntry = new Map<string, ContextRecord[]>();
    for (const context of contexts) {
      const group = contextsByEntry.get(context.entryKey);
      if (group) group.push(context);
      else contextsByEntry.set(context.entryKey, [context]);
    }
    const q = query?.trim().toLowerCase() ?? '';
    // 语言筛选：'all'／缺省 = 全部；'und' = 待确认集合（已迁移、证据不足）。
    // 迁移前旧记录（无语言）只在全部视图出现，不冒充任何语言。
    const wantLang = !language || language === 'all' ? null : normalizeLangTag(language);
    const views=entries
      .filter((e) => {
        if (wantLang && effectiveEntryLanguage(e) !== wantLang) return false;
        return !q || e.key.includes(q) || e.expression.toLowerCase().includes(q);
      })
      .map((e) => toEntryView(e, contextsByEntry.get(e.key) ?? []))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return {entries:views,vaultId:owner?.vaultId??null};
  });
}
export async function listEntries(query?: string, language?: string): Promise<EntryView[]> {return (await listEntriesState(query,language)).entries;}

/** 轻量索引：content script 标记与词形解析用，不含上下文。 */
export async function listIndex(): Promise<VocabIndexItem[]> {
  return withDb(async (db) => {
    const tx = db.transaction(ENTRIES, 'readonly');
    const entries = (await px(tx.objectStore(ENTRIES).getAll())) as VocabEntryRecord[];
    await txDone(tx);
    return entries.map((e) => ({
      key: e.key,
      language: e.language,
      expression: e.expression,
      status: e.status,
      forms: e.forms ?? [],
    }));
  });
}

/** 个人笔记（M11：学习库“我的笔记”同源字段；空串清除）。 */
export async function setEntryNote(key: string, note: string, owner?: string | null): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    if (owner !== undefined && owner !== await dataVaultId(tx)) { await txDone(tx); return false; }
    const store = tx.objectStore(ENTRIES);
    const entry = (await px(store.get(key))) as VocabEntryRecord | undefined;
    if (!entry) {
      await txDone(tx);
      return false;
    }
    if (note.trim()) entry.note = note.slice(0, 4000);
    else delete entry.note;
    entry.updatedAt = Date.now();
    store.put(entry);
    await queueCurrentRecord(tx, 'vocab', key);
    await txDone(tx);
    return true;
  });
}

export async function setStatus(key: string, status: VocabStatus, owner?: string | null): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    if (owner !== undefined && owner !== await dataVaultId(tx)) { await txDone(tx); return false; }
    const store = tx.objectStore(ENTRIES);
    const entry = (await px(store.get(key))) as VocabEntryRecord | undefined;
    if (!entry) {
      await txDone(tx);
      return false;
    }
    entry.status = status;
    entry.updatedAt = Date.now();
    store.put(entry);
    await queueCurrentRecord(tx, 'vocab', key);
    await txDone(tx);
    return true;
  });
}

/** 删除词条连同其全部上下文（单一事务）。词条删除后其词形关联一并消失。 */
export async function deleteEntry(key: string, enqueueDeletion = true, expected?: VaultVocabRecord | null, owner?: string | null): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    if (owner !== undefined && owner !== await dataVaultId(tx)) { await txDone(tx); return false; }
    const entries = tx.objectStore(ENTRIES);
    const contexts = tx.objectStore(CONTEXTS);
    const existing = (await px(entries.get(key))) as VocabEntryRecord | undefined;
    if (!existing) {
      await txDone(tx);
      return false;
    }
    const ids = (await px(contexts.index('entryKey').getAllKeys(key))) as IDBValidKey[];
    if (!enqueueDeletion) {
      const pending = await pendingVaultRecord(tx, 'vocab', key);
      const currentContexts = await px(contexts.index('entryKey').getAll(key)) as ContextRecord[];
      const current = entryViewToVaultRecord(toEntryView(existing, currentContexts));
      if (pending || (expected !== undefined && vaultRecordJson(current) !== vaultRecordJson(expected))) {
        await txDone(tx);
        return false;
      }
    }
    for (const id of ids) contexts.delete(id);
    entries.delete(key);
    if (enqueueDeletion) await queueDeletedRecord(tx, 'vocab', key);
    await txDone(tx);
    return true;
  });
}

/** 取消一条原句，保留词条本身的笔记、词形和复习选择。 */
export async function deleteVocabContext(contextId: number, vaultId: string | null): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    const contexts = tx.objectStore(CONTEXTS);
    const context = await px(contexts.get(contextId)) as ContextRecord | undefined;
    if (vaultId !== await dataVaultId(tx) || !context) {
      await txDone(tx);
      return false;
    }
    contexts.delete(contextId);
    await queueCurrentRecord(tx, 'vocab', context.entryKey);
    await txDone(tx);
    return true;
  });
}

/** 上下文补释义：仅当该上下文尚无释义时写入。 */
export async function backfillDefinition(
  contextId: number,
  definition: string,
): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CONTEXTS);
    const context = (await px(store.get(contextId))) as ContextRecord | undefined;
    if (!shouldBackfill(context)) {
      await txDone(tx);
      return false;
    }
    store.put({ ...context!, definition });
    await queueCurrentRecord(tx, 'vocab', context!.entryKey);
    await txDone(tx);
    return true;
  });
}

/** 移除词条上的一个词形关联（侧栏管理入口）。 */
export async function removeForm(key: string, form: string, owner?: string | null): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    if (owner !== undefined && owner !== await dataVaultId(tx)) { await txDone(tx); return false; }
    const store = tx.objectStore(ENTRIES);
    const entry = (await px(store.get(key))) as VocabEntryRecord | undefined;
    if (!entry || !entry.forms?.length) {
      await txDone(tx);
      return false;
    }
    const forms = entry.forms.filter((f) => f !== form);
    if (forms.length === entry.forms.length) {
      await txDone(tx);
      return false;
    }
    entry.forms = forms;
    entry.updatedAt = Date.now();
    store.put(entry);
    await queueCurrentRecord(tx, 'vocab', key);
    await txDone(tx);
    return true;
  });
}

// ---- 独立问答会话（conversations store） ---------------------------------------------------

async function localStreamingReplies(tx: IDBTransaction, chat: ChatRecord): Promise<ChatMessageRecord[]> {
  const replies = chat.messages.filter(m => m.role === 'assistant' && m.state === 'streaming');
  if (!replies.length || chat.localRequestId === null) return [];
  if (chat.localRequestId !== undefined) return replies.filter(m => m.requestId === chat.localRequestId);
  // Older rows have no owner. A streaming request already in the shared base could be remote.
  const vaultId = await dataVaultId(tx);
  const raw = vaultId && await px(tx.objectStore(VAULT).get(`base:${vaultId}:chat:${chat.id}`)) as string | undefined;
  const base: VaultChatRecord | null = raw ? JSON.parse(raw) : null;
  return replies.filter(m => !base?.messages.some(shared => shared.id === m.id && shared.requestId === m.requestId));
}

export async function getChat(
  chatId: string,
  isLive?: (requestId: string) => boolean,
  vaultId?: string | null,
): Promise<ChatRecord | null> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT, VAULT_QUEUE], 'readwrite'); // 读 + 归一写
    const store = tx.objectStore(CHATS);
    const owner = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if (vaultId !== undefined && vaultId !== (owner?.vaultId ?? null)) { await txDone(tx); return null; }
    const record = (await px(store.get(chatId))) as ChatRecord | undefined;
    if (!record) {
      await txDone(tx);
      return null;
    }
    let dirty = false;
    const localReplies = await localStreamingReplies(tx, record);
    for (const reply of localReplies) {
      if (!reply.requestId || !isLive?.(reply.requestId)) {
        reply.state = 'interrupted';
        dirty = true;
      }
    }
    if (dirty) {
      record.localRequestId = localReplies.find(reply => reply.state === 'streaming')?.requestId ?? null;
      record.updatedAt = Date.now();
      store.put(record);
      await queueCurrentRecord(tx, 'chat', record.id);
    }
    await txDone(tx);
    return record;
  });
}

/** 最近会话列表（问答空态的会话管理：广告帖等无法再进入的会话可在此清理）。 */
export async function listChats(): Promise<
  {
    chatId: string;
    sourceType: 'youtube' | 'article' | 'x' | null;
    title: string;
    url: string;
    questions: number;
    updatedAt: number;
  }[]
> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS], 'readonly');
    const all = (await px(tx.objectStore(CHATS).getAll())) as ChatRecord[];
    await txDone(tx);
    return all
      .map((r) => ({
        chatId: r.id,
        sourceType: r.source?.sourceType ?? null,
        title: r.title,
        url: r.source?.url ?? '',
        questions: r.messages.filter((m) => m.role === 'user').length,
        updatedAt: r.updatedAt,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

/** 发送前落库并返回已提交会话：用户消息与回答占位在同一事务内提交。 */
export async function appendChatTurn(input: {
  chatId: string;
  turnId: string;
  requestId: string;
  question: string;
  quote: QuoteRef | null;
  snapshotVersion: number;
  segmentIndex: number;
  scopeLabel: string;
  context?: ChatRecord;
  create?: boolean;
  vaultId?: string | null;
}): Promise<ChatRecord | null> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT], 'readwrite');
    const store = tx.objectStore(CHATS);
    const owner = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if (input.vaultId !== undefined && input.vaultId !== (owner?.vaultId ?? null)) { await txDone(tx); return null; }
    let record = (await px(store.get(input.chatId))) as ChatRecord | undefined;
    if (!record && input.create && input.context) record = { ...emptyChat(), id: input.chatId };
    if (!record) {
      await txDone(tx);
      return null;
    }
    const now = Date.now();
    let snapshotVersion = input.snapshotVersion;
    if (input.context) {
      const material = input.context.snapshots.find(s => s.version === input.snapshotVersion);
      snapshotVersion = 0;
      if (material) {
        let snapshot = record.snapshots.find(s => sameChatMaterial(s, material));
        if (!snapshot) {
          snapshot = { ...material, version: Math.max(0, ...record.snapshots.map(s => s.version)) + 1 };
          record.snapshots.push(snapshot);
        }
        snapshotVersion = snapshot.version;
      }
      record.source = input.context.source; record.sourceKey = input.context.sourceKey;
      record.activeSnapshotVersion = snapshotVersion || null;
    }
    const userMsg: ChatMessageRecord = {
      id: crypto.randomUUID(),
      role: 'user',
      turnId: input.turnId,
      text: input.question,
      at: now,
      quote: input.quote ?? undefined,
      snapshotVersion,
      segmentIndex: input.segmentIndex,
      scopeLabel: input.scopeLabel,
    };
    const assistantMsg: ChatMessageRecord = {
      id: crypto.randomUUID(),
      role: 'assistant',
      turnId: input.turnId,
      text: '',
      at: now,
      requestId: input.requestId,
      state: 'streaming',
    };
    if (!record.messages.some(m => m.role === 'user')) record.title = input.question.slice(0, 40);
    record.draft = '';
    record.pendingQuote = null;
    record.messages.push(userMsg, assistantMsg);
    record.localRequestId = input.requestId;
    pruneChatSnapshots(record);
    record.updatedAt = now;
    store.put(record);
    await txDone(tx);
    return record;
  });
}

/**
 * 回答进度和终态只写入该 requestId 的 streaming 记录。终态一旦提交即固定。
 */
export async function saveAssistantProgress(input: {
  chatId: string;
  requestId: string;
  text?: string;
  state?: 'streaming' | 'done' | 'stopped' | 'error' | 'interrupted';
  errorKind?: string;
  vaultId?: string | null;
}): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CHATS);
    const owner = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if (input.vaultId !== undefined && input.vaultId !== (owner?.vaultId ?? null)) { await txDone(tx); return false; }
    const record = (await px(store.get(input.chatId))) as ChatRecord | undefined;
    if (!record) {
      await txDone(tx);
      return false; // 已被清空：迟到结果不复活
    }
    const msg = record.messages.find(
      (m) => m.role === 'assistant' && m.requestId === input.requestId,
    );
    if (!msg) {
      await txDone(tx);
      return false;
    }
    const isTerminal =
      input.state && input.state !== 'streaming' ? true : false;
    if (msg.state !== 'streaming' || record.localRequestId !== undefined && record.localRequestId !== input.requestId) {
      await txDone(tx);
      return false; // 该尝试已停止 / 结束：旧增量不写回
    }
    if (input.text !== undefined) msg.text = input.text;
    if (isTerminal && input.state) {
      msg.state = input.state;
      record.localRequestId = null;
      if (input.errorKind) msg.errorKind = input.errorKind;
    }
    record.updatedAt = Date.now();
    store.put(record);
    if (isTerminal) await queueCurrentRecord(tx, 'chat', record.id);
    await txDone(tx);
    return true;
  });
}

/** 重试：同一 turn 的回答尝试重置（新 requestId、清空正文），不追加用户消息。 */
export async function resetChatTurn(
  chatId: string,
  turnId: string,
  requestId: string,
  vaultId?: string | null,
): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT], 'readwrite');
    const store = tx.objectStore(CHATS);
    const owner = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if (vaultId !== undefined && vaultId !== (owner?.vaultId ?? null)) { await txDone(tx); return false; }
    const record = (await px(store.get(chatId))) as ChatRecord | undefined;
    if (!record) {
      await txDone(tx);
      return false;
    }
    let msg = record.messages.find((m) => m.role === 'assistant' && m.turnId === turnId);
    if (!msg) {
      msg = {
        id: crypto.randomUUID(),
        role: 'assistant',
        turnId,
        text: '',
        at: Date.now(),
      };
      record.messages.push(msg);
    }
    msg.requestId = requestId;
    record.localRequestId = requestId;
    msg.state = 'streaming';
    msg.text = '';
    msg.errorKind = undefined;
    record.updatedAt = Date.now();
    store.put(record);
    await txDone(tx);
    return true;
  });
}

export async function setChatRetained(
  chatId: string,
  messageId: string,
  retained: boolean,
): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CHATS);
    const record = (await px(store.get(chatId))) as ChatRecord | undefined;
    if (!record) {
      await txDone(tx);
      return false;
    }
    const msg = record.messages.find((m) => m.id === messageId);
    if (!msg || msg.role !== 'assistant') {
      await txDone(tx);
      return false;
    }
    msg.retained = retained;
    record.updatedAt = Date.now();
    store.put(record);
    await queueCurrentRecord(tx, 'chat', chatId);
    await txDone(tx);
    return true;
  });
}

/** 清空当前对话：连同材料快照、引用与保留标记（不动生词本与原有上下文）。 */
export async function clearChat(chatId: string, enqueueDeletion = true, expected?: ChatRecord): Promise<boolean> {
  return withDb(async (db) => {
    const tx = db.transaction([CHATS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CHATS);
    const record = await px(store.get(chatId)) as ChatRecord | undefined;
    if (!record) { await txDone(tx); return false; }
    if (!enqueueDeletion && ((await localStreamingReplies(tx, record)).length || await pendingVaultRecord(tx, 'chat', chatId) || expected && vaultRecordJson(record) !== vaultRecordJson(expected))) {
      await txDone(tx);
      return false;
    }
    store.delete(chatId);
    if (enqueueDeletion) await queueDeletedRecord(tx, 'chat', chatId);
    await txDone(tx);
    return true;
  });
}

/** 只补写原保存上下文，不复活删除记录。基础结果与 AI 解释分别填充。 */
export async function backfillResult(contextId: number, result?: LearningResult, explanation?: ContextExplanation): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CONTEXTS);
    const context = await px(store.get(contextId)) as ContextRecord | undefined;
    if (!context) { await txDone(tx); return false; }
    let filled = false;
    if (result && !context.result) {
      if (result.kind === 'dictionary' && result.entry.forms?.length) {
        const entries = tx.objectStore(ENTRIES);
        const entry = await px(entries.get(context.entryKey)) as VocabEntryRecord;
        await mergeDictionaryForms(entries, entry, result);
        entries.put(entry);
      }
      context.result = result;
      filled = true;
    }
    if (explanation && !context.explanation && context.sentence === explanation.sentence.replace(/\s+/g, ' ').trim()) {
      context.explanation = explanation; filled = true;
    }
    if (filled) {
      store.put(context);
      await queueCurrentRecord(tx, 'vocab', context.entryKey);
    }
    await txDone(tx);
    return filled;
  });
}

// Independent knowledge and its pending write always commit together.
async function assertKnowledgeOwner(tx: IDBTransaction, owner: string | null): Promise<void> {
  const identity = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
  if ((identity?.vaultId ?? null) !== owner) throw new Error('conflict: library changed');
}

async function writeKnowledge<T>(stores: string[], change: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  return withDb(async db => {
    const tx = db.transaction(stores, 'readwrite');
    const done = txDone(tx);
    // Attach the rejection handler before any request can abort the transaction.
    void done.catch(() => {});
    try { const result = await change(tx); await done; return result; }
    catch (error) { try { tx.abort(); } catch { /* Already completed or aborted. */ } await done.catch(() => {}); throw error; }
  });
}

export async function listKnowledgeState(): Promise<{ records: KnowledgeRecord[]; vaultId: string | null }> {
  return withDb(async db => {
    const tx = db.transaction(['knowledge',VAULT], 'readonly');
    const items = await px(tx.objectStore('knowledge').getAll()) as KnowledgeRecord[];
    const owner=await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity|undefined;
    await txDone(tx);
    return {records:items.sort((a, b) => b.createdAt - a.createdAt),vaultId:owner?.vaultId??null};
  });
}
export async function listKnowledge(): Promise<KnowledgeRecord[]> {return (await listKnowledgeState()).records;}

export async function isKnowledgeWritePending(id: string, owner: string): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction(VAULT_QUEUE, 'readonly');
    const key = await px(tx.objectStore(VAULT_QUEUE).getKey(`${owner}:knowledge:${id}`));
    await txDone(tx);
    return key !== undefined;
  });
}

export async function saveAnswerKnowledge(chatId: string, messageId: string, title: string, body: string, owner: string | null): Promise<{ record: KnowledgeRecord; existing: boolean }> {
  return writeKnowledge(['knowledge', CHATS, VAULT, VAULT_QUEUE], async tx => {
    await assertKnowledgeOwner(tx, owner);
    const store = tx.objectStore('knowledge');
    const all = await px(store.getAll()) as KnowledgeRecord[];
    const existing = all.find(k => k.origin.type !== 'translation' && k.origin.chatId === chatId && k.origin.messageId === messageId);
    if (existing) return { record: existing, existing: true };
    const chat = await px(tx.objectStore(CHATS).get(chatId)) as ChatRecord | undefined;
    const content = chat && knowledgeFromAnswer(chat, messageId);
    if (!content || !title.trim() || !body.trim()) throw new Error('invalid knowledge answer');
    const now = Date.now();
    const record: KnowledgeRecord = { ...content, title: title.trim(), body: body.trim(), id: crypto.randomUUID(), createdAt: now, updatedAt: now };
    store.add(record);
    await queueCurrentRecord(tx, 'knowledge', record.id);
    return { record, existing: false };
  });
}

export async function saveTranslationKnowledge(snapshot: import('@/shared/panel').SelectionSnapshot, sourceMode: string, targetLang: string, owner: string | null, translation?: string, detectedLang?: string, service: import('@/shared/translationService').SelectionTranslationService = 'google-gtx'): Promise<{ record: KnowledgeRecord; existing: boolean }> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    await assertKnowledgeOwner(tx, owner);
    const store = tx.objectStore('knowledge');
    const all = await px(store.getAll()) as KnowledgeRecord[];
    const identity = translationIdentity(snapshot, sourceMode, targetLang);
    const existing = all.find(k => k.origin.type === 'translation' && k.origin.identity === identity);
    if (existing) return { record: existing, existing: true };
    const now = Date.now();
    const record = { ...knowledgeFromTranslation(snapshot, sourceMode, targetLang, translation, detectedLang, service), id: crypto.randomUUID(), createdAt: now, updatedAt: now };
    store.add(record); await queueCurrentRecord(tx, 'knowledge', record.id);
    return { record, existing: false };
  });
}
export async function backfillTranslationKnowledge(id: string, identity: string, owner: string | null, text: string, detectedLang?: string, valid: () => boolean = () => true, service: import('@/shared/translationService').SelectionTranslationService = 'google-gtx'): Promise<boolean> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    const library = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if ((library?.vaultId ?? null) !== owner) return false;
    const store = tx.objectStore('knowledge');
    const record = await px(store.get(id)) as KnowledgeRecord | undefined;
    if (!record || record.origin.type !== 'translation' || record.origin.identity !== identity || record.origin.translation || record.origin.bodyEdited || record.body !== translationBody(record.origin) || !valid()) return false;
    record.origin = { ...record.origin, translation: text, service };
    record.body = translationBody(record.origin);
    if (record.origin.sourceMode === 'auto' && detectedLang) record.language = detectedLang;
    record.updatedAt = Date.now(); store.put(record); await queueCurrentRecord(tx, 'knowledge', id);
    return true;
  });
}
/** Narrow content-script read: one translation identity and its exact committed revision. */
export async function translationKnowledgeState(identity: string, owner?: string | null) {
  return withDb(async db => {
    const tx = db.transaction(['knowledge', VAULT, VAULT_QUEUE], 'readonly');
    const meta = tx.objectStore(VAULT);
    const library = await px(meta.get('lastIdentity')) as VaultIdentity | undefined;
    const vaultId = library?.vaultId ?? null;
    if (owner !== undefined && owner !== vaultId) { await txDone(tx); return { changed: true, vaultId }; }
    const handle = await px(meta.get('handle')) as {name?: string} | undefined;
    const all = await px(tx.objectStore('knowledge').getAll()) as KnowledgeRecord[];
    const record = all.find(k => k.origin.type === 'translation' && k.origin.identity === identity);
    const receipt = record && await px(meta.get(`receipt:${vaultId}:knowledge:${record.id}`));
    const pending = record && await px(tx.objectStore(VAULT_QUEUE).get(`${vaultId}:knowledge:${record.id}`));
    await txDone(tx);
    return { changed: false, vaultId, connected: !!handle, folder: handle?.name ?? '', id: record?.id,
      written: !!record && !!handle && !pending && receipt === vaultRecordJson(record) };
  });
}

export async function updateKnowledge(id: string, title: string, body: string, owner: string | null): Promise<void> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    await assertKnowledgeOwner(tx, owner);
    const store = tx.objectStore('knowledge');
    const record = await px(store.get(id)) as KnowledgeRecord | undefined;
    if (!record || !title.trim() || !body.trim()) throw new Error('invalid knowledge record');
    store.put({ ...record, title: title.trim(), body: body.trim(), ...(record.origin.type === 'translation' && body.trim() !== record.body ? { origin: { ...record.origin, bodyEdited: true } } : {}), updatedAt: Date.now() });
    await queueCurrentRecord(tx, 'knowledge', id);
  });
}

export async function deleteKnowledge(id: string, enqueueDeletion = true, expected?: KnowledgeRecord | null, owner?: string | null): Promise<boolean> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    if (owner !== undefined) await assertKnowledgeOwner(tx, owner);
    const store = tx.objectStore('knowledge');
    const current = await px(store.get(id)) as KnowledgeRecord | undefined;
    if (!enqueueDeletion && (await pendingVaultRecord(tx, 'knowledge', id) || expected !== undefined && vaultRecordJson(current ?? null) !== vaultRecordJson(expected))) {
      return false;
    }
    store.delete(id);
    const library = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    tx.objectStore(VAULT).delete(`receipt:${library?.vaultId ?? null}:knowledge:${id}`);
    if (enqueueDeletion) await queueDeletedRecord(tx, 'knowledge', id);
    return true;
  });
}

export async function upsertVaultKnowledge(record: KnowledgeRecord, expected: KnowledgeRecord | null): Promise<boolean> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    const pending = await pendingVaultRecord(tx, 'knowledge', record.id);
    const store = tx.objectStore('knowledge');
    const current = await px(store.get(record.id)) as KnowledgeRecord | undefined;
    if (pending || vaultRecordJson(current ?? null) !== vaultRecordJson(expected)) {
      return false;
    }
    store.put(record);
    return true;
  });
}

export async function retainDeletedKnowledgeConflict(write: VaultPendingWrite): Promise<void> {
  return writeKnowledge(['knowledge', VAULT, VAULT_QUEUE], async tx => {
    const queue = tx.objectStore(VAULT_QUEUE);
    const pending = await px(queue.get(write.id)) as VaultPendingWrite | undefined;
    if (!pending || pending.revision !== write.revision) return;
    const meta = tx.objectStore(VAULT);
    const key = `${write.vaultId}:knowledge:${write.recordId}`;
    meta.put({ kind:'knowledge', recordId:write.recordId, local:write.payload, remote:null }, `conflict:${key}`);
    meta.delete(`base:${key}`);
    meta.delete(`receipt:${key}`);
    tx.objectStore('knowledge').delete(write.recordId);
    queue.delete(write.id);
  });
}

// 句子收藏与词条独立，确定 ID 使重复保存自然覆盖同一项。
export async function saveSentence(sentence: SavedSentence, vaultId?: string | null): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction(['sentences', VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore('sentences');
    if (vaultId !== undefined) {
      if (vaultId !== await dataVaultId(tx)) { await txDone(tx); return false; }
      if (await px(store.getKey(sentence.id)) !== undefined) { await txDone(tx); return true; }
    }
    store.put(sentence);
    await queueCurrentRecord(tx, 'sentence', sentence.id);
    await txDone(tx);
    return true;
  });
}

export async function listSentences(): Promise<SavedSentence[]> {
  return (await listSentencesState()).sentences;
}

export async function listSentencesState(): Promise<{sentences: SavedSentence[]; vaultId: string | null}> {
  return withDb(async db => {
    const tx = db.transaction(['sentences', VAULT], 'readonly');
    const items = await px(tx.objectStore('sentences').getAll()) as SavedSentence[];
    const vaultId = await dataVaultId(tx);
    await txDone(tx);
    return {sentences: items.sort((a, b) => b.createdAt - a.createdAt), vaultId};
  });
}

export async function deleteSentence(id: string, enqueueDeletion = true, expected?: SavedSentence | null, vaultId?: string | null): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction(['sentences', VAULT, VAULT_QUEUE], 'readwrite');
    if (vaultId !== undefined && vaultId !== await dataVaultId(tx)) {
      await txDone(tx);
      return false;
    }
    if (!enqueueDeletion) {
      const pending = await pendingVaultRecord(tx, 'sentence', id);
      const current = await px(tx.objectStore('sentences').get(id)) as SavedSentence | undefined;
      if (pending || (expected !== undefined && vaultRecordJson(current ?? null) !== vaultRecordJson(expected))) {
        await txDone(tx);
        return false;
      }
    }
    const store = tx.objectStore('sentences');
    if (enqueueDeletion && await px(store.getKey(id)) === undefined) { await txDone(tx); return true; }
    store.delete(id);
    if (enqueueDeletion) await queueDeletedRecord(tx, 'sentence', id);
    await txDone(tx);
    return true;
  });
}

// ---- M11 学习库：句柄／身份／待写入队列（仅 background 读写） ---------------------
// 句柄经 structured clone 存入 IDB（具体权限恢复行为以 V 探针实测为准），
// 类型在 lib/vault/** 边界处收窄，这里按 unknown 保管。

interface VaultStatusMeta {
  lastCommitAt: number | null;
  lastError: string | null;
}

export async function getVaultIdentity(): Promise<VaultIdentity | null> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readonly');
    const r = (await px(tx.objectStore(VAULT).get('identity'))) as VaultIdentity | undefined;
    await txDone(tx);
    return r ?? null;
  });
}

/** Data keeps its owner while disconnected; only the active library occupies the running tables. */
export async function getDataVaultIdentity(): Promise<VaultIdentity | null> {
  return getVaultRaw<VaultIdentity>('lastIdentity');
}

export async function setVaultIdentity(identity: VaultIdentity, preference?: VaultPreferenceRecord): Promise<VaultPreferenceRecord | undefined> {
  return withDb(async db => {
    const tx = db.transaction([VAULT, ...DATA_STORES], 'readwrite');
    const vault = tx.objectStore(VAULT);
    const previous = await px(vault.get('lastIdentity')) as VaultIdentity | undefined;
    let restored = preference;
    if (previous && previous.vaultId !== identity.vaultId) {
      const records: LibraryData['records'] = {};
      for (const name of DATA_STORES) records[name] = await px(tx.objectStore(name).getAll());
      vault.put({ records, preference } satisfies LibraryData, `library:${previous.vaultId}`);
      const target = await px(vault.get(`library:${identity.vaultId}`)) as LibraryData | undefined;
      for (const name of DATA_STORES) {
        const store = tx.objectStore(name);
        store.clear();
        for (const record of target?.records[name] ?? []) store.put(record);
      }
      vault.delete(`library:${identity.vaultId}`);
      restored = target?.preference;
    }
    vault.put(identity, 'identity');
    vault.put(identity, 'lastIdentity');
    await txDone(tx);
    return restored;
  });
}

export async function clearVault(): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    tx.objectStore(VAULT).delete('handle');
    tx.objectStore(VAULT).delete('identity');
    await txDone(tx);
  });
}

export async function getVaultHandle(): Promise<unknown> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readonly');
    const r = await px(tx.objectStore(VAULT).get('handle'));
    await txDone(tx);
    return r ?? null;
  });
}

export async function setVaultHandle(handle: unknown): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    tx.objectStore(VAULT).put(handle, 'handle');
    await txDone(tx);
  });
}

async function pendingVaultRecord(tx: IDBTransaction, kind: VaultPendingWrite['kind'], recordId: string): Promise<VaultPendingWrite | undefined> {
  const identity = await px(tx.objectStore(VAULT).get('identity')) as VaultIdentity | undefined;
  return identity ? px(tx.objectStore(VAULT_QUEUE).get(`${identity.vaultId}:${kind}:${recordId}`)) : undefined;
}

async function putQueuedRecord(tx: IDBTransaction, kind: VaultPendingWrite['kind'], recordId: string, payload: VaultPendingWrite['payload']): Promise<void> {
  const identity = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
  if (!identity) return;
  tx.objectStore(VAULT_QUEUE).put({ id: `${identity.vaultId}:${kind}:${recordId}`, vaultId: identity.vaultId, kind, recordId, payload, queuedAt: Date.now(), revision: crypto.randomUUID() });
}

async function queueDeletedRecord(tx: IDBTransaction, kind: 'vocab' | 'sentence' | 'chat' | 'knowledge', recordId: string): Promise<void> {
  await putQueuedRecord(tx, kind, recordId, null);
}

async function queueCurrentRecord(tx: IDBTransaction, kind: 'vocab' | 'sentence' | 'chat' | 'knowledge', recordId: string): Promise<void> {
  if (!await px(tx.objectStore(VAULT).get('lastIdentity'))) return;
  if (kind === 'vocab') {
    const entry = await px(tx.objectStore(ENTRIES).get(recordId)) as VocabEntryRecord;
    const contexts = await px(tx.objectStore(CONTEXTS).index('entryKey').getAll(recordId)) as ContextRecord[];
    await putQueuedRecord(tx, kind, recordId, entryViewToVaultRecord(toEntryView(entry, contexts)));
  } else if (kind === 'knowledge') {
    await putQueuedRecord(tx, kind, recordId, await px(tx.objectStore('knowledge').get(recordId)));
  } else if (kind === 'sentence') {
    const sentence = await px(tx.objectStore('sentences').get(recordId)) as SavedSentence;
    await putQueuedRecord(tx, kind, recordId, sentenceToVaultRecord(sentence));
  } else {
    const chat = await px(tx.objectStore(CHATS).get(recordId)) as ChatRecord;
    await putQueuedRecord(tx, kind, recordId, chatToVaultRecord(chat));
  }
}

async function vaultWriteStillCurrent(tx: IDBTransaction, write: VaultPendingWrite): Promise<boolean> {
  if (write.kind === 'knowledge') {
    const current = await px(tx.objectStore('knowledge').get(write.recordId)) as KnowledgeRecord | undefined;
    return vaultRecordJson(current ?? null) === vaultRecordJson(write.payload);
  }
  if (write.kind === 'vocab') {
    const entry = await px(tx.objectStore(ENTRIES).get(write.recordId)) as VocabEntryRecord | undefined;
    if (write.payload === null) return !entry;
    if (!entry) return false;
    const contexts = await px(tx.objectStore(CONTEXTS).index('entryKey').getAll(entry.key)) as ContextRecord[];
    return vaultRecordJson(entryViewToVaultRecord(toEntryView(entry, contexts))) === vaultRecordJson(write.payload);
  }
  if (write.kind === 'sentence') {
    const sentence = await px(tx.objectStore('sentences').get(write.recordId)) as SavedSentence | undefined;
    if (write.payload === null) return !sentence;
    return !!sentence && vaultRecordJson(sentenceToVaultRecord(sentence)) === vaultRecordJson(write.payload);
  }
  if (write.kind === 'chat') {
    const record = await px(tx.objectStore(CHATS).get(write.recordId)) as ChatRecord | undefined;
    if (write.payload === null) return !record;
    if (!record) return false;
    return vaultRecordJson(chatToVaultRecord(record)) === vaultRecordJson(write.payload);
  }
  return true;
}

/** Import/migration callers enqueue a captured record; current DB values and vault identity must still match. */
export async function enqueueVaultWrite(write: VaultPendingWrite): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction([VAULT, VAULT_QUEUE, ...DATA_STORES], 'readwrite');
    const identity = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    if (!identity || write.vaultId && write.vaultId !== identity.vaultId) { await txDone(tx); return; }
    const id = `${identity.vaultId}:${write.kind}:${write.recordId}`;
    if (!await vaultWriteStillCurrent(tx, write)) {
      await txDone(tx);
      return;
    }
    tx.objectStore(VAULT_QUEUE).put({ ...write, id, vaultId: identity.vaultId, revision: crypto.randomUUID() });
    await txDone(tx);
  });
}

export async function listVaultQueue(includeUnbound = false): Promise<VaultPendingWrite[]> {
  return withDb(async db => {
    const tx = db.transaction([VAULT, VAULT_QUEUE], 'readonly');
    const identity = await px(tx.objectStore(VAULT).get('identity')) as VaultIdentity | undefined;
    const items = (await px(tx.objectStore(VAULT_QUEUE).getAll())) as VaultPendingWrite[];
    await txDone(tx);
    return items.filter(w => w.vaultId ? w.vaultId === identity?.vaultId : includeUnbound).sort((a, b) => a.queuedAt - b.queuedAt);
  });
}

/** 写入成功后出队。 */
export async function removeVaultWrite(write: VaultPendingWrite, committedPayload = write.payload): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction([VAULT_QUEUE, VAULT], 'readwrite');
    const store = tx.objectStore(VAULT_QUEUE);
    const current = await px(store.get(write.id)) as VaultPendingWrite | undefined;
    if (current?.revision === write.revision) {
      store.delete(write.id);
      if (write.kind === 'knowledge' && committedPayload) tx.objectStore(VAULT).put(vaultRecordJson(committedPayload), `receipt:${write.vaultId}:knowledge:${write.recordId}`);
      tx.objectStore(VAULT).delete(`conflict:${write.vaultId}:${write.kind === 'vocab' ? write.recordId : write.kind === 'preference' ? 'preference' : `${write.kind}:${write.recordId}`}`);
    }
    await txDone(tx);
  });
}

export async function markVaultWriteAttempt(attempt: VaultPendingWrite, error?: string): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction([VAULT_QUEUE, VAULT], 'readwrite');
    const store = tx.objectStore(VAULT_QUEUE);
    const write = (await px(store.get(attempt.id))) as VaultPendingWrite | undefined;
    if (write && write.revision !== attempt.revision) { await txDone(tx); return; }
    if (write && write.revision === attempt.revision) {
      write.attempts = (write.attempts ?? 0) + 1;
      write.lastError = error;
      store.put(write);
    }
    const metaStore = tx.objectStore(VAULT);
    const identity = await px(metaStore.get('identity')) as VaultIdentity | undefined;
    if (!identity || identity.vaultId !== attempt.vaultId) { await txDone(tx); return; }
    const statusKey = `status:${identity.vaultId}`;
    const meta = (await px(metaStore.get(statusKey))) as VaultStatusMeta | undefined;
    metaStore.put(
      {
        lastCommitAt: error ? (meta?.lastCommitAt ?? null) : Date.now(),
        lastError: error ?? null,
      },
      statusKey,
    );
    await txDone(tx);
  });
}

/** 持久同步结果；历史权限错误不代表当前权限，展示入口由 inspectVaultAccess 实时查询。 */
export async function getVaultStatus(): Promise<VaultStatus> {
  return withDb(async db => {
    const tx = db.transaction([VAULT, VAULT_QUEUE], 'readonly');
    const handle = await px(tx.objectStore(VAULT).get('handle'));
    const identity = (await px(tx.objectStore(VAULT).get('identity'))) as
      | VaultIdentity
      | undefined;
    const owner = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    const queue = (await px(tx.objectStore(VAULT_QUEUE).getAll())) as VaultPendingWrite[];
    const currentQueue = queue.filter(w => !w.vaultId || w.vaultId === owner?.vaultId);
    const meta = (await px(tx.objectStore(VAULT).get(`status:${owner?.vaultId}`))) as VaultStatusMeta | undefined;
    await txDone(tx);
    return {
      connected: handle != null,
      identity: identity ?? null,
      pendingCount: currentQueue.length,
      lastCommitAt: meta?.lastCommitAt ?? null,
      lastError: currentQueue.some(w => !w.vaultId) ? 'conflict' : currentQueue.find(w => w.lastError && w.lastError !== 'no-permission')?.lastError ?? (meta?.lastError === 'no-permission' ? null : meta?.lastError) ?? null,
    };
  });
}

// ---- 学习库读回：外部记录落库与同步快照（三方合并的 base） ------------------------

/** 同步词条，保留仍存在的原句的本机 ID。 */
export async function importVaultEntry(
  entry: VocabEntryRecord,
  contexts: Omit<ContextRecord, 'id'>[],
  expected?: VaultVocabRecord | null,
): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE], 'readwrite');
    const entries = tx.objectStore(ENTRIES);
    const contextStore = tx.objectStore(CONTEXTS);
    const pending = await pendingVaultRecord(tx, 'vocab', entry.key);
    if (pending) {
      await txDone(tx);
      return false;
    }
    const current = await px(entries.get(entry.key)) as VocabEntryRecord | undefined;
    const oldContexts = await px(contextStore.index('entryKey').getAll(entry.key)) as ContextRecord[];
    const currentRecord = current ? entryViewToVaultRecord(toEntryView(current, oldContexts)) : null;
    if (expected !== undefined && vaultRecordJson(currentRecord) !== vaultRecordJson(expected)) {
      await txDone(tx);
      return false;
    }
    replaceVaultEntry(tx, entry, contexts, oldContexts);
    await txDone(tx);
    return true;
  });
}

function replaceVaultEntry(tx: IDBTransaction, entry: VocabEntryRecord, contexts: Omit<ContextRecord, 'id'>[], oldContexts: ContextRecord[]): void {
  tx.objectStore(ENTRIES).put(entry);
  const store = tx.objectStore(CONTEXTS);
  const oldByIdentity = new Map(oldContexts.map(context => [contextIdentity(context), context.id!]));
  const kept = new Set<number>();
  for (const context of contexts) {
    const id = oldByIdentity.get(contextIdentity(context));
    if (id === undefined) store.add(context);
    else { store.put({ ...context, id }); kept.add(id); }
  }
  for (const context of oldContexts) if (!kept.has(context.id!)) store.delete(context.id!);
}

export type CollectionPublication = {
  write: VaultPendingWrite;
  beforeDocument: string | null;
} & ({ kind: 'vocab'; record: VaultVocabRecord } | { kind: 'knowledge'; record: KnowledgeRecord });

/** A durable attempt survives worker restart and a newer write replacing the queue entry. */
export async function stageCollectionPublications(publications: CollectionPublication[]): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    for (const publication of publications) {
      tx.objectStore(VAULT).put(publication, `publish:${publication.write.id}`);
    }
    await txDone(tx);
  });
}

export async function confirmCollectionPublication(publication: CollectionPublication): Promise<VaultPendingWrite | null | false> {
  const { write, record, kind } = publication;
  return withDb(async db => {
    const tx = db.transaction([ENTRIES, CONTEXTS, 'knowledge', VAULT, VAULT_QUEUE], 'readwrite');
    const id = write.recordId;
    const key = kind === 'vocab' ? id : `knowledge:${id}`;
    const meta = tx.objectStore(VAULT);
    const queue = tx.objectStore(VAULT_QUEUE);
    const pending = await px(queue.get(write.id)) as VaultPendingWrite | undefined;
    const conflictKey = `conflict:${write.vaultId}:${key}`;
    const newer = pending && pending.revision !== write.revision;
    let local = record;
    if (newer) {
      const changes = pending.payload;
      const outcome = !changes ? null : publication.kind === 'vocab'
        ? mergeVocabRecord(write.payload as VaultVocabRecord, changes as VaultVocabRecord, publication.record)
        : mergeKnowledge(write.payload as KnowledgeRecord, changes as KnowledgeRecord, publication.record);
      if (outcome?.kind === 'conflict' || !changes && vaultRecordJson(write.payload) !== vaultRecordJson(record)) {
        meta.put({ kind, recordId:id, local:changes, remote:record }, conflictKey);
        await txDone(tx);
        return false;
      }
      if (outcome) local = outcome.value;
    }
    if (!newer || pending.payload !== null) {
      if (kind === 'knowledge') tx.objectStore('knowledge').put(local);
      else {
        const existing = await px(tx.objectStore(CONTEXTS).index('entryKey').getAll(id)) as ContextRecord[];
        const vocab = local as VaultVocabRecord;
        const { entry, contexts } = vaultRecordToEntry(vocab, vocab.note ?? '');
        replaceVaultEntry(tx, entry, contexts, existing);
      }
    }
    let remaining: VaultPendingWrite | null = null;
    if (newer) {
      remaining = pending.payload === null ? pending : { ...pending, payload: local };
      queue.put(remaining);
    } else {
      queue.delete(write.id);
      if (kind === 'knowledge') meta.put(vaultRecordJson(record), `receipt:${write.vaultId}:${key}`);
    }
    meta.put(vaultRecordJson(record), `base:${write.vaultId}:${key}`);
    meta.delete(conflictKey);
    meta.delete(`publish:${write.id}`);
    await txDone(tx);
    return remaining;
  });
}

export async function upsertVaultSentence(sentence: SavedSentence, expected?: SavedSentence | null): Promise<boolean> {
  return withDb(async db => {
    const tx = db.transaction(['sentences', VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore('sentences');
    if (await pendingVaultRecord(tx, 'sentence', sentence.id)) {
      await txDone(tx);
      return false;
    }
    const current = await px(store.get(sentence.id)) as SavedSentence | undefined;
    if (expected !== undefined && vaultRecordJson(current ?? null) !== vaultRecordJson(expected)) {
      await txDone(tx);
      return false;
    }
    store.put(sentence);
    await txDone(tx);
    return true;
  });
}

/** 上次同步快照（JSON 字符串）：三方合并的 base；缺失返回 null。 */
export async function getSyncSnapshot(recordId: string): Promise<string | null> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readonly');
    const identity = await px(tx.objectStore(VAULT).get('lastIdentity')) as VaultIdentity | undefined;
    const r = (await px(tx.objectStore(VAULT).get(`base:${identity?.vaultId}:${recordId}`))) as string | undefined;
    await txDone(tx);
    return r ?? null;
  });
}

export async function setSyncSnapshot(recordId: string, json: string): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    const identity = await px(tx.objectStore(VAULT).get('identity')) as VaultIdentity | undefined;
    if (identity) tx.objectStore(VAULT).put(json, `base:${identity.vaultId}:${recordId}`);
    await txDone(tx);
  });
}

/** 列出全部同步快照的 recordId（删除检测用）。 */
export async function listSyncSnapshotIds(): Promise<string[]> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readonly');
    const identity = await px(tx.objectStore(VAULT).get('identity')) as VaultIdentity | undefined;
    const prefix = `base:${identity?.vaultId}:`;
    const keys = (await px(tx.objectStore(VAULT).getAllKeys())) as IDBValidKey[];
    await txDone(tx);
    return keys.filter((k) => String(k).startsWith(prefix)).map((k) => String(k).slice(prefix.length));
  });
}

export async function deleteSyncSnapshot(recordId: string): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    const identity = await px(tx.objectStore(VAULT).get('identity')) as VaultIdentity | undefined;
    tx.objectStore(VAULT).delete(`base:${identity?.vaultId}:${recordId}`);
    await txDone(tx);
  });
}

/** vault store 的通用键值（冲突记录等小对象）。 */
export async function putVaultRaw(key: string, value: unknown): Promise<void> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readwrite');
    const store = tx.objectStore(VAULT);
    if (key.startsWith('conflict:')) {
      const owner = await px(store.get('lastIdentity')) as VaultIdentity | undefined;
      key = `conflict:${owner?.vaultId}:${key.slice(9)}`;
    }
    if (value === null) store.delete(key); else store.put(value, key);
    await txDone(tx);
  });
}

export async function getVaultRaw<T>(key: string): Promise<T | null> {
  return withDb(async db => {
    const tx = db.transaction(VAULT, 'readonly');
    const store = tx.objectStore(VAULT);
    if (key.startsWith('conflict:')) {
      const owner = await px(store.get('lastIdentity')) as VaultIdentity | undefined;
      key = `conflict:${owner?.vaultId}:${key.slice(9)}`;
    }
    const r = (await px(store.get(key))) as T | undefined;
    await txDone(tx);
    return r ?? null;
  });
}


/** 读回共享历史时保留本机正在生成的回答及未发布的修改。 */
export async function upsertChatRecordFromVault(record: ChatRecord): Promise<'inserted' | 'replaced' | 'kept-local'> {
  return withDb(async db => {
    const tx = db.transaction([CHATS, VAULT, VAULT_QUEUE], 'readwrite');
    const store = tx.objectStore(CHATS);
    const local = (await px(store.get(record.id))) as ChatRecord | undefined;
    if (await pendingVaultRecord(tx, 'chat', record.id)) { await txDone(tx); return 'kept-local'; }
    if (!local) {
      store.put({ ...record, localRequestId: null });
      await txDone(tx);
      return 'inserted';
    }
    if ((await localStreamingReplies(tx, local)).length) { await txDone(tx); return 'kept-local'; }
    const missingMaterial = local.messages.some(m => m.snapshotVersion && !local.snapshots.some(s => s.version === m.snapshotVersion));
    const finished = record.updatedAt === local.updatedAt && local.messages.some(old =>
      old.state === 'streaming' && record.messages.some(m =>
        m.id === old.id && m.requestId === old.requestId && m.state && m.state !== 'streaming'));
    if (record.updatedAt > local.updatedAt || finished || record.updatedAt === local.updatedAt && missingMaterial) {
      store.put({ ...record, localRequestId: null, draft: local.draft, pendingQuote: local.pendingQuote });
      await txDone(tx);
      return 'replaced';
    }
    await txDone(tx);
    return 'kept-local';
  });
}

// ---- M11 语言迁移：旧词条按证据赋语言（spec 第 5 节） ------------------------------
// 幂等：迁移后不再存在“裸键且无 language”的词条；键冲突时合并（不增副本）。
// 旧键 → 新键映射存 vault store 'legacyMap'（可追溯）。

export interface LanguageMigrationReport {
  entriesScanned: number;
  assigned: number;   // 单一证据语言
  split: number;      // 跨语言语境拆分
  undetermined: number; // 无证据 → 待确认
  merged: number;     // 迁入已存在的同语言词条
  sentencesBackfilled: number;
}

export async function migrateLegacyLanguages(): Promise<LanguageMigrationReport> {
  const report: LanguageMigrationReport = {
    entriesScanned: 0, assigned: 0, split: 0, undetermined: 0, merged: 0, sentencesBackfilled: 0,
  };
  return withDb(async db => {
    const tx = db.transaction([ENTRIES, CONTEXTS, VAULT, VAULT_QUEUE, 'sentences'], 'readwrite');
    const entries = tx.objectStore(ENTRIES);
    const contexts = tx.objectStore(CONTEXTS);
    const vault = tx.objectStore(VAULT);

    const allEntries = (await px(entries.getAll())) as VocabEntryRecord[];
    const allContexts = (await px(contexts.getAll())) as ContextRecord[];
    const byKey = new Map(allEntries.map(e => [e.key, e]));
    const ctxsOf = (key: string) => allContexts.filter(c => c.entryKey === key);
    const legacyMap: Record<string, string[]> = (await px(vault.get('legacyMap'))) as Record<string, string[]> ?? {};
    const changedKeys = new Set<string>();

    for (const entry of allEntries) {
      if (entry.language) continue;
      if (parseEntryKey(entry.key)) continue; // 已是语言作用域键
      report.entriesScanned++;
      const ctxs = ctxsOf(entry.key);
      const plan = planLegacyLanguage(
        ctxs.map(c => ({
          sourceType: c.sourceType ?? 'web',
          ...(c.video?.trackLang ? { trackLang: c.video.trackLang } : {}),
          ...(c.result?.kind === 'dictionary' ? { hasDictionaryResult: true } : {}),
        })),
      );

      // 目标分组：assign/none 单组；split 多组
      const groups: { language: string; indexes: number[] }[] =
        plan.kind === 'split'
          ? plan.groups.map(g => ({ language: g.language, indexes: g.contextIndexes }))
          : [{ language: plan.kind === 'assign' ? plan.language : LANG_UNDETERMINED, indexes: ctxs.map((_, i) => i) }];
      if (plan.kind === 'assign') report.assigned++;
      else if (plan.kind === 'split') report.split++;
      else report.undetermined++;

      const newKeys: string[] = [];
      for (const g of groups) {
        const newKey = entryKeyOf(g.language, entry.expression);
        changedKeys.add(newKey);
        newKeys.push(newKey);
        const existing = byKey.get(newKey);
        if (existing && existing !== entry) {
          // 已有同语言词条：语境迁入，状态取较新的一方（不清空用户操作）
          for (const i of g.indexes) {
            const c = ctxs[i]!;
            c.entryKey = newKey;
            contexts.put(c);
          }
          const newer = existing.updatedAt >= entry.updatedAt ? existing : entry;
          existing.status = newer.status;
          existing.updatedAt = Date.now();
          existing.forms = [...new Set([...existing.forms ?? [], ...(newer.forms ?? [])])];
          if (entry.note && !existing.note) existing.note = entry.note;
          entries.put(existing);
          entries.delete(entry.key);
          report.merged++;
          continue;
        }
        if (existing === entry) continue; // 目标键恰为自身（不应发生：裸键）
        const newEntry: VocabEntryRecord = {
          ...entry,
          key: newKey,
          language: g.language,
          legacyKey: entry.key,
          updatedAt: Date.now(),
        };
        if (groups.length > 1 && g !== groups[0]) {
          // 拆分组除最大组外复制状态；词条本体（forms/note）保留在首组。
          // 须在 put 前剔除：put 调用时即完成序列化，事后 delete 不落盘。
          delete newEntry.forms;
          delete newEntry.note;
        }
        byKey.set(newKey, newEntry);
        entries.put(newEntry);
        for (const i of g.indexes) {
          const c = ctxs[i]!;
          c.entryKey = newKey;
          contexts.put(c);
        }
      }
      if (newKeys.length > 1 || newKeys[0] !== entry.key) entries.delete(entry.key);
      legacyMap[entry.key] = newKeys;
    }

    // 旧句子收藏：语言 = 轨道语言
    const sentenceStore = tx.objectStore('sentences');
    const sentences = (await px(sentenceStore.getAll())) as SavedSentence[];
    for (const s of sentences) {
      if (s.language) continue;
      const primary = (s.video.trackLang ?? '').trim().toLowerCase().split('-')[0] ?? '';
      if (!/^[a-z]{2,3}$/.test(primary)) continue;
      s.language = primary;
      sentenceStore.put(s);
      await queueCurrentRecord(tx, 'sentence', s.id);
      report.sentencesBackfilled++;
    }

    vault.put(legacyMap, 'legacyMap');
    for (const key of changedKeys) await queueCurrentRecord(tx, 'vocab', key);
    await txDone(tx);
    return report;
  });
}
