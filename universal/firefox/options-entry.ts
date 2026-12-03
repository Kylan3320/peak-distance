import '../../shared/theme.css';
import '../../shared/mobileSettings.css';
import './disclosures.css';
import './controlFrames.css';
import { icon } from '../android/web/icons';
import { mountFirefoxServices } from './service-settings';
import { TARGET_LANGUAGES, langDisplayName } from '../../shared/languages';
import { preferences, type Preferences } from './content/context';

function get<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
get('disconnect').innerHTML = icon('unlink');
mountFirefoxServices(get<HTMLDetailsElement>('firefox-services'));

const fields = get<HTMLFieldSetElement>('preferences');
const target = fields.querySelector<HTMLSelectElement>('[name=targetLang]')!;
const smaller = get<HTMLButtonElement>('smaller'), larger = get<HTMLButtonElement>('larger');
const sizeRead = get<HTMLOutputElement>('caption-size');
const status = get('preference-result');
for (const lang of ['zh-Hans','zh-Hant',...TARGET_LANGUAGES.filter(lang => lang !== 'zh')]) {
  target.add(new Option(langDisplayName(lang),lang));
}

function render(data: Preferences) {
  document.documentElement.dataset.pdTheme = data.theme;
  if (![...target.options].some(option => option.value === data.targetLang)) {
    target.add(new Option(langDisplayName(data.targetLang),data.targetLang));
  }
  target.value = data.targetLang;
  for (const input of fields.querySelectorAll<HTMLInputElement>('input[name]')) {
    const value = data[input.name as keyof Preferences];
    input.checked = input.type === 'radio' ? input.value === value : value === true;
  }
  sizeRead.value = String(data.captionSize);
  smaller.disabled = data.captionSize <= 12;
  larger.disabled = data.captionSize >= 25;
}

let saved: Preferences | undefined;
async function sync(patch?: Partial<Preferences>) {
  fields.disabled = true;
  const result = await preferences(patch);
  if (result.data) saved = result.data;
  if (saved) render(saved);
  status.textContent = result.data ? '' : result.message || 'Firefox 设置暂不可用';
  fields.disabled = !saved;
}
fields.addEventListener('change', event => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement) || !input.name) return;
  void sync({[input.name]:input instanceof HTMLInputElement && input.type==='checkbox' ? input.checked : input.value});
});
smaller.onclick = () => {if (saved) void sync({captionSize:saved.captionSize-1});};
larger.onclick = () => {if (saved) void sync({captionSize:saved.captionSize+1});};
browser.storage.onChanged.addListener((changes,area) => {
  if (area !== 'local' || !saved || fields.disabled || !changes.captionSize) return;
  void sync();
});
void sync();

const fallback = get<HTMLInputElement>('aiLookupFallback');
const fallbackStatus = get('lookup-result');
void browser.storage.local.get('aiLookupFallback').then(stored => {
  fallback.checked = stored.aiLookupFallback === true;
  fallback.disabled = false;
}, () => { fallbackStatus.textContent = '无法读取 AI 查词设置，请重新打开设置页'; });
fallback.onchange = async () => {
  const enabled = fallback.checked;
  fallback.disabled = true;
  try {
    await browser.storage.local.set({aiLookupFallback:enabled});
    fallbackStatus.textContent = '';
  } catch {
    fallback.checked = !enabled;
    fallbackStatus.textContent = '未能保存 AI 查词设置，请重试';
  } finally { fallback.disabled = false; }
};
