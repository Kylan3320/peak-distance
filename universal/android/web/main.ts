import { firefoxSourceUrl, mountLibrary, type LibraryItem } from './library';
import { mountChat } from './chat';
import { createFirefoxHandler, type FirefoxCommand } from './firefox-commands';
import { shell } from './shell';
import { TARGET_LANGUAGES } from '@/shared/languages';
import './app.css';

declare global {
  interface Window {
    PeakHost: { request(id: number, method: string, payload: string): void };
    PD: {
      reply(args: [number, any, string | null]): void;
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
const prefs = {
  markingEnabled: true,
  ...read('appearance-playback', { theme: 'simple', autoPause: false, translation: true }),
};
let page: 'book' | 'chat' = 'book';
const settings = $<HTMLDialogElement>('#settings'),
  serviceRow = $('[data-film=service]').closest('details')!,
  vaultRow = $<HTMLDetailsElement>('.vault-setting'),
  firefoxRow = $<HTMLDetailsElement>('.firefox-setting');
let serviceMounted = false;
let library: ReturnType<typeof mountLibrary>, chat: ReturnType<typeof mountChat>;
let handleCommand: ReturnType<typeof createFirefoxHandler>;
function setPage(next: 'book' | 'chat') {
  if (page === 'book' && next !== 'book') library.hide();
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
function renderReceiver(state: {running: boolean; paired: boolean}) {
  $('#receiver-status').textContent = state.running ? '正在接收' : state.paired ? '已停止' : '未配对';
  const toggle = $<HTMLButtonElement>('#toggle-receiver');
  toggle.dataset.receiver = state.running ? 'stop' : 'resume';
  toggle.textContent = state.running ? '停止接收' : '开始接收';
  toggle.disabled = !state.paired;
  $<HTMLButtonElement>('[data-receiver=revoke]').disabled = !state.paired;
}
async function refreshReceiver() {
  const state = await call('firefox.status');
  renderReceiver(state);
  return state;
}
async function openFirefox() {
  const state = await refreshReceiver();
  if (!state.paired) {
    openSettings();
    firefoxRow.open = true;
    $('#pair-guide').textContent = '先复制配对码，再去 Firefox。打开 Peak Distance 扩展，将配对码粘贴到配对框中。';
    $('[data-receiver=copy]').focus();
    return;
  }
  await call('firefox.start');
}
function syncPrefs() {
  document.documentElement.dataset.pdTheme = prefs.theme;
  $('[data-act=translation]').setAttribute('aria-checked', String(prefs.translation));
  $('[data-act=auto]').setAttribute('aria-checked', String(prefs.autoPause));
  $('[data-act=marking]').setAttribute('aria-checked', String(prefs.markingEnabled));
  for (const b of settings.querySelectorAll<HTMLElement>('[data-appearance]'))
    b.setAttribute('aria-pressed', String(b.dataset.appearance === prefs.theme));
}
function refreshLanguage() {
  const select = $<HTMLSelectElement>('#target-language');
  const target = library.preference().defaultComprehensionLang;
  const names = new Intl.DisplayNames(['zh-Hans'], { type: 'language' });
  select.replaceChildren(...[...new Set([target, 'zh-Hans', 'zh-Hant', ...TARGET_LANGUAGES])]
    .map(lang => new Option(names.of(lang), lang, false, lang === target)));
}
$('#target-language').addEventListener('change', async (event) => {
  const select = event.target as HTMLSelectElement;
  select.disabled = true;
  try {
    await library.setPreference({ ...library.preference(), defaultComprehensionLang: select.value });
  } catch (error) { report(error); }
  finally { refreshLanguage(); select.disabled = false; }
});
function openSettings() {
  if (settings.open) return;
  $('.service-state').textContent = chat.serviceLabel();
  refreshLanguage();
  settings.showModal();
  void refreshReceiver().catch(report);
}
function closeSettings() {
  $('[data-receiver=revoke]').textContent = '撤销配对';
  serviceRow.open = vaultRow.open = firefoxRow.open = false;
  settings.close();
}
settings.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeSettings();
});
settings.addEventListener('click', async (e) => {
  const b = (e.target as Element).closest<HTMLElement>('button');
  if (!b) return;
  if (b.dataset.act === 'settings-close') {
    closeSettings();
    return;
  }
  if (b.dataset.receiver) {
    const action = b.dataset.receiver;
    if (action === 'revoke' && b.textContent !== '确认撤销配对') {
      b.textContent = '确认撤销配对';
      $('#pair-guide').textContent = '确认撤销后，Firefox 扩展需要重新配对。';
      return;
    }
    b.setAttribute('disabled', '');
    try {
      if (action === 'copy') {
        await call('firefox.pairing');
        await call('firefox.copy');
        $('#pair-guide').textContent = '配对码已复制。去 Firefox 打开 Peak Distance 扩展，粘贴后完成配对。';
      } else if (action === 'resume') {
        await call('firefox.pairing');
      } else if (action === 'open') await openFirefox();
      else {
        await call('firefox.' + action);
        if (action === 'revoke') {
          b.textContent = '撤销配对';
          $('#pair-guide').textContent = '已撤销配对。重新连接时，请复制新的配对码。';
        }
      }
    } catch (error) { $('#pair-guide').textContent = error instanceof Error ? error.message : String(error); }
    finally {
      b.removeAttribute('disabled');
      void refreshReceiver().catch(report);
    }
    return;
  }
  if (b.dataset.vault) {
    const status = $('.vault-status');
    if (vaultRow.getAttribute('aria-busy') === 'true') return;
    vaultRow.setAttribute('aria-busy', 'true');
    status.hidden = false;
    status.textContent = b.dataset.vault === 'export' ? '正在导出…' : '正在恢复…';
    try {
      status.textContent = await (b.dataset.vault === 'export'
        ? library.exportLibrary()
        : library.restoreLibrary());
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '无法读写所选文件夹';
    } finally {
      status.hidden = !status.textContent;
      vaultRow.removeAttribute('aria-busy');
    }
    return;
  }
  if (b.dataset.appearance) prefs.theme = b.dataset.appearance;
  else if (b.dataset.act === 'translation') prefs.translation = !prefs.translation;
  else if (b.dataset.act === 'auto') prefs.autoPause = !prefs.autoPause;
  else if (b.dataset.act === 'marking') prefs.markingEnabled = !prefs.markingEnabled;
  else return;
  localStorage.setItem('appearance-playback', JSON.stringify(prefs));
  syncPrefs();
});
serviceRow.addEventListener('toggle', () => {
  if (serviceRow.open) {
    vaultRow.open = false;
    if (!serviceMounted) {
      serviceMounted = true;
      chat.mountSettings($('#settings-connection'), () => {
        serviceRow.open = false;
        serviceMounted = false;
        chat.unmountSettings($('#settings-connection'));
      });
    }
  }
});
vaultRow.addEventListener('toggle', () => {
  if (vaultRow.open) serviceRow.open = false;
  else $('.vault-status').hidden = true;
});
settings.addEventListener('close', () => {
  serviceMounted = false;
  chat.unmountSettings($('#settings-connection'));
});
document.addEventListener(
  'learningserviceschange',
  () => ($('.service-state').textContent = chat.serviceLabel()),
);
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
    error ? task.reject(Error(error)) : task.resolve(value);
  },
  event([type, data]) {
    if (type === 'firefoxCommand') {
      const command: FirefoxCommand = data;
      void handleCommand(command)
        .then(reply => call('firefox.reply', { id: command.id, ...reply }))
        .catch(report);
    } else if (type === 'firefoxStatus') renderReceiver(data);
    else if (type === 'invalidShare') notify(data?.message || '无法打开分享的链接');
  },
  back() {
    if (settings.open) { closeSettings(); return true; }
    if (chat?.back() || (page === 'book' && library?.back())) return true;
    if (page === 'chat') { setPage('book'); return true; }
    return false;
  },
};
async function init() {
  syncPrefs();
  library = mountLibrary($('#book-page'), {
    call, notify, openSource, ask: (item) => chat.ask(item), openSettings,
    openFirefox: () => { void openFirefox().catch(report); },
  });
  chat = mountChat($('#chat-page'), { call, notify, library, openSource, openSettings });
  handleCommand = createFirefoxHandler(library, chat, () => prefs);
  await Promise.all([library.ready, chat.ready]);
  setPage('book');
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && settings.open) void refreshReceiver().catch(report);
  });
  await call('ready');
}
init().catch((err) => {
  root.textContent = '无法打开学习工作区：' + (err instanceof Error ? err.message : String(err));
});
