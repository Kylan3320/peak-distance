import {
  AI_PRESETS, defaultAiProfile, isAiProvider, normalizeAiBaseUrl, validateAiProfile,
  type AiProvider, type AiProfile, type AiProtocol,
} from '@/shared/aiConfig';
import { sameEndpoint, withModel } from '@/shared/aiSettingsView';
import { serviceForm, serviceList } from './service-view';
import { permissionStorageKey } from './permission-key';

export const permissionNames = { web: '联网搜索', library: '读取学习库', chats: '参考其他对话' };
type Permission = keyof typeof permissionNames;
type Permissions = Record<Permission, boolean>;
type Access = { choices: Permissions; reviewed: boolean; pending: boolean };
export type SettingsTarget = { section: 'permissions'; permission?: Permission }
  | { section: 'service'; provider?: AiProvider; needsKey?: boolean };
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
type ModelOptionsEditor = (form: HTMLFormElement, current: AiProfile) => () => Pick<AiProfile, 'reasoningEffort' | 'serviceTier'>;

export function mountServices(container: HTMLElement, call: Call, done: (saved: boolean) => void, modelOptions?: ModelOptionsEditor) {
  let generation = 0;
  let editing: AiProvider | undefined;
  let direct = false;
  let adding = false;
  let needsKey = false;
  let state: PublicServices;

  function close() {
    generation++;
    editing = undefined;
    direct = adding = needsKey = false;
    container.replaceChildren();
  }

  function list(focus?: AiProvider) {
    generation++;
    editing = undefined;
    container.innerHTML = serviceList(providerOrder.map(id => ({
      id, label: AI_PRESETS[id].label, connected: !!state.profiles[id]?.configured, active: state.active === id,
    })), adding);
    if (focus || adding) {
      const target = focus && container.querySelector<HTMLButtonElement>(`[data-edit="${focus}"]`);
      (target || container.querySelector<HTMLButtonElement>(adding ? '[data-return]' : '[data-add]'))?.focus({preventScroll:true});
    }
  }

  function editor(provider: AiProvider) {
    const revision = ++generation;
    editing = provider;
    const base = defaultAiProfile(provider);
    if (provider === 'openai') Object.assign(base, {model:'gpt-6.1-sol', reasoningEffort:'high'});
    const current = {...base, ...state.profiles[provider]};
    const configured = !!current.configured;
    container.innerHTML = serviceForm({
      label: AI_PRESETS[provider].label, model: current.model, endpoint: current.baseUrl,
      protocol: current.protocol, custom: provider === 'custom', configured, needsKey,
      canSetDefault: !direct && configured && state.active !== provider,
    });
    const form = container.querySelector('form')!;
    // Keep validation feedback in the same detail and retain every entered field on a failed write.
    form.noValidate = true;
    const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
    const key = input('key'), url = input('endpoint');
    const protocol = form.elements.namedItem('protocol') as HTMLSelectElement;
    const readOptions = modelOptions?.(form, current);
    const alert = form.querySelector<HTMLElement>('[role=alert]')!;
    const connection = () => ({baseUrl: url.value.trim(), protocol: protocol.value as AiProtocol});
    const canReuseKey = () => configured && !needsKey && sameEndpoint(current, connection());

    function updateKey() {
      const reuse = canReuseKey();
      key.required = !reuse;
      key.placeholder = reuse ? '已配置' : needsKey || configured ? '输入新密钥' : '输入密钥';
    }
    function message(text = '') {
      alert.hidden = !text;
      alert.textContent = text;
    }
    function busy(saving: boolean) {
      form.setAttribute('aria-busy', String(saving));
      for (const el of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,button'))
        el.disabled = saving;
    }
    async function persist(method: string, payload: Record<string, unknown>) {
      busy(true);
      try {
        const saved: PublicServices = await call(method, payload);
        announceServices(saved);
        if (generation !== revision) return;
        state = saved;
        if (method === 'learning.clear') {
          editor(provider);
        } else if (direct) done(true);
        else {
          adding = false;
          list(provider);
        }
      } catch (error) {
        if (generation === revision) message(error instanceof Error ? error.message : String(error));
      } finally {
        if (generation === revision) busy(false);
      }
    }
    form.oninput = event => {
      if (event.target === url || event.target === protocol) updateKey();
      message();
    };
    form.onsubmit = event => {
      event.preventDefault();
      if (form.getAttribute('aria-busy') === 'true') return;
      const endpoint = connection();
      const newKey = key.value.trim();
      if (!newKey && !canReuseKey()) {
        message(needsKey || configured ? '为这个连接输入新的 API Key。' : '请输入 API Key。');
        key.focus();
        return;
      }
      const same = sameEndpoint(endpoint, current);
      const checked = withModel({
        ...endpoint, model: current.model, apiKey: newKey || 'stored',
        ...(readOptions ? readOptions() : same && {reasoningEffort: current.reasoningEffort, serviceTier: current.serviceTier}),
      }, input('model').value.trim());
      const error = validateAiProfile(checked);
      if (error) { message(error); return; }
      const {apiKey, ...profile} = checked;
      profile.baseUrl = normalizeAiBaseUrl(profile.baseUrl);
      const makeDefault = !direct && configured && !!event.submitter?.hasAttribute('data-default');
      void persist('learning.save', {provider, profile, newKey, requireKey:true, makeDefault});
    };
    const clear = form.querySelector<HTMLButtonElement>('[data-clear]');
    if (clear) {
      const confirm = form.querySelector<HTMLElement>('.service-clear-confirm')!;
      const keep = confirm.querySelector<HTMLButtonElement>('[data-keep]')!;
      clear.onclick = () => { clear.hidden = true; confirm.hidden = false; keep.focus(); };
      keep.onclick = () => { confirm.hidden = true; clear.hidden = false; clear.focus(); };
      confirm.querySelector<HTMLButtonElement>('[data-remove]')!.onclick = () => { void persist('learning.clear', {provider}); };
    }
    updateKey();
    form.querySelector<HTMLButtonElement>('[data-return]')!.focus({preventScroll:true});
  }

  function back() {
    if (!editing && !adding) return false;
    if (direct) done(false);
    else {
      const previous = editing;
      adding = false;
      list(previous);
      if (!previous) container.querySelector<HTMLButtonElement>('[data-add]')?.focus();
    }
    return true;
  }
  container.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button) return;
    if (button.hasAttribute('data-return')) { back(); return; }
    if (button.hasAttribute('data-add')) { adding = true; list(); return; }
    if (isAiProvider(button.dataset.edit)) editor(button.dataset.edit);
  });
  async function show(provider?: AiProvider, requireNewKey = false) {
    const revision = ++generation;
    editing = undefined;
    adding = false;
    direct = !!provider;
    needsKey = requireNewKey;
    container.textContent = '正在读取 AI 服务…';
    try {
      const current: PublicServices = await call('learning.services');
      if (generation !== revision) return;
      state = current;
      if (provider) editor(provider);
      else list();
    } catch (error) {
      if (generation === revision) container.textContent = '无法读取 AI 服务。重新展开可重试。' + String(error);
    }
  }
  return {close, back, show};
}
