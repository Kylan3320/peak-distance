import { classifyRangeIn, inlineRunContainer } from '../../../shared/selection';
import { detectTextLanguage } from '../../../shared/tokenize';
import { isLanguageTag, normalizeLangTag } from '../../../shared/languages';
import type { LibraryItem } from '../../android/web/library';
import type { LearningResult } from '../../../shared/vocab';

export type Item = LibraryItem & {
  uniqueLegacyCue?: boolean;
  lang?: string;
  targetLang?: string;
  question?: string;
  conversationId?: string;
  messageId?: string;
};
export interface ReplyData {
  word?: boolean;
  context?: boolean;
  sentence?: boolean;
  point?: boolean;
  status?: string;
  note?: string;
  theme?: string;
  autoPause?: boolean;
  translation?: string | boolean;
  targetLang?: string;
  definition?: string;
  result?: LearningResult;
  source?: string;
  phonetic?: string;
  audioUrl?: string;
  conversationId?: string;
  messageId?: string;
  answer?: string;
  draft?: boolean;
}
export interface Reply {
  status: 'ok' | 'pending' | 'saved' | 'error';
  message?: string;
  data?: ReplyData;
}
export type Command = 'saveWord' | 'saveSentence' | 'savePoint' | 'state' | 'ask' | 'lookup';
export async function command(kind: Command, item: Item): Promise<Reply> {
  try {
    if (item.videoId && item.trackId && !document.dispatchEvent(new Event('peak-distance-track-check', {cancelable:true})))
      return {status:'error',message:'字幕轨道已更换，请重新选择原句'};
    const reply = await browser.runtime.sendMessage({ type: 'pd-command', kind, item }) as Reply | undefined;
    return reply ?? { status: 'error', message: '扩展后台未响应，请刷新页面重试' };
  } catch {
    return { status: 'error', message: '无法连接扩展后台，请刷新页面重试' };
  }
}

export interface SelectionRef {
  word?: Item;
  excerpt: Item;
  focus: Item;
}
const clean = (s: string) => s.replace(/\s+/gu, ' ').trim();
const privateText = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
export function pageSelection(range: Range): SelectionRef | undefined {
  const start = inlineRunContainer(range.startContainer);
  const end = inlineRunContainer(range.endContainer);
  const raw = clean(range.toString());
  if (!raw || !start || !end || start.closest(privateText) || end.closest(privateText)
      || range.startContainer.getRootNode() !== document || range.endContainer.getRootNode() !== document) return;
  const first = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement!;
  if (first.closest(privateText)) return;
  let url = location.href, title = document.title;
  if (/(^|\.)(x|twitter)\.com$/.test(location.hostname)) {
    const post = first.closest('article');
    if (!post || post !== end.closest('article')) return;
    const anchors = [...post.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')]
      .filter(a => a.closest('article') === post && /\/(?:i\/web|[\w]+)\/status\/\d+\/?$/.test(a.pathname) && a.origin === location.origin);
    const link = anchors.find(a => a.querySelector('time')) ?? anchors[0];
    if (!link) return;
    url = link.origin + link.pathname;
    title = clean(post.querySelector('[data-testid="User-Name"]')?.textContent || '') || title;
  }
  const markup = first.closest('[lang]')?.getAttribute('lang');
  const lang = isLanguageTag(markup) ? normalizeLangTag(markup) : detectTextLanguage(raw) || 'und';
  const info = classifyRangeIn(start, range, lang, { crossesBlock: start !== end });
  if (!info) return;
  const excerpt: Item = { title, url, text: raw, lang };
  if (!info.hasWord || info.kind === 'sentence') return { excerpt, focus: excerpt };
  const word: Item = { ...excerpt, word: info.expression || raw, text: clean(info.sentence || raw) };
  return { word, excerpt, focus: { ...word, word: raw } };
}
