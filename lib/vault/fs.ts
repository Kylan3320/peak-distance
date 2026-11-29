// M11 学习库目录访问层：唯一接触磁盘文件的地方。
// 由 background（内容读写）与扩展页面（授权/选目录）调用；句子／词条／偏好的
// Markdown 往返在 ./format.ts，合并决策在 mergeVocabRecord。
//
// 并发替换写会使先前 FileHandle 失效，因此每次操作都重新获取句柄。

import {
  applyVocabToDocument,
  restoreLegacyNote,
  applySentenceToDocument,
  applyPreferenceToDocument,
  contextIdentity,
  parseVocabDocument,
  serializePreferenceRecord,
  parsePreferenceDocument,
  serializeSentenceRecord,
  parseSentenceDocument,
  serializeVocabRecord,
} from './format';
import {
  materialIdOf,
  parseChatDocument,
  parseMaterialDocument,
  serializeChatRecord,
  serializeMaterialSnapshot,
} from './chatFormat';
import { DB_NAME, DB_VERSION, getVaultHandle } from '@/lib/db';
import {
  VAULT_FORMAT_VERSION,
  vaultRecordJson,
  vaultErrorCode,
  type VaultIdentity,
  type VaultSentenceRecord,
  type VaultVocabRecord,
  type VaultPreferenceRecord,
  type VaultChatRecord,
} from '@/shared/vault';
import { validSetting } from '@/shared/settings';
import type { KnowledgeRecord } from '@/shared/knowledge';
import type { MaterialSnapshotRecord } from '@/shared/chat';
import { parseKnowledge, serializeKnowledge } from './knowledgeFormat';
import { COLLECTION_FILES, emptyCollection, parseCollection, serializeCollection, type CollectionKind, type CollectionDocument } from './collectionFormat';

/** 目录内学习库身份文件（JSON；vaultId 是换库判定依据）。 */
const META_DIR = '.peak-distance';
const IDENTITY_FILE = 'identity.json';
const INDEX_FILE = 'index.json'; // recordId → 相对路径（两浏览器共享的路径索引）
const README_FILE = '使用说明.md';
const RECORDS_FILE = 'records.json';
const DELETED_CHATS_FILE = 'deleted-chats.json';

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
};

// ---- 基础文件操作（每次重新取句柄；不缓存 FileHandle） ---------------------------

/** 读取结果：text 成功；missing 文件或父目录不存在（合法缺失）；failed 其它错误（权限瞬断、IO、句柄失效）。 */
type VaultReadText = { text: string } | { missing: true } | { failed: true };

async function readTextFile(dir: DirHandle, path: string[]): Promise<VaultReadText> {
  try {
    let d = dir;
    for (const seg of path.slice(0, -1)) d = await d.getDirectoryHandle(seg);
    const fh = await d.getFileHandle(path.at(-1)!);
    return { text: await (await fh.getFile()).text() };
  } catch (e) {
    // NotFoundError = 文件/目录确实不在；其余异常是读取失败，不能当“已删除”
    if ((e as DOMException)?.name === 'NotFoundError') return { missing: true };
    return { failed: true };
  }
}

/** 路径索引可重建；记录和库身份使用区分缺失／错误的严格读取。 */
async function readTextIfAny(dir: DirHandle, path: string[]): Promise<string | null> {
  const r = await readTextFile(dir, path);
  return 'text' in r ? r.text : null;
}

async function writeTextFile(dir: DirHandle, path: string[], text: string, expected?: string | null): Promise<void> {
  let d = dir;
  for (const seg of path.slice(0, -1)) d = await d.getDirectoryHandle(seg, { create: true });
  const fh = await d.getFileHandle(path.at(-1)!, { create: true });
  const w = await fh.createWritable({ mode: 'exclusive' } as FileSystemCreateWritableOptions & { mode: 'exclusive' });
  try {
    if (expected !== undefined && await (await fh.getFile()).text() !== (expected ?? '')) throw new Error(`conflict: file changed ${path.join('/')}`);
    await w.write(text);
    if (expected !== undefined && await (await fh.getFile()).text() !== (expected ?? '')) throw new Error(`conflict: file changed ${path.join('/')}`);
    await w.close();
  } catch (error) {
    await w.abort();
    throw error;
  }
  if (await (await fh.getFile()).text() !== text) throw new Error(`io: write verification ${path.join('/')}`);
}

