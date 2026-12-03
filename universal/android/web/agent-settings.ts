import {
  AI_PRESETS, defaultAiProfile, type AiProvider, type AiProfile, type AiServices,
} from '@/shared/aiConfig';
import { aiSettingsMarkup, mountAiSettings, sameEndpoint } from '@/shared/aiSettingsView';
import { localize } from '@/shared/i18n';
import { uiIcon } from '@/shared/uiControls';
import { permissionStorageKey } from './permission-key';

export const permissionNames = { web: '联网搜索', library: '读取学习库', chats: '参考其他对话' };
type Permission = keyof typeof permissionNames;
type Permissions = Record<Permission, boolean>;
type Access = { choices: Permissions; reviewed: boolean; pending: boolean };
export type SettingsTarget = { section: 'permissions'; permission?: Permission }
  | { section: 'service'; provider?: AiProvider };
const initialChoices = { web: true, library: true, chats: false };

function access(): Access {
  const saved = localStorage.getItem(permissionStorageKey);
  return saved ? JSON.parse(saved) : { choices: { ...initialChoices }, reviewed: false, pending: false };
}
export function readAgentPermissions(): Permissions {
  const local = access();
  return local.pending ? { web: false, library: false, chats: false } : local.choices;
}
export function requireAccessReview() {
  const local = access();
  if (!local.reviewed && !local.pending) {
    local.pending = true;
    localStorage.setItem(permissionStorageKey, JSON.stringify(local));
  }
  return local.pending;
}
export function mountPermissions(container: HTMLElement) {
  const review = container.querySelector<HTMLElement>('.access-review')!;
  const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('[role=switch]'));
  function refresh() {
    const local = access();
    for (const input of inputs) input.checked = local.choices[input.name as Permission];
    review.hidden = !local.pending;
  }
  container.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !inputs.includes(input)) return;
    const local = access();
    local.choices[input.name as Permission] = input.checked;
    if (!local.pending) local.reviewed = true;
    localStorage.setItem(permissionStorageKey, JSON.stringify(local));
  });
  review.querySelector('button')!.onclick = () => {
    const local = access();
    local.reviewed = true;
    local.pending = false;
    localStorage.setItem(permissionStorageKey, JSON.stringify(local));
    refresh();
    inputs[0]!.focus();
  };
  return refresh;
}

type Call = (method: string, payload?: Record<string, unknown>) => Promise<any>;
export type PublicServices = {
  active: AiProvider;
  profiles: Partial<Record<AiProvider, Omit<AiProfile, 'apiKey'> & {configured: boolean}>>;
};
export function announceServices(state: PublicServices) {
  document.dispatchEvent(new CustomEvent('learningserviceschange', { detail: state }));
}

