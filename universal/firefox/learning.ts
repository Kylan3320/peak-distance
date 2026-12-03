import { chatCompletionStream } from '../../lib/aiClient';
import { getAiConfig } from '../../lib/aiTransport';
import { lookupOnline, type LookupRequestContext } from '../../lib/lookupService';
import { queryTranslation } from '../../lib/regularTranslation';
import { translateSubtitleBatch, validSubtitleItems } from '../../lib/subtitleLineTranslation';
import { queryAiText } from '../../lib/translationLearning';
import { AI_PRESETS, validateAiProfile } from '../../shared/aiConfig';
import { buildChatMessages, CHAT_MATERIAL_BUDGET_CHARS, CHAT_QUESTION_MAX_CHARS,
  snapshotChars, trimHistory, type HistoryPair } from '../../shared/chat';
import { isLanguageTag, normalizeLangTag } from '../../shared/languages';
import type { SubtitleTranslationReply } from '../../shared/messages';
import { DEFAULT_SETTINGS, validSetting, type Settings } from '../../shared/settings';
export { bookmarkKey } from './bookmarkIdentity';
import { generalMeaning } from '../../shared/vocab';
import type { Item as PageItem } from './content/context';
import { selectionMaterial, selectionSourceMode } from '../selectionMaterial';

type Item = PageItem & {intent?: LookupRequestContext['intent']; cueCount?: number};
const ok = <T>(data: T) => ({status: 'ok' as const, data});
const error = (message: string) => ({status: 'error' as const, message});

// This is the entire page-writable surface. Store independent keys to preserve
// concurrent edits from the settings page and the subtitle player.
const preferenceKeys = {
  theme: 'appearanceTheme', autoPause: 'autoPause', translation: 'bilingualEnabled', captionSize:'captionSize',
  targetLang: 'defaultComprehensionLang', translationMode: 'translationMode',
  selectionTranslationMode: 'selectionTranslationMode', markingEnabled: 'markingEnabled',
} as const;

async function preferences() {
  const settings = await browser.storage.local.get([...Object.keys(DEFAULT_SETTINGS), 'autoPause', 'captionSize']);
  const checked = Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([key, fallback]) =>
    [key, validSetting(key, settings[key]) ? settings[key] : fallback])) as unknown as Settings;
  const publicValues = {
    theme: checked.appearanceTheme, autoPause: settings.autoPause === true,
    translation: checked.bilingualEnabled, targetLang: checked.defaultComprehensionLang,
    translationMode: checked.translationMode, selectionTranslationMode: checked.selectionTranslationMode,
    markingEnabled: checked.markingEnabled,
    captionSize: validCaptionSize(settings.captionSize) ? settings.captionSize : 15,
  };
  return {checked, publicValues};
}

function validCaptionSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 12 && value <= 25;
}

async function setPreferences(input: object) {
  const change: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(preferenceKeys, key)) return error('无效的观看设置');
    const stored = preferenceKeys[key as keyof typeof preferenceKeys];
    if (stored === 'autoPause' ? typeof value !== 'boolean' : stored === 'captionSize' ? !validCaptionSize(value) : !validSetting(stored, value))
      return error('无效的观看设置');
    change[stored] = value;
  }
  await browser.storage.local.set(change);
  return ok((await preferences()).publicValues);
}

const failures: Record<string, string> = {
  'no-key': '请先在 Firefox 扩展设置中配置 AI 服务',
  'invalid-config': '请在 Firefox 扩展设置中检查 AI 地址、模型和密钥',
  permission: '请在 Firefox 扩展设置中授权访问 AI 服务地址',
  auth: 'AI 服务未通过认证，请检查 Firefox 扩展设置中的密钥',
  restricted: '翻译服务暂时限流，请稍后再试',
  'rate-limit': 'AI 服务暂时限流，请稍后再试',
  'not-found': '词典未收录这个词',
  network: '无法连接服务，请检查网络后重试',
  interrupted: '回答传输中断，请重试',
  truncated: '回答超过模型输出上限，请缩小问题范围',
  timeout: '请求超时，请重试',
  'bad-response': '服务暂未返回可用结果，请重试',
};
function failed(result: {error: string; detail?: string; retryAt?: number; httpStatus?: number}) {
  const message = result.detail === 'line-budget' ? '译文超过本屏字数上限'
    : failures[result.error] || '请求未完成，请重试';
  return {...error(message), data: {error: result.error, retryAt: result.retryAt, httpStatus: result.httpStatus}};
}

function subtitleReply(reply: SubtitleTranslationReply) {
  if (reply.ok) return ok(reply);
  return {...failed(reply), data: reply};
}

