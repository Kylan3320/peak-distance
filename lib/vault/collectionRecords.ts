// Restore the Markdown fields and the matching recovery data on desktop and Android.
import type { VaultSentenceRecord, VaultVocabRecord } from '@/shared/vault';
import { contextIdentity, parseVocabDocument, parseSentenceDocument, restoreLegacyNote } from './format';

export type RecordData = {
  vocab?: Record<string, VaultVocabRecord>;
  sentence?: Record<string, VaultSentenceRecord>;
  deletedKnowledge?: string[];
};

export function vocabRecord(text: string, data: RecordData): VaultVocabRecord {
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

export function sentenceRecord(text: string, data: RecordData): VaultSentenceRecord {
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
