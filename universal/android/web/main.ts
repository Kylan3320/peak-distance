import { firefoxSourceUrl, mountLibrary, type LibraryItem, type PortablePreferences } from './library';
import { mountChat } from './chat';
import { createFirefoxHandler, type FirefoxCommand } from './firefox-commands';
import { shell } from './shell';
import { announceServices, mountPermissions, mountServices, readAgentPermissions, requireAccessReview, type PublicServices, type SettingsTarget } from './agent-settings';
import { mountFirefoxSettings } from './firefox-settings';
import { AI_PRESETS, type AiProvider } from '@/shared/aiConfig';
import { isDisplayLanguage, setDisplayLanguage } from '@/shared/i18n';
import { TARGET_LANGUAGES } from '@/shared/languages';
import { uiIcon } from '@/shared/uiControls';
import './app.css';
import '@/shared/mobileSettings.css';
import './chat-surface.css';

declare global {
  interface Window {
    PeakHost: { request(id: number, method: string, payload: string): void };
    PD: {
      reply(args: [number, any, string | {message: string; httpStatus: number; code: string} | null]): void;
      event(args: [string, any]): void;
      back(): boolean;
    };
  }
}
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const root = $('#app');
root.innerHTML = shell;
const calls = new Map<number, { resolve: (x: any) => void; reject: (e: Error) => void }>();
let seq = 0;
function call(method: string, payload: object = {}) {
  return new Promise<any>((resolve, reject) => {
    const id = ++seq;
    calls.set(id, { resolve, reject });
    try {
      window.PeakHost.request(id, method, JSON.stringify(payload));
    } catch (e) {
      calls.delete(id);
      reject(e);
    }
  });
}
let toastTimer = 0;
function notify(message: string) {
  $('#notice').textContent = message;
  $('#notice').classList.add('shown');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => $('#notice').classList.remove('shown'), 2250);
}
const report = (e: unknown) => notify(e instanceof Error ? e.message : String(e));
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
const appearance = read<{theme: string; uiLanguage?:string}>('appearance-playback', { theme: 'simple' });
let page: 'book' | 'chat' = 'book';
const settings = $<HTMLDialogElement>('#settings'),
  serviceRow = $('[data-film=service]').closest('details')!,
  accessRow = $<HTMLDetailsElement>('.access-setting'),
  firefoxRow = $<HTMLDetailsElement>('.firefox-setting');
