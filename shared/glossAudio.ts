import { isDictionaryAudioUrl } from './dictionaryAudio';
import { message, setLocalizedAttribute } from './i18n';

/** The same isolated pronunciation control for page and extension-document glosses. */
export function glossAudio(container: HTMLElement, dismiss: () => void) {
  let frame: HTMLIFrameElement | undefined;

  function onMessage(event: MessageEvent) {
    if (frame && event.source === frame.contentWindow && event.origin === new URL(frame.src).origin
      && event.data?.type === 'pd-audio-close') dismiss();
  }
  function clear() {
    if (!frame) return;
    window.removeEventListener('message', onMessage);
    frame.remove();
    frame = undefined;
  }
  function show(url: string | undefined, word: string) {
    clear();
    if (!isDictionaryAudioUrl(url)) return;
    frame = document.createElement('iframe');
    frame.src = browser.runtime.getURL('/dictionary-audio.html') + '?src=' + encodeURIComponent(url);
    setLocalizedAttribute(frame, 'title', message('播放 {word} 的发音', {word}));
    container.append(frame);
    window.addEventListener('message', onMessage);
  }
  function focus() {
    if (!frame) return false;
    frame.focus();
    return true;
  }
  return {show, clear, focus};
}
