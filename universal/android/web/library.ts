import { DEFAULT_COMPREHENSION_LANG, entryKeyOf, isLanguageTag, normalizeLangTag } from '@/shared/languages';
import { validSetting } from '@/shared/settings';
import {
  generalMeaning,
  reviewExpressionParts,
  isSentenceRange,
  matchSentenceBookmarks,
  sentenceId,
  type LearningResult,
  type VocabIndexItem,
  type VideoRef,
} from '@/shared/vocab';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';
import { buildReviewQueue } from '@/shared/review';
import { fmtClock } from '@/shared/cues';
import {
  VAULT_FORMAT_VERSION,
  type VaultChatRecord,
  type VaultIdentity,
  type VaultPreferenceRecord,
  type VaultSentenceRecord,
  type VaultVocabContext,
  type VaultVocabRecord,
} from '@/shared/vault';
import type { MaterialSnapshotRecord } from '@/shared/chat';
import type { ChatFileRef, ChatSourceRef } from '@/shared/chat';
import { backupFile, backupPath, deletedChatsFile, extrasFile, identityFile, portablePreferences, readManifest,
  type BackupKind, type PortablePreferences, type BackupManifest } from './backup';
export type { BackupKind, PortablePreferences } from './backup';
import type { SelectionSnapshot } from '@/shared/panel';
import type { KnowledgeRecord } from '@/shared/knowledge';
import { knowledgeFromTranslation, selectionSource, translationBody, translationIdentity } from '@/shared/knowledge';
import { isSelectionTranslationService, type SelectionTranslationService } from '@/shared/translationService';
import { answerPoint, archiveTurn, type ArchivedTurn } from './chat-record';
import { selectionSourceMode } from '../../selectionMaterial';
import {
  COLLECTION_FILES,
  emptyCollection,
  parseCollection,
  serializeCollection,
  type CollectionKind,
} from '@/lib/vault/collectionFormat';
import { sentenceRecord, vocabRecord, type RecordData } from '@/lib/vault/collectionRecords';
import {
  applyPreferenceToDocument,
  applySentenceToDocument,
  applyVocabToDocument,
  contextIdentity,
  parsePreferenceDocument,
  restoreLegacyNote,
  serializePreferenceRecord,
  serializeSentenceRecord,
  serializeVocabRecord,
} from '@/lib/vault/format';
import {
  materialIdOf,
  parseChatDocument,
  parseMaterialDocument,
  serializeChatRecord,
  serializeMaterialSnapshot,
} from '@/lib/vault/chatFormat';
import { parseKnowledge, serializeKnowledge } from '@/lib/vault/knowledgeFormat';
import { decodeProse } from '@/lib/vault/prose';
import { icon as glyph } from './icons';
import { uiIcon } from '@/shared/uiControls';
import { controlFeedback } from './control-motion';
import { mountNotebookEditor, type EditEntry, type EntryChange, type EntryField } from './notebook-editor';
import { localMatches } from './local-search';
import './library.css';

export interface LibraryItem {
  id?: string;
  title: string;
  text: string;
  videoId?: string;
  trackId?: string;
  trackKind?: VideoRef['trackKind'];
  trackLang?: string;
  startMs?: number;
  endMs?: number;
  from?: number;
  to?: number;
  /** The current track has exactly one learning sentence at this time with this text. */
  uniqueLegacyCue?: boolean;
  translation?: string;
  translationSource?: string;
  translationService?: SelectionTranslationService;
  word?: string;
  definition?: string;
  result?: LearningResult;
  url?: string;
  lang?: string;
  languageEvidence?: SelectionSnapshot['languageEvidence'];
  detectedLang?: string;
  targetLang?: string;
  conversationId?: string;
  messageId?: string;
}

export type MobileChat = VaultChatRecord & { localDraft?: { question: string; item: LibraryItem } };

interface LibraryContext {
  call(method: string, payload: object): Promise<any>;
  openSource(item: LibraryItem): void;
  ask(item: LibraryItem): void;
  notify(message: string): void;
  openSettings(): void;
  openFirefox?(): void;
}

type WordExtra = { translation?: string; endMs?: number };
type Files = Record<string, string>;
const kinds: CollectionKind[] = ['vocab', 'sentence', 'knowledge'];
const needsEmpty = '恢复需要空学习库，现有记录已保留';

function freshLibrary() {
  return {
    identity: {
      vaultId: crypto.randomUUID(),
      formatVersion: VAULT_FORMAT_VERSION,
      createdAt: Date.now(),
    } as VaultIdentity,
    vocab: new Map<string, VaultVocabRecord>(),
    sentence: new Map<string, VaultSentenceRecord>(),
    knowledge: new Map<string, KnowledgeRecord>(),
    chats: new Map<string, MobileChat>(),
    wordExtras: new Map<string, WordExtra>(),
    documents: { vocab: new Map<string, string>(), sentence: new Map<string, string>() },
    prefixes: new Map<CollectionKind, string>(),
    chatNotes: new Map<string, string>(),
    paths: new Map<string, string>(),
    deletedKnowledge: new Set<string>(),
    deletedChats: new Set<string>(),
    auxiliary: new Map<string, string>(),
    preferenceSource: '',
    pendingPreferences: null as PortablePreferences | null,
    preference: {
      defaultComprehensionLang: DEFAULT_COMPREHENSION_LANG,
      comprehensionOverrides: {},
    } as VaultPreferenceRecord,
  };
}
type Library = ReturnType<typeof freshLibrary>;
const occupied = (lib: Library) =>
  Boolean(lib.vocab.size || lib.sentence.size || lib.knowledge.size || lib.chats.size);
function wordExtraKey(id: string, c: VaultVocabContext) {
  return JSON.stringify([id, contextIdentity(c)]);
}
function validatedPreference(pref: VaultPreferenceRecord): VaultPreferenceRecord {
  if (
    !validSetting('defaultComprehensionLang', pref.defaultComprehensionLang) ||
    !validSetting('comprehensionOverrides', pref.comprehensionOverrides)
  )
    throw Error('无法读取偏好.md 中的理解语言');
  return {
    defaultComprehensionLang: pref.defaultComprehensionLang,
    comprehensionOverrides: { ...pref.comprehensionOverrides },
  };
}
function putUnique<T>(target: Map<string, T>, id: string, value: T) {
  if (target.has(id)) throw Error('记录标识重复 · ' + id);
  target.set(id, value);
}
function deletedIds(ids: unknown): Set<string> {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) throw Error('删除记录格式错误');
  return new Set(ids);
}