async function lookup(item: Item) {
  const {checked: settings} = await preferences();
  const language = item.trackLang ?? item.lang ?? 'und';
  const targetLang = item.targetLang ?? settings.defaultComprehensionLang;
  if (!isLanguageTag(language) || !validSetting('defaultComprehensionLang', targetLang))
    return error('请选择有效的原文语言和目标语言');
  const lang = {source: normalizeLangTag(language), target: normalizeLangTag(targetLang)};
  const text = typeof item.text === 'string' ? item.text.trim() : '';
  if (item.word !== undefined) {
    if (typeof item.word !== 'string' || !item.word.trim()) return error('请选择要查询的词');
    const intent = item.intent ?? 'active';
    if (!['active', 'hover', 'preview', 'prefetch'].includes(intent)) return error('无效的查词操作');
    const config = settings.aiLookupFallback && intent === 'active' ? await getAiConfig() : undefined;
    const aiFallback = config && {enabled: true, config: validateAiProfile(config) ? null : config};
    const reply = await lookupOnline(item.word, settings, undefined, undefined, {lang, sentence: text, intent, aiFallback});
    if (!reply.ok) return failed(reply);
    const result = reply.result;
    const source = result.kind === 'dictionary' ? (result.entry.source === 'cambridge' ? '剑桥英汉' : '有道')
      : result.kind === 'ai-definition' ? 'AI 释义' : translationLabel(result.source);
    return ok({result, source, definition: generalMeaning(result), degraded: reply.degraded,
      ...(result.kind === 'dictionary' && {phonetic: result.entry.phonetic, audioUrl: result.entry.audioUrl})});
  }

  if (item.purpose !== undefined && !['selection', 'subtitle'].includes(item.purpose))
    return error('无效的翻译操作');
  const subtitle = item.purpose === 'subtitle';
  const mode = item.translationMode ?? (subtitle ? settings.translationMode : settings.selectionTranslationMode);
  if (mode !== 'regular' && mode !== 'ai') return error('请选择常规翻译或 AI 翻译');
  const signal = new AbortController().signal;
  if (subtitle) {
    if (typeof item.videoId !== 'string' || !item.videoId || typeof item.trackId !== 'string' || !item.trackId ||
        typeof item.revision !== 'string' || !item.revision || !['A','B'].includes(item.variant ?? '') ||
        !validSubtitleItems(item.items)) return error('字幕时间或分行信息不完整，请重新读取字幕');
    const config = mode === 'ai' ? await getAiConfig() : undefined;
    if (config && !config.apiKey) return failed({error: 'no-key'});
    if (config && validateAiProfile(config)) return failed({error: 'invalid-config'});
    const reply = await translateSubtitleBatch({videoId: item.videoId, trackId: item.trackId,
      revision: item.revision, variant: item.variant!, ...lang}, item.items, signal, config);
    return subtitleReply(reply);
  }
  if (!text) return error('请选择要翻译的原文');
  const requestedSource = selectionSourceMode(item, lang.target);
  const source = requestedSource === 'und' ? 'auto' : requestedSource;
  const reply = mode === 'ai' ? await queryAiText(text, source, lang.target, signal)
    : await queryTranslation(text, source, lang.target, signal);
  if (!reply.ok) return failed(reply);
  return ok({translation: reply.text, translationService: reply.source, source: translationLabel(reply.source),
    targetLang: lang.target, detectedLang: reply.detectedLang});
}

function translationLabel(service: import('../../shared/translationService').SelectionTranslationService) {
  if (service === 'google-gtx') return 'Google 翻译';
  if (service === 'browser-native') return '浏览器翻译';
  return AI_PRESETS[service.slice(3) as keyof typeof AI_PRESETS].label;
}

async function ask(item: Item) {
  const question = typeof item.question === 'string' ? item.question.trim() : '';
  if (!question) return error('请先输入问题');
  if (question.length > CHAT_QUESTION_MAX_CHARS) return error('问题过长，请缩短后重试');
  if (typeof item.text !== 'string' || !item.text.trim()) return error('请选择要提问的原文');
  const selection = selectionMaterial(item);
  if (!selection) return error('无法识别原文来源，请重新选择');
  if (snapshotChars(selection.material.blocks) > CHAT_MATERIAL_BUDGET_CHARS)
    return error('材料过长，请缩短选区');
  const history: HistoryPair[] = [];
  const turns = item.history ?? [];
  if (!Array.isArray(turns) || turns.length % 2 !== 0) return error('问答历史不完整');
  for (let i = 0; i < turns.length; i += 2) {
    const u = turns[i], a = turns[i + 1];
    if (u?.role !== 'user' || typeof u.content !== 'string' || a?.role !== 'assistant' || typeof a.content !== 'string')
      return error('问答历史不完整');
    history.push({question: u.content, answer: a.content, scopeLabel: '前次选区'});
  }
  const config = await getAiConfig();
  if (!config.apiKey) return failed({error: 'no-key'});
  if (validateAiProfile(config)) return failed({error: 'invalid-config'});
  const messages = buildChatMessages({responseLanguage: 'zh-Hans', snapshot: null,
    segment: {index: 0, ...selection.material}, question, quote: selection.quote, history: trimHistory(history)});
  const signal = AbortSignal.timeout(180_000);
  const answer = await chatCompletionStream(config, messages, {signal});
  if (!answer.ok) return failed(signal.aborted ? {error: 'timeout'} : answer);
  return ok({answer: answer.text, provider: config.provider, conversationId: item.conversationId || crypto.randomUUID(), messageId: crypto.randomUUID()});
}

/** Called by the extension background after sender and message-size validation. */
export async function learningRequest(kind: string, item: Item | Record<string, unknown>) {
  if (kind === 'preferences') return ok((await preferences()).publicValues);
  if (kind === 'setPreferences') return setPreferences(item);
  if (kind === 'lookup') return lookup(item as Item);
  if (kind === 'ask') return ask(item as Item);
  return error('未知的学习操作');
}
