import type { KnowledgeRecord } from '@/shared/knowledge';
import { isLanguageTag } from '@/shared/languages';
import { isSelectionTranslationService } from '@/shared/translationService';

/** Locate the paired envelope before interpreting record separators or YAML in an answer. */
export function knowledgeBodyEnvelope(text: string): { start: number; bodyStart: number; bodyEnd: number; end: number } {
  const opening = /^<!-- peak-distance:body(?: (\d+))? -->[ \t]*\n/m.exec(text);
  if (!opening) throw new Error('format: knowledge body');
  const suffix = opening[1] === undefined ? '' : ` ${opening[1]}`;
  const bodyStart = opening.index + opening[0].length;
  const closing = new RegExp(`^<!-- peak-distance:end-body${suffix} -->[ \\t]*$`, 'gm');
  closing.lastIndex = bodyStart;
  let end = closing.exec(text);
  if (!end) throw new Error('format: knowledge body');
  if (!suffix) {
    // Old answers could quote end-body literally; keep the last close before another record.
    let later: RegExpExecArray | null;
    while ((later = closing.exec(text))) {
      const between = text.slice(end.index + end[0].length, later.index);
      if (/^<!-- peak-distance:(?:knowledge|body(?: \d+)?) -->[ \t]*$/m.test(between)) break;
      end = later;
    }
  }
  if (end.index <= bodyStart || new RegExp(`^<!-- peak-distance:body${suffix} -->[ \\t]*$`, 'm').test(text.slice(bodyStart, end.index))) {
    throw new Error('format: knowledge body');
  }
  return { start: opening.index, bodyStart, bodyEnd: end.index - 1, end: end.index + end[0].length };
}

export function serializeKnowledge(record: KnowledgeRecord): string {
  const { body, ...metadata } = record;
  let suffix = '';
  if (/^<!-- peak-distance:/m.test(body)) {
    let counter = 0;
    while (body.includes(`<!-- peak-distance:body ${counter} -->`) || body.includes(`<!-- peak-distance:end-body ${counter} -->`)) counter++;
    suffix = ` ${counter}`;
  }
  return `---\n${Object.entries(metadata).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n---\n# 知识点\n\n${record.quotes.map(q => `> [${q.id}] ${q.text.replace(/\n/g, '\n> ')}`).join('\n\n')}\n\n<!-- peak-distance:body${suffix} -->\n${body}\n<!-- peak-distance:end-body${suffix} -->\n`;
}

export function parseKnowledge(text: string): KnowledgeRecord {
  const match = text.replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error('format: knowledge');
  const metadata = Object.fromEntries(match[1]!.split('\n').map(line => {
    const pair = line.match(/^(\w+): (.*)$/);
    if (!pair) throw new Error('format: knowledge metadata');
    return [pair[1]!, JSON.parse(pair[2]!)];
  }));
  const envelope = knowledgeBodyEnvelope(match[2]!);
  if (match[2]!.slice(envelope.end).trim()) throw new Error('format: knowledge body');
  const body = match[2]!.slice(envelope.bodyStart, envelope.bodyEnd);
  const record = { ...metadata, body } as KnowledgeRecord;
  if (typeof record.id !== 'string' || !record.id || typeof record.title !== 'string' || !record.title.trim() || !body.trim() || !isLanguageTag(record.language)
    || typeof record.source?.sourceKey !== 'string' || !record.source.sourceKey || typeof record.source.title !== 'string'
    || !(record.source.sourceType === 'chat' ? record.source.url === '' : /^https?:\/\//.test(record.source.url))
    || !validOrigin(record)
    || !Array.isArray(record.quotes) || !record.quotes.every(q => typeof q.id === 'string' && typeof q.text === 'string')
    || !Number.isFinite(record.createdAt) || !Number.isFinite(record.updatedAt)) throw new Error('format: knowledge');
  return record;
}

function validOrigin(record: KnowledgeRecord): boolean {
  const o = record.origin;
  if (o?.type !== 'translation') {
    const v = record.source.video;
    const video = record.source.sourceType === 'youtube' && typeof v?.videoId === 'string' && !!v.videoId
      && typeof v.trackId === 'string' && !!v.trackId && isLanguageTag(v.trackLang) && ['manual', 'asr'].includes(v.trackKind);
    return (video || ['article', 'x', 'chat'].includes(record.source.sourceType))
      && typeof o?.chatId === 'string' && !!o.chatId && typeof o.messageId === 'string' && !!o.messageId;
  }
  const p = o.position;
  return ['article', 'x', 'youtube'].includes(record.source.sourceType) && typeof o.identity === 'string' && !!o.identity && typeof o.text === 'string' && !!o.text.trim()
    && (o.translation === undefined || typeof o.translation === 'string') && (o.sourceMode === 'auto' || isLanguageTag(o.sourceMode)) && isLanguageTag(o.targetLang) && isSelectionTranslationService(o.service)
    && (o.bodyEdited === undefined || typeof o.bodyEdited === 'boolean')
    && (record.source.sourceType !== 'youtube' || !!p)
    && (!p || typeof p.videoId === 'string' && !!p.videoId && typeof p.trackId === 'string' && !!p.trackId && ['manual', 'asr'].includes(p.trackKind) && isLanguageTag(p.trackLang) && Number.isFinite(p.startMs) && p.startMs >= 0 && Number.isFinite(p.endMs) && p.endMs >= p.startMs);
}