/** Parse and verify the entire chosen folder before starting the single IDB restore transaction. */
export function readLibraryFiles(files: Files): Library {
  const lib = freshLibrary();
  if (!Object.hasOwn(files, identityFile)) throw Error('请选择包含 .peak-distance 的学习库文件夹');
  const identity = JSON.parse(files[identityFile]!);
  if (
    typeof identity?.vaultId !== 'string' ||
    !identity.vaultId ||
    !Number.isInteger(identity.formatVersion) ||
    identity.formatVersion < 1 ||
    identity.formatVersion > VAULT_FORMAT_VERSION
  )
    throw Error('不支持这个学习库版本');
  lib.identity = { vaultId: identity.vaultId, createdAt: identity.createdAt, formatVersion: VAULT_FORMAT_VERSION };
  for (const [path, text] of Object.entries(files)) {
    if (
      path.startsWith('.peak-distance/') &&
      ![
        identityFile,
        backupFile,
        extrasFile,
        '.peak-distance/index.json',
        '.peak-distance/deleted-chats.json',
        '.peak-distance/mobile-demo.json',
      ].includes(path)
    )
      lib.auxiliary.set(path, text);
  }
  const legacy: RecordData = JSON.parse(files['.peak-distance/records.json'] ?? '{}');
  let indexedPaths = new Set<string>();
  try {
    const index: Record<string, string> = JSON.parse(files['.peak-distance/index.json'] ?? '{}');
    if (index && typeof index === 'object') indexedPaths = new Set(Object.values(index));
  } catch {
    /* Desktop treats the path index as a rebuildable cache. Record IDs below are authoritative. */
  }
  function keepOrdinaryNote(path: string, text: string) {
    // An Obsidian note without a record ID can live beside managed chats or materials.
    // A broken managed document must still stop the restore, including indexed files with lost headers.
    const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const metadata = normalized.match(/^---\n([\s\S]*?)(?:\n---\n|$)/)?.[1] ?? '';
    if (
      indexedPaths.has(path) ||
      /^(?:id|chat|sourceType|activeSnapshotVersion|version):/m.test(metadata) ||
      /^(?:## 消息 \d+ · |<!-- peak-distance:chat-notes -->|## p\d+（)/m.test(normalized)
    )
      return false;
    lib.auxiliary.set(path, text);
    return true;
  }
  lib.deletedChats = deletedIds(JSON.parse(files['.peak-distance/deleted-chats.json'] ?? '[]'));
  if (files[extrasFile]) {
    const extras = JSON.parse(files[extrasFile]);
    for (const [key, extra] of Object.entries(extras) as [string, WordExtra][]) {
      if (
        !extra ||
        (extra.endMs !== undefined && !Number.isFinite(extra.endMs)) ||
        (extra.translation !== undefined && typeof extra.translation !== 'string')
      )
        throw Error('词语来源格式错误');
      lib.wordExtras.set(key, extra);
    }
  }
  function restoreDoc(kind: CollectionKind, document: string, data: RecordData) {
    if (kind === 'vocab') {
      const r = vocabRecord(document, data);
      putUnique(lib.vocab, r.id, r);
      lib.documents.vocab.set(r.id, restoreLegacyNote(document, data.vocab?.[r.id]?.note));
    } else if (kind === 'sentence') {
      const r = sentenceRecord(document, data);
      putUnique(lib.sentence, r.id, r);
      lib.documents.sentence.set(r.id, document);
    } else {
      const r = parseKnowledge(document);
      if (!lib.deletedKnowledge.has(r.id)) putUnique(lib.knowledge, r.id, r);
    }
  }
  for (const kind of kinds) {
    const filename = COLLECTION_FILES[kind];
    if (!Object.hasOwn(files, filename)) continue; // Desktop creates each collection on first write.
    try {
      const c = parseCollection(files[filename]!, kind);
      const data: RecordData = c.metadata === undefined ? legacy : JSON.parse(c.metadata);
      const key = kind === 'knowledge' ? 'deletedKnowledge' : kind;
      if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        (c.metadata !== undefined && !Object.hasOwn(data, key))
      )
        throw Error('集合恢复信息缺失');
      if (kind === 'knowledge') lib.deletedKnowledge = deletedIds(data.deletedKnowledge ?? []);
      else if (
        data[kind] !== undefined &&
        (!data[kind] || typeof data[kind] !== 'object' || Array.isArray(data[kind]))
      )
        throw Error('集合恢复信息格式错误');
      lib.prefixes.set(kind, c.prefix);
      for (const doc of c.documents) restoreDoc(kind, doc, data);
    } catch (error) {
      throw Error(filename + ' · ' + (error as Error).message);
    }
  }
  const materials = new Map<string, MaterialSnapshotRecord[]>();
  for (const [path, text] of Object.entries(files)) {
    if (!path.endsWith('.md')) continue;
    if (/^(词汇|句子)\//.test(path)) {
      if (!/^---\n[\s\S]*?^id:/m.test(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))) {
        lib.auxiliary.set(path, text);
        continue;
      }
      const kind = path.startsWith('词汇/') ? 'vocab' : 'sentence';
      // A desktop migration interrupted after creating the collection can leave an identical loose record.
      const r = kind === 'vocab' ? vocabRecord(text, legacy) : sentenceRecord(text, legacy);
      const existing = lib.documents[kind].get(r.id);
      if (existing === undefined) restoreDoc(kind, text, legacy);
      else if (existing.trim() !== text.trim()) throw Error('记录标识重复 · ' + path);
      lib.auxiliary.set('.peak-distance/legacy/' + path, text);
    } else if (path.startsWith('材料/')) {
      const p = parseMaterialDocument(text);
      if ('error' in p) {
        if (keepOrdinaryNote(path, text)) continue;
        throw Error('无法读取材料 · ' + path);
      }
      if (lib.deletedChats.has(p.chatId)) continue;
      putUnique(lib.paths, materialIdOf(p.chatId, p.version), path);
      const items = materials.get(p.chatId) ?? [];
      items.push(p.snapshot);
      materials.set(p.chatId, items);
    }
  }
  for (const [path, text] of Object.entries(files)) {
    if (!path.startsWith('对话/') || !path.endsWith('.md')) continue;
    const c = parseChatDocument(text);
    if ('error' in c) {
      if (keepOrdinaryNote(path, text)) continue;
      throw Error('无法读取对话 · ' + path);
    }
    if (lib.deletedChats.has(c.id)) continue;
    const source =
      c.source !== undefined
        ? c.source
        : c.sourceType
          ? {
              sourceType: c.sourceType,
              sourceKey: '',
              title: c.title,
              url: c.sourceUrl,
              ...(c.sourceVideo ? { video: c.sourceVideo } : {}),
            }
          : null;
    const snapshots = (materials.get(c.id) ?? [])
      .sort((a, b) => a.version - b.version)
      .map((s) => ({ ...s, source: s.source.url ? s.source : (source ?? s.source) }));
    const active =
      c.activeSnapshotVersion === undefined
        ? (snapshots.at(-1)?.version ?? null)
        : c.activeSnapshotVersion;
    if (active && !snapshots.some((s) => s.version === active))
      throw Error('对话缺少当前材料 · ' + path);
    for (const message of c.messages) {
      if (message.snapshotVersion === undefined) continue;
      const snapshot = snapshots.find((s) => s.version === message.snapshotVersion);
      if (!snapshot || message.quote?.blockIds.some((id) => !snapshot.blocks.some((b) => b.id === id)))
        throw Error('对话缺少引用材料 · ' + path);
    }
    putUnique(lib.chats, c.id, {
      id: c.id,
      title: c.title,
      source,
      sourceKey: source?.sourceKey ?? null,
      activeSnapshotVersion: active,
      snapshots,
      messages: c.messages,
      updatedAt: c.updatedAt,
    });
    putUnique(lib.paths, c.id, path);
    if (c.notes !== undefined) lib.chatNotes.set(c.id, c.notes);
    materials.delete(c.id);
  }
  if (materials.size) throw Error('材料缺少对应对话 · ' + [...materials.keys()][0]);
  lib.preferenceSource = files['偏好.md'] ?? '';
  lib.preference = validatedPreference(parsePreferenceDocument(lib.preferenceSource));
  return lib;
}