async function listFilesRecursive(
  dir: DirHandle,
  prefix: string[] = [],
): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, handle] of (dir as unknown as AsyncIterable<[string, FileSystemHandle]>)) {
    if (name.startsWith('.')) continue; // .peak-distance / Obsidian 配置不当作记录
    if (handle.kind === 'file') out.push([...prefix, name].join('/'));
    else if (handle.kind === 'directory') {
      // Legacy collections and chat/material directories; auxiliary backups stay outside the scan.
      if (prefix.length === 0 && !['词汇', '句子', '对话', '材料'].includes(name)) continue;
      out.push(...(await listFilesRecursive(handle as DirHandle, [...prefix, name])));
    }
  }
  return out;
}

async function markdownIn(dir: DirHandle, name: string): Promise<string[]> {
  let child: DirHandle;
  try { child = await dir.getDirectoryHandle(name) as DirHandle; }
  catch (error) {
    if (['NotFoundError', 'TypeMismatchError'].includes((error as DOMException).name)) return [];
    throw error;
  }
  return (await listFilesRecursive(child, [name])).filter(path => path.endsWith('.md'));
}

// ---- 身份与索引 -------------------------------------------------------------------

export async function ensureVault(dir: DirHandle): Promise<VaultIdentity> {
  const read = await readTextFile(dir, [META_DIR, IDENTITY_FILE]);
  if ('failed' in read) throw new Error('io: identity.json');
  const previous = 'text' in read ? JSON.parse(read.text) as VaultIdentity : null;
  if (previous && (!previous.vaultId || previous.formatVersion > VAULT_FORMAT_VERSION)) throw new Error('format: identity.json');
  if (previous?.formatVersion === VAULT_FORMAT_VERSION) return previous;
  const identity: VaultIdentity = previous
    ? { ...previous, formatVersion: VAULT_FORMAT_VERSION }
    : { vaultId: crypto.randomUUID(), formatVersion: VAULT_FORMAT_VERSION, createdAt: Date.now() };
  await writeTextFile(dir, [META_DIR, IDENTITY_FILE], JSON.stringify(identity, null, 2));
  await writeTextFile(
    dir,
    [META_DIR, README_FILE],
    [
      '# 学习库',
      '',
      '- 生词本.md、句子.md 与知识点.md 按记录分节；对话/ 下每个会话一份 Markdown。记录的 id、language、expression 与原句由扩展管理。',
      '- 复习选择：saved = 参与复习，known = 暂不复习；旧值 learning 继续参与复习。选择作用于整个词条，移出复习仍保留收藏和原句。',
      '- 词条的“我的笔记”和状态会被扩展读回；改语言/表达等身份请通过扩展入口。',
      '- 知识点可修改 YAML 中的 title（JSON 字符串）和 body 标记之间的正文；来源、已存引文和 origin 用于独立恢复，请保留。共享知识点的所有浏览器均需支持本库格式。',
      '- 集合内的恢复数据与 .peak-distance 中的身份、路径索引及旧数据均需保留，请勿手改。',
    ].join('\n'),
  );
  return identity;
}

interface VaultIndex {
  [recordId: string]: string; // Chat/material relative paths; collections do not need per-record paths.
}

async function readIndex(dir: DirHandle): Promise<VaultIndex> {
  const raw = await readTextIfAny(dir, [META_DIR, INDEX_FILE]);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as VaultIndex) : {};
  } catch {
    return {};
  }
}

async function writeIndex(dir: DirHandle, index: VaultIndex): Promise<void> {
  await writeTextFile(dir, [META_DIR, INDEX_FILE], JSON.stringify(index, null, 2));
}

async function readDeletedChats(dir: DirHandle): Promise<{ ids: string[]; source: string | null }> {
  const read = await readTextFile(dir, [META_DIR, DELETED_CHATS_FILE]);
  if ('missing' in read) return { ids: [], source: null };
  if ('failed' in read) throw new Error('io: deleted-chats.json');
  const ids: unknown = JSON.parse(read.text);
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('format: deleted-chats.json');
  return { ids, source: read.text };
}

