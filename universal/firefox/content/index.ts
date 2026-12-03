import { command, pageSelection, preferences, type SelectionRef } from './context';
import { action, css, el, paintBookmark } from './ui';
import { LearningCard } from './card';
import { Watch } from './watch';
import { FirefoxMarks } from './marks';

// The website can supply reading material. Only trusted clicks inside the
// isolated UI can save it, ask a question or look it up.
const host = document.createElement('peak-distance-learning');
const shadow = host.attachShadow({mode:'closed'});
const style = el('style');
style.textContent = css;
const app = el('div', 'app');
app.lang = 'zh-CN';
shadow.append(style, app);
let watch: Watch | undefined;
const card = new LearningCard(app, () => watch?.pauseForCard(), allow => watch?.closeCard(allow),
  async item => watch ? watch.translateSentence(item) : {status:'error',message:'无法定位这段字幕'});
const pill = el('div', 'pill');
pill.hidden = true;
pill.setAttribute('role', 'toolbar');
pill.setAttribute('aria-label', '选区操作');
app.append(pill);
const youtube = /^(www\.|m\.)?youtube\.com$/.test(location.hostname);
const marks = new FirefoxMarks({ markPage: !youtube });
void marks.refresh();
if (youtube) watch = new Watch(app, card, marks);
function attach() {
  const full = document.fullscreenElement;
  const parent = full && !(full instanceof HTMLVideoElement) ? full : document.documentElement;
  if (parent !== host.parentElement) parent.append(host);
}
if (youtube) attach();
document.addEventListener('fullscreenchange', attach);
let key = '', dismissed = '', previousUrl = location.href;
let selected: SelectionRef | undefined;
let refreshPill: (() => void) | undefined;
let timer = 0;
let touch: {button: HTMLButtonElement; id: number; x: number; y: number} | undefined;
let handledTouch: {button: HTMLButtonElement; at: number} | undefined;
let showingReceipt = false;
function hide(dismiss = true) {
  if (dismiss && key) dismissed = key;
  pill.hidden = true;
  selected = undefined;
  refreshPill = undefined;
  showingReceipt = false;
}
function navigation() {
  if (previousUrl === location.href) return;
  previousUrl = location.href;
  hide();
  dismissed = key = '';
  card.reset();
}
function selectionChanged() {
  navigation();
  if (touch) return;
  // A tap on our UI can collapse the native selection. Its material was
  // captured when the selection was formed, before the user activates a tool.
  const s = document.getSelection();
  if (!s || !s.rangeCount || s.isCollapsed) {
    if (!showingReceipt) hide(false);
    key = '';
    if (!card.open) dismissed = '';
    return;
  }
  const range = s.getRangeAt(0);
  const candidate = pageSelection(range,s.toString());
  if (!candidate) { hide(); return; }
  const previousKey = key;
  key = JSON.stringify([location.href, candidate.excerpt.url, candidate.excerpt.text, candidate.focus.text]);
  if (key === dismissed || card.open) { hide(false); return; }
  const bounds = range.getBoundingClientRect();
  if (!bounds.height || bounds.bottom < 0 || bounds.top > innerHeight) { hide(false); return; }
  function position() {
    const w = pill.offsetWidth, h = pill.offsetHeight;
    pill.style.left = Math.max(4, Math.min(innerWidth - w - 4, bounds.left + (bounds.width - w) / 2)) + 'px';
    // Gecko's Android selection handles claim taps well beyond their painted
    // tips. The native Copy menu also occupies the strip just above a selection.
    const viewportBottom = (visualViewport?.height ?? innerHeight) + (visualViewport?.offsetTop ?? 0);
    const touchScreen = matchMedia('(pointer:coarse)').matches || navigator.maxTouchPoints > 0;
    const gap = touchScreen ? 48 : 8;
    const below = bounds.bottom + gap;
    const fallback = touchScreen ? Math.max(4,viewportBottom - h - 12) : Math.max(4,bounds.top-h-gap);
    pill.style.top = (below + h + 6 <= viewportBottom ? below : fallback) + 'px';
  }
  if (!pill.hidden && selected && previousKey === key) { position(); return; }
  selected = candidate;
  showingReceipt = false;
  attach();
  pill.replaceChildren();
  function activate(fn: (ref: SelectionRef) => void) {
    navigation();
    const ref = selected;
    hide();
    if (ref) fn(ref);
  }
  if (candidate.word) pill.append(action('search', '查词', () => activate(r => card.inspect(r.word!))));
  const label = candidate.word ? '收藏这个词和原句' : '收藏选区';
  const material = candidate.word || candidate.excerpt;
  let paintVersion = 0, saving = false;
  const mark = action('save', label, async () => {
    navigation();
    if (selected !== candidate || mark.disabled) return;
    showingReceipt = true;
    saving = true;
    paintVersion++;
    mark.disabled = true;
    paintBookmark(mark, 'saving', '正在收藏');
    const result = await command(candidate.word ? 'saveWord' : 'saveSentence', material);
    saving = false;
    if (selected !== candidate || !mark.isConnected) return;
    const saved = result.status === 'saved', pending = result.status === 'pending';
    mark.disabled = saved || pending;
    paintBookmark(mark, saved ? 'saved' : pending ? 'pending' : 'error',
      saved ? '已收藏' : pending ? '待同步' : '重试收藏：' + (result.message || '保存失败'), true);
  }, 'mark');
  paintBookmark(mark, 'empty', label);
  refreshPill = async () => {
    if (saving) return;
    const revision = ++paintVersion;
    const response = await command('state', material);
    if (revision !== paintVersion || selected !== candidate || !mark.isConnected) return;
    if (response.status === 'pending') {
      mark.disabled = true;
      paintBookmark(mark, 'pending', '待同步');
    } else if (response.status === 'ok' && response.data) {
      const saved = !!(candidate.word ? response.data.context : response.data.sentence);
      mark.disabled = saved;
      paintBookmark(mark, saved ? 'saved' : 'empty', saved ? '已收藏' : label);
    }
  };
  pill.append(action('translate', '翻译选区', () => activate(r => card.inspect(r.excerpt, true))), mark,
    action('chat', '结合选区提问', () => activate(r => card.ask(r.focus))));
  pill.hidden = false;
  position();
  void refreshPill();
}
function schedule() {
  clearTimeout(timer);
  timer = window.setTimeout(selectionChanged, 80);
}
// Keep native selection handles and prevent toolbar interactions from focusing
// the host page or losing the selected source before click.
pill.addEventListener('pointerdown', e => {
  const button = e.target instanceof Element ? e.target.closest('button') : null;
  if (!e.isTrusted || !button || button.disabled) return;
  clearTimeout(timer);
  if (e.pointerType === 'touch') touch = {button, id:e.pointerId, x:e.clientX, y:e.clientY};
  else e.preventDefault();
});
pill.addEventListener('pointercancel', () => { touch = undefined; schedule(); });
pill.addEventListener('pointerup', e => {
  const start = touch;
  touch = undefined;
  if (!start || !e.isTrusted || start.id !== e.pointerId || Math.hypot(e.clientX-start.x,e.clientY-start.y)>10) return;
  // Gecko's selection handles may consume the compatibility click after touchend.
  // Commit the genuine tap with its bound selection before that selection collapses.
  handledTouch = {button:start.button, at:performance.now()};
  start.button.onclick?.call(start.button,e);
});
pill.addEventListener('click', e => {
  const button = e.target instanceof Element ? e.target.closest('button') : null;
  if (button && button === handledTouch?.button && performance.now() - handledTouch.at < 750) {
    e.preventDefault(); e.stopImmediatePropagation();
  }
},true);
document.addEventListener('selectionchange', schedule);
document.addEventListener('pointerup', e => { if (e.target !== host) schedule(); }, true);
document.addEventListener('pointerdown', e => {
  if (e.target === host) return;
  if (pill.hidden && !card.open) dismissed = '';
  hide();
  if (card.open) card.close(!(youtube && e.target instanceof Element && e.target.closest('#movie_player,#player-container-id,#player')));
}, true);
shadow.addEventListener('pointerdown', e => {
  if (card.open && !e.composedPath().includes(card.sheet) && !(e.target instanceof Element && e.target.closest('.word'))) card.close(false);
});
for (const type of ['click','pointerdown','pointerup','touchstart','touchend','keydown']) {
  shadow.addEventListener(type, e => {
    if (type === 'keydown' && (e as KeyboardEvent).key === 'Escape') return;
    e.stopPropagation();
  });
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || (pill.hidden && !card.open)) return;
  e.stopPropagation();
  if (card.open) card.close(); else hide();
}, true);
window.addEventListener('resize', () => { if (!pill.hidden) schedule(); });
document.addEventListener('scroll', () => { if (!pill.hidden) schedule(); }, {capture:true,passive:true});
window.addEventListener('popstate', navigation);
function applyTheme() {
  void preferences().then(({data}) => { if (data) app.classList.toggle('classic',data.theme === 'classic'); });
}
applyTheme();
browser.storage?.onChanged?.addListener((changes,area)=>{
  if(area==='local' && ['captionSize','autoPause','bilingualEnabled','translationMode','defaultComprehensionLang','appearanceTheme'].some(key=>key in changes))
    watch?.refreshPreferences(false);
});
function resumed() { navigation(); card.refresh(); refreshPill?.(); applyTheme(); watch?.refreshPreferences(); void marks.refresh(); }
window.addEventListener('pageshow', resumed);
document.addEventListener('visibilitychange', () => { if (!document.hidden) resumed(); });
browser.runtime.onMessage.addListener(message => { if (message?.type === 'pd-library-change') { card.refresh(); refreshPill?.(); void marks.refresh(); } });
// X and article applications often replace history without popstate.
setInterval(() => { if (card.open || !pill.hidden) navigation(); }, 600);