export function writeLibraryFiles(lib: Library): Files {
  const files = new Map(lib.auxiliary);
  const index = new Map<string, string>();
  const paths = new Set([...lib.paths.values(), ...files.keys()].map((path) => path.toLowerCase()));
  function pathFor(id: string, dir: string, title: string) {
    let path = lib.paths.get(id);
    if (!path) {
      const clean = (s: string) =>
        s
          .replace(/[\\/:*?"<>|\u0000-\u001f#[\]]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const stem =
        dir + '/' + (clean(title).slice(0, 40) || '记录') + '-' + (clean(id).slice(-12) || '记录');
      path = stem + '.md';
      for (let n = 2; paths.has(path.toLowerCase()); n++) path = stem + '-' + n + '.md';
    }
    paths.add(path.toLowerCase());
    index.set(id, path);
    return path;
  }
  for (const kind of kinds) {
    const c = emptyCollection(kind);
    c.prefix = lib.prefixes.get(kind) ?? c.prefix;
    const documents: string[] = [];
    if (kind === 'knowledge') {
      for (const r of lib.knowledge.values()) documents.push(serializeKnowledge(r));
    } else if (kind === 'vocab') {
      for (const r of lib.vocab.values()) {
        const source = lib.documents.vocab.get(r.id);
        const doc = source ? applyVocabToDocument(r, source) : serializeVocabRecord(r);
        if (typeof doc !== 'string') throw Error('无法保留词条笔记 · ' + r.expression);
        documents.push(doc);
      }
    } else {
      for (const r of lib.sentence.values()) {
        const source = lib.documents.sentence.get(r.id);
        const doc = source ? applySentenceToDocument(r, source) : serializeSentenceRecord(r);
        if (typeof doc !== 'string') throw Error('无法保留原句笔记 · ' + r.text);
        documents.push(doc);
      }
    }
    const metadata =
      kind === 'knowledge'
        ? { deletedKnowledge: [...lib.deletedKnowledge] }
        : { [kind]: Object.fromEntries(lib[kind]) };
    c.metadata = JSON.stringify(metadata).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');
    files.set(COLLECTION_FILES[kind], serializeCollection({ ...c, documents }, kind));
  }
  for (const chat of lib.chats.values()) {
    if (chat.localDraft && !chat.messages.length) continue;
    const path = pathFor(chat.id, '对话', chat.title);
    const links = chat.snapshots.map((s) => {
      const materialPath = pathFor(materialIdOf(chat.id, s.version), '材料', s.label);
      files.set(materialPath, serializeMaterialSnapshot(chat.id, s));
      const relative =
        '../'.repeat(path.split('/').length - 1) +
        materialPath
          .split('/')
          .map((name) => encodeURIComponent(name).replaceAll('(', '%28').replaceAll(')', '%29'))
          .join('/');
      return '[材料 v' + s.version + '](' + relative + ')';
    });
    const markdown = serializeChatRecord(chat, lib.chatNotes.get(chat.id));
    files.set(
      path,
      links.length
        ? markdown.replace(/\n材料版本：[^\n]*\n/, (line) => line + '\n' + links.join(' · ') + '\n')
        : markdown,
    );
  }
  files.set(
    '偏好.md',
    lib.preferenceSource
      ? applyPreferenceToDocument(lib.preference, lib.preferenceSource)
      : serializePreferenceRecord(lib.preference),
  );
  files.set(identityFile, JSON.stringify(lib.identity));
  files.set('.peak-distance/index.json', JSON.stringify(Object.fromEntries(index)));
  files.set('.peak-distance/deleted-chats.json', JSON.stringify([...lib.deletedChats]));
  if (lib.wordExtras.size) files.set(extrasFile, JSON.stringify(Object.fromEntries(lib.wordExtras)));
  return Object.fromEntries(files);
}

function videoOf(item: LibraryItem): VideoRef {
  if (
    !item.videoId ||
    !item.trackId ||
    !item.trackLang ||
    !item.trackKind ||
    !Number.isFinite(item.startMs)
  )
    throw Error('字幕来源缺少轨道或时间');
  return {
    videoId: item.videoId,
    trackId: item.trackId,
    trackLang: item.trackLang,
    trackKind: item.trackKind,
    startMs: item.startMs!,
  };
}

function referencedFiles(chats: Map<string, MobileChat>) {
  const files = new Map<string, ChatFileRef>();
  for (const chat of chats.values()) for (const message of chat.messages)
    for (const file of message.files ?? []) files.set(file.id, file);
  return files;
}

function categoryFiles(lib: Library, kind: BackupKind, prefs?: PortablePreferences): Files {
  const projected = freshLibrary();
  copyCategory(projected, lib, kind);
  projected.identity = lib.identity;
  const files = Object.fromEntries(Object.entries(writeLibraryFiles(projected)).filter(([path]) =>
    backupPath(path, kind) && path !== '.peak-distance/records.json'));
  files[identityFile] = JSON.stringify({...projected.identity, mobileBackup:kind});
  const manifest: BackupManifest = {version:2, kind, files:Object.keys(files)};
  if (kind === 'usage') Object.assign(manifest, {
    preferences:portablePreferences(prefs), chats:[...lib.chats.values()].filter(c => !c.localDraft || c.messages.length).map(c => c.id),
    assets:[...referencedFiles(lib.chats).values()],
  });
  files[backupFile] = JSON.stringify(manifest);
  return files;
}

function copyCategory(to: Library, from: Library, kind: BackupKind) {
  if (kind === 'learning') Object.assign(to, {
    vocab:from.vocab, sentence:from.sentence, knowledge:from.knowledge, wordExtras:from.wordExtras,
    documents:from.documents, prefixes:from.prefixes, deletedKnowledge:from.deletedKnowledge, identity:from.identity,
  });
  else Object.assign(to, {
    chats:from.chats, chatNotes:from.chatNotes, paths:from.paths, deletedChats:from.deletedChats,
    preference:from.preference, preferenceSource:from.preferenceSource,
  });
  for (const path of to.auxiliary.keys()) if (backupPath(path, kind)) to.auxiliary.delete(path);
  for (const [path, text] of from.auxiliary) if (backupPath(path, kind)) to.auxiliary.set(path, text);
}

function restoredCategory(files: Files, kind: BackupKind) {
  const marker = JSON.parse(files[identityFile] ?? '{}')?.mobileBackup;
  if (marker !== undefined && !Object.hasOwn(files, backupFile)) throw Error('备份缺少分类清单');
  const manifest = Object.hasOwn(files, backupFile) ? readManifest(files[backupFile]!, kind) : null;
  if (manifest && marker !== manifest.kind) throw Error('备份分类清单与目录身份不一致');
  // 0.13 and desktop folders have no manifest. Parse only the selected category.
  const subset = Object.fromEntries(Object.entries(files).filter(([path]) => backupPath(path, kind)));
  if (manifest) {
    const required = kind === 'learning' ? Object.values(COLLECTION_FILES) : [deletedChatsFile, '偏好.md'];
    if (manifest.version === 2) {
      const missing = manifest.files!.find(path => !Object.hasOwn(subset, path));
      if (missing) throw Error('备份缺少文件 · ' + missing);
    }
    if (required.some(path => !Object.hasOwn(subset, path))) throw Error('备份缺少所需文档');
  }
  const lib = readLibraryFiles(subset);
  if (!manifest && referencedFiles(lib.chats).size) throw Error('含附件的使用数据需要完整备份清单');
  if (manifest?.kind === 'usage') {
    const refs = referencedFiles(lib.chats);
    if (manifest.chats!.length !== lib.chats.size || manifest.chats!.some(id => !lib.chats.has(id)))
      throw Error('备份缺少对话');
    if (refs.size !== manifest.assets!.length || manifest.assets!.some(f => refs.get(f.id)?.size !== f.size))
      throw Error('备份的附件与对话引用不一致');
    for (const chat of lib.chats.values()) for (const m of chat.messages) for (const s of m.sources ?? [])
      if (s.kind === 'file' && !refs.has(s.id)) throw Error('备份缺少回答所引用的文件 · ' + s.title);
  }
  lib.pendingPreferences = portablePreferences(manifest?.preferences);
  return lib;
}
function sourceUrl(v: Pick<VideoRef, 'videoId' | 'startMs'>) {
  return (
    'https://www.youtube.com/watch?v=' +
    encodeURIComponent(v.videoId) +
    '&t=' +
    Math.floor(v.startMs / 1000) +
    's'
  );
}
function selection(item: LibraryItem) {
  if (!item.text.trim()) throw Error('请选择原文');
  const video = item.videoId ? videoOf(item) : undefined;
  const snapshot = {
    text: item.text, title: item.title, url: video ? sourceUrl(video) : item.url || '',
    ...(video && { position: { ...video, endMs: item.endMs ?? video.startMs } }),
  };
  if (!selectionSource(snapshot)) throw Error('缺少有效的文章、帖子或视频来源');
  return snapshot;
}
function wordContext(item: LibraryItem): VaultVocabContext {
  const snapshot = selection(item);
  return {
    sentence: item.text,
    title: item.title,
    url: snapshot.url,
    sourceType: snapshot.position ? 'video' : 'web',
    video: snapshot.position ? videoOf(item) : null,
    createdAt: Date.now(),
    definition: item.definition ?? generalMeaning(item.result),
    ...(item.result ? { result: item.result } : {}),
  };
}
function wordItem(lib: Library, word: VaultVocabRecord, c: VaultVocabContext): LibraryItem {
  const sentence = c.video && lib.sentence.get(sentenceId(c.video, c.sentence));
  const extra = lib.wordExtras.get(wordExtraKey(word.id, c));
  return {
    ...c.video,
    trackLang: c.video?.trackLang ?? word.language,
    title: c.title,
    text: c.sentence,
    url: c.url,
    word: word.expression,
    definition: c.definition ?? generalMeaning(c.result) ?? undefined,
    result: c.result,
    translation: extra?.translation ?? sentence?.translation,
    endMs: extra?.endMs ?? sentence?.endMs,
  };
}
function sentenceItem(r: VaultSentenceRecord): LibraryItem {
  let range: { from: number; to: number } | undefined;
  if (r.id.startsWith('[')) {
    try {
      const coords = JSON.parse(r.id)?.[4];
      const candidate = { from: coords?.[0], to: coords?.[1] };
      if (isSentenceRange(candidate)) range = candidate;
    } catch {
      /* Desktop also supports older user-assigned record IDs. */
    }
  }
  return {
    ...r.video,
    ...range,
    id: r.id,
    text: r.text,
    translation: r.translation,
    translationSource: r.translationSource,
    endMs: r.endMs,
    title: r.title,
    url: sourceUrl(r.video),
  };
}
function sentenceKey(item: LibraryItem, records: Map<string, VaultSentenceRecord>) {
  const video = videoOf(item);
  const range = isSentenceRange(item) ? item : undefined;
  const exact = sentenceId(video, item.text, range);
  if (records.has(exact)) return exact;
  const named = !range && item.id ? records.get(item.id) : undefined;
  if (named && sentenceId(named.video, named.text) === exact) return named.id;
  if (!range || item.uniqueLegacyCue !== true) return exact;
  const cue = { from: range.from, to: range.to, start: video.startMs, text: item.text };
  let legacy: string | undefined;
  for (const record of records.values()) {
    if (video.videoId !== record.video.videoId || video.startMs !== record.video.startMs) continue;
    if (!matchSentenceBookmarks(video, [cue], [record])[0]!.saved) continue;
    if (legacy !== undefined) return exact;
    legacy = record.id;
  }
  return legacy ?? exact;
}
export function firefoxSourceUrl(item: LibraryItem) {
  if (item.videoId) return sourceUrl({ videoId: item.videoId, startMs: item.startMs ?? 0 });
  const url = new URL(item.url || '');
  if (!['https:', 'http:'].includes(url.protocol)) throw Error('无法打开此来源');
  if (item.text.trim() && !url.hash.includes(':~:text=')) {
    const term = encodeURIComponent(item.text.trim()).replaceAll('-', '%2D');
    url.hash += ':~:text=' + term;
  }
  return url.href;
}
function pointItem(point: KnowledgeRecord): LibraryItem {
  const pos = point.origin.type === 'translation' ? point.origin.position : undefined;
  const timed = point.quotes.filter((q) => q.startMs !== undefined);
  const first = timed[0],
    last = timed.at(-1);
  return {
    ...point.source.video,
    ...pos,
    title: point.source.title,
    url: point.source.url,
    startMs: pos?.startMs ?? first?.startMs,
    endMs: pos?.endMs ?? last?.endMs,
    text:
      point.origin.type === 'translation'
        ? point.origin.text
        : (point.quotes.find(q => q.id === 'p2') ?? point.quotes[0])?.text ?? '',
  };
}
function noteText(markdown?: string) {
  return markdown ? decodeProse(markdown.replace(/^## 我的笔记[ \t]*\n?/, '').trim()) : '';
}
function sentenceNote(markdown?: string) {
  return noteText(markdown?.match(/(?:^|\n)(## 我的笔记[ \t]*\n[\s\S]*?)(?=\n## |\s*$)/)?.[1]);
}

function editableEntry(lib: Library, kind: CollectionKind, id: string, contextKey?: string): EditEntry | undefined {
  if (kind === 'vocab') {
    const word = lib.vocab.get(id);
    if (!word) return;
    const contexts = [...word.contexts].sort((a,b) => b.createdAt - a.createdAt);
    const source = contextKey ? contexts.find(c => contextIdentity(c) === contextKey)
      : contexts.find(c => c.definition || c.result) ?? contexts[0];
    const values: EditEntry['values'] = { note:word.note ?? '' };
    if (source) values.definition = source.definition ?? generalMeaning(source.result) ?? '';
    return { id, caption:word.expression, contextKey:source && contextIdentity(source), values };
  }
  if (kind === 'sentence') {
    const s = lib.sentence.get(id);
    if (s) return {id, caption:s.text, values:{translation:s.translation ?? '', note:sentenceNote(lib.documents.sentence.get(id))}};
    return;
  }
  const point = lib.knowledge.get(id);
  if (point) return {id, caption:point.title, values:{title:point.title, body:point.body}};
}

function applyEntryChanges(lib: Library, kind: CollectionKind, changes: EntryChange[]) {
  for (const {entry,key,value} of changes) {
    const live = editableEntry(lib,kind,entry.id,entry.contextKey);
    if (!live || (live.values[key] !== entry.values[key] && live.values[key] !== value))
      throw Error('「' + entry.caption + '」已变更。请重新打开后编辑。');
    if (kind === 'vocab') {
      const word = lib.vocab.get(entry.id)!;
      if (key === 'note') word.note = value;
      else word.contexts.find(c => contextIdentity(c) === entry.contextKey)!.definition = value;
      word.updatedAt = Date.now();
    } else if (kind === 'sentence') {
      const sentence = lib.sentence.get(entry.id)!;
      if (key === 'translation') {
        sentence.translation = value || undefined;
        sentence.translationSource = value ? '手动编辑' : undefined;
      } else {
        const old = lib.documents.sentence.get(entry.id) ?? serializeSentenceRecord(sentence);
        const doc = applySentenceToDocument(sentence,old,value);
        if (typeof doc !== 'string') throw Error('无法保留原句笔记');
        lib.documents.sentence.set(entry.id,doc);
      }
    } else {
      const point = lib.knowledge.get(entry.id)!;
      if (key === 'title') point.title = value;
      else {
        point.body = value;
        if (point.origin.type === 'translation') point.origin.bodyEdited = true;
      }
      point.updatedAt = Date.now();
    }
  }
}

/** Store chat rows separately: streaming a single response never rewrites the vocabulary or other conversations. */
function privateLibrary(changed: (kind: 'book' | 'chat' | 'all', archivedChatId?: string) => void) {
  let state = freshLibrary();
  const database = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('peak-distance-mobile-library', 2);
    open.onupgradeneeded = (event) => {
      if (event.oldVersion < 1) {
        open.result.createObjectStore('books');
        open.result.createObjectStore('chats', { keyPath: 'id' });
      }
      open.result.createObjectStore('firefoxReceipts');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const ready = database.then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['books', 'chats'], 'readwrite');
        const books = tx.objectStore('books'),
          read = books.get('current');
        const chats = tx.objectStore('chats').getAll();
        read.onsuccess = () => {
          if (!read.result) books.put(state, 'current');
        };
        tx.oncomplete = () => {
          state = read.result ?? state;
          state.chats = new Map(chats.result.map((c: VaultChatRecord) => [c.id, c]));
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      }),
  );
  async function editBooks(change: (lib: Library, chat?: MobileChat) => void, commandId?: string, chatId?: string) {
    await ready;
    const db = await database;
    return new Promise<void>((resolve, reject) => {
      const stores = ['books'];
      if (commandId) stores.push('firefoxReceipts');
      if (chatId) stores.push('chats');
      const tx = db.transaction(stores, 'readwrite'),
        store = tx.objectStore('books'),
        chat = chatId ? tx.objectStore('chats').get(chatId) : undefined,
        receipt = commandId ? tx.objectStore('firefoxReceipts').get(commandId) : undefined,
        read = store.get('current');
      let updated: Library;
      read.onsuccess = () => {
        try {
          updated = read.result;
          if (receipt?.result) return;
          change(updated, chat?.result);
          store.put(updated, 'current');
          if (commandId) tx.objectStore('firefoxReceipts').add({}, commandId);
        } catch (e) {
          tx.abort();
          reject(e);
        }
      };
      tx.oncomplete = () => {
        updated.chats = state.chats;
        state = updated;
        changed('book');
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  async function editChat(id: string, update: (previous?: MobileChat) => MobileChat | null | undefined, commandId?: string) {
    await ready;
    const db = await database;
    return new Promise<void>((resolve, reject) => {
      const stores = ['books', 'chats'];
      if (commandId) stores.push('firefoxReceipts');
      const tx = db.transaction(stores, 'readwrite');
      const chats = tx.objectStore('chats');
      const books = tx.objectStore('books'), read = books.get('current');
      const receipts = commandId ? tx.objectStore('firefoxReceipts') : undefined;
      const receipt = commandId && receipts ? receipts.get(commandId) : undefined;
      const previous = chats.get(id);
      let record: MobileChat | null | undefined;
      previous.onsuccess = () => {
        try {
          const lib: Library = read.result;
          if (receipt?.result) return;
          if (!lib.deletedChats.has(id)) {
            record = update(previous.result);
            if (record) chats.put(record);
            else if (record === null) {
              chats.delete(id);
              lib.deletedChats.add(id);
              lib.chatNotes.delete(id);
              for (const key of lib.paths.keys())
                if (key === id || key.startsWith(id + '::v')) lib.paths.delete(key);
              books.put(lib, 'current');
            }
          }
          if (commandId) receipts!.add({}, commandId);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => {
        if (record) state.chats.set(id, record);
        else if (record === null) {
          state.chats.delete(id);
          state.chatNotes.delete(id);
          state.deletedChats.add(id);
          for (const key of state.paths.keys())
            if (key === id || key.startsWith(id + '::v')) state.paths.delete(key);
        }
        if (record !== undefined) changed('chat', commandId ? id : undefined);
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  async function finishAnswer(record: VaultChatRecord, messageId: string) {
    const db = await database;
    const answer = record.messages.find(m => m.id === messageId)!;
    return new Promise<MobileChat | undefined>((resolve, reject) => {
      const tx = db.transaction('chats', 'readwrite');
      const store = tx.objectStore('chats'), read = store.get(record.id);
      let saved: MobileChat | undefined;
      read.onsuccess = () => {
        const chat: MobileChat | undefined = read.result;
        const index = chat?.messages.findIndex(m => m.id === messageId && m.requestId === answer.requestId) ?? -1;
        if (!chat || index < 0) return;
        chat.messages[index] = answer;
        chat.updatedAt = Date.now();
        store.put(chat);
        saved = chat;
      };
      tx.oncomplete = () => {
        if (saved) {
          state.chats.set(saved.id, saved);
          changed('chat');
        }
        resolve(saved);
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  async function restore(next: Library, kind?: BackupKind) {
    await ready;
    const db = await database;
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['books', 'chats'], 'readwrite');
      const books = tx.objectStore('books'),
        chats = tx.objectStore('chats');
      const read = books.get('current'), existing = chats.getAll();
      let merged: Library;
      existing.onsuccess = () => {
        const previous: Library = read.result;
        const used = kind === 'usage' ? existing.result.length : occupied(previous) || (!kind && existing.result.length);
        if (used) {
          tx.abort();
          reject(Error(kind ? '请先选择空的' + (kind === 'usage' ? '使用' : '学习') + '数据分类，现有记录已保留' : needsEmpty));
          return;
        }
        merged = kind ? previous : next;
        if (kind) {
          previous.chats = new Map(existing.result.map((c: MobileChat) => [c.id, c]));
          copyCategory(merged, next, kind);
          if (kind === 'usage' || !merged.pendingPreferences) merged.pendingPreferences = next.pendingPreferences;
        }
        books.put({ ...merged, chats: new Map() }, 'current');
        if (kind !== 'learning') for (const chat of next.chats.values()) chats.put(chat);
      };
      tx.oncomplete = () => {
        state = merged;
        changed('all');
        resolve();
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  return { ready, current: () => state, editBooks, editChat, finishAnswer, restore };
}

export function mountLibrary(host: HTMLElement, context: LibraryContext) {
  const db = privateLibrary((kind, archivedChatId) => {
    if (kind !== 'chat' && shown) draw();
    host.dispatchEvent(new CustomEvent('librarychange', { bubbles: true, detail: { kind, archivedChatId } }));
  });
  const current = db.current;
  let shown = false;
  const hasWord = (item: LibraryItem) =>
    Boolean(item.word && current().vocab.has(entryKeyOf(item.trackLang || item.lang || 'und', item.word)));
  const hasWordContext = (item: LibraryItem) =>
    Boolean(
      item.word &&
        item.text &&
        current()
          .vocab.get(entryKeyOf(item.trackLang || item.lang || 'und', item.word))
          ?.contexts.some(
            (c) => contextIdentity(c) === contextIdentity(wordContext(item)),
          ),
    );
  const hasSentence = (item: LibraryItem) =>
    Boolean(item.videoId && item.trackId && current().sentence.has(sentenceKey(item, current().sentence)));
  function saveWord(item: LibraryItem, commandId?: string) {
    return db.editBooks((lib) => {
      if (!item.word?.trim() || !item.text?.trim()) throw Error('请选择带原句的词语');
      const c = wordContext(item),
        lang = normalizeLangTag(item.trackLang || item.lang || 'und'),
        id = entryKeyOf(lang, item.word);
      const r: VaultVocabRecord = lib.vocab.get(id) ?? {
        id,
        language: lang,
        expression: item.word,
        status: 'saved',
        forms: [],
        contexts: [],
        createdAt: c.createdAt,
        updatedAt: c.createdAt,
      };
      const prior = r.contexts.find((old) => contextIdentity(old) === contextIdentity(c));
      if (prior) {
        if (c.definition) prior.definition = c.definition;
        if (c.result) prior.result = c.result;
      } else r.contexts.push(c);
      const key = wordExtraKey(id, c),
        extra = lib.wordExtras.get(key) ?? {};
      if (item.translation) extra.translation = item.translation;
      if (item.endMs !== undefined) extra.endMs = item.endMs;
      lib.wordExtras.set(key, extra);
      r.updatedAt = c.createdAt;
      lib.vocab.set(id, r);
    }, commandId);
  }
  function deleteContext(id: string, key: string) {
    return db.editBooks((lib) => {
      const r = lib.vocab.get(id);
      if (!r) return;
      r.contexts = r.contexts.filter((c) => contextIdentity(c) !== key);
      lib.wordExtras.delete(JSON.stringify([id, key]));
      r.updatedAt = Date.now();
    });
  }
  function deleteWord(id: string) {
    return db.editBooks((lib) => {
      const word = lib.vocab.get(id);
      if (word) for (const c of word.contexts) lib.wordExtras.delete(wordExtraKey(id, c));
      lib.vocab.delete(id);
      lib.documents.vocab.delete(id);
    });
  }
  function saveSentence(item: LibraryItem, commandId?: string) {
    return db.editBooks((lib) => {
      const video = videoOf(item),
        id = sentenceKey(item, lib.sentence),
        old = lib.sentence.get(id);
      if (!item.text.trim() || !Number.isFinite(item.endMs) || item.endMs! < video.startMs)
        throw Error('字幕缺少完整时间范围');
      lib.sentence.set(id, {
        ...old,
        id,
        video,
        title: item.title,
        text: item.text,
        language: normalizeLangTag(video.trackLang),
        endMs: item.endMs!,
        translation: item.translation || old?.translation,
        translationSource: item.translationSource || old?.translationSource,
        createdAt: old?.createdAt ?? Date.now(),
      });
    }, commandId);
  }
  const deleteSentence = (id: string) =>
    db.editBooks((lib) => {
      lib.sentence.delete(id);
      lib.documents.sentence.delete(id);
    });
  const removePoint = (id: string) =>
    db.editBooks((lib) => {
      lib.knowledge.delete(id);
      lib.deletedKnowledge.add(id);
    });
  function selectionPoint(item: LibraryItem, target: string, lib = current()) {
    const identity = translationIdentity(selection(item), selectionSourceMode(item, target), target);
    return [...lib.knowledge.values()].find((p) => p.origin.type === 'translation' && p.origin.identity === identity);
  }
  function saveSelection(item: LibraryItem, target: string, commandId: string, mode: 'save' | 'enrich' = 'save') {
    return db.editBooks((lib) => {
      const service = item.translationService ?? 'google-gtx';
      if (!isSelectionTranslationService(service)) throw Error('无法识别译文来源');
      const existing = selectionPoint(item, target, lib);
      if (existing) {
        const origin = existing.origin;
        if (item.translation && origin.type === 'translation' && !origin.translation &&
          !origin.bodyEdited && existing.body === translationBody(origin)) {
          origin.translation = item.translation;
          origin.service = service;
          if (origin.sourceMode === 'auto' && isLanguageTag(item.detectedLang))
            existing.language = normalizeLangTag(item.detectedLang);
          existing.body = translationBody(origin);
          existing.updatedAt = Date.now();
        }
        return;
      }
      if (mode === 'enrich') return;
      const now = Date.now();
      const point = knowledgeFromTranslation(selection(item), selectionSourceMode(item, target), target,
        item.translation, item.detectedLang, service);
      const id = crypto.randomUUID();
      lib.knowledge.set(id, { ...point, id, createdAt: now, updatedAt: now });
    }, commandId);
  }
  function putPoint(lib: Library, r: KnowledgeRecord) {
    if (lib.knowledge.has(r.id)) return;
    parseKnowledge(serializeKnowledge(r));
    lib.knowledge.set(r.id, r);
    lib.deletedKnowledge.delete(r.id);
  }

  host.classList.add('mobile-notebook');
  let tab: CollectionKind = 'vocab',
    expanded = '',
    searching = false,
    query = '';
  const openPoints = new Set<string>();
  let browse: { tab: CollectionKind; expanded: string; top: number; points: string[] } = {
    tab,
    expanded,
    top: 0,
    points: [],
  };
  let sourceTop: number | undefined;
  let audio: HTMLAudioElement | null = null;
  let soundButton: HTMLButtonElement | undefined;
  function stopAudio() {
    if (audio) {
      audio.onended = audio.onerror = null;
      audio.pause();
      audio = null;
    }
    if (soundButton) {
      soundButton.setAttribute('aria-pressed', 'false');
      soundButton.setAttribute('aria-label', '播放词语发音');
      soundButton.innerHTML = glyph('volume');
      soundButton = undefined;
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAudio();
  });
  function playAudio(url: string, b: HTMLButtonElement) {
    const same = b === soundButton;
    stopAudio();
    if (same) return;
    const player = new Audio(url);
    audio = player;
    soundButton = b;
    b.innerHTML = glyph('pause');
    b.setAttribute('aria-pressed', 'true');
    b.setAttribute('aria-label', '停止播放');
    player.onended = stopAudio;
    const fail = () => {
      if (audio === player) {
        stopAudio();
        context.notify('音频加载失败');
      }
    };
    player.onerror = fail;
    void player.play().catch(fail);
  }
  const labels = { vocab: '词语', sentence: '句子', knowledge: '知识点' };
  const placeholders = { vocab: '搜索词语或原句', sentence: '搜索句子或译文', knowledge: '搜索知识点' };
  const header = el('header', 'notebook-head'),
    bar = el('div', 'notebook-bar'),
    tabs = el('div', 'tabs');
  header.append(el('h1', 'visually-hidden', '生词本'));
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', '收藏类型');
  const tabButtons = kinds.map((kind) => {
    const b = el('button'), caption = el('span', 'book-tab-label', labels[kind]);
    b.append(caption);
    b.type = 'button';
    b.onclick = () => {
      if (tab === kind) return;
      controlFeedback(caption);
      tab = kind;
      expanded = '';
      refreshHeader();
      draw();
      results.scrollTop = 0;
    };
    tabs.append(b);
    return b;
  });
  const search = iconButton('search', '搜索收藏', toggleSearch, 'icon-btn');
  const settings = iconButton('settings', '设置', () => context.openSettings(), 'icon-btn');
  const review = el('dialog', 'book-review');
  review.setAttribute('aria-label', '原句复习');
  const startReview = iconButton('review', '原句复习', () => {
    const queue = buildReviewQueue([...current().vocab.values()].map(entry => ({
      ...entry, key: entry.id, kind: entry.expression.includes(' ') ? 'phrase' : 'word',
      contexts: entry.contexts.map((c, id) => ({ ...c, id })),
    })));
    if (!queue.length) {
      context.notify('当前没有参与复习的原句');
      return;
    }
    let index = 0;
    const languages = new Map(queue.map(item => [item.key, current().vocab.get(item.key)!.language]));
    const languageTags = [...new Set(languages.values())];
    let language = languageTags.length === 1 ? languageTags[0] : '';
    const move = (next: number) => { index = next; drawCard(); };
    function drawCard() {
      const close = iconButton('close', '结束复习', () => review.close());
      const row = el('div', 'dialog-heading');
      row.append(el('h2', '', '原句复习'), close);
      review.replaceChildren(row);
      if (languageTags.length > 1) {
        const choose = el('select');
        choose.setAttribute('aria-label', '复习语言');
        choose.add(new Option('选择复习语言', ''));
        const names = new Intl.DisplayNames(['zh-Hans'], {type:'language'});
        for (const lang of languageTags) choose.add(new Option(lang === 'und' ? '待确认' : names.of(lang), lang));
        choose.value = language || '';
        choose.onchange = () => { language = choose.value; move(0); };
        review.append(choose);
        if (!language) return;
      }
      const visible = queue.filter(item => {
        const entry = current().vocab.get(item.key);
        return entry && entry.status !== 'known' && entry.language === language &&
          entry.contexts.some(c => contextIdentity(c) === contextIdentity(item));
      });
      index = Math.min(index, visible.length);
      const item = visible[index], navigation = el('div', 'book-review-actions');
      const previous = iconButton('prev', '上一条', () => move(index - 1));
      previous.disabled = !index;
      const jump = el('select');
      jump.setAttribute('aria-label', '跳转题目');
      visible.forEach((_, n) => jump.add(new Option((n + 1) + ' / ' + visible.length, String(n))));
      jump.selectedIndex = item ? index : -1;
      jump.onchange = () => move(jump.selectedIndex);
      const next = iconButton('next', index === visible.length - 1 ? '完成复习' : '下一条', () => move(index + 1));
      next.disabled = !item;
      const shuffle = el('button', 'soft-button', '打乱');
      shuffle.disabled = visible.length < 2;
      shuffle.onclick = () => {
        for (let n = queue.length - 1; n > 0; n--) {
          const k = Math.floor(Math.random() * (n + 1));
          [queue[n], queue[k]] = [queue[k]!, queue[n]!];
        }
        move(0);
      };
      navigation.append(previous, jump, next, shuffle);
      review.append(navigation);
      if (!item) { review.append(paragraph('book-meaning', '本轮复习已完成。')); return; }
      const sentence = paragraph('book-original'), parts = reviewExpressionParts(item.sentence, item.expression);
      if (parts.length === 1) parts.push(item.expression);
      let revealed = false;
      const gaps: HTMLButtonElement[] = [];
      parts.forEach((part, n) => {
        if (n % 2 === 0) { sentence.append(part); return; }
        const gap = el('button', 'book-review-gap', '···');
        gap.setAttribute('aria-label', '显示单词');
        gap.onclick = () => {
          revealed = !revealed;
          gaps.forEach((g, k) => {
            g.textContent = revealed ? parts[k * 2 + 1]! : '···';
            g.setAttribute('aria-label', revealed ? '隐藏单词' : '显示单词');
          });
        };
        gaps.push(gap); sentence.append(gap);
      });
      const meaning = el('details'), summary = el('summary', '', '释义');
      meaning.append(summary, paragraph('book-meaning', item.definition || generalMeaning(item.reference) || '此原句尚未保存释义'));
      const source = el('button','soft-button','返回来源'), known = el('button','soft-button','移出复习');
      source.onclick = () => context.openSource({ ...item.video, url:item.url, title:item.title, text:item.sentence });
      known.onclick = () => {
        known.disabled = true;
        void db.editBooks(lib => {
          const word = lib.vocab.get(item.key);
          if (word) { word.status = 'known'; word.updatedAt = Date.now(); }
        }).then(drawCard).catch(e => {known.disabled = false; report(e);});
      };
      const actions = el('div','book-review-actions');
      actions.append(source, known);
      review.append(sentence, meaning, actions);
    }
    drawCard();
    review.showModal();
  }, 'icon-btn');
  bar.append(tabs, startReview, search, settings);
  const field = el('div', 'query-field'),
    input = el('input');
  field.id = 'book-query';
  search.setAttribute('aria-controls', field.id);
  input.type = 'search';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', '搜索收藏');
  input.oninput = () => {
    query = input.value;
    draw();
    clear.hidden = !query;
    results.scrollTop = 0;
  };
  const clear = iconButton(
    'close',
    '清空搜索',
    () => {
      input.value = query = '';
      draw();
      clear.hidden = true;
      input.focus();
    },
    'icon-btn',
  );
  field.append(input, clear);
  header.append(bar, field);
  const results = el('div', 'book-results screen-scroll');
  const surface = host.id === 'book-page' ? host : el('section', 'app-page notebook-inner');
  surface.id = 'book-page';
  surface.setAttribute('aria-label', '生词本');
  if (surface !== host) host.replaceChildren(surface);
  surface.replaceChildren(header, results, review);
  const editor = mountNotebookEditor(header,results,{
    kind: () => tab,
    entry: id => editableEntry(current(),tab,id),
    save(changes) {
      const kind = tab;
      return db.editBooks(lib => applyEntryChanges(lib,kind,changes));
    },
    review: (ids,include) => db.editBooks(lib => {
      for (const id of ids) {
        const word = lib.vocab.get(id);
        if (!word) throw Error('词条已删除，请重新选择');
        word.status = include ? (word.status === 'known' ? 'saved' : word.status) : 'known';
        word.updatedAt = Date.now();
      }
    }),
    refresh: draw, notify: context.notify,
  });
  const pick = iconButton('selectItems','选择条目',() => editor.select(),'book-select-access');
  bar.insertBefore(pick,startReview);
  function refreshHeader() {
    kinds.forEach((k, i) => tabButtons[i]!.setAttribute('aria-pressed', String(k === tab)));
    field.hidden = !searching;
    search.setAttribute('aria-expanded', String(searching));
    search.setAttribute('aria-label', searching ? '收起搜索' : '搜索收藏');
    input.placeholder = placeholders[tab];
    input.value = query;
    clear.hidden = !query;
  }
  function toggleSearch() {
    if (searching) {
      searching = false;
      query = '';
      input.blur();
      tab = browse.tab;
      expanded = browse.expanded;
      openPoints.clear();
      browse.points.forEach((id) => openPoints.add(id));
      refreshHeader();
      draw();
      results.scrollTop = browse.top;
      search.focus({ preventScroll: true });
    } else {
      browse = { tab, expanded, top: results.scrollTop, points: [...openPoints] };
      searching = true;
      refreshHeader();
      input.focus();
    }
  }
  host.addEventListener('keydown', (e) => {
    if (searching && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      toggleSearch();
    }
  });
  function present(item: LibraryItem, action: 'openSource' | 'ask') {
    sourceTop = results.scrollTop;
    stopAudio();
    context[action](item);
  }
  const report = (e: unknown) => context.notify(e instanceof Error ? e.message : String(e));
  function bookmark(remove: () => Promise<void>, label = '取消这条收藏') {
    return iconButton(
      'save',
      label,
      () => {
        void remove().catch(report);
      },
      'book-icon is-saved',
    );
  }
  function meta(item: LibraryItem, remove?: () => Promise<void>, ask = true) {
    const row = el('div', 'book-meta');
    const source = el('button', 'book-source');
    if (item.videoId || /^https?:\/\//.test(item.url ?? '')) {
      source.type = 'button';
      source.innerHTML = glyph('screen');
      source.append(el('span', '', item.title || item.url || item.videoId));
      if (item.videoId && Number.isFinite(item.startMs))
        source.append(el('time', '', fmtClock(item.startMs!)));
      source.onclick = () => present(item, 'openSource');
      row.append(source);
    }
    if (ask && item.text) row.append(iconButton('chat', '带原句提问', () => present(item, 'ask')));
    if (remove)
      row.append(bookmark(remove, item.word ? '移除这条原句' : ask ? '取消收藏这句' : '取消收藏知识点'));
    return row;
  }
  function paragraph(className: string, content?: string) {
    return el('p', className, content ?? '');
  }
  function pencil(id: string, field?: EntryField) {
    return iconButton('compose','编辑' + labels[tab],() => editor.edit([id],field),'book-icon book-pencil');
  }
  function appendNote(row: HTMLElement, id: string, note?: string) {
    if (!note?.trim()) return;
    const line = el('button','book-personal-note',note);
    line.type = 'button';
    line.title = '编辑笔记';
    line.onclick = () => editor.edit([id],'note');
    row.append(line);
  }
  function wordRow(lib: Library, r: VaultVocabRecord) {
    const row = el('article', 'book-entry'),
      head = el('div', 'book-word-head');
    const open = expanded === r.id,
      word = el('button', 'book-expression', r.expression);
    row.dataset.entry = r.id;
    const toggle = () => {
      const focused = document.activeElement;
      expanded = open ? '' : r.id;
      draw();
      const updated = results.querySelector('[data-entry="' + CSS.escape(r.id) + '"]');
      const expand = updated?.querySelector<HTMLButtonElement>('.book-expand');
      controlFeedback(expand?.querySelector('svg') ?? null);
      if (focused === word) updated?.querySelector<HTMLButtonElement>('.book-expression')?.focus({preventScroll:true});
      else if (focused === chevron) expand?.focus({preventScroll:true});
    };
    word.setAttribute('aria-expanded', String(open));
    word.onclick = toggle;
    word.lang = r.language;
    head.append(word);
    const contexts = [...r.contexts].sort((a, b) => b.createdAt - a.createdAt);
    const audioUrl = contexts
      .map((c) => c.result?.kind === 'dictionary' && c.result.entry.audioUrl)
      .find(isDictionaryAudioUrl);
    if (audioUrl) {
      const b = iconButton(
        'volume',
        '播放词语发音',
        () => playAudio(audioUrl, b),
        'book-icon book-speaker',
      );
      b.setAttribute('aria-pressed', 'false');
      head.append(b);
    }
    head.append(el('span', 'book-spacer'));
    if (contexts.length === 1)
      head.append(bookmark(() => deleteContext(r.id, contextIdentity(contexts[0]!)), '移除这条原句'));
    head.append(pencil(r.id,'note'));
    const chevron = iconButton(
      'chevron',
      open ? '收起原句与详情' : '展开原句与详情',
      toggle,
      'book-icon book-expand',
    );
    chevron.setAttribute('aria-expanded', String(open));
    head.append(chevron);
    row.append(head);
    const primary = contexts.find((c) => c.definition || c.result);
    const meaning = primary && (primary.definition ?? generalMeaning(primary.result));
    if (meaning) row.append(paragraph('book-meaning', meaning));
    if (open) {
      appendNote(row,r.id,r.note);
      for (const c of contexts) {
        const item = wordItem(lib, r, c),
          body = el('div', 'book-context');
        body.append(paragraph('book-original', item.text));
        if (item.translation) body.append(paragraph('book-meaning', item.translation));
        if (item.definition && item.definition !== meaning)
          body.append(paragraph('book-meaning', item.definition));
        if (c.explanation?.text) body.append(paragraph('book-meaning', c.explanation.text));
        body.append(
          meta(item, contexts.length > 1 ? () => deleteContext(r.id, contextIdentity(c)) : undefined),
        );
        row.append(body);
      }
      const actions = el('div', 'book-entry-actions'), remove = el('button', 'book-icon book-remove');
      actions.hidden = true;
      remove.type = 'button';
      remove.setAttribute('aria-label', '删除词条');
      remove.title = '删除词条';
      remove.innerHTML = uiIcon('trash');
      remove.onclick = () => {
        controlFeedback(remove.querySelector('svg'), 'remove');
        actions.hidden = false;
        const keep = el('button', '', '保留'),
          confirm = el('button', 'book-danger', '确认删除');
        keep.onclick = () => {
          actions.hidden = true;
          remove.focus();
        };
        confirm.onclick = () => {
          confirm.disabled = true;
          void deleteWord(r.id).catch((e) => {
            confirm.disabled = false;
            report(e);
          });
        };
        actions.replaceChildren(el('span', '', '删除词条及其原句和笔记？'), keep, confirm);
        keep.focus({ preventScroll: true });
      };
      head.insertBefore(remove, chevron);
      head.after(actions);
    }
    return row;
  }
  function draw() {
    stopAudio();
    if (editor.active()) return;
    const lib = current(),
      q = query.trim().toLocaleLowerCase();
    const matches = (...values: Array<string | undefined | null>) =>
      !q || values.some((v) => v?.toLocaleLowerCase().includes(q));
    const fragment = document.createDocumentFragment();

    if (tab === 'vocab') {
      for (const r of [...lib.vocab.values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
        if (
          matches(r.expression, r.note) ||
          r.contexts.some((c) =>
            matches(
              c.sentence,
              c.title,
              c.definition,
              generalMeaning(c.result),
              wordItem(lib, r, c).translation,
            ),
          )
        )
          fragment.append(wordRow(lib, r));
      }
    } else if (tab === 'sentence') {
      for (const r of [...lib.sentence.values()].sort((a, b) => b.createdAt - a.createdAt)) {
        const note = sentenceNote(lib.documents.sentence.get(r.id));
        if (!matches(r.text, r.translation, r.title, note)) continue;
        const row = el('article', 'book-entry');
        row.dataset.entry = r.id;
        const top = el('div','book-line');
        top.append(paragraph('book-original',r.text),pencil(r.id,'translation'));
        row.append(top);
        if (r.translation) row.append(paragraph('book-meaning', r.translation));
        appendNote(row,r.id,note);
        row.append(meta(sentenceItem(r), () => deleteSentence(r.id)));
        fragment.append(row);
      }
    } else {
      for (const r of [...lib.knowledge.values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
        if (!matches(r.title, r.body, r.source.title, ...r.quotes.map((q) => q.text))) continue;
        const row = el('article','book-entry book-knowledge'), detail = el('details','notebook-point'),
          summary = el('summary');
        row.dataset.entry = r.id;
        summary.append(el('span', '', r.title));
        summary.insertAdjacentHTML('beforeend', glyph('chevron'));
        summary.append(el('small', '', r.source.title));
        detail.open = openPoints.has(r.id);
        detail.ontoggle = () => {
          if (detail.isConnected) {
            if (detail.open) openPoints.add(r.id);
            else openPoints.delete(r.id);
          }
        };
        detail.append(summary, paragraph('point-body', r.body));
        if (r.quotes.length) detail.append(paragraph('book-note', r.quotes.map((q) => q.text).join('\n')));
        detail.append(meta(pointItem(r), () => removePoint(r.id), false));
        row.append(detail,pencil(r.id,'body'));
        fragment.append(row);
      }
    }
    if (!fragment.childNodes.length) {
      const empty = el('div', 'page-empty');
      empty.innerHTML = glyph(q ? 'search' : 'book');
      empty.append(
        el(
          'h2',
          '',
          q
            ? tab === 'knowledge'
              ? '没有匹配的知识点'
              : '没有匹配的收藏'
            : '还没有收藏' + { vocab: '生词', sentence: '整句', knowledge: '知识点' }[tab],
        ),
      );
      if (tab !== 'knowledge') {
        empty.append(
          paragraph(
            '',
            q
              ? '换个词或原句中的文字试试。'
              : tab === 'vocab'
                ? '在 Firefox 的网页、帖子或字幕里选词，点书签保存。'
                : '在 Firefox 点字幕旁的书签，保存带时间的原句。',
          ),
        );
        if (!q && context.openFirefox) {
          const b = el('button', 'soft-button', '去 Firefox 学习');
          b.insertAdjacentHTML('beforeend', glyph('arrow'));
          b.onclick = () => context.openFirefox?.();
          empty.append(b);
        }
      }
      fragment.append(empty);
    }
    results.replaceChildren(fragment);
    pick.hidden = !results.querySelector('.book-entry');
  }
  const ready = db.ready.then(async () => {
    if (shown) draw();
    // A cancelled picker or killed restore can leave immutable bytes without a committed row.
    try { await context.call('library.file.prune', {keep:[...referencedFiles(current().chats).keys()]}); }
    catch (error) { context.notify('暂时无法清理未使用的附件 · ' + (error as Error).message); }
  });
  // Names and types belong to the submitted message. Binary payloads live in app-private files.
  const pendingFiles = new Map<string, ChatFileRef>();
  function fileRef(id: string) {
    const ref = pendingFiles.get(id) ?? referencedFiles(current().chats).get(id);
    if (!ref) throw Error('这份文件已移除');
    return ref;
  }
  async function lookup(scope: 'library' | 'chats', query: string, currentChatId: string) {
    await ready;
    const lib = current(), matches = localMatches(query);
    if (scope === 'chats') {
      for (const chat of lib.chats.values()) {
        if (chat.id === currentChatId) continue;
        for (const m of chat.messages) {
          if (m.role === 'assistant' && m.state !== 'done') continue;
          matches.add({kind:'chat', id:m.id, title:chat.title, location:chat.id}, m.text);
        }
      }
    } else {
      const source = (kind: CollectionKind, id: string, title: string, url?:string): ChatSourceRef =>
        ({kind:'library',id:JSON.stringify([kind,id]),title,...(url && {url})});
      for (const w of lib.vocab.values()) {
        if (w.note || !w.contexts.length) matches.add(source('vocab', w.id, w.expression), [w.expression, w.note].filter(Boolean).join('\n'));
        for (const c of w.contexts) {
          const item = wordItem(lib,w,c);
          matches.add(source('vocab',w.id,w.expression + ' · ' + c.title,c.url),
            [w.expression,c.sentence,c.definition ?? generalMeaning(c.result),item.translation].filter(Boolean).join('\n'));
        }
      }
      for (const s of lib.sentence.values()) matches.add(source('sentence',s.id,s.title,sourceUrl(s.video)),
        [s.text,s.translation,sentenceNote(lib.documents.sentence.get(s.id))].filter(Boolean).join('\n'));
      for (const k of lib.knowledge.values()) matches.add(source('knowledge',k.id,k.title,k.source.url),
        [k.title,k.body,...k.quotes.map(q => q.text)].join('\n'));
    }
    return matches.results();
  }
  return {
    ready,
    lookup,
    openLearning(id: string) {
      let target: unknown;
      try { target = JSON.parse(id); } catch { return false; }
      if (!Array.isArray(target) || target.length !== 2) return false;
      const [kind, key] = target as [CollectionKind,string];
      if (!kinds.includes(kind) || !current()[kind].has(key)) return false;
      if (editor.active()) editor.dismiss();
      tab = kind; query = ''; searching = false; sourceTop = undefined;
      if (kind === 'vocab') expanded = key;
      else if (kind === 'knowledge') openPoints.add(key);
      refreshHeader(); draw();
      results.querySelector<HTMLElement>('[data-entry="' + CSS.escape(key) + '"]')?.scrollIntoView({block:'center'});
      return true;
    },
    async pickFiles(): Promise<ChatFileRef[]> {
      await ready;
      const result = await context.call('library.file.pick', {});
      for (const f of result.files ?? []) pendingFiles.set(f.id, f);
      return result.files ?? [];
    },
    async storeFile(file: {name:string; mime:string; base64:string}): Promise<ChatFileRef> {
      await ready;
      const ref: ChatFileRef = await context.call('library.file.store', file);
      pendingFiles.set(ref.id, ref);
      return ref;
    },
    async readFile(id: string): Promise<{id:string;name:string;mime:string;base64:string}> {
      const f = fileRef(id), data = await context.call('library.file.read', f);
      return {id, name:f.name, mime:f.mime, base64:data.base64};
    },
    async saveFile(id: string): Promise<boolean> {
      return !!(await context.call('library.file.save', fileRef(id))).saved;
    },
    async openFile(id: string, location?: string) {
      await context.call('library.file.open', {...fileRef(id), location});
    },
    show() {
      shown = true;
      refreshHeader();
      draw();
      if (sourceTop !== undefined) {
        results.scrollTop = sourceTop;
        sourceTop = undefined;
      }
    },
    hide() {
      shown = false;
      stopAudio();
    },
    back() {
      if (editor.back()) return true;
      if (review.open) { review.close(); return true; }
      if (!searching) return false;
      toggleSearch();
      return true;
    },
    saveWord,
    hasWord,
    hasWordContext,
    saveSentence,
    hasSentence,
    selectionPoint,
    saveSelection,
    wordRecord(item: LibraryItem) {
      return item.word ? current().vocab.get(entryKeyOf(item.trackLang || item.lang || 'und', item.word)) : undefined;
    },
    vocabIndex(): Omit<VocabIndexItem, 'key'>[] {
      return [...current().vocab.values()].map(({ expression, language, status, forms }) =>
        ({ expression, language, status, forms: [...forms] }));
    },
    finishAnswer: db.finishAnswer,
    identity: () => current().identity.vaultId,
    fillWord: (item: LibraryItem, expectedLibraryId: string, commandId?: string) =>
      db.editBooks((lib) => {
        if (lib.identity.vaultId !== expectedLibraryId || !item.word) return;
        const entry = lib.vocab.get(entryKeyOf(item.trackLang || item.lang || 'und', item.word));
        const key = contextIdentity(wordContext(item));
        const saved = entry?.contexts.find((c) => contextIdentity(c) === key);
        if (!entry || !saved) return;
        if (!saved.result && item.result) saved.result = item.result;
        if (!saved.definition) saved.definition = item.definition ?? generalMeaning(item.result);
      }, commandId),
    openWord(item: LibraryItem) {
      if (!item.word || !hasWord(item)) return;
      if (editor.active()) editor.dismiss();
      sourceTop = undefined;
      tab = 'vocab';
      query = '';
      searching = false;
      expanded = entryKeyOf(item.trackLang ?? 'und', item.word);
      refreshHeader();
      draw();
      results
        .querySelector('.book-expression[aria-expanded=true]')
        ?.scrollIntoView({ block: 'nearest' });
    },
    removeWord: (item: LibraryItem) =>
      deleteContext(
        entryKeyOf(item.trackLang ?? 'und', item.word ?? ''),
        contextIdentity(wordContext(item)),
      ),
    removeSentence: (item: LibraryItem) => deleteSentence(item.id ?? sentenceKey(item, current().sentence)),
    matchSentences(items: LibraryItem[]) {
      if (!items.length) return [];
      const cues = items.map((item) => {
        if (!isSentenceRange(item)) throw Error('字幕缺少学习句范围');
        return { from: item.from, to: item.to, start: item.startMs!, text: item.text };
      });
      return matchSentenceBookmarks(videoOf(items[0]!), cues, [...current().sentence.values()]).map(
        (match) => match.saved?.id ?? null,
      );
    },
    savePoint: (r: KnowledgeRecord) => db.editBooks(lib => putPoint(lib, r)),
    saveAnswerPoint: (chatId: string, messageId: string, commandId: string) =>
      db.editBooks((lib, chat) => {
        if (lib.deletedChats.has(chatId)) return;
        putPoint(lib, answerPoint(chat, messageId));
      }, commandId, chatId),
    hasPoint: (id: string) => current().knowledge.has(id),
    removePoint,
    pointsForVideo: (videoId: string) =>
      [...current().knowledge.values()]
        .filter(
          (r) =>
            r.source.video?.videoId === videoId ||
            (r.origin.type === 'translation' && r.origin.position?.videoId === videoId),
        )
        .map((r) => ({ id: r.id, title: r.title, body: r.body, item: pointItem(r) })),
    forVideo(videoId: string) {
      const lib = current(),
        found: LibraryItem[] = [];
      for (const r of lib.vocab.values())
        for (const c of r.contexts) if (c.video?.videoId === videoId) found.push(wordItem(lib, r, c));
      for (const r of lib.sentence.values())
        if (r.video.videoId === videoId) found.push(sentenceItem(r));
      return found.sort((a, b) => a.startMs! - b.startMs!);
    },
    getChat: (id: string) => structuredClone(current().chats.get(id)),
    listChats: () =>
      structuredClone([...current().chats.values()].sort((a, b) => b.updatedAt - a.updatedAt)),
    chatNotes: (id: string) => noteText(current().chatNotes.get(id)),
    saveChat: (r: MobileChat) => db.editChat(r.id, previous => {
      const included = new Set(r.messages.map(m => m.id));
      if (previous?.messages.some(m => !included.has(m.id))) throw Error('对话已更新，请重新发送');
      return structuredClone(r);
    }),
    archiveTurn: (item: ArchivedTurn, commandId: string) =>
      db.editChat(item.conversationId, previous => archiveTurn(previous, item), commandId),
    removeChat: (id: string) => db.editChat(id, () => null),
    preference: () => structuredClone(current().preference),
    setPreference: (pref: VaultPreferenceRecord) =>
      db.editBooks((lib) => {
        lib.preference = validatedPreference(pref);
      }),
    pendingPreferences: () => structuredClone(current().pendingPreferences ?? null),
    confirmPreferencesApplied: () => db.editBooks(lib => { lib.pendingPreferences = null; }),
    async exportLibrary(kind?: BackupKind, prefs?: PortablePreferences) {
      await ready;
      const files = kind ? categoryFiles(current(), kind, prefs) : writeLibraryFiles(current());
      const res = await context.call('library.export', { files, kind });
      return res?.folder ? '已导出至 ' + res.folder : '';
    },
    async restoreLibrary(kind?: BackupKind) {
      await ready;
      if (!kind && occupied(current())) throw Error(needsEmpty);
      if (kind && (kind === 'learning' ? current().vocab.size || current().knowledge.size || current().sentence.size : current().chats.size))
        throw Error('恢复需要空的' + (kind === 'learning' ? '学习' : '使用') + '数据分类，现有记录已保留');
      const res = await context.call('library.restore', {kind});
      if (!res?.files) return '';
      const next = kind ? restoredCategory(res.files, kind) : readLibraryFiles(res.files);
      await db.restore(next, kind);
      return kind ? (kind === 'learning' ? '学习' : '使用') + '数据已恢复' : '学习库已恢复';
    },
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function iconButton(name: string, label: string, action: () => void, className = 'book-icon') {
  const b = el('button', className);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = glyph(name);
  b.onclick = () => {
    action();
    controlFeedback(b.querySelector('svg'));
  };
  return b;
}
