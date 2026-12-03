import type { ChatSourceRef } from '@/shared/chat';

export interface LocalHit { source: ChatSourceRef; text: string }

/** Keep the excerpt around the actual match, including matches late in long notes. */
export function localMatches(query: string) {
  const phrase = query.trim().normalize('NFKC').toLocaleLowerCase();
  const terms = [...new Set(phrase.match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter(t => !['a','the','is','in','of','where','did','i','see','my','find'].includes(t));
  const hits: Array<LocalHit & {score: number}> = [];
  function add(source: ChatSourceRef, text: string) {
    if (!phrase || !text.trim()) return;
    const lower = text.normalize('NFKC').toLocaleLowerCase();
    const at = lower.indexOf(phrase);
    const offsets = terms.map(t => lower.indexOf(t)).filter(i => i >= 0);
    if (at < 0 && !offsets.length) return;
    const score = (at >= 0 ? 4 : 0) + offsets.length;
    const begin = Math.max(0, (at >= 0 ? at : Math.min(...offsets)) - 120);
    hits.push({source, text:(begin ? '…' : '') + text.slice(begin, begin + 640) + (begin + 640 < text.length ? '…' : ''), score});
  }
  return {add, results: (): LocalHit[] => hits.sort((a,b) => b.score - a.score).slice(0,5)
    .map(({source,text}) => ({source:{...source,quote:text},text}))};
}