const receiver = mountFirefoxSettings(firefoxRow, call);
const refreshPermissions = mountPermissions(accessRow);
const services = mountServices($('#settings-connection'), call, saved => closeSettings(saved));
let target: SettingsTarget | undefined;
let finished: ((saved: boolean) => void) | undefined;
let library: ReturnType<typeof mountLibrary>, chat: ReturnType<typeof mountChat>;
let handleCommand: ReturnType<typeof createFirefoxHandler>;
function setPage(next: 'book' | 'chat') {
  if (page === 'book' && next !== 'book') library.hide();
  if (page === 'chat' && next !== 'chat') document.dispatchEvent(new Event('agentVoice'));
  page = next;
  $('#book-page').hidden = next !== 'book';
  $('#chat-page').hidden = next !== 'chat';
  for (const button of root.querySelectorAll<HTMLButtonElement>('.app-nav button')) {
    if (button.dataset.page === next) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (next === 'book') library.show();
  else chat.show();
}
function openSource(item: LibraryItem) {
  void call('firefox.open', { url: firefoxSourceUrl(item) }).catch(report);
}
function openFirefox() {
  return receiver.start(() => { void openSettings(); });
}
function syncAppearance() {
  document.documentElement.dataset.pdTheme = appearance.theme;
  if (appearance.uiLanguage && isDisplayLanguage(appearance.uiLanguage)) {
    setDisplayLanguage(appearance.uiLanguage, navigator.language);
    if (appearance.uiLanguage !== 'auto') document.documentElement.lang = appearance.uiLanguage;
  }
  for (const b of settings.querySelectorAll<HTMLElement>('[data-appearance]'))
    b.setAttribute('aria-pressed', String(b.dataset.appearance === appearance.theme));
}
const language = $<HTMLDetailsElement>('.languageSetting');
const languageSearch = $<HTMLInputElement>('.languageSearch input');
const languageList = $('.languageList');
const languageNames = new Intl.DisplayNames('zh-Hans', { type: 'language' });
const languageLabel = (tag: string) => tag === 'zh' ? '中文（不限简繁）' : languageNames.of(tag) || tag;
function refreshLanguage() {
  const current = library.preference().defaultComprehensionLang;
  $('.languageValue').textContent = languageLabel(current);
  if (!language.open) return;
  const tags = new Set([current, 'zh-Hans', 'zh-Hant', 'en', 'ja', 'ko', 'fr', 'de', ...TARGET_LANGUAGES.filter(tag => tag !== 'zh'), 'zh']);
  const term = languageSearch.value.trim().toLocaleLowerCase();
  languageList.replaceChildren();
  for (const tag of tags) {
    const label = languageLabel(tag);
    const localName = new Intl.DisplayNames(tag, {type: 'language'}).of(tag) || tag;
    if (![tag, label, localName].some(text => text.toLocaleLowerCase().includes(term))) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.lang = tag;
    button.setAttribute('aria-pressed', String(tag === current));
    button.textContent = label;
    if (!tag.startsWith('zh')) {
      const native = document.createElement('small');
      native.lang = tag;
      native.textContent = localName;
      button.append(native);
    }
    if (tag === current) button.insertAdjacentHTML('beforeend', uiIcon('check'));
    languageList.append(button);
  }
  if (!languageList.childElementCount) {
    const empty = document.createElement('p');
    empty.textContent = '没有找到匹配的语言';
    languageList.append(empty);
  }
}
function closeLanguage() {
  language.open = false;
  language.querySelector('summary')!.focus({preventScroll: true});
}
language.addEventListener('toggle', () => {
  languageSearch.value = '';
  refreshLanguage();
  languageList.scrollTop = 0;
});
languageSearch.oninput = () => { refreshLanguage(); languageList.scrollTop = 0; };
language.addEventListener('keydown', e => {
  if (e.key === 'Escape' && language.open) { e.preventDefault(); e.stopPropagation(); closeLanguage(); }
});
languageList.onclick = async e => {
  const tag = (e.target as Element).closest<HTMLButtonElement>('[data-lang]')?.dataset.lang;
  if (!tag || languageList.getAttribute('aria-busy') === 'true') return;
  languageList.setAttribute('aria-busy', 'true');
  try {
    await library.setPreference({...library.preference(), defaultComprehensionLang: tag});
    if (settings.open && language.open) closeLanguage();
    refreshLanguage();
  } catch (error) { report(error); }
  finally { languageList.removeAttribute('aria-busy'); }
};
function openSettings(request?: SettingsTarget): Promise<boolean> {
  if (!settings.open) {
    document.dispatchEvent(new Event('agentVoice'));
    const back = $('[data-act=settings-close]');
    back.title = page === 'chat' || chat.open ? '返回对话' : '返回学习库';
    back.setAttribute('aria-label', back.title);
    $('.service-state').textContent = chat.serviceLabel();
    refreshLanguage();
    refreshPermissions();
    settings.showModal();
    void receiver.refresh().catch(report);
  }
  if (!request) return Promise.resolve(false);
  finished?.(false);
  target = request;
  if (request.section === 'service') {
    if (serviceRow.open) void services.show(request.provider, request.needsKey);
    else serviceRow.open = true;
  } else {
    refreshPermissions();
    accessRow.open = true;
    accessRow.querySelector<HTMLInputElement>(request.permission ? `input[name=${request.permission}]` : 'input')?.focus();
  }
  return new Promise(resolve => { finished = resolve; });
}
function closeSettings(saved = false) {
  const applied = target?.section === 'permissions'
    ? (target.permission ? readAgentPermissions()[target.permission] : true) : saved;
  const resolve = finished;
  target = finished = undefined;
  for (const row of settings.querySelectorAll<HTMLDetailsElement>('.settings-list>details')) row.open = false;
  services.close();
  settings.close();
  resolve?.(applied);
}
function backSettings() {
  if (language.open) closeLanguage();
  else if (!receiver.back() && !(serviceRow.open && services.back())) closeSettings();
}
settings.addEventListener('cancel', e => { e.preventDefault(); backSettings(); });

async function portablePreferences(): Promise<PortablePreferences> {
  const state: PublicServices = await call('learning.services');
  const profiles: PortablePreferences['profiles'] = {};
  for (const id of Object.keys(state.profiles) as AiProvider[]) {
    const p = state.profiles[id]!;
    profiles[id] = {model:p.model, reasoningEffort:p.reasoningEffort, serviceTier:p.serviceTier};
  }
  return {uiLanguage:appearance.uiLanguage || 'zh-Hans', theme:appearance.theme === 'classic' ? 'classic' : 'simple',
    active:state.active, profiles};
}
async function applyRestoredPreferences() {
  const pending = library.pendingPreferences();
  if (!pending) return;
  const review = requireAccessReview();
  const retry = $('#preference-retry');
  if (review) {
    void openSettings();
    refreshPermissions();
    accessRow.open = true;
    accessRow.querySelector('summary')!.focus();
  }
  try {
    if (pending.active || pending.profiles)
      announceServices(await call('learning.restorePreferences', {active:pending.active, profiles:pending.profiles}));
    if (pending.theme) appearance.theme = pending.theme;
    if (pending.uiLanguage) appearance.uiLanguage = pending.uiLanguage;
    localStorage.setItem('appearance-playback', JSON.stringify(appearance));
    syncAppearance();
    refreshLanguage();
    await library.confirmPreferencesApplied();
    retry.hidden = true;
  } catch (error) {
    retry.hidden = false;
    retry.querySelector('p')!.textContent = '数据已恢复，应用偏好时出错。' + (error instanceof Error ? error.message : String(error));
    notify('请在设置的「服务与数据」重试应用偏好');
  }
}
$('#preference-retry button').onclick = () => { void applyRestoredPreferences().catch(report); };
settings.addEventListener('click', async (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button');
  if (!b) return;
  if (b.dataset.act === 'settings-close') {
    closeSettings();
    return;
  }
  if (b.dataset.vault) {
    const vaultRow = b.closest<HTMLElement>('.vault-setting')!;
    const kind = vaultRow.dataset.kind as 'learning' | 'usage';
    const status = vaultRow.querySelector<HTMLElement>('.vault-status')!;
    if (vaultRow.getAttribute('aria-busy') === 'true') return;
    vaultRow.setAttribute('aria-busy', 'true');
    status.hidden = false;
    status.textContent = b.dataset.vault === 'export' ? '正在导出…' : '正在恢复…';
    try {
      if (b.dataset.vault === 'export')
        status.textContent = await library.exportLibrary(kind, kind === 'usage' ? await portablePreferences() : undefined);
      else {
        status.textContent = await library.restoreLibrary(kind);
        await applyRestoredPreferences();
      }
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '无法读写所选文件夹';
    } finally {
      status.hidden = !status.textContent;
      vaultRow.removeAttribute('aria-busy');
    }
    return;
  }
  if (!b.dataset.appearance) return;
  appearance.theme = b.dataset.appearance;
  localStorage.setItem('appearance-playback', JSON.stringify(appearance));
  syncAppearance();
});
serviceRow.addEventListener('toggle', () => {
  if (serviceRow.open) {
    const request = target?.section === 'service' ? target : undefined;
    void services.show(request?.provider, request?.needsKey);
  }
  else services.close();
});
// Older Android WebViews ignore the name attribute on details.
const disclosures = settings.querySelectorAll<HTMLDetailsElement>('details[name=settings-disclosure]');
for (const row of disclosures) row.addEventListener('toggle', () => {
  if (row.open) for (const other of disclosures) if (other !== row) other.open = false;
});
document.addEventListener('learningserviceschange', e => {
  const state = (e as CustomEvent<PublicServices>).detail;
  $('.service-state').textContent = state
    ? (state.profiles[state.active]?.configured ? AI_PRESETS[state.active].label : '未配置')
    : chat.serviceLabel();
});
$('.app-nav').addEventListener('click', (e) => {
  const tab = (e.target as Element).closest<HTMLElement>('[data-page]')?.dataset.page;
  if (tab === 'firefox') void openFirefox().catch(report);
  else if (tab === 'book' || tab === 'chat') setPage(tab);
});
window.PD = {
  reply([id, value, error]) {
    const task = calls.get(id);
    if (!task) return;
    calls.delete(id);
    if (!error) task.resolve(value);
    else if (typeof error === 'string') task.reject(Error(error));
    else task.reject(Object.assign(Error(error.message), {httpStatus:error.httpStatus, code:error.code}));
  },
  event([type, data]) {
    if (type === 'firefoxCommand') {
      const command: FirefoxCommand = data;
      void handleCommand(command)
        .then(reply => call('firefox.reply', { id: command.id, ...reply }))
        .catch(report);
    } else if (type === 'firefoxStatus') receiver.render(data);
    else if (type === 'invalidShare') notify(data?.message || '无法打开分享的链接');
    else document.dispatchEvent(new CustomEvent(type, {detail: data}));
  },
  back() {
    if (settings.open) {
      backSettings();
      return true;
    }
    if (chat?.back() || (page === 'book' && library?.back())) return true;
    if (page === 'chat') { setPage('book'); return true; }
    return false;
  },
};
async function init() {
  syncAppearance();
  library = mountLibrary($('#book-page'), {
    call, notify, openSource, ask: (item) => chat.ask(item), openSettings,
    openFirefox: () => { void openFirefox().catch(report); },
  });
  chat = mountChat($('#chat-page'), { call, notify, library, openSource, openSettings,
    openLearning(id: string) {
      setPage('book');
      return library.openLearning(id);
    },
  });
  handleCommand = createFirefoxHandler(library);
  await library.ready;
  setPage('book');
  await call('ready');
  void applyRestoredPreferences().catch(report);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && settings.open) void receiver.refresh().catch(report);
  });
}
init().catch((err) => {
  root.textContent = '无法打开学习工作区：' + (err instanceof Error ? err.message : String(err));
});
