import { AI_PRESETS, aiReasoningOptions, supportsAiFast } from '@/shared/aiConfig';
import { openAiModels } from '@/shared/aiSettingsView';
import { uiIcon } from '@/shared/uiControls';
import { esc, icon } from '../../android/web/icons';

const paths = {
  copy: '<rect x="8" y="8" width="12" height="13" rx="3"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  retry: '<path d="M4 5v5h5M4.5 10a8 8 0 1 1 1 7"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10m0-3c7 0 12-1 12-6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  external: '<path d="M8 5h11v11M19 5 6 18"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/>',
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0m-7 7v4"/>',
  muted: '<path d="m3 3 18 18M9 9v3a3 3 0 0 0 5 2m1-5V5a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 12 5m2-5-.3 2M12 18v4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="3" fill="currentColor" stroke="none"/>',
  sidebar: '<path d="M4 8h16M4 16h11"/>',
  wave: '<path d="M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4"/>',
  clip: '<path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/>',
  image:
    '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.3"/><path d="m4 17 5-5 4 3 3-4 5 6"/>',
  shield: '<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6Z"/><path d="m8.5 11.5 2.5 2.5 4.5-5"/>',
  box: '<path d="m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4m-9 4v10"/>',
};
const shared = new Set(['add', 'bolt', 'globe', 'trash', 'article', 'key', 'check', 'expand']);
export function glyph(name) {
  if (paths[name])
    return (
      '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      paths[name] +
      '</svg>'
    );
  return shared.has(name) ? uiIcon(name) : icon(name);
}
export const presets = {
  OpenAI: AI_PRESETS.openai,
  DeepSeek: AI_PRESETS.deepseek,
  Google: AI_PRESETS.gemini,
  Anthropic: AI_PRESETS.anthropic,
  GLM: AI_PRESETS.glm,
  Kimi: AI_PRESETS.kimi,
  '自定义服务': AI_PRESETS.custom,
};
export const defaults = {
  ...Object.fromEntries(Object.entries(presets).map(([name, p]) => [name, p.model])),
  OpenAI: 'gpt-6.1-terra',
};
export function profile(state) {
  const name = state.current;
  return { ...presets[name], model: state.models[name], reasoningEffort: state.efforts[name], apiKey: '' };
}
export function modelChoices(state) {
  const p = profile(state);
  const choices = state.current === 'OpenAI' ? [...openAiModels] : [];
  const preset = presets[state.current].model;
  for (const id of [preset, p.model]) if (!choices.some(([value]) => value === id)) choices.push([id, id]);
  return choices;
}
export const levels = { '': '默认', off: '关闭', low: '低', high: '高', max: '最高' };
export { aiReasoningOptions, supportsAiFast };
export function modelMenu(state) {
  const p = profile(state),
    options = Object.keys(aiReasoningOptions(p));
  const ink = '<i class="selectionInk" aria-hidden="true"></i>';
  return `<div class="pdc-menu pdc-model-menu" role="group" aria-label="模型与推理强度"><div class="pdc-model-list">
    ${modelChoices(state)
      .map(
        ([id, label]) =>
          `<button type="button" data-model="${esc(id)}" aria-pressed="${id === p.model}">${esc(label)}${id === p.model ? ink + glyph('check') : ''}</button>`,
      )
      .join('')}
    <details><summary>自定义模型</summary><div><input aria-label="模型 ID" placeholder="模型 ID" maxlength="200" autocapitalize="none" spellcheck="false"><button type="button" data-do="custom-model" aria-label="应用模型">${glyph('check')}</button></div></details></div>
    ${options.length ? `<div class="pdc-effort"><span>推理强度</span><div>${['', ...options].map((id) => `<button type="button" data-effort="${id}" aria-pressed="${id === (p.reasoningEffort || '')}">${id === (p.reasoningEffort || '') ? ink : ''}${levels[id]}</button>`).join('')}</div></div>` : ''}
    <div class="pdc-model-error" role="alert"></div></div>`;
}
export function updateModel(state, name, id) {
  const model = id.trim();
  if (!model || model.length > 200 || /[\s?#]/.test(model)) throw Error('请输入有效的模型 ID');
  state.models[name] = model;
  const p = { ...presets[name], model };
  if (!Object.hasOwn(aiReasoningOptions(p), state.efforts[name])) delete state.efforts[name];
  if (!supportsAiFast(p)) delete state.fast[name];
}
