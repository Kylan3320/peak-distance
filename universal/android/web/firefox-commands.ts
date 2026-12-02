import { isLanguageTag, normalizeLangTag, primaryOfLang } from '@/shared/languages';
import type { mountChat } from './chat';
import type { LibraryItem, mountLibrary } from './library';

export interface FirefoxCommand {
  id: string;
  kind: 'state' | 'saveWord' | 'saveSentence' | 'savePoint' | 'lookup' | 'ask' | 'vocabIndex';
  item: LibraryItem & { question?: string };
}
type Reply = { status: 'ok' | 'saved' | 'error'; data?: object; message?: string };

export function createFirefoxHandler(
  library: ReturnType<typeof mountLibrary>, chat: ReturnType<typeof mountChat>,
  preferences: () => { theme: string; translation: boolean; autoPause: boolean; markingEnabled?: boolean },
) {
  const active = new Map<string, Promise<Reply>>();
  async function run({ id, kind, item }: FirefoxCommand): Promise<Reply> {
    await library.ready;
    if (kind === 'vocabIndex') {
      const { theme, markingEnabled = true } = preferences();
      return { status: 'ok', data: { enabled: markingEnabled, theme, items: markingEnabled ? library.vocabIndex() : [] } };
    }
    if (!id || typeof item?.text !== 'string') throw Error('缺少请求标识或原文');
    const lang = normalizeLangTag(item.trackLang || item.lang || 'und');
    const pref = library.preference();
    const targetLang = isLanguageTag(item.targetLang) ? item.targetLang :
      pref.comprehensionOverrides[lang] || pref.comprehensionOverrides[primaryOfLang(lang)] || pref.defaultComprehensionLang;
    const prefs = { ...preferences(), targetLang };
    function state() {
      if (!item.text.trim()) return prefs;
      const entry = library.wordRecord(item);
      const savedSelection = Boolean(library.selectionPoint(item, targetLang));
      return {
        ...prefs, word: Boolean(entry), context: library.hasWordContext(item),
        status: entry?.status ?? null, note: entry?.note ?? '',
        sentence: item.videoId ? library.hasSentence(item) : savedSelection,
        point: item.conversationId && item.messageId ?
          library.hasPoint('answer-' + item.conversationId + '-' + item.messageId) : savedSelection,
      };
    }
    switch (kind) {
      case 'state': return { status: 'ok', data: state() };
      case 'lookup': {
        if (item.word) {
          const vaultId = library.identity();
          const hit = await chat.lookup(item, targetLang);
          if (library.hasWordContext(item)) {
            await library.fillWord({ ...item, definition: hit.definition, result: hit.result }, vaultId);
          }
          return { status: 'ok', data: hit };
        }
        return { status: 'ok', data: { translation: await chat.translate(item.text, lang, targetLang), source: 'Google 翻译' } };
      }
      case 'ask': {
        const data = await chat.askFirefox(id, item, item.question || '');
        return { status: 'ok', data, ...(data.draft && { message: '草稿已保存在 APK 的历史对话。配置 AI 服务后即可发送。' }) };
      }
      case 'saveWord':
        await library.saveWord(item, id);
        break;
      case 'saveSentence':
        if (item.videoId) await library.saveSentence(item, id);
        else await library.saveSelection(item, targetLang, id);
        break;
      case 'savePoint':
        if (item.messageId && item.conversationId) {
          if (!(await library.commandReceipt(id))) {
            await library.savePoint(chat.answerPoint(item.conversationId, item.messageId), id);
          }
        } else await library.saveSelection(item, targetLang, id);
        break;
      default: throw Error('无法识别 Firefox 请求');
    }
    return { status: 'saved', data: state() };
  }
  return (command: FirefoxCommand) => {
    const existing = active.get(command.id);
    if (existing) return existing;
    const task = run(command)
      .catch((e): Reply => ({ status: 'error', message: e instanceof Error ? e.message : String(e) }))
      .finally(() => active.delete(command.id));
    active.set(command.id, task);
    return task;
  };
}
