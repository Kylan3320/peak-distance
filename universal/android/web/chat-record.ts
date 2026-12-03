import { isAiProvider, type AiProvider } from '@/shared/aiConfig';
import type { AnswerRange } from './answer-view';
import { editChatMaterial, emptyChat, parseAnswerCitations, type ChatMessageRecord, type ChatRecord } from '@/shared/chat';
import { chatToVaultRecord, type VaultChatRecord } from '@/shared/vault';
import type { KnowledgeRecord } from '@/shared/knowledge';
import { selectionMaterial } from '../../selectionMaterial';
import type { LibraryItem, MobileChat } from './library';

export interface ArchivedTurn extends LibraryItem {
  conversationId: string;
  messageId: string;
  question: string;
  answer: string;
  createdAt?: number;
  provider?: AiProvider;
}

export function attach(chat: ChatRecord, item: LibraryItem & {cueCount?: number}): boolean {
  const attachment = selectionMaterial(item);
  if (!attachment) return false;
  editChatMaterial(chat, attachment);
  return true;
}

export function appendTurn(record: VaultChatRecord, edit: ChatRecord, archived?: ArchivedTurn) {
  const now = archived?.createdAt ?? Date.now();
  if (!record.id) {
    record.id = archived?.conversationId ?? crypto.randomUUID();
    record.title = Array.from(edit.draft.trim().replace(/\s+/g, ' ')).slice(0, 40).join('');
  }
  const turnId = crypto.randomUUID(), mat = record.snapshots.find(s => s.version === record.activeSnapshotVersion);
  record.messages.push({
    id: crypto.randomUUID(), turnId, at: now, role: 'user', text: edit.draft.trim(),
    ...(archived?.provider && { agent: { provider: archived.provider } }),
    ...(mat && { snapshotVersion: mat.version, segmentIndex: 0, scopeLabel: mat.label }),
    ...(edit.pendingQuote && { quote: structuredClone(edit.pendingQuote) }),
  });
  const answer: ChatMessageRecord = {
    id: archived?.messageId ?? crypto.randomUUID(), turnId, at: now, role: 'assistant',
    ...(archived?.provider && { agent: { provider: archived.provider } }),
    ...(archived ? {text: archived.answer, state: 'done'} : {text: '', requestId: crypto.randomUUID(), state: 'streaming'}),
  };
  record.messages.push(answer);
  record.updatedAt = now;
  return answer;
}

export function archiveTurn(previous: MobileChat | undefined, item: ArchivedTurn): MobileChat | undefined {
  if (previous?.messages.some(m => m.role === 'assistant' && m.id === item.messageId)) return;
  if (item.provider !== undefined && !isAiProvider(item.provider)) throw Error('未知的归档服务商');
  if (![item.messageId, item.conversationId].every(id => typeof id === 'string' && id.trim() && !/[\r\n]/.test(id)) ||
      typeof item.title !== 'string' || !item.question?.trim() || !item.answer?.trim() ||
      (item.createdAt !== undefined && (typeof item.createdAt !== 'number' || !Number.isFinite(new Date(item.createdAt).getTime()))))
    throw Error('归档需要完整的提问、回答和标识');
  const edit: ChatRecord = previous ? { ...previous, draft: '', pendingQuote: null } : emptyChat();
  if (!attach(edit, item)) throw Error('缺少可引用的原文或来源');
  edit.draft = item.question;
  const record = chatToVaultRecord(edit);
  appendTurn(record, edit, item);
  // A late delivery belongs beside the turns created at that time. Keep the latest attachment active.
  const before = record.messages.findIndex(m => m.role === 'user' && m.at > record.updatedAt);
  if (previous && before >= 0) {
    const turn = record.messages.splice(-2);
    record.messages.splice(before, 0, ...turn);
    record.source = previous.source;
    record.sourceKey = previous.sourceKey;
    record.activeSnapshotVersion = previous.activeSnapshotVersion;
    if (before === 0) record.title = Array.from(item.question.trim().replace(/\s+/g, ' ')).slice(0, 40).join('');
  }
  record.updatedAt = Math.max(previous?.updatedAt ?? 0, record.updatedAt);
  return record;
}

export function answerPoint(record: VaultChatRecord | undefined, messageId: string, range?: AnswerRange): KnowledgeRecord {
  const answer = record?.messages.find(m => m.id === messageId && m.role === 'assistant' && m.state === 'done');
  const q = answer && record?.messages.find(m => m.role === 'user' && m.turnId === answer.turnId);
  const mat = q && record?.snapshots.find(s => s.version === q.snapshotVersion);
  if (!record || !answer || !q || !answer.text.trim()) throw Error('找不到已完成的回答');
  const selected = range && answer.text.slice(range.start, range.end);
  const excerpt = selected?.trim();
  if (range && (!excerpt || range.start < 0 || range.end > answer.text.length))
    throw Error('请选择回答中的正文');
  const start = range && selected ? range.start + selected.length - selected.trimStart().length : 0;
  const cited = new Set(parseAnswerCitations(answer.text).flatMap(t => t.type === 'cite' ? [t.id] : []));
  const quotes = mat?.blocks.filter(b => cited.has(b.id) || q.quote?.blockIds.includes(b.id) ||
    (['词句与字幕', '词句与原句'].includes(mat.label) && b.id === 'p2')) ?? [];
  if (!quotes.length && mat?.blocks[0]) quotes.push(mat.blocks[0]);
  if (!mat) quotes.push({id: 'p1', text: q.text});
  const sources = answer.sources ?? [];
  const nearby = excerpt ? sources.filter(s => s.end !== undefined && s.end > start && s.end <= (range?.end ?? start + excerpt.length)) : [];
  const attributed = excerpt && sources.some(s => s.end !== undefined) ? nearby : sources;
  const details = new Set<string>();
  for (const s of attributed) {
    const caption = [s.title, s.kind === 'file' && s.location, s.url].filter(Boolean).join(' · ');
    if (caption) details.add([caption,s.quote].filter(Boolean).join('\n'));
  }
  for (const [i,text] of [...details].entries()) quotes.push({id:'ref' + (i+1),text});
  const web = attributed.length === 1 && attributed[0]?.url ? attributed[0] : undefined;
  const files = [...(q.files ?? [])].map(f => f.name);
  const source: KnowledgeRecord['source'] = mat?.source ?? (web?.url
    ? {sourceType:'article', sourceKey:web.url, title:web.title, url:web.url}
    : {sourceType:'chat', sourceKey:'chat:' + record.id, title:[record.title, ...files].join(' · '), url:''});
  return {
    id: 'answer-' + record.id + '-' + messageId + (excerpt ? '-excerpt-' + start + '-' + excerpt.length : ''),
    title: excerpt ? Array.from(excerpt).slice(0, 80).join('') : q.text, body: excerpt || answer.text,
    language: mat?.source.video?.trackLang ?? 'und', source: structuredClone(source),
    quotes: structuredClone(quotes), origin: {chatId: record.id, messageId},
    createdAt: answer.at, updatedAt: Date.now(),
  };
}
