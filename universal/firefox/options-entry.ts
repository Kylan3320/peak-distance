import '../../shared/theme.css';
import { aiSettingsMarkup, mountAiSettings } from '../../shared/aiSettingsView';
import type { AiReasoningEffort } from '../../shared/aiConfig';
import { uiIcon } from '../../shared/uiControls';
import { localize } from '../../shared/i18n';
import { TARGET_LANGUAGES, langDisplayName } from '../../shared/languages';
import { preferences, type Preferences } from './content/context';

function get<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const aiRoot = get('learning-ai');
aiRoot.innerHTML = aiSettingsMarkup;
localize(aiRoot);

// Keep the same editor, provider authorization and writes as desktop. Only the
// arrangement of its existing controls differs on the phone.
const quick = get('ai-quick'), slider = get('ai-slider'), picker = get('ai-model-picker');
const entry = get<HTMLButtonElement>('ai-model-entry');
const providerName = document.createElement('small');
providerName.className = 'active-provider';
entry.prepend(providerName);
entry.insertAdjacentHTML('beforeend',uiIcon('expand'));
entry.setAttribute('aria-controls','ai-model-picker');
get('ai-fast').append('Fast');
const pickerTitle = get('ai-model-label');
pickerTitle.classList.add('ui-sr-only');

function disclosure(panel: HTMLElement) {
  const fold = document.createElement('div'), clip = document.createElement('div');
  fold.className = 'fold';
  clip.className = 'clip';
  panel.before(fold);
  fold.append(clip);
  clip.append(panel);
}
quick.insertBefore(picker,slider);
disclosure(picker);
disclosure(get('ai-fields'));
const label = document.createElement('label');
label.className = 'effort-title'; label.htmlFor = 'ai-reasoning'; label.textContent = '推理强度';
const rail = document.createElement('div'), slots = document.createElement('div');
rail.className = 'effort-rail'; slots.className = 'effort-slots'; slots.ariaHidden = 'true';
rail.append(slots,get('ai-reasoning')); slider.append(label,rail);
const names = {'':'默认',off:'关闭',low:'低',high:'高',max:'最高'};
let shownLevels = '';
const ai = mountAiSettings(aiRoot.querySelector('details')!,undefined,{
  draw(provider: string, levels: readonly (AiReasoningEffort | '')[], index: number) {
    providerName.textContent = provider;
    if (shownLevels !== levels.join('|') || !slots.childElementCount) {
      shownLevels = levels.join('|');
      slots.replaceChildren(...levels.map(level => {
        const el = document.createElement('span'); el.textContent = names[level]; return el;
      }));
      rail.style.setProperty('--count',String(levels.length));
    }
    rail.style.setProperty('--selected',String(index));
    [...slots.children].forEach((el,i)=>el.classList.toggle('chosen',i===index));
  },
});
ai.show(true);
void browser.storage.local.get(['aiServices','deepseekApiKey']).then(
  stored => ai.load(stored), () => ai.report('设置读取失败，请重新打开设置重试')
);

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
