import { buildSubtitleUnits, joinSubtitleLines, platformLineForPart, fitScreenLines, lineLength, type DisplayUnit } from '../../../shared/subtitleLines';
import type { SourceFragment, SubtitleViews } from '../../../shared/protocol';
import { cueIndexAt } from '../../../shared/cues';
import { collapseWhitespace } from '../../../shared/vocab';
import type { SubtitleTranslationRecord } from '../../../shared/messages';

export function predict(passages: string[], signal: AbortSignal): Promise<string[]> {
  if (signal.aborted) return Promise.resolve([]);
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    const channel = new MessageChannel();
    let done = false;
    function finish(results: string[] = []) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      channel.port1.postMessage('cancel');
      channel.port1.close();
      frame.remove();
      resolve(results);
    }
    const cancel = () => finish();
    const timer = setTimeout(cancel, 20_000);
    signal.addEventListener('abort', cancel, { once: true });
    channel.port1.onmessage = e => finish(Array.isArray(e.data) ? e.data : []);
    const runtime: { getURL(path: string): string } = browser.runtime;
    const src = runtime.getURL('predictor.html');
    frame.onload = () => frame.contentWindow?.postMessage(passages, new URL(src).origin, [channel.port2]);
    frame.onerror = cancel;
    frame.src = src;
    document.documentElement.append(frame);
  });
}

export function layout(views: SubtitleViews, translated: SourceFragment[], lang: string, target: string,
    frozen: Map<number, readonly DisplayUnit[]>, records: Map<number, SubtitleTranslationRecord>) {
  const {blocks, blockRanges, cues} = views;
  const {unitsByBlock, partsByCue} = buildSubtitleUnits(blocks, blockRanges, cues, lang, target, frozen);
  const lines = partsByCue.map(parts => parts.map(p => {
    const text = platformLineForPart(p,blocks,translated);
    return text && lineLength(text,target) <= p.budget ? text : undefined;
  }));
  const legacy = cues.map(c => JSON.stringify([c.start,collapseWhitespace(c.text)]));
  const counts = new Map<string,number>();
  for (const key of legacy) counts.set(key,(counts.get(key) ?? 0)+1);
  const line = (cue: number, part: number) => records.get(cue)?.lines[part] || lines[cue]?.[part];
  const rows = cues.map((c, i) => {
    return { ...c, uniqueLegacyCue:counts.get(legacy[i]!) === 1,
      get translation() {
        const full = records.get(i)?.full;
        if (full) return full;
        const parts = partsByCue[i]!.map((_,p) => line(i,p));
        return parts.length && parts.every((s): s is string => !!s) ? joinSubtitleLines(parts,target) : '';
      } };
  });
  const units = unitsByBlock.flatMap((group, block) => group.filter(u => u.dur > 0).map(u => {
    return { ...u, block, blockEnd: Math.min(blocks[block]!.start + blocks[block]!.dur, blocks[block+1]?.start ?? Infinity) };
  }));
  function screen(unit: DisplayUnit) {
    const fits = fitScreenLines(unit,target,line);
    return fits.some(p => p.text) ? joinSubtitleLines(fits.map(p => p.text || '…'),target)
      : fits.some(p => p.overflow) ? '这部分译文超出本屏字数' : '';
  }
  function freeze(block: number) {
    if (frozen.has(block)) return;
    const base = blockRanges[block]!.from;
    frozen.set(block, unitsByBlock[block]!.map(u => ({ ...u, from: u.from - base, to: u.to - base })));
  }
  return { rows, units, freeze, screen, line, partsByCue, platform:lines, at: (ms: number) => cueIndexAt(units, ms) };
}
