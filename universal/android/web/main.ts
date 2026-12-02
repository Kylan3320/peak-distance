import { mountLibrary, type LibraryItem } from './library';
import { mountChat } from './chat';
import { mountWatch } from './watch';
import { icon, esc, clock } from './icons';
import { shell } from './shell';
import './app.css';

type Page = 'home' | 'search' | 'watch' | 'book' | 'chat';
type Origin = 'home' | 'search' | 'book' | 'chat' | 'share';
type Film = {
  videoId: string;
  title: string;
  channel?: string;
  duration?: number;
  seconds?: number;
  seen?: number;
};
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
const prefs = read('appearance-playback', { theme: 'simple', autoPause: false, translation: true });
const historyFilms: Record<string, Film> = read('video-history', {});
let page: Page = 'home',
  origin: Origin = 'home',
  current: Film | null = null,
  lastLayout = '',
  homeTop = 0;
let editingSearch = false,
  query = '';
let openGeneration = 0;
let layoutFrame = 0,
  lastPersist = 0;
const settings = $<HTMLDialogElement>('#settings'),
  serviceRow = $<HTMLDetailsElement>('[data-film=service]').closest('details')!,
  vaultRow = $<HTMLDetailsElement>('.vault-setting');
let serviceMounted = false;
let afterSettingsClose: (() => void) | undefined;
function layout() {
  if (!layoutFrame)
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      const full = page === 'watch' && watch.fullscreen();
      document.body.classList.toggle('learning-full', full);
      const slot = $('#player-slot');
      const data = {
        mode: page,
        height: page === 'watch' && slot ? slot.getBoundingClientRect().height : 0,
        browseInset: page === 'search' ? $('#browse-bar').getBoundingClientRect().height : 0,
        full,
        overlay: page === 'watch' && (!!document.querySelector('dialog[open]') || watch.overlay()),
      };
      const key = JSON.stringify(data);
      if (key === lastLayout) return;
      lastLayout = key;
      void call('layout', data).catch(report);
    });
}
function remember(meta: Film, seconds: number, ended = false) {
  if (!meta?.videoId || !Number.isFinite(seconds)) return;
  const previous = historyFilms[meta.videoId];
  if (seconds < 0.1 && !previous && !ended) return;
  const entry = { ...previous, ...meta, seconds: ended ? 0 : seconds, seen: Date.now() };
  historyFilms[meta.videoId] = entry;
  if (ended || Date.now() - lastPersist > 1500) {
    flush();
  }
}
function flush() {
  localStorage.setItem('video-history', JSON.stringify(historyFilms));
  lastPersist = Date.now();
}
function setPage(next: Page) {
  if (page === 'home') homeTop = $('#film-results').scrollTop;
  if (page === 'watch' && next !== 'watch') {
    watch.suspend();
    flush();
  }
  if (page === 'book' && next !== 'book') library.hide();
  page = next;
  document.body.classList.toggle('watching', page === 'watch');
  $('#content-page').hidden = !['home', 'search', 'watch'].includes(next);
  $('#cinema-home').hidden = page !== 'home';
  $('#browse-bar').hidden = page !== 'search';
  $('#watch').hidden = page !== 'watch';
  $('#book-page').hidden = next !== 'book';
  $('#chat-page').hidden = next !== 'chat';
  $('.app-nav').hidden = next === 'search';
  for (const button of root.querySelectorAll<HTMLButtonElement>('.app-nav button')) {
    if (button.dataset.page === (next === 'book' || next === 'chat' ? next : 'content'))
      button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (next === 'home') {
    renderHome();
    $('#film-results').scrollTop = homeTop;
    matchTools();
  }
  if (next === 'book') library.show();
  if (next === 'chat') chat.show();
  if (next === 'watch') watch.refresh();
  layout();
}
function startWatch(meta: Film, source: Origin, at?: number, end?: number) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(meta.videoId)) return;
  if (page === 'watch') {
    watch.leave();
    flush();
  }
  current = { ...historyFilms[meta.videoId], ...meta };
  origin = source;
  const generation = ++openGeneration;
  const start = at ?? historyFilms[meta.videoId]?.seconds ?? 0;
  watch.open(current, start, end);
  setPage('watch');
  void call('language', { language: library.preference().defaultComprehensionLang })
    .then(() =>
      generation === openGeneration && page === 'watch'
        ? call('open', { videoId: meta.videoId })
        : undefined,
    )
    .catch(report);
  layout();
}
function openSource(item: LibraryItem) {
  if (!item.videoId) {
    if (item.url) void call('external', { url: item.url }).catch(report);
    return;
  }
  const source = page === 'book' || page === 'chat' ? page : 'home';
  startWatch(
    { videoId: item.videoId, title: item.title || 'YouTube' },
    source,
    typeof item.startMs === 'number' ? item.startMs / 1000 : undefined,
    typeof item.endMs === 'number' && item.endMs > (item.startMs ?? 0) ? item.endMs / 1000 : undefined,
  );
}
function backToOrigin() {
  openGeneration++;
  watch.leave();
  flush();
  current = null;
  if (origin === 'share') {
    void call('finish').catch(report);
    return;
  }
  if (origin === 'search') {
    setPage('search');
    void call('restoreSearch')
      .then((ok) => {
        if (!ok) setPage('home');
      })
      .catch(report);
  } else setPage(origin);
}
function btn(label: string, glyph: string, action: string) {
  return (
    '<button type="button" class="icon-btn" data-home="' +
    action +
    '" aria-label="' +
    label +
    '" title="' +
    label +
    '">' +
    icon(glyph) +
    '</button>'
  );
}
function matchTools() {
  const head = $('#film-head');
  if (page !== 'home' || !head.classList.contains('film-tools')) return;
  const rect = head.getBoundingClientRect();
  const meta = document
    .elementFromPoint(Math.max(0, rect.left - 1), rect.top)
    ?.closest('.film-choice-info');
  head.classList.toggle('on-paper', !!meta && meta.getBoundingClientRect().bottom >= rect.bottom);
}
function renderHome() {
  const head = $('#film-head');
  const films = Object.values(historyFilms)
    .filter((f) => (f.seconds || 0) > 0)
    .sort((a, b) => (b.seen || 0) - (a.seen || 0));
  head.className = 'film-bar' + (editingSearch ? '' : films.length ? ' film-tools' : ' film-start-tools');
  head.innerHTML = editingSearch
    ? btn('返回', 'back', 'end') +
      '<form class="query-field film-query">' +
      '<button type="submit" class="icon-btn" aria-label="提交搜索">' +
      icon('search') +
      '</button>' +
      '<input type="search" id="film-search" enterkeyhint="search" aria-label="搜索 YouTube" placeholder="搜索 YouTube" autocomplete="off">' +
      '<button type="button" class="icon-btn" data-act="clear-search" data-home="clear" aria-label="清空搜索">' +
      icon('close') +
      '</button></form>'
    : (films.length ? btn('浏览 YouTube 首页', 'compass', 'browse') + btn('搜索 YouTube', 'search', 'search') : '') +
      btn('设置', 'settings', 'settings');
  if (editingSearch) $<HTMLInputElement>('#film-search').value = query;
  $('#film-results').innerHTML = editingSearch
    ? ''
    : !films.length ? '<div class="film-start"><button class="start-search" data-home="search">' +
      icon('search') + '搜索 YouTube</button><button class="start-browse" data-home="browse">浏览 YouTube 首页' +
      icon('arrow') + '</button></div>'
    : films
        .map(
          (f) =>
            '<button class="film-choice" data-video="' +
            esc(f.videoId) +
            '"><span class="film-thumb"><img alt="" src="https://i.ytimg.com/vi/' +
            esc(f.videoId) +
            '/hqdefault.jpg">' +
            (f.duration ? '<time>' + clock(f.duration) + '</time>' : '') +
            (f.seconds && f.duration
              ? '<progress value="' + f.seconds + '" max="' + f.duration + '"></progress>'
              : '') +
            '</span><span class="film-choice-info"><span class="film-avatar channel-avatar" aria-hidden="true">' +
            esc((f.channel || 'Y').slice(0, 1)) +
            '</span><span><strong>' +
            esc(f.title) +
            '</strong><small>' +
            esc(f.channel || 'YouTube') +
            (f.seconds ? ' · 上次看到 ' + clock(f.seconds) : '') +
            '</small></span></span></button>',
        )
        .join('');
}
$('#film-results').addEventListener('scroll', matchTools, { passive: true });
$('#cinema-home').addEventListener('input', (e) => {
  if ((e.target as HTMLElement).id === 'film-search') query = (e.target as HTMLInputElement).value;
});
$('#cinema-home').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!query.trim()) return;
  $<HTMLInputElement>('#film-search').blur();
  openBrowse(query.trim());
});
function openBrowse(terms?: string, fromResults = false) {
  setPage('search');
  void (terms ? call('search', { query: terms }) : call('browse', { fromResults })).catch((e) => {
    setPage('home');
    report(e);
  });
}
$('#exit-browse').addEventListener('click', () => {
  editingSearch = false;
  query = '';
  setPage('home');
});
$('#cinema-home').addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!b) return;
  const id = b.dataset.video;
  if (id) {
    const f = historyFilms[id];
    if (f) startWatch(f, 'home');
    return;
  }
  switch (b.dataset.home) {
    case 'browse':
      openBrowse();
      break;
    case 'search':
      homeTop = $('#film-results').scrollTop;
      editingSearch = true;
      renderHome();
      $('#film-search').focus();
      break;
    case 'end':
      editingSearch = false;
      query = '';
      renderHome();
      $('#film-results').scrollTop = homeTop;
      matchTools();
      break;
    case 'clear':
      query = '';
      $<HTMLInputElement>('#film-search').value = '';
      $('#film-search').focus();
      break;
    case 'settings':
      openSettings();
      break;
  }
});
function syncPrefs() {
  document.documentElement.dataset.pdTheme = prefs.theme;
  $('[data-act=translation]').setAttribute('aria-checked', String(prefs.translation));
  $('[data-act=auto]').setAttribute('aria-checked', String(prefs.autoPause));
  for (const b of settings.querySelectorAll<HTMLElement>('[data-appearance]'))
    b.setAttribute('aria-pressed', String(b.dataset.appearance === prefs.theme));
}
function openSettings(onClose?: () => void) {
  if (settings.open) return;
  afterSettingsClose = onClose;
  if (page === 'watch' && !onClose) watch.suspend();
  $('.service-state').textContent = chat.serviceLabel();
  settings.showModal();
  layout();
}
function closeSettings() {
  serviceRow.open = false;
  vaultRow.open = false;
  settings.close();
  layout();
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
  else return;
  localStorage.setItem('appearance-playback', JSON.stringify(prefs));
  syncPrefs();
  watch.refresh();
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
  layout();
  const done = afterSettingsClose;
  afterSettingsClose = undefined;
  done?.();
});
document.addEventListener(
  'learningserviceschange',
  () => ($('.service-state').textContent = chat.serviceLabel()),
);
$('.app-nav').addEventListener('click', (e) => {
  const tab = (e.target as Element).closest<HTMLElement>('[data-page]')?.dataset.page;
  if (tab === 'content') setPage(current ? 'watch' : 'home');
  else if (tab === 'book' || tab === 'chat') setPage(tab);
});
let watch: ReturnType<typeof mountWatch>,
  chat: ReturnType<typeof mountChat>,
  library: ReturnType<typeof mountLibrary>;