function unchangedMaterial(text: string, chatId: string, base: MaterialSnapshotRecord, file: MaterialSnapshotRecord): boolean {
  const normalize = (markdown: string) => markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // The shared base sorts object keys. Keep the file's source key order when comparing its Markdown.
  const expected = normalize(serializeMaterialSnapshot(chatId, { ...base, source: file.source }));
  const actual = normalize(text);
  return actual === expected && vaultRecordJson(base.source) === vaultRecordJson(file.source);
}

export async function deleteChatFromVault(dir: DirHandle, chatId: string, base: VaultChatRecord | null): Promise<{ conflict: { path: string; text: string }[] } | null> {
  const index = await readIndex(dir);
  const files: { path: string; text: string }[] = [];
  const expected = base ? parseChatDocument(serializeChatRecord(base)) : null;
  const materials = new Map(base?.snapshots.map(snapshot => [snapshot.version, snapshot]));
  const indexedPaths = new Set(Object.entries(index)
    .filter(([id]) => id === chatId || id.startsWith(`${chatId}::v`)).map(([, path]) => path));
  let changed = false;
  let foundChat = false;
  for (const path of await listFilesRecursive(dir)) {
    if (!path.endsWith('.md') || !/^(对话|材料)\//.test(path)) continue;
    const read = await readTextFile(dir, path.split('/'));
    if ('failed' in read) throw new Error(`io: ${path}`);
    if (!('text' in read)) continue;
    const parsed = path.startsWith('对话/') ? parseChatDocument(read.text) : parseMaterialDocument(read.text);
    if ('error' in parsed || ('chatId' in parsed ? parsed.chatId : parsed.id) !== chatId) {
      if (!indexedPaths.has(path)) continue;
      changed = true;
    } else if ('chatId' in parsed) {
      const snapshot = materials.get(parsed.version);
      if (!snapshot || !unchangedMaterial(read.text, chatId, snapshot, parsed.snapshot)) changed = true;
    } else {
      if (foundChat || vaultRecordJson(parsed) !== vaultRecordJson(expected)) changed = true;
      foundChat = true;
    }
    files.push({ path, text: read.text });
  }
  if (changed) return { conflict: files };
  const deleted = await readDeletedChats(dir);
  if (!deleted.ids.includes(chatId)) await writeTextFile(dir, [META_DIR, DELETED_CHATS_FILE], JSON.stringify([...deleted.ids, chatId]), deleted.source);
  const removed: typeof files = [];
  for (const file of files) {
    const { path, text } = file;
    const current = await readTextFile(dir, path.split('/'));
    if ('missing' in current) continue;
    if ('failed' in current) throw new Error(`io: ${path}`);
    if (current.text !== text) {
      for (const previous of removed) {
        const parts = previous.path.split('/');
        if ('missing' in await readTextFile(dir, parts)) await writeTextFile(dir, parts, previous.text, null);
      }
      if (!deleted.ids.includes(chatId)) {
        const latest = await readDeletedChats(dir);
        await writeTextFile(dir, [META_DIR, DELETED_CHATS_FILE], JSON.stringify(latest.ids.filter(id => id !== chatId)), latest.source);
      }
      return { conflict: files.map(file => file.path === path ? { path, text: current.text } : file) };
    }
    const parts = path.split('/');
    let parent = dir;
    for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
    await parent.removeEntry(parts.at(-1)!);
    removed.push(file);
    for (const [id, indexed] of Object.entries(index)) if (indexed === path) delete index[id];
  }
  for (const id of Object.keys(index)) if (id === chatId || id.startsWith(`${chatId}::v`)) delete index[id];
  await writeIndex(dir, index);
  return null;
}

// ---- 文件名（可读标题 + 短 ID；去重不依赖文件名） -----------------------------------

const WIN_FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/g;

export function vaultFileName(title: string, recordId: string): string {
  const clean = title.replace(WIN_FORBIDDEN, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  const shortId = recordId.replace(WIN_FORBIDDEN, '-').slice(-12).replace(/^-+/, '');
  const base = clean || '记录';
  return `${base}-${shortId || Date.now().toString(36)}.md`;
}

// ---- Collection records and recovery metadata ----------------------------------

type RecordData = {
  vocab?: Record<string, VaultVocabRecord>;
  sentence?: Record<string, VaultSentenceRecord>;
  deletedKnowledge?: string[];
};

async function readLegacyRecordData(dir: DirHandle): Promise<RecordData> {
  const read = await readTextFile(dir, [META_DIR, RECORDS_FILE]);
  if ('missing' in read) return {};
  if ('failed' in read) throw new Error('io: records.json');
  return JSON.parse(read.text) as RecordData;
}

async function collectionData(dir: DirHandle, collection: CollectionDocument, kind: CollectionKind): Promise<RecordData> {
  const data: RecordData = collection.metadata === undefined
    ? await readLegacyRecordData(dir)
    : JSON.parse(collection.metadata);
  const field = kind === 'knowledge' ? 'deletedKnowledge' : kind;
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    (collection.metadata !== undefined && !Object.hasOwn(data, field))) throw new Error('format: collection metadata');
  if (kind !== 'knowledge') {
    const records = data[kind] ?? {};
    if (typeof records !== 'object' || Array.isArray(records)) throw new Error('format: collection records');
    return { [kind]: records };
  }
  const deletedKnowledge = data.deletedKnowledge ?? [];
  if (!Array.isArray(deletedKnowledge) || !deletedKnowledge.every(id => typeof id === 'string')) throw new Error('format: deleted knowledge');
  return { deletedKnowledge };
}

async function readCollection(dir: DirHandle, kind: CollectionKind): Promise<CollectionDocument & { source: string | null }> {
  const read = await readTextFile(dir, [COLLECTION_FILES[kind]]);
  if ('failed' in read) throw new Error(`io: ${COLLECTION_FILES[kind]}`);
  const collection = 'text' in read ? parseCollection(read.text, kind) : emptyCollection(kind);
  const ids = collection.documents.map(text => documentId(text, kind));
  if (new Set(ids).size !== ids.length) throw new Error(`format: duplicate ID in ${COLLECTION_FILES[kind]}`);
  return { ...collection, source: 'text' in read ? read.text : null };
}

function vocabRecord(text: string, data: RecordData): VaultVocabRecord {
  const parsed = parseVocabDocument(text);
  if ('error' in parsed || !parsed.id || !parsed.expression || !parsed.language || !parsed.status) throw new Error('format: vocab');
  const stored = data.vocab?.[parsed.id];
  if (stored?.note && stored.note !== parsed.note) {
    const recovered = restoreLegacyNote(text, stored.note);
    if (recovered !== text) return vocabRecord(recovered,data);
  }
  const contexts = new Map(stored?.contexts.map(context => [contextIdentity(context), context]) ?? []);
  return {
    id: parsed.id, expression: parsed.expression, language: parsed.language, status: parsed.status,
    note: parsed.note, forms: stored?.forms ?? [], createdAt: stored?.createdAt ?? 0, updatedAt: stored?.updatedAt ?? 0,
    contexts: parsed.managed.contexts.map(context => {
      const original = contexts.get(contextIdentity(context));
      return original ? { ...context, result: original.result ?? context.result, explanation: original.explanation ?? context.explanation } : context;
    }),
  };
}

function sentenceRecord(text: string, data: RecordData): VaultSentenceRecord {
  const parsed = parseSentenceDocument(text);
  if ('error' in parsed || !parsed.id || !parsed.text || !parsed.language) throw new Error('format: sentence');
  let stored = data.sentence?.[parsed.id];
  // Old sentence files omitted the video fields. Their stable ID still contains the source and seek position.
  if (!stored) {
    const [videoId, trackId, startMs] = JSON.parse(parsed.id) as [string, string, number];
    if (typeof videoId !== 'string' || typeof trackId !== 'string' || !Number.isFinite(startMs)) throw new Error('format: sentence source');
    const kind = /[?&]kind=asr(?:&|$)/.test(trackId) ? 'asr' : 'manual';
    stored = { id: parsed.id, language: parsed.language, text: parsed.text,
      video: { videoId, trackId, trackKind: kind, trackLang: parsed.language, startMs }, endMs: startMs, title: '', createdAt: 0 };
  }
  if (!stored.video || !Number.isFinite(stored.endMs)) throw new Error('format: sentence source');
  return { ...stored, id: parsed.id, language: parsed.language, text: parsed.text,
    translation: parsed.translation ?? undefined, translationSource: parsed.translationSource ?? undefined };
}

function documentId(text: string, kind: CollectionKind): string {
  const parsed = kind === 'knowledge' ? parseKnowledge(text) : kind === 'vocab' ? parseVocabDocument(text) : parseSentenceDocument(text);
  if ('error' in parsed || !parsed.id) throw new Error(`format: ${kind}`);
  return parsed.id;
}

/** One read/parse and one visible publication for all pending changes in a collection. */
export async function editCollection(dir: DirHandle, kind: CollectionKind) {
  const collection = await readCollection(dir, kind);
  const documents = new Map(collection.documents.map(text => [documentId(text, kind), text]));
  const data = await collectionData(dir, collection, kind);
  const deletedKnowledge = data.deletedKnowledge ?? [];
  return {
    document(id: string): string | null { return documents.get(id) ?? null; },
    vocab(id: string): VaultVocabRecord | null {
      const text = documents.get(id);
      return text === undefined ? null : vocabRecord(text, data);
    },
    sentence(id: string): VaultSentenceRecord | null {
      const text = documents.get(id);
      return text === undefined ? null : sentenceRecord(text, data);
    },
    knowledge(id: string): KnowledgeRecord | null { const text = documents.get(id); return text === undefined ? null : parseKnowledge(text); },
    deletedKnowledge,
    set(record: VaultVocabRecord | VaultSentenceRecord | KnowledgeRecord): void {
      const previous = documents.get(record.id);
      let next: string | { error: 'format' };
      if (kind === 'knowledge') {
        if (deletedKnowledge.includes(record.id)) throw new Error('conflict: deleted knowledge');
        next = serializeKnowledge(record as KnowledgeRecord);
      } else if (kind === 'vocab') {
        const vocab = record as VaultVocabRecord;
        next = previous === undefined ? serializeVocabRecord(vocab) : applyVocabToDocument(vocab, restoreLegacyNote(previous, data.vocab?.[record.id]?.note));
      } else {
        const sentence = record as VaultSentenceRecord;
        next = previous === undefined ? serializeSentenceRecord(sentence) : applySentenceToDocument(sentence, previous);
      }
      if (typeof next !== 'string') throw new Error(`format: ${record.id}`);
      documents.set(record.id, next);
      if (data.vocab) data.vocab[record.id] = record as VaultVocabRecord;
      if (data.sentence) data.sentence[record.id] = record as VaultSentenceRecord;
    },
    delete(id: string): void {
      documents.delete(id);
      if (data.vocab) delete data.vocab[id];
      if (data.sentence) delete data.sentence[id];
      if (kind === 'knowledge' && !deletedKnowledge.includes(id)) deletedKnowledge.push(id);
    },
    async commit(): Promise<void> {
      // Escape comment delimiters in user content copied into recovery metadata.
      const metadata = JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
      const markdown = serializeCollection({ ...collection, metadata, documents:[...documents.values()] }, kind);
      await writeTextFile(dir, [COLLECTION_FILES[kind]], markdown, collection.source);
    },
  };
}

export async function writeVocabToVault(dir: DirHandle, record: VaultVocabRecord): Promise<void> {
  const edit = await editCollection(dir, 'vocab');
  edit.set(record);
  await edit.commit();
}

type ChatFile = { path: string; text: string };
export function indexChatFiles(files: ChatFile[]) {
  type Parsed = Exclude<ReturnType<typeof parseChatDocument>, {error:'format'}>;
  const byId = new Map<string, (ChatFile & {parsed:Parsed})[]>();
  const broken: VaultFileScan['broken'] = [];
  for (const file of files) {
    const parsed = parseChatDocument(file.text);
    if ('error' in parsed) { broken.push({path:file.path, reason:'chat format'}); continue; }
    const matches = byId.get(parsed.id);
    if (matches) matches.push({...file, parsed});
    else byId.set(parsed.id, [{...file, parsed}]);
  }
  return {byId, broken};
}

async function findChatFile(dir: DirHandle, id: string, defaultPath: string, paths: Set<string>) {
  const files: ChatFile[] = [];
  for (const path of await markdownIn(dir, '对话')) {
    const read = await readTextFile(dir, path.split('/'));
    if ('failed' in read) throw new Error(`io: ${path}`);
    if ('text' in read) files.push({path, text:read.text});
  }
  const {byId, broken} = indexChatFiles(files);
  const matches = byId.get(id) ?? [];
  for (const match of matches) paths.add(match.path);
  if (matches.length > 1) throw new Error('conflict: duplicate chat ID');
  const match = matches[0];
  if (match) return {path:match.path, source:match.text, file:match.parsed};
  if (files.some(f => f.path === defaultPath)) {
    paths.add(defaultPath);
    if (broken.some(f => f.path === defaultPath)) throw new Error(`format: ${defaultPath}`);
    throw new Error('conflict: chat path occupied');
  }
  return { path: defaultPath, source: null, file: null };
}

function chatHistoryJson(file: ReturnType<typeof parseChatDocument> | null): string {
  if (!file || 'error' in file) return vaultRecordJson(file);
  const { notes: _notes, ...history } = file;
  return vaultRecordJson(history);
}

/** Validate the shared base and every immutable material before publishing a chat. */
export async function writeChatToVault(
  dir: DirHandle,
  record: VaultChatRecord,
  base: VaultChatRecord | null,
): Promise<{ conflict: { path: string; text: string }[] } | null> {
  const paths = new Set<string>();
  try {
    if ((await readDeletedChats(dir)).ids.includes(record.id)) throw new Error('conflict: deleted chat');
    const index = await readIndex(dir);
    const defaultPath = `对话/${vaultFileName(record.title, record.id)}`;
    const { path, source, file } = await findChatFile(dir, record.id, defaultPath, paths);
    paths.add(path);
    const markdown = serializeChatRecord(record, file?.notes);
    const current = chatHistoryJson(file);
    // Equal to our proposal means the previous write succeeded but its receipt was lost.
    if (current !== vaultRecordJson(base ? parseChatDocument(serializeChatRecord(base)) : null)
      && current !== chatHistoryJson(parseChatDocument(markdown))) throw new Error('conflict: chat changed');

    const materials: { path: string; text: string; missing: boolean }[] = [];
    const published: VaultIndex = { [record.id]: path };
    for (const snapshot of record.snapshots) {
      const id = materialIdOf(record.id, snapshot.version);
      const materialPath = index[id] ?? `材料/${vaultFileName(snapshot.label, id)}`;
      paths.add(materialPath);
      const existing = await readTextFile(dir, materialPath.split('/'));
      if ('failed' in existing) throw new Error(`io: ${materialPath}`);
      const text = serializeMaterialSnapshot(record.id, snapshot);
      if ('text' in existing) {
        const parsed = parseMaterialDocument(existing.text);
        if ('error' in parsed) throw new Error(`format: ${materialPath}`);
        if (vaultRecordJson(parsed) !== vaultRecordJson(parseMaterialDocument(text))) throw new Error('conflict: material changed');
      }
      materials.push({ path: materialPath, text, missing: 'missing' in existing });
      published[id] = materialPath;
    }
    for (const material of materials) {
      if (material.missing) await writeTextFile(dir, material.path.split('/'), material.text, null);
    }
    if ((await readDeletedChats(dir)).ids.includes(record.id)) throw new Error('conflict: deleted chat');
    await writeTextFile(dir, path.split('/'), markdown, source);
    await writeIndex(dir, { ...await readIndex(dir), ...published });
    return null;
  } catch (error) {
    if (vaultErrorCode(error) !== 'conflict') throw error;
    const conflict: { path: string; text: string }[] = [];
    for (const path of paths) {
      const read = await readTextFile(dir, path.split('/'));
      if ('failed' in read) throw new Error(`io: ${path}`);
      if ('text' in read) conflict.push({ path, text: read.text });
    }
    return { conflict };
  }
}

export { parseChatDocument, parseMaterialDocument };

export async function writePreferenceToVault(
  dir: DirHandle,
  pref: VaultPreferenceRecord,
  source: string | null = null,
): Promise<void> {
  const next = source === null ? serializePreferenceRecord(pref) : applyPreferenceToDocument(pref, source);
  if (next !== source) await writeTextFile(dir, ['偏好.md'], next, source);
}

export async function readPreferenceFromVault(dir: DirHandle): Promise<{ preference: VaultPreferenceRecord; source: string } | null> {
  const read = await readTextFile(dir, ['偏好.md']);
  if ('failed' in read) throw new Error('io: 偏好.md');
  if ('missing' in read) return null;
  const parsed = parsePreferenceDocument(read.text);
  if (!validSetting('defaultComprehensionLang', parsed.defaultComprehensionLang) || !validSetting('comprehensionOverrides', parsed.comprehensionOverrides)) throw new Error('format: 偏好.md');
  return { source: read.text, preference: { defaultComprehensionLang: parsed.defaultComprehensionLang, comprehensionOverrides: parsed.comprehensionOverrides } };
}

// ---- 读取（解析受管文件 → 记录清单；调用方与本地对账） -----------------------------

export interface VaultFileScan {
  knowledge: { path: string; record: KnowledgeRecord }[];
  deletedKnowledge: string[];
  vocab: { path: string; record: VaultVocabRecord; note: string }[];
  sentences: { path: string; record: VaultSentenceRecord }[];
  chats: { path: string; text: string }[];
  materials: { path: string; text: string }[];
  preference: { defaultComprehensionLang: string; comprehensionOverrides: Record<string, string> } | null;
  /** 解析失败但存在的受管文件（定位问题；不阻断其它记录） */
  broken: { path: string; reason: string }[];
  /** 读取失败（权限瞬断 / IO 错误）的文件数：>0 表示本轮扫描不完整，调用方须跳过删除检测 */
  readFailures: number;
  paths: string[];
  deletedChats: string[];
}

export async function scanVault(dir: DirHandle): Promise<VaultFileScan> {
  const scan: VaultFileScan = { knowledge: [], deletedKnowledge: [], vocab: [], sentences: [], chats: [], materials: [], preference: null, broken: [], readFailures: 0, paths: [], deletedChats: (await readDeletedChats(dir)).ids };
  const files = await listFilesRecursive(dir);
  scan.paths = files;
  for (const path of files) {
    if (!path.endsWith('.md')) continue;
    const read = await readTextFile(dir, path.split('/'));
    if ('failed' in read) { scan.readFailures++; continue; }
    if ('missing' in read) continue;
    try {
      if (path === COLLECTION_FILES.vocab || path.startsWith('词汇/')) {
        const collection = path === COLLECTION_FILES.vocab ? parseCollection(read.text, 'vocab') : { documents: [read.text], prefix: '' };
        const data = await collectionData(dir, collection, 'vocab');
        const { documents } = collection;
        for (const text of documents) {
          const record = vocabRecord(text, data);
          scan.vocab.push({ path, record, note: record.note ?? '' });
        }
      } else if (path === COLLECTION_FILES.sentence || path.startsWith('句子/')) {
        const collection = path === COLLECTION_FILES.sentence ? parseCollection(read.text, 'sentence') : { documents: [read.text], prefix: '' };
        const data = await collectionData(dir, collection, 'sentence');
        for (const text of collection.documents) scan.sentences.push({ path, record: sentenceRecord(text, data) });
      } else if (path === COLLECTION_FILES.knowledge) {
        const collection = parseCollection(read.text, 'knowledge');
        const data = await collectionData(dir, collection, 'knowledge');
        scan.deletedKnowledge = data.deletedKnowledge!;
        const ids = new Set<string>();
        for (const text of collection.documents) {
          const record = parseKnowledge(text);
          if (ids.has(record.id)) throw new Error('format: duplicate knowledge');
          ids.add(record.id);
          if (!scan.deletedKnowledge.includes(record.id)) scan.knowledge.push({ path, record });
        }
      } else if (path.startsWith('对话/')) scan.chats.push({ path, text: read.text });
      else if (path.startsWith('材料/')) scan.materials.push({ path, text: read.text });
      else if (path === '偏好.md') scan.preference = parsePreferenceDocument(read.text);
    } catch (error) {
      scan.broken.push({ path, reason: String(error) });
    }
  }
  return scan;
}

/** Consolidate only recognized legacy records, keeping a recoverable copy of every source file. */
export async function migrateVaultCollections(dir: DirHandle): Promise<void> {
  for (const kind of ['vocab', 'sentence'] as const) {
    const paths = await markdownIn(dir, kind === 'vocab' ? '词汇' : '句子');
    if (!paths.length) continue;
    const collection = await readCollection(dir, kind);
    const ids = new Set(collection.documents.map(text => documentId(text, kind)));
    const originals: { path: string; text: string }[] = [];
    for (const path of paths) {
      const read = await readTextFile(dir, path.split('/'));
      if (!('text' in read)) throw new Error(`io: ${path}`);
      const parsed = kind === 'vocab' ? parseVocabDocument(read.text) : parseSentenceDocument(read.text);
      if ('error' in parsed || !parsed.id) continue; // Unrelated or broken notes stay in their original directory.
      if (!ids.has(parsed.id)) { collection.documents.push(read.text); ids.add(parsed.id); }
      else if (collection.documents.find(text => documentId(text, kind) === parsed.id)!.trim() !== read.text.trim()) {
        throw new Error(`conflict: duplicate legacy record ${parsed.id}`);
      }
      originals.push({ path, text: read.text });
    }
    if (!originals.length) continue;
    const markdown = serializeCollection(collection, kind);
    await writeTextFile(dir, [COLLECTION_FILES[kind]], markdown, collection.source);
    const verified = await readTextFile(dir, [COLLECTION_FILES[kind]]);
    if (!('text' in verified) || verified.text !== markdown) throw new Error('io: migration verification');
    for (const original of originals) {
      await writeTextFile(dir, [META_DIR, 'legacy', ...original.path.split('/')], original.text);
      const parts = original.path.split('/');
      let parent = dir;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      const current = await readTextFile(dir, parts);
      if (!('text' in current) || current.text !== original.text) throw new Error(`conflict: legacy file changed ${original.path}`);
      await parent.removeEntry(parts.at(-1)!);
    }
  }
}

// ---- 权限与页面侧选目录 -----------------------------------------------------------

export async function ensurePermission(
  dir: DirHandle,
  mode: 'read' | 'readwrite' = 'readwrite',
): Promise<'granted' | 'prompt' | 'denied'> {
  return dir.queryPermission ? dir.queryPermission({ mode }) : 'granted';
}

/** Only a page click can renew directory access; the worker checks permissions without prompting. */
export async function authorizeVaultInPage(): Promise<PermissionState> {
  const dir = await getVaultHandle() as DirHandle | null;
  if (!dir) throw new Error('not-connected');
  const permission = await ensurePermission(dir);
  if (permission !== 'granted' && window.top !== window) throw new Error('authorization-page');
  return permission === 'granted' || !dir.requestPermission ? permission : dir.requestPermission({ mode: 'readwrite' });
}

/**
 * 页面侧选目录并授权（需用户激活；仅在扩展页面调用）。
 * 句柄直接写入 blc-learning 的 vault store（同源 IDB；background 随后读取）。
 * 返回 false 仅表示用户取消；上下文或平台失败保留真实原因。
 */
export async function pickVaultDirectoryInPage(): Promise<boolean> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (o: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  if (!picker || window.top !== window) throw new Error('authorization-page');
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await picker.call(window, { mode: 'readwrite' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return false;
    throw error;
  }
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('vault', 'readwrite');
      tx.objectStore('vault').put(dir, 'handle');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  return true;
}
