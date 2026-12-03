import {
  AI_PRESETS, aiReasoningOptions, defaultAiProfile, normalizeAiBaseUrl, readAiServices, supportsAiFast, validateAiProfile,
  type AiProfile, type AiProvider, type AiReasoningEffort, type AiServices,
} from './aiConfig';
import { message, setText, t } from './i18n';
import { uiIcon } from './uiControls';

export const aiSettingsMarkup = `<details id="ai-settings" class="settings-section settings-details settings-group ai-section">
  <summary data-i18n="AI 服务"></summary>
  <button id="ai-view" type="button" class="ui-icon-button" aria-controls="ai-card" disabled></button>
  <div id="ai-card" class="ai-card" hidden>
    <div id="ai-quick" hidden>
      <div class="ai-quick-head">
        <button id="ai-fast" type="button" class="ui-icon-button" aria-pressed="false" data-i18n-aria-label="Fast" data-i18n-title="Fast 按更高费率计费" hidden>${uiIcon('bolt')}</button>
        <button id="ai-model-entry" type="button" aria-controls="ai-card" aria-describedby="ai-current ai-effort" data-i18n-aria-label="编辑模型">
          <strong id="ai-effort"></strong><span id="ai-current"></span>
        </button>
        <button id="ai-reset" type="button" class="ui-icon-button" data-i18n-aria-label="服务商默认" data-i18n-title="服务商默认" hidden>${uiIcon('reset')}</button>
      </div>
      <div id="ai-slider" hidden>
        <div class="ai-track" aria-hidden="true"><div class="ai-fill"><i></i><i></i><i></i><i></i><i></i><i></i></div><div id="ai-ticks"></div></div>
        <input id="ai-reasoning" type="range" min="0" step="1" data-i18n-aria-label="推理强度">
      </div>
    </div>
    <fieldset id="ai-fields" hidden>
      <div class="ai-row"><label for="ai-provider" data-i18n="服务商"></label><select id="ai-provider"></select></div>
      <p id="ai-active-note" class="hint" hidden></p>
      <div class="ai-row"><label for="key" data-i18n="API Key"></label><button id="clear" class="ui-icon-button ui-danger" type="button" data-i18n-title="清除当前 Key" data-i18n-aria-label="清除当前 Key" hidden>${uiIcon('trash')}</button></div>
      <div class="ai-input-row"><input id="key" type="password" autocomplete="off" spellcheck="false" maxlength="4096"><button id="save" class="primary" type="button" data-i18n="保存配置" hidden></button></div>
      <div id="ai-clear-confirm" class="ai-clear-confirm" hidden>
        <span data-i18n="清除当前 Key"></span>
        <button id="ai-keep" type="button" data-i18n="取消"></button>
        <button id="ai-remove" type="button" class="ui-icon-button ui-danger" data-i18n-aria-label="确认清除密钥" data-i18n-title="确认清除密钥">${uiIcon('check')}</button>
      </div>
      <details id="ai-advanced" class="settings-details"><summary data-i18n="高级设置"></summary>
        <label class="ai-field"><span data-i18n="模型 ID"></span><input id="ai-model" type="text" spellcheck="false" maxlength="200"></label>
        <div class="ai-row"><label for="ai-protocol" data-i18n="接口格式"></label><select id="ai-protocol"><option value="openai" data-i18n="OpenAI 兼容"></option><option value="anthropic">Anthropic Messages</option><option value="gemini">Gemini</option></select></div>
        <label class="ai-field"><span data-i18n="API 地址（Base URL）"></span><input id="ai-url" type="url" spellcheck="false"></label>
      </details>
    </fieldset>
    <div id="ai-model-picker" hidden>
      <div id="ai-model-label" class="hint" data-i18n="选择模型"></div>
      <div id="ai-model-options" role="group" aria-labelledby="ai-model-label"></div>
      <button id="ai-custom-model" type="button" class="ai-model-option">
        <span><span data-i18n="自定义"></span><small id="ai-custom-current" hidden></small></span>
        ${uiIcon('check')}
      </button>
      <form id="ai-model-form" novalidate hidden>
        <input id="ai-model-quick" type="text" spellcheck="false" autocomplete="off" maxlength="200"
          data-i18n-aria-label="模型 ID" data-i18n-placeholder="输入模型名称">
        <button id="ai-save-model" class="ui-icon-button" type="submit" data-i18n-aria-label="保存配置" data-i18n-title="保存配置" hidden>${uiIcon('check')}</button>
      </form>
    </div>
    <div id="state" class="settings-status err" role="alert"></div>
  </div><span id="ai-announcement" class="ui-sr-only" role="status"></span>
</details>`;