function back(): boolean {
  if (settings.open) {
    closeSettings();
    return true;
  }
  if (chat?.back()) return true;
  if (page === 'book' && library.back()) return true;
  if (page === 'watch') {
    if (watch.back()) return true;
    if (origin === 'share') {
      watch.leave();
      flush();
      return false;
    }
    backToOrigin();
    return true;
  }
  if (page === 'search') {
    setPage('home');
    return true;
  }
  if (page === 'book' || page === 'chat') {
    setPage(current ? 'watch' : 'home');
    return true;
  }
  if (editingSearch) {
    editingSearch = false;
    query = '';
    renderHome();
    $('#film-results').scrollTop = homeTop;
    return true;
  }
  return false;
}
window.PD = {
  reply([id, value, error]) {
    const task = calls.get(id);
    if (task) {
      calls.delete(id);
      error ? task.reject(Error(error)) : task.resolve(value);
    }
  },
  event([type, data]) {
    if (type === 'browseHome' && page === 'watch') {
      watch.leave();
      flush();
      current = null;
      openGeneration++;
      openBrowse(undefined, origin === 'search');
      return;
    }
    if (type === 'selected') {
      const f = historyFilms[data.videoId];
      startWatch(f || { videoId: data.videoId, title: 'YouTube' }, data.entry, data.seconds);
      return;
    }
    if (type === 'invalidShare') {
      notify('请选择常规 YouTube 视频链接');
      return;
    }
    if (type === 'background') {
      if (current) watch.suspend();
      flush();
      return;
    }
    if (current && data.videoId === current.videoId) {
      if (type === 'meta') Object.assign(current, data);
      watch.event(type, data);
    }
  },
  back,
};
async function init() {
  syncPrefs();
  library = mountLibrary($('#book-page'), {
    call,
    notify,
    openSource,
    ask: (item) => chat.ask(item),
    openSettings,
    openVideos: () => setPage(current ? 'watch' : 'home'),
  });
  chat = mountChat($('#chat-page'), {
    call,
    notify,
    library,
    openSource,
    openSettings,
    currentCue: () => watch?.currentCue(),
    cues: () => watch?.cues() || [],
  });
  watch = mountWatch($('#watch'), {
    call,
    notify,
    library,
    chat,
    openSettings,
    backToOrigin,
    layout,
    remember,
    active: () => page === 'watch',
    prefs: () => prefs,
    openWordInBook: (item: LibraryItem) => {
      setPage('book');
      library.openWord(item);
    },
  });
  new ResizeObserver(layout).observe(root);
  const slot = $('#player-slot');
  if (slot) new ResizeObserver(layout).observe(slot);
  new MutationObserver(layout).observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['open', 'hidden'],
    childList: true,
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && current) {
      watch.suspend();
      flush();
    }
  });
  document.addEventListener('librarychange', () => {
    if (page === 'watch') watch.refresh();
  });
  await Promise.all([library.ready, chat.ready]);
  setPage('home');
  const entry = await call('ready');
  if (entry === 'launcher' && page === 'home' && !Object.values(historyFilms).some(f => (f.seconds || 0) > 0)) {
    openBrowse();
  }
}
init().catch((err) => {
  root.textContent = '无法打开学习工作区：' + (err instanceof Error ? err.message : String(err));
});
