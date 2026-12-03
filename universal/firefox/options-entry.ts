import '../../shared/theme.css';
import { aiSettingsMarkup, mountAiSettings } from '../../shared/aiSettingsView';
import { localize } from '../../shared/i18n';
import { TARGET_LANGUAGES, langDisplayName } from '../../shared/languages';
import { preferences, type Preferences } from './content/context';

const aiRoot = document.getElementById('learning-ai')!;
aiRoot.innerHTML = aiSettingsMarkup;
localize(aiRoot);
const ai = mountAiSettings(aiRoot.querySelector('details')!);
ai.show(true);
void browser.storage.local.get(['aiServices','deepseekApiKey']).then(
  stored => ai.load(stored), () => ai.report('设置读取失败，请重新打开设置重试')
);

const fields = document.querySelector<HTMLFieldSetElement>('#preferences')!;
const target = fields.querySelector<HTMLSelectElement>('[name=targetLang]')!;
const status = document.getElementById('preference-result')!;
for (const lang of ['zh-Hans','zh-Hant',...TARGET_LANGUAGES.filter(lang => lang !== 'zh')]) {
  target.add(new Option(langDisplayName(lang), lang));
}

function render(data: Preferences) {
  document.documentElement.dataset.pdTheme = data.theme;
  if (![...target.options].some(option => option.value === data.targetLang)) {
    target.add(new Option(langDisplayName(data.targetLang),data.targetLang));
  }
  for (const input of fields.querySelectorAll('select,input')) {
    if (input instanceof HTMLInputElement) input.checked = data[input.name as 'autoPause'|'translation'|'markingEnabled'];
    if (input instanceof HTMLSelectElement) input.value = data[input.name as 'targetLang'|'selectionTranslationMode'|'translationMode'|'theme'];
  }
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
  if (input instanceof HTMLInputElement || input instanceof HTMLSelectElement)
    void sync({[input.name]:input instanceof HTMLInputElement ? input.checked : input.value});
});
void sync();

const fallback = document.querySelector<HTMLInputElement>('#aiLookupFallback')!;
const fallbackStatus = document.getElementById('lookup-result')!;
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