const storageKeys = ['aiServices', 'deepseekApiKey'];
const effortLabels = { '': '服务商默认', off: '关闭推理', low: '低推理强度', high: '高推理强度', max: '最高推理强度' };
type View = 'quick' | 'connection' | 'model';

export const openAiModels = [
  ['gpt-6.1-sol', 'GPT-6.1 Sol'],
  ['gpt-6-astra', 'GPT-6 Astra'],
  ['gpt-6.1-terra', 'GPT-6.1 Terra'],
  ['gpt-6-sol', 'GPT-6 Sol'],
  ['gpt-6-luna', 'GPT-6 Luna'],
  ['gpt-5.6-sol', 'GPT-5.6 Sol'],
  ['gpt-5.6-terra', 'GPT-5.6 Terra'],
  ['gpt-5.6-luna', 'GPT-5.6 Luna'],
] as const;

type AiEndpoint = Pick<AiProfile, 'protocol' | 'baseUrl'>;

export function sameEndpoint(a: AiEndpoint, b: AiEndpoint) {
  try { return a.protocol === b.protocol && normalizeAiBaseUrl(a.baseUrl) === normalizeAiBaseUrl(b.baseUrl); }
  catch { return false; }
}

export function withModel(profile: AiProfile, value: string): AiProfile {
  const next = { ...profile, model: value };
  if (next.reasoningEffort && !Object.hasOwn(aiReasoningOptions(next), next.reasoningEffort)) delete next.reasoningEffort;
  if (!supportsAiFast(next)) delete next.serviceTier;
  return next;
}

export interface AiSettingsHost {
  read(): Promise<Record<string, unknown>>;
  write(state: AiServices): Promise<void>;
  authorize(baseUrl: string): Promise<boolean>;
  clearLegacyKey?(): Promise<void>;
  onChanged?(listener: () => void): void;
}

const extensionHost: AiSettingsHost = {
  read: () => browser.storage.local.get(storageKeys),
  write: aiServices => browser.storage.local.set({aiServices}),
  authorize: baseUrl => browser.permissions.request({origins: [new URL(baseUrl).origin + '/*']}),
  clearLegacyKey: () => browser.storage.local.remove('deepseekApiKey'),
  onChanged: listener => browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.aiServices || changes.deepseekApiKey)) listener();
  }),
};