const providerOrder: AiProvider[] = ['openai', 'deepseek', 'gemini', 'anthropic', 'glm', 'kimi', 'custom'];
export function mountServices(container: HTMLElement, call: Call, done: (saved: boolean) => void) {
  let generation = 0;
  let editing: AiProvider | undefined;
  let direct = false;
  let state: PublicServices;
  function close() {
    generation++;
    editing = undefined;
    direct = false;
    container.replaceChildren();
  }
  function list(focus?: AiProvider) {
    editing = undefined;
    container.innerHTML = '<div class="provider-list" role="group" aria-label="默认服务商"></div><p role="alert"></p>';
    const list = container.firstElementChild!;
    for (const provider of providerOrder) {
      const label = AI_PRESETS[provider].label;
      const row = document.createElement('div');
      row.className = 'provider-row';
      row.innerHTML = `<button type="button" data-select="${provider}" aria-label="使用 ${label}" aria-pressed="${state.active === provider}">
        <span class="provider-radio">${uiIcon('check')}</span>${label}</button>
        <button type="button" data-edit="${provider}" aria-label="配置 ${label}">${state.profiles[provider]?.configured ? uiIcon('settings') : '配置'}</button>`;
      list.append(row);
    }
    if (focus) container.querySelector<HTMLButtonElement>(`[data-edit="${focus}"]`)?.focus();
  }
  function editor(provider: AiProvider, selectAfterSave = false) {
    const revision = ++generation;
    editing = provider;
    container.innerHTML = `<header class="provider-heading"><button type="button" data-exit-editor aria-label="返回">${uiIcon('back')}</button><strong>${AI_PRESETS[provider].label}</strong></header><div class="plugin-ai-settings"></div>`;
    const element = container.lastElementChild as HTMLElement;
    element.dataset.pdTheme = document.documentElement.dataset.pdTheme;
    const root = element.attachShadow({mode:'open'});
    root.innerHTML = '<link rel="stylesheet" href="styles/theme.css"><link rel="stylesheet" href="styles/connection.css">' +
      '<style>:is(button,.ui-icon-button,summary):focus-visible{outline:2px solid var(--pd-blue);outline-offset:-2px;box-shadow:none}#ai-fast:focus-visible::after{content:none}</style>' +
      aiSettingsMarkup;
    localize(root);
    const byId = <T extends HTMLElement = HTMLElement>(id: string) => root.getElementById(id) as T;
    const fields = byId('ai-fields'), key = byId<HTMLInputElement>('key');
    const protocol = byId<HTMLSelectElement>('ai-protocol'), url = byId<HTMLInputElement>('ai-url');
    byId('ai-provider').closest<HTMLElement>('.ai-row')!.hidden = true;
    fields.append(byId('save'));
    key.autocapitalize = 'none';
    const marker = 'stored-' + crypto.randomUUID();
    const editorState = (): {aiServices: AiServices} => {
      const preset = defaultAiProfile(provider);
      if (provider === 'openai') Object.assign(preset, {model:'gpt-6.1-sol', reasoningEffort:'high'});
      const profile = state.profiles[provider];
      return {aiServices:{active:provider, profiles:{[provider]:{
        ...preset, ...profile, apiKey:profile?.configured ? marker : '',
      }}}};
    };
    const controls = mountAiSettings(byId<HTMLDetailsElement>('ai-settings'), {
      read: async () => editorState(),
      authorize: async () => true,
      write: async next => {
        const {apiKey, ...profile} = next.profiles[provider]!;
        const clearing = !apiKey && state.profiles[provider]?.configured;
        state = clearing ? await call('learning.clear', {provider})
          : await call('learning.save', {provider, profile, newKey:apiKey === marker ? '' : apiKey,
            requireKey:true, makeDefault:selectAfterSave});
        announceServices(state);
        next.profiles = editorState().aiServices.profiles;
        if (revision !== generation) return;
        if (clearing) hint();
        else if (direct) done(true);
        else list(provider);
      },
    });
    function hint() {
      const previous = state.profiles[provider];
      key.placeholder = previous?.configured && sameEndpoint(previous, {
        protocol:protocol.value as AiProfile['protocol'], baseUrl:url.value,
      }) ? '已保存，可替换' : '粘贴 API Key';
    }
    root.addEventListener('change', hint);
    url.addEventListener('input', hint);
    root.addEventListener('keydown', event => {
      if (!(event instanceof KeyboardEvent) || event.key !== 'Escape' ||
          (CSS.supports('selector(select:open)') && root.querySelector('select:open'))) return;
      event.preventDefault();
      event.stopPropagation();
      back();
    }, true);
    controls.load(editorState());
    controls.show(true);
    if (fields.hidden) byId('ai-view').click();
    hint();
    container.querySelector<HTMLButtonElement>('[data-exit-editor]')!.focus({preventScroll:true});
  }
  function back() {
    if (!editing) return false;
    const previous = editing;
    generation++;
    if (direct) done(false);
    else list(previous);
    return true;
  }
  container.addEventListener('click', async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (button.hasAttribute('data-exit-editor')) { back(); return; }
    const provider = (button.dataset.select || button.dataset.edit) as AiProvider | undefined;
    if (!provider) return;
    if (!button.dataset.select || !state.profiles[provider]?.configured) {
      editor(provider, !!button.dataset.select);
      return;
    }
    if (state.active === provider || container.getAttribute('aria-busy') === 'true') return;
    const revision = generation;
    container.setAttribute('aria-busy','true');
    try {
      state = await call('learning.default', {provider});
      announceServices(state);
      if (revision === generation) {
        list();
        container.querySelector<HTMLButtonElement>(`[data-select="${provider}"]`)!.focus({preventScroll:true});
      }
    } catch (error) {
      if (revision === generation) container.querySelector('[role=alert]')!.textContent = String(error);
    } finally { container.removeAttribute('aria-busy'); }
  });
  return {close, back, async show(provider?: AiProvider) {
    const revision = ++generation;
    direct = !!provider;
    container.textContent = '正在读取 AI 服务…';
    try {
      const current = await call('learning.services');
      if (generation !== revision) return;
      state = current;
      if (provider) editor(provider);
      else list();
    } catch (error) {
      if (generation === revision) container.textContent = '无法读取 AI 服务。重新展开可重试。' + String(error);
    }
  }};
}
