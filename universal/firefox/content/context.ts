import { classifyRangeIn, inlineRunContainer } from '../../../shared/selection';
import { detectTextLanguage } from '../../../shared/tokenize';
import { inheritedLanguage } from '../../../shared/languages';
import type { LibraryItem } from '../../android/web/library';
import type { LearningResult } from '../../../shared/vocab';
import type { SubtitleTranslationFailure, SubtitleTranslationItem, SubtitleTranslationRecord, SubtitleVariant } from '../../../shared/messages';
import type { SelectionTranslationService } from '../../../shared/translationService';

export type TranslationMode = 'regular' | 'ai';
export interface Preferences {
  captionSize: number;
  theme: 'minimal' | 'classic';
  markingEnabled: boolean;
  autoPause: boolean;
  translation: boolean;
  targetLang: string;
  translationMode: TranslationMode;
  selectionTranslationMode: TranslationMode;
}

export type Item = LibraryItem & {
  question?: string;
  lookupId?: string;
  translationMode?: TranslationMode;
  translationService?: SelectionTranslationService;
  languageEvidence?: 'element' | 'heuristic' | 'track';
  detectedLang?: string;
  cueCount?: number;
  purpose?: 'selection' | 'subtitle';
  history?: {role:'user' | 'assistant'; content:string}[];
  revision?: string;
  variant?: SubtitleVariant;
  items?: SubtitleTranslationItem[];
};
export interface ReplyData {
  word?: boolean;
  context?: boolean;
  sentence?: boolean;
  point?: boolean;
  status?: string;
  note?: string;
  translation?: string;
  targetLang?: string;
  definition?: string;
  result?: LearningResult;
  source?: string;
  translationService?: SelectionTranslationService;
  detectedLang?: string;
  phonetic?: string;
  audioUrl?: string;
  conversationId?: string;
  messageId?: string;
  answer?: string;
  translations?: SubtitleTranslationRecord[];
  failure?: SubtitleTranslationFailure;
  failures?: Record<number,SubtitleTranslationFailure>;
  error?: string;
  httpStatus?: number;
  retryAt?: number;
}
export interface Reply {
  queue?: 'failed' | 'absent';
  status: 'ok' | 'pending' | 'saved' | 'error';
  message?: string;
  data?: ReplyData;
}
export type Command = 'saveWord' | 'saveSentence' | 'savePoint' | 'state' | 'ask' | 'lookup';
async function requestPreferences(kind: string, item: object): Promise<{status:string; data?:Preferences; message?:string}> {
  try {
    return await browser.runtime.sendMessage({type:'pd-command', kind, item})
      ?? {status:'error',message:'扩展后台未响应，请刷新页面重试'};
  } catch {
    return {status:'error',message:'无法读取 Firefox 扩展设置，请重新打开页面'};
  }
}
export function preferences(patch?: Partial<Preferences>) {
  return requestPreferences(patch ? 'setPreferences' : 'preferences', patch ?? {});
}
export function videoPreferences(videoId: string, mode?: TranslationMode) {
  return requestPreferences('videoPreferences', {videoId, mode});
}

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
export function pageSelection(range: Range, selectedText: string): SelectionRef | undefined {
  const start = inlineRunContainer(range.startContainer);
  const end = inlineRunContainer(range.endContainer);
  const raw = selectedText.trim();
  if (!raw || !start || !end || start.closest(privateText) || end.closest(privateText)
      || range.startContainer.getRootNode() !== document || range.endContainer.getRootNode() !== document) return;
  const first = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement!;
  if (first.closest(privateText)) return;
  let url = location.href, title = document.title;
  if (/(^|\.)(x|twitter)\.com$/.test(location.hostname)) {
    const post = first.closest('article');
    if (!post || post !== end.closest('article')) return;
    // X's guest pages link from x.com to m.x.com with app-launch query parameters.
    const anchors = [...post.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')]
      .filter(a => a.closest('article') === post && a.protocol === 'https:' &&
        /^(?:(?:m|www|mobile)\.)?(?:x|twitter)\.com$/i.test(a.hostname) &&
        /^\/(?:i\/web|\w+)\/status\/\d+\/?$/.test(a.pathname));
    const paths = new Set(anchors.map(a => a.pathname.replace(/\/$/, '')));
    const link = anchors.find(a => a.querySelector('time')) ??
      anchors.find(a => a.pathname.replace(/\/$/, '') === location.pathname.replace(/\/$/, '')) ??
      (paths.size === 1 ? anchors[0] : undefined);
    if (!link) return;
    url = 'https://x.com' + link.pathname.replace(/\/$/, '');
    title = clean(post.querySelector('[data-testid="User-Name"]')?.textContent || '') || title;
  }
  const markup = inheritedLanguage(first);
  const lang = markup || detectTextLanguage(raw) || 'und';
  const info = classifyRangeIn(start, range, lang, { crossesBlock: start !== end });
  if (!info) return;
  const excerpt: Item = { title, url, text:raw, lang, languageEvidence:markup ? 'element' : 'heuristic' };
  if (!info.hasWord || info.kind === 'sentence') return { excerpt, focus: excerpt };
  const word: Item = { ...excerpt, word:info.expression || clean(raw), text:clean(info.sentence || raw) };
  return { word, excerpt, focus: { ...word, word:clean(raw) } };
}
