import { entryKeyOf } from '../../shared/languages';
import { translationIdentity } from '../../shared/knowledge';
import { isSentenceRange, sentenceId } from '../../shared/vocab';
import { contextIdentity } from '../../lib/vault/format';
import { selectionSourceMode } from '../selectionMaterial';
import type { Item } from './content/context';

export function bookmarkKey(kind: 'saveWord' | 'saveSentence' | 'savePoint', item: Item) {
  if (kind === 'savePoint' && item.messageId) return JSON.stringify(['answer', item.conversationId, item.messageId]);
  const video = item.videoId && item.trackId && item.trackLang && item.trackKind && item.startMs !== undefined
    ? {videoId:item.videoId, trackId:item.trackId, trackLang:item.trackLang, trackKind:item.trackKind, startMs:item.startMs} : null;
  if (kind === 'saveWord') {
    const entry = entryKeyOf(item.trackLang || item.lang || 'und', item.word || '');
    const context = contextIdentity({sourceType:video ? 'video' : 'web', video, sentence:item.text, url:item.url || ''});
    return JSON.stringify(['word', entry, context]);
  }
  if (video) return JSON.stringify(['sentence', sentenceId(video, item.text, isSentenceRange(item) ? item : undefined)]);
  const target = item.targetLang!;
  return JSON.stringify(['translation', translationIdentity({text:item.text, url:item.url || '', title:item.title},
    selectionSourceMode(item,target), target)]);
}
