import { initDisplayLanguage, localize, message, onDisplayLanguageChange, setLocalizedAttribute, setText } from '@/shared/i18n';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';
import { uiIcon } from '@/shared/uiControls';
import { onAppearanceChange } from '@/shared/appearance';
import './style.css';

const audio = document.querySelector('audio')!;
const button = document.querySelector('button')!;
const status = document.querySelector<HTMLElement>('[role=status]')!;
const src = new URLSearchParams(location.search).get('src');

function update() {
  const failed = !!audio.error || button.dataset.failed === 'true';
  const playing = !audio.paused && !audio.ended;
  const label = message(failed ? '重试' : '词典发音');
  button.innerHTML = uiIcon(failed ? 'reset' : playing ? 'stop' : 'speaker');
  setLocalizedAttribute(button, 'aria-label', label);
  setLocalizedAttribute(button, 'title', label);
  setText(status, failed ? message('音频加载失败') : '');
  button.setAttribute('aria-pressed', String(playing));
}

if (isDictionaryAudioUrl(src)) audio.src = src;
else { button.disabled = true; button.dataset.failed = 'true'; }
button.onclick = async () => {
  if (!audio.paused) { audio.pause(); return; }
  if (audio.error || button.dataset.failed === 'true') audio.load();
  delete button.dataset.failed;
  audio.currentTime = 0;
  try { await audio.play(); }
  catch { button.dataset.failed = 'true'; }
  update();
};
for (const event of ['playing','pause','ended','error']) audio.addEventListener(event, update);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); parent.postMessage({type:'pd-audio-close'}, '*'); }
});
onAppearanceChange(theme => { document.documentElement.dataset.pdTheme = theme; });
update();
onDisplayLanguageChange(() => localize(document));
void initDisplayLanguage();
