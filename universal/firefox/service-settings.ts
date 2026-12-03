import {
  AI_PRESETS, aiReasoningOptions, defaultAiProfile, readAiServices, supportsAiFast, validateAiProfile,
  type AiProfile, type AiProvider, type AiServices,
} from '../../shared/aiConfig';
import { openAiModels, sameEndpoint } from '../../shared/aiSettingsView';
import { uiIcon } from '../../shared/uiControls';
import { mountServices, type PublicServices } from '../android/web/agent-settings';

const storageKeys = ['aiServices', 'deepseekApiKey'];
const read = async () => readAiServices(await browser.storage.local.get(storageKeys));

function modelOptions(form: HTMLFormElement, current: AiProfile) {
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
  const model = field('model');
  const advanced = form.querySelector('details')!;
  const list = document.createElement('div');
  list.className = 'model-suggestions';
  list.id = 'model-suggestions';
  const menu = document.createElement('div');
  menu.className = 'fold';
  menu.inert = true;
  const clip = document.createElement('div');
  clip.className = 'fold-body';
  clip.append(list);
  menu.append(clip);
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'model-trigger';
  trigger.innerHTML = uiIcon('expand');
  trigger.setAttribute('aria-label', '选择模型');
  trigger.setAttribute('aria-controls', list.id);
  const modelRow = document.createElement('div');
  modelRow.className = 'model-input-row';
  const label = model.closest('label')!;
  model.id = label.htmlFor = 'service-model';
  label.after(modelRow, menu);
  modelRow.append(model, trigger);
  function showList(show: boolean) {
    menu.inert = !show;
    trigger.setAttribute('aria-expanded', String(show));
  }
  trigger.onclick = () => showList(menu.inert);
  list.onclick = event => {
    const choice = (event.target as Element).closest('button');
    if (!choice) return;
    model.value = choice.value;
    model.dispatchEvent(new Event('input', {bubbles:true}));
    showList(false);
    trigger.focus();
  };
  form.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !menu.inert) {
      event.preventDefault();
      event.stopPropagation();
      showList(false);
      trigger.focus();
    }
  });
  advanced.querySelector('summary')!.insertAdjacentHTML('afterend',
    '<label class="model-pref">推理强度<select name="effort"></select></label>' +
    '<label class="model-pref"><span>Fast<small>按更高费率计费</small></span><input name="fast" type="checkbox"></label>');
  const body = document.createElement('div');
  body.className = 'fold-body';
  body.append(...advanced.querySelectorAll(':scope > :not(summary)'));
  advanced.append(body);
  const effort = field('effort') as HTMLSelectElement, fast = field('fast') as HTMLInputElement;
  const effortNames = {off:'关闭', low:'低', high:'高', max:'最高'};
  let catalog: string | undefined;
  let tier = current.serviceTier;
  fast.onchange = () => { tier = fast.checked ? 'fast' : 'default'; };
  function refresh(initial = false) {
    const profile = {model:model.value.trim(), protocol:field('protocol').value as AiProfile['protocol'], baseUrl:field('endpoint').value.trim()};
    const preset = Object.values(AI_PRESETS).find(p => p.baseUrl && sameEndpoint(p, profile));
    if (catalog !== preset?.baseUrl || initial) {
      catalog = preset?.baseUrl;
      showList(false);
      trigger.hidden = !preset;
      list.replaceChildren();
      if (preset) {
        const models = new Set([preset.model, ...(preset === AI_PRESETS.openai ? openAiModels.map(([id]) => id) : [])]);
        for (const id of models) {
          const option = document.createElement('button');
          option.type = 'button';
          option.value = option.textContent = id;
          list.append(option);
        }
      }
    }
    for (const button of list.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.value === profile.model));
    const levels = aiReasoningOptions(profile);
    const previous = initial ? current.reasoningEffort : effort.value;
    effort.replaceChildren(new Option('服务商默认',''), ...Object.entries(effortNames)
      .filter(([id]) => Object.hasOwn(levels,id)).map(([id,name]) => new Option(name,id)));
    effort.value = previous && Object.hasOwn(levels,previous) ? previous : '';
    effort.closest('label')!.hidden = effort.options.length <= 1;
    const allowFast = supportsAiFast(profile);
    fast.closest('label')!.hidden = !allowFast;
    fast.checked = allowFast && tier === 'fast';
  }
  form.addEventListener('input', e => {
    if ([model,field('endpoint'),field('protocol')].includes(e.target as HTMLInputElement)) refresh();
  });
  refresh(true);
  return (): Pick<AiProfile, 'reasoningEffort' | 'serviceTier'> => ({
    reasoningEffort: (effort.value || undefined) as AiProfile['reasoningEffort'],
    serviceTier: fast.closest('label')!.hidden ? undefined : tier,
  });
}

export function mountFirefoxServices(section: HTMLDetailsElement) {
  const heading = section.querySelector<HTMLElement>('.service-state')!;
  const container = section.querySelector<HTMLElement>('.service-content')!;
  function publicState(state: AiServices): PublicServices {
    const profiles: PublicServices['profiles'] = {};
    for (const id of Object.keys(AI_PRESETS) as AiProvider[]) {
      const {apiKey, ...profile} = state.profiles[id] ?? defaultAiProfile(id);
      profiles[id] = {...profile, configured: !!apiKey};
    }
    heading.textContent = profiles[state.active]?.configured ? AI_PRESETS[state.active].label : '';
    return {active:state.active, profiles};
  }
  async function call(method: string, args: Record<string, unknown> = {}) {
    if (method === 'learning.services') return publicState(await read());
    const provider = args.provider as AiProvider;
    const profile = args.profile as Omit<AiProfile, 'apiKey'>;
    if (method === 'learning.save' && !await browser.permissions.request({origins:[new URL(profile.baseUrl).origin + '/*']}))
      throw Error('未获得该服务地址的访问权限，配置未更改。');
    return navigator.locks.request('peak-distance-ai-services', async () => {
      const state = await read();
      const prior = state.profiles[provider] ?? defaultAiProfile(provider);
      if (method === 'learning.clear') {
        state.profiles[provider] = {...prior, apiKey:''};
      } else if (method === 'learning.save') {
        const apiKey = String(args.newKey || '') || (sameEndpoint(prior,profile) ? prior.apiKey : '');
        const next = {...profile, apiKey};
        const error = validateAiProfile(next);
        if (error) throw Error(error);
        if (args.makeDefault || !Object.values(state.profiles).some(p => p?.apiKey)) state.active = provider;
        state.profiles[provider] = next;
      } else throw Error('无法识别服务设置操作');
      await browser.storage.local.set({aiServices:state});
      if (method === 'learning.clear' && provider === 'deepseek') await browser.storage.local.remove('deepseekApiKey');
      return publicState(state);
    });
  }
  const services = mountServices(container, call, () => {}, modelOptions);
  section.addEventListener('toggle', async () => {
    if (section.open) return services.show();
    // Keep the outgoing rows in layout until their native disclosure finishes folding.
    await Promise.allSettled(section.getAnimations({subtree:true})
      .filter(a => a instanceof CSSTransition && a.transitionProperty === 'grid-template-rows')
      .map(a => a.finished));
    if (!section.open) services.close();
  });
  // A second settings tab can update the list without replacing an open editing form.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || (!changes.aiServices && !changes.deepseekApiKey)) return;
    if (container.querySelector('.service-list') && !container.querySelector('[data-return]') && section.open) void services.show();
    else void read().then(publicState).catch(() => { heading.textContent = ''; });
  });
  void read().then(publicState).catch(() => { heading.textContent = ''; });
}
