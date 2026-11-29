import { initDisplayLanguage, localize, onDisplayLanguageChange } from '@/shared/i18n';
import './style.css';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';

const audio = document.querySelector('audio')!;
const failure = document.querySelector<HTMLDivElement>('#failure')!;
const retry = document.querySelector('button')!;
const src = new URLSearchParams(location.search).get('src') ?? '';
// Measure content, not the iframe viewport, so hidden errors reserve no space.
new ResizeObserver(() => {
  parent.postMessage({type:'pd-audio-size', height:Math.ceil(document.body.getBoundingClientRect().height)}, '*');
}).observe(document.body);
// This web-accessible page only plays the dictionary's own media, never arbitrary URLs.
if (isDictionaryAudioUrl(src)) audio.src = src;
else { failure.hidden = false; retry.hidden = true; }
audio.addEventListener('error', () => { failure.hidden = false; });
audio.addEventListener('playing', () => { failure.hidden = true; });
retry.addEventListener('click', () => {
  failure.hidden = true;
  audio.load();
  void audio.play().catch(() => { failure.hidden = false; });
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); parent.postMessage({type:'pd-audio-close'}, '*'); }
}, true);
onDisplayLanguageChange(() => localize(document));
void initDisplayLanguage();
