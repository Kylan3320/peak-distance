import { isLanguageTag, normalizeLangTag, primaryOfLang } from '@/shared/languages';
import type { ArchivedTurn } from './chat-record';
import type { LibraryItem, mountLibrary } from './library';

export type FirefoxCommand =
  | { id: string; kind: 'state' | 'saveWord' | 'enrichWord' | 'enrichSelection' | 'saveSentence' | 'savePoint' | 'vocabIndex'; item: LibraryItem }
  | { id: string; kind: 'archiveTurn'; item: ArchivedTurn };
type Reply = { status: 'ok' | 'saved' | 'error'; data?: object; message?: string };

export function createFirefoxHandler(library: ReturnType<typeof mountLibrary>) {
  const active = new Map<string, Promise<Reply>>();
  async function run({ id, kind, item }: FirefoxCommand): Promise<Reply> {
    await library.ready;
    if (kind === 'vocabIndex') return { status: 'ok', data: { items: library.vocabIndex() } };
    if (!id || typeof item?.text !== 'string') throw Error('缺少请求标识或原文');
    const lang = normalizeLangTag(item.trackLang || item.lang || 'und');
    const pref = library.preference();
    const targetLang = isLanguageTag(item.targetLang) ? item.targetLang :
      pref.comprehensionOverrides[lang] || pref.comprehensionOverrides[primaryOfLang(lang)] || pref.defaultComprehensionLang;
    function state() {
      if (!item.text.trim()) return {};
      const entry = library.wordRecord(item);
      const savedSelection = Boolean(library.selectionPoint(item, targetLang));
      return {
        word: Boolean(entry), context: library.hasWordContext(item),
        status: entry?.status ?? null, note: entry?.note ?? '',
        sentence: item.videoId ? library.hasSentence(item) : savedSelection,
        point: item.conversationId && item.messageId ?
          library.hasPoint('answer-' + item.conversationId + '-' + item.messageId) : savedSelection,
      };
    }
    switch (kind) {
      case 'state': return { status: 'ok', data: state() };
      case 'archiveTurn':
        await library.archiveTurn(item, id);
        break;
      case 'enrichWord':
        await library.fillWord(item, library.identity(), id);
        break;
      case 'enrichSelection':
        if (item.videoId) throw Error('此操作只补全网页或帖子的已收藏选段');
        await library.saveSelection(item, targetLang, id, 'enrich');
        break;
      case 'saveWord':
        await library.saveWord(item, id);
        break;
      case 'saveSentence':
        if (item.videoId) await library.saveSentence(item, id);
        else await library.saveSelection(item, targetLang, id);
        break;
      case 'savePoint':
        if (item.messageId || item.conversationId) {
          if (!item.messageId || !item.conversationId) throw Error('缺少回答标识');
          await library.saveAnswerPoint(item.conversationId, item.messageId, id);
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