/** A settings page can keep the model header visible while editing inline. */
export interface InlineAiControls {
  draw(providerLabel: string, levels: readonly (AiReasoningEffort | '')[], selected: number): void;
}
export function mountAiSettings(section: HTMLDetailsElement, host = extensionHost, inline?: InlineAiControls) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => section.querySelector<T>('#' + id)!;
  const card = get('ai-card');
  const control = get<HTMLButtonElement>('ai-view');
  const provider = get<HTMLSelectElement>('ai-provider');
  const protocol = get<HTMLSelectElement>('ai-protocol');
  const key = get<HTMLInputElement>('key');
  const url = get<HTMLInputElement>('ai-url');
  const model = get<HTMLInputElement>('ai-model');
  const quickModel = get<HTMLInputElement>('ai-model-quick');
  const range = get<HTMLInputElement>('ai-reasoning');
  const fast = get<HTMLButtonElement>('ai-fast');
  const reset = get<HTMLButtonElement>('ai-reset');
  const advanced = get<HTMLDetailsElement>('ai-advanced');
  const fields = get<HTMLFieldSetElement>('ai-fields');
  const confirm = get('ai-clear-confirm');
  const save = get<HTMLButtonElement>('save');
  const modelOptions = get('ai-model-options');
  const customButton = get<HTMLButtonElement>('ai-custom-model');
  const customCurrent = get('ai-custom-current');
  const modelForm = get<HTMLFormElement>('ai-model-form');
  const modelSave = get<HTMLButtonElement>('ai-save-model');
  const modelEntry = get<HTMLButtonElement>('ai-model-entry');
  const clear = get<HTMLButtonElement>('clear');
  const panels = { quick: get('ai-quick'), connection: fields, model: get('ai-model-picker') };
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const drafts = new Map<AiProvider, AiProfile>();
  let services: AiServices | undefined;
  let selected: AiProvider = 'deepseek';
  let view: View = 'quick';
  let revealOnLoad = false;
  let busy = false;
  let levels: (AiReasoningEffort | '')[] = [''];
  let dragging = false;
  let nextEffort: {value: AiReasoningEffort | undefined} | undefined;
  let animation: Animation | undefined;
  let modelChoices: HTMLButtonElement[] = [];
  let catalog: string | undefined;

  const active = () => services?.profiles[services.active];
  const providerLabel = (value: AiProvider) => ['glm', 'kimi', 'custom'].includes(value) ? t(AI_PRESETS[value].label) : AI_PRESETS[value].label;
  for (const value of Object.keys(AI_PRESETS) as AiProvider[]) provider.add(new Option(providerLabel(value), value));

  function report(label = '') {
    setText(get('state'), label ? message(label) : '');
    if (label) {
      section.open = true;
      card.hidden = false;
    }
  }

  function announce(label: string) {
    setText(get('ai-announcement'), message(label));
  }

  function drawEffort() {
    const label = t(effortLabels[levels[Number(range.value)] ?? '']);
    get('ai-effort').textContent = levels.length > 1 ? label : '';
    range.setAttribute('aria-valuetext', label);
    get('ai-slider').style.setProperty('--fill', String(Number(range.value) / Math.max(1, levels.length - 1)));
    for (const [index, tick] of [...get('ai-ticks').children].entries()) {
      tick.toggleAttribute('data-selected', index <= Number(range.value));
    }
    if (inline && services) inline.draw(providerLabel(services.active), levels, Number(range.value));
  }

  function renderModelOptions(profile: AiProfile) {
    // Only suggest models for an exact preset endpoint. Gateways can use their own model IDs.
    const preset = Object.values(AI_PRESETS).find(candidate => candidate.baseUrl && sameEndpoint(profile, candidate));
    if (catalog !== (preset?.baseUrl ?? '')) {
      catalog = preset?.baseUrl ?? '';
      modelChoices = [];
      if (preset) {
        const choices = preset === AI_PRESETS.openai ? openAiModels : [];
        const defaultButton = makeModelOption(preset.model, '');
        setText(defaultButton.querySelector('span > span')!, message('默认模型'));
        const caption = document.createElement('small');
        caption.textContent = preset.model;
        defaultButton.firstElementChild!.append(caption);
        modelChoices = [defaultButton, ...choices.map(([id, label]) => makeModelOption(id, label))];
      }
      modelOptions.replaceChildren(...modelChoices);
    }
    const selectedModel = modelChoices.find(button => button.value === profile.model);
    for (const button of [...modelChoices, customButton]) {
      button.setAttribute('aria-current', String(button === (selectedModel ?? customButton)));
      button.disabled = busy;
    }
    customCurrent.hidden = !!selectedModel;
    customCurrent.textContent = selectedModel ? '' : profile.model;
    return selectedModel ?? customButton;
  }

  function makeModelOption(id: string, label: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-model-option';
    button.value = id;
    button.innerHTML = '<span><span></span></span>' + uiIcon('check');
    button.querySelector('span > span')!.textContent = label;
    button.onclick = () => chooseModel(id);
    return button;
  }

  function render() {
    const profile = active();
    const configured = !!profile?.apiKey;
    control.disabled = !services || busy;
    const atConnectionEntry = view === 'quick' || (!!inline && view === 'model');
    control.innerHTML = uiIcon(atConnectionEntry ? 'key' : 'back');
    control.dataset.saved = String(configured);
    const label = atConnectionEntry ? t(configured ? '编辑 AI 连接' : '配置 AI 服务') : t('返回');
    control.title = label;
    control.setAttribute('aria-label', label);
    control.setAttribute('aria-description', t(configured ? '密钥已保存' : '未配置'));
    card.hidden = !configured && view === 'quick' && !get('state').textContent;
    for (const [name, panel] of Object.entries(panels)) panel.hidden = name !== view || (name === 'quick' && !configured);
    if (inline) {
      panels.quick.hidden = !configured;
      panels.model.inert = panels.model.hidden;
      fields.inert = fields.hidden;
      control.setAttribute('aria-expanded', String(view === 'connection'));
      modelEntry.setAttribute('aria-expanded', String(view === 'model'));
    }
    fields.disabled = busy;
    quickModel.disabled = busy;
    modelSave.disabled = busy;
    modelEntry.disabled = busy;
    fast.setAttribute('aria-disabled', String(busy));
    reset.setAttribute('aria-disabled', String(busy));
    if (configured) {
      get('ai-current').textContent = profile.model;
      const options = aiReasoningOptions(profile);
      const nextLevels: typeof levels = ['', ...(['off', 'low', 'high', 'max'] as const).filter(value => Object.hasOwn(options, value))];
      if ((!dragging && !busy) || nextLevels.join() !== levels.join()) {
        levels = nextLevels;
        range.max = String(levels.length - 1);
        range.value = String(Math.max(0, levels.indexOf((nextEffort ? nextEffort.value : profile.reasoningEffort) ?? '')));
      }
      const ticks = get('ai-ticks');
      if (ticks.childElementCount !== levels.length) {
        ticks.replaceChildren(...levels.map(() => document.createElement('i')));
      }
      get('ai-slider').hidden = levels.length < 2;
      fast.hidden = !supportsAiFast(profile);
      fast.setAttribute('aria-pressed', String(!fast.hidden && profile.serviceTier === 'fast'));
      get('ai-slider').dataset.fast = fast.getAttribute('aria-pressed')!;
      reset.hidden = !profile.reasoningEffort;
      drawEffort();
    }
    if (view === 'connection') renderDraft();
    if (view === 'model' && configured) return renderModelOptions(profile);
  }

  function draft() {
    return { protocol: protocol.value as AiProfile['protocol'], baseUrl: url.value.trim(), model: model.value.trim(), apiKey: key.value };
  }

  function resolveConnection(input: AiProfile, previous?: AiProfile): AiProfile {
    const profile = { ...input, apiKey: input.apiKey.trim() };
    if (!previous || !sameEndpoint(previous, profile)) return profile;
    return withModel({
      ...profile, apiKey: profile.apiKey || previous.apiKey,
      reasoningEffort: previous.reasoningEffort, serviceTier: previous.serviceTier,
    }, profile.model);
  }

  function renderDraft() {
    const saved = services?.profiles[selected] ?? defaultAiProfile(selected);
    const next = resolveConnection(draft(), saved);
    save.hidden = selected === services?.active && !(['apiKey', 'protocol', 'baseUrl', 'model'] as const).some(field => saved[field] !== next[field]);
    clear.hidden = !saved.apiKey || !confirm.hidden;
    const note = get('ai-active-note');
    const current = active();
    note.hidden = selected === services?.active || !current?.apiKey;
    if (!note.hidden && current && services) {
      setText(note, message('当前使用：{provider} · {model}', { provider: providerLabel(services.active), model: current.model }));
    }
  }

  function loadDraft() {
    const pending = drafts.get(selected);
    const profile = pending ?? services?.profiles[selected] ?? defaultAiProfile(selected);
    provider.value = selected;
    protocol.value = profile.protocol;
    url.value = profile.baseUrl;
    model.value = profile.model;
    key.value = pending?.apiKey ?? '';
    confirm.hidden = true;
    advanced.open = selected === 'custom';
  }

  function switchView(next: View, focus = true) {
    animation?.cancel();
    const before = card.offsetHeight;
    const previous = view;
    view = next;
    report();
    if (next === 'connection') {
      selected = services?.active ?? 'deepseek';
      drafts.clear();
      loadDraft();
    }
    if (next === 'model') {
      modelForm.hidden = true;
      customButton.hidden = false;
    }
    const selectedModel = render();
    if (focus) {
      const target = selectedModel ?? (next === 'connection' ? key : previous === 'model' ? modelEntry : control);
      target.focus({ preventScroll: true });
    }
    if (next === 'model') {
      modelOptions.scrollTop = 0;
      if (selectedModel && modelOptions.contains(selectedModel)) {
        const list = modelOptions.getBoundingClientRect();
        const row = selectedModel.getBoundingClientRect();
        if (row.bottom > list.bottom) modelOptions.scrollTop = row.top - list.top - (list.height - row.height) / 2;
      }
      if (!inline) section.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    if (inline || !before || card.hidden || reducedMotion.matches || !section.open) return;
    if (next !== 'model') {
      animation = card.animate([{ height: before + 'px' }, { height: card.offsetHeight + 'px' }], { duration: 230, easing: 'cubic-bezier(.2,.72,.28,1)' });
    }
    panels[next].animate([{ opacity: .4, transform: 'translateX(' + (next === 'quick' ? -9 : 9) + 'px)' }, { opacity: 1, transform: 'translateX(0)' }], { duration: 200, easing: 'ease-out' });
  }

  function show(reveal = false) {
    section.open = true;
    if (!reveal) return;
    if (!services) revealOnLoad = true;
    else if (view === 'quick' && !active()?.apiKey) switchView('connection', false);
    section.scrollIntoView({ block: 'start' });
  }

  function load(stored: Record<string, unknown>) {
    if (busy) return;
    services = readAiServices(stored);
    if (revealOnLoad) {
      revealOnLoad = false;
      if (!active()?.apiKey) switchView('connection', false);
    }
    render();
  }

  async function mutate(change: (latest: AiServices) => void | false) {
    return navigator.locks.request('peak-distance-ai-services', async () => {
      const latest = readAiServices(await host.read());
      if (change(latest) === false) return;
      await host.write(latest);
      return latest;
    });
  }

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    const startedIn = view;
    busy = true;
    render();
    try { await action(); }
    catch { report('保存失败，请重试'); }
    finally {
      busy = false;
      render();
      if (view === 'quick' && document.activeElement === document.body) {
        (startedIn === 'model' ? modelEntry : control).focus({ preventScroll: true });
      }
      if (nextEffort) commitEffort();
    }
  }

  function updateActive(change: (current: AiProfile) => AiProfile, returnToQuick = false) {
    const target = services?.active;
    const opened = active();
    if (!target || !opened?.apiKey) return;
    void perform(async () => {
      services = await mutate(latest => {
        const current = latest.profiles[target];
        if (latest.active !== target || !current || current.apiKey !== opened.apiKey || !sameEndpoint(opened, current) || current.model !== opened.model) throw Error('configuration changed');
        latest.profiles[target] = change(current);
      });
      report();
      if (returnToQuick) switchView('quick', false);
      announce('已保存');
    });
  }

  control.onclick = () => switchView(view === 'quick' || (inline && view === 'model') ? 'connection' : 'quick');
  modelEntry.onclick = () => switchView(inline && view === 'model' ? 'quick' : 'model');
  section.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || view === 'quick' || busy ||
        (CSS.supports('selector(select:open)') && section.querySelector('select:open'))) return;
    event.preventDefault();
    event.stopPropagation();
    if (view === 'model' && !modelForm.hidden) {
      modelForm.hidden = true;
      customButton.hidden = false;
      report();
      customButton.focus();
      return;
    }
    switchView('quick');
  });
  provider.onchange = () => {
    drafts.set(selected, draft());
    selected = provider.value as AiProvider;
    loadDraft();
    report();
    renderDraft();
  };
  for (const input of [key, url, model, protocol]) input.oninput = () => { report(); renderDraft(); };
  customButton.onclick = () => {
    customButton.hidden = true;
    modelForm.hidden = false;
    quickModel.value = active()?.model ?? '';
    modelSave.hidden = true;
    report();
    quickModel.focus();
    quickModel.select();
  };
  quickModel.oninput = () => {
    report();
    const value = quickModel.value.trim();
    modelSave.hidden = !value || value === active()?.model;
  };
  modelForm.onsubmit = event => {
    event.preventDefault();
    chooseModel(quickModel.value.trim());
  };

  function chooseModel(value: string) {
    const current = active();
    if (!current) return;
    if (current.model === value) {
      switchView('quick');
      return;
    }
    const error = validateAiProfile(withModel(current, value));
    if (error) { report(error); return; }
    updateActive(latest => withModel(latest, value), true);
  }

  panels.model.addEventListener('keydown', event => {
    if (!(event.target instanceof HTMLButtonElement) || !event.target.classList.contains('ai-model-option')) return;
    const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    const choices = customButton.hidden ? modelChoices : [...modelChoices, customButton];
    const index = choices.indexOf(event.target);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
      (index + (event.key === 'ArrowUp' ? -1 : 1) + choices.length) % choices.length;
    event.preventDefault();
    choices[next]?.focus();
  });

  range.onpointerdown = () => { dragging = true; };
  range.onpointerup = range.onpointercancel = () => { dragging = false; };
  range.oninput = drawEffort;
  function commitEffort() {
    if (busy || !nextEffort) return;
    const { value } = nextEffort;
    nextEffort = undefined;
    updateActive(current => ({ ...current, reasoningEffort: value }));
  }
  range.onchange = () => {
    nextEffort = { value: levels[Number(range.value)] || undefined };
    dragging = false;
    commitEffort();
  };
  reset.onclick = () => {
    if (busy) return;
    range.value = '0';
    drawEffort();
    nextEffort = { value: undefined };
    commitEffort();
  };
  fast.onclick = () => updateActive(current => ({ ...current, serviceTier: current.serviceTier === 'fast' ? 'default' : 'fast' }));

  save.onclick = () => {
    const input = draft();
    const target = selected;
    const error = validateAiProfile(resolveConnection(input, services?.profiles[target]));
    if (error) { report(error); return; }
    input.baseUrl = normalizeAiBaseUrl(input.baseUrl);
    void perform(async () => {
      // Browser permissions must be requested within the save gesture.
      if (!await host.authorize(input.baseUrl)) {
        report('未获得该 API 地址的访问权限，配置未更改。再次保存可重试。');
        return;
      }
      const saved = await mutate(latest => {
        const profile = resolveConnection(input, latest.profiles[target]);
        const error = validateAiProfile(profile);
        if (error) {
          services = latest;
          report(error);
          return false;
        }
        latest.active = target;
        latest.profiles[target] = profile;
      });
      if (!saved) return;
      services = saved;
      drafts.clear();
      key.value = '';
      switchView('quick', false);
      announce('已保存并启用');
    });
  };
  key.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !save.hidden && !busy) save.click();
  });

  clear.onclick = () => { confirm.hidden = false; renderDraft(); get('ai-keep').focus(); };
  get('ai-keep').onclick = () => { confirm.hidden = true; renderDraft(); clear.focus(); };
  get('ai-remove').onclick = () => {
    const target = selected;
    void perform(async () => {
      try {
        services = await mutate(latest => {
          latest.profiles[target] = { ...latest.profiles[target] ?? defaultAiProfile(target), apiKey: '' };
        });
        if (target === 'deepseek') await host.clearLegacyKey?.();
        drafts.delete(target);
        loadDraft();
        report();
        announce('密钥已清除');
      } catch { report('清除失败，请重试'); }
    });
  };
  host.onChanged?.(() => {
    void host.read().then(load, () => report('设置读取失败，请重新打开设置重试'));
  });

  return { load, show, report, localize() {
    for (const option of provider.options) option.textContent = providerLabel(option.value as AiProvider);
    const defaultLabel = modelChoices[0]?.querySelector('span > span');
    if (defaultLabel) setText(defaultLabel, message('默认模型'));
    render();
    drawEffort();
  } };
}
