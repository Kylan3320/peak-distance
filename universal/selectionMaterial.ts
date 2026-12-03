import { materialFromCandidate } from '../shared/chat';
import { selectionSource } from '../shared/knowledge';
import { isLanguageTag, normalizeLangTag, primaryOfLang } from '../shared/languages';
import type { LibraryItem } from './android/web/library';

/** Keep the same request direction in the translation cache and the APK bookmark. */
export function selectionSourceMode(item: Pick<LibraryItem, 'trackLang' | 'lang' | 'languageEvidence'>, target: string) {
  const tag = item.trackLang || item.lang || 'auto';
  // A subtitle track and older saved requests already carry their explicit source mode.
  if (item.trackLang || !item.languageEvidence) return tag;
  if (!isLanguageTag(tag) || tag === 'und' || item.languageEvidence === 'heuristic' ||
      (item.languageEvidence === 'element' && primaryOfLang(tag) === primaryOfLang(target))) return 'auto';
  return normalizeLangTag(tag);
}

/** Use the same block IDs and timestamps in a Firefox AI request and its archived turn. */
export function selectionMaterial(item: LibraryItem & { cueCount?: number }) {
  const position =
    item.videoId && item.trackId && item.trackLang && item.trackKind && typeof item.startMs === 'number'
      ? {
          videoId: item.videoId, trackId: item.trackId, trackLang: item.trackLang, trackKind: item.trackKind,
          startMs: item.startMs, endMs: item.endMs ?? item.startMs,
        }
      : undefined;
  const url = position ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(position.videoId) : item.url;
  if (!url) return;
  const source = selectionSource({ text: item.text, title: item.title, url, position });
  if (!source) return;
  const candidate = materialFromCandidate({
    at: Date.now(), pageUrl: source.url, source,
    kind: item.word ? 'word' : position && (item.cueCount || 1) > 1 ? 'cross-cue' : 'sentence',
    text: item.word || item.text, expression: item.word || null, definition: item.definition, sentence: item.text,
    ...(position && {
      cue: { index: 0, text: item.text, startMs: position.startMs, endMs: position.endMs },
      crossFromMs: position.startMs, crossToMs: position.endMs, crossCount: item.cueCount,
    }),
  });
  if (candidate) return { source, ...candidate };
}
