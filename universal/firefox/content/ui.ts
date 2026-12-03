import { icon } from '../../android/web/icons';
import { animateBookmark, readingIcon, readingIconStyles } from '../../../shared/readingIcons';

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}
export function action(glyph: string, label: string, fn: () => void, cls = '') {
  const b = el('button', cls);
  b.type = 'button';
  // The shared registry contains package-owned SVG paths. Only import the SVG node.
  b.append(svgNode(icon(glyph)));
  b.setAttribute('aria-label', label);
  b.title = label;
  b.onclick = e => { if (e.isTrusted) fn(); };
  return b;
}
export function pressed(button: HTMLButtonElement, on: boolean) {
  button.setAttribute('aria-pressed', String(on));
}

function svgNode(markup: string) {
  const source = markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  return document.importNode(new DOMParser().parseFromString(source, 'image/svg+xml').documentElement, true);
}

type BookmarkState = 'empty' | 'saving' | 'pending' | 'saved' | 'error';
const pendingIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16l5-3.4"/><circle cx="16.5" cy="15.5" r="4.7"/><path d="M16.5 13v2.8l1.9 1"/></svg>';
export function paintBookmark(button: HTMLButtonElement, state: BookmarkState, label: string, feedback = false,
    idleGlyph: 'bookmark' | 'quotation' = 'bookmark') {
  const before = button.dataset.bookmark;
  button.classList.add('mark');
  if (before !== state) {
    const glyph = state === 'saved' ? 'saved' : state === 'error' ? 'reset' : idleGlyph;
    button.replaceChildren(svgNode(state === 'pending' ? pendingIcon : readingIcon(glyph)));
    button.dataset.bookmark = state;
  }
  if (state === 'saved' && (feedback || before === 'pending' || before === 'saving')) animateBookmark(button);
  button.setAttribute('aria-busy', String(state === 'saving'));
  pressed(button, state === 'saved');
  button.setAttribute('aria-label', label);
  button.title = label;
  if (feedback || (before === 'pending' && state === 'saved')) {
    const app = button.closest('.app');
    if (app) {
      let live = app.querySelector<HTMLElement>('.bookmark-announcer');
      if (!live) {
        live = el('span', 'bookmark-announcer');
        live.setAttribute('role', 'status');
        app.append(live);
      }
      live.textContent = label;
    }
  }
}

export const css = `
${readingIconStyles}
.pill{width:max-content;max-width:calc(100vw - 8px)}
.bookmark-announcer{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:host{all:initial!important;position:fixed!important;z-index:2147483647!important;inset:0!important;pointer-events:none!important;display:block!important;direction:ltr!important}
.app{--paper:#faf9f6;--ink:#292b27;--muted:#62675f;--line:#e2e2db;--accent:#296b63;--wash:#e8f0ed;color-scheme:light;color:var(--ink);font:400 15px/1.5 system-ui,sans-serif;letter-spacing:normal;text-align:start;text-transform:none;text-shadow:none}
.classic{--paper:#f7f4ec;--ink:#2f3a40;--muted:#59636b;--line:#ddd9cf;--accent:#1a5fc4;--wash:#e4eef6}.classic h2,.classic .sentence{font-family:Georgia,serif}
*{box-sizing:border-box} [hidden]{display:none!important}
button,textarea{font:inherit;color:inherit}button{background:transparent;border:0;border-radius:9px;cursor:pointer;min-width:44px;min-height:44px;display:inline-flex;align-items:center;justify-content:center;touch-action:manipulation;padding:7px}
button svg{width:19px;height:19px}button:focus-visible,textarea:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:-2px} button:active,button[aria-pressed=true]{background:var(--wash);color:var(--accent)} button:disabled{opacity:.55}.mark[aria-pressed=true] svg{fill:currentColor}
.sheet,.pill,.transcript,.launcher,.caption{pointer-events:auto;position:fixed}.sheet,.pill,.transcript{background:var(--paper);border:1px solid var(--line);box-shadow:0 5px 22px #13271e24}
.sheet,.transcript{inset:auto max(8px,env(safe-area-inset-right)) max(8px,env(safe-area-inset-bottom)) auto;width:min(420px,calc(100% - 16px));border-radius:16px;padding:12px 16px;overflow:auto;max-height:min(66dvh,650px);overscroll-behavior:contain}
.sheet{z-index:3}.transcript{padding:6px 8px;display:flex;flex-direction:column;max-height:min(46dvh,420px)}.rows{overflow:auto;overscroll-behavior:contain;scrollbar-color:var(--line) transparent}.row{display:flex;width:100%;align-items:flex-start;border-radius:7px;padding:5px 6px;gap:6px}.row.current,.row.selected{background:var(--wash)}.row.selected{box-shadow:inset 3px 0 var(--accent)}.row-body{flex:1;min-width:0}.row .timestamp{font-size:12px;font-variant-numeric:tabular-nums;color:var(--muted)}.sentence{display:block;white-space:pre-wrap;text-align:start;font-size:16px}.word{display:inline;padding:0;min-height:0;min-width:0;border-radius:3px;line-height:inherit;font:inherit;vertical-align:baseline}.word:active{background:var(--wash);color:var(--accent)}
.tools,.heading,.pill,.range{display:flex;align-items:center;gap:2px}.heading h2,.heading strong{flex:1;min-width:0;margin:0;overflow-wrap:anywhere}.heading h2{font-size:22px}.range{border-top:1px solid var(--line);font-size:13px}.range span{flex:1}.tools{flex-wrap:wrap}.tools .spacer{flex:1}.pill{border-radius:12px;padding:2px;z-index:2}
.launcher,.caption{background:#171c19e8;color:white;border-radius:8px}.launcher{min-width:44px;min-height:44px;transform:translateX(-100%);box-shadow:0 2px 8px #0003}.launcher[aria-pressed=true]{background:var(--paper);color:var(--accent)}
.caption{text-align:center;transform:translate(-50%,-100%);max-height:38vh;overflow:auto;padding:3px 9px;font-size:clamp(15px,3.9vw,24px);line-height:1.45}.caption .word:active{color:#fff;background:#ffffff40}.caption .subline{font-size:.83em;color:#d5eee0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.caption .subline.expanded{-webkit-line-clamp:unset}
p{margin:8px 0;overflow-wrap:anywhere}.muted,small,.subline,summary{color:var(--muted)}.notice{color:var(--accent);font-size:13px;white-space:pre-wrap}.notice:empty{display:none}blockquote{margin:10px 0;padding:0 10px;border-inline-start:2px solid var(--line);overflow-wrap:anywhere;white-space:pre-wrap}details{margin-top:8px}summary{cursor:pointer;padding:8px 0}.meaning{font-size:17px}.chat-log{max-height:25dvh;overflow:auto;white-space:pre-wrap}.chat-log p{margin:10px 0}.question{background:var(--wash);padding:6px 10px;border-radius:9px}.answer{white-space:pre-wrap}.compose{display:flex;align-items:flex-end;border:1px solid var(--line);border-radius:12px;background:var(--paper);padding:3px}.compose textarea{flex:1;min-width:0;resize:vertical;min-height:44px;max-height:20dvh;background:none;border:0;padding:8px;caret-color:var(--accent)}.compose button{color:var(--paper);background:var(--accent);border-radius:50%}
.mark[data-bookmark] svg{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.mark[data-bookmark]:disabled{opacity:1;cursor:default}
.mark[data-bookmark=saved],.mark[data-bookmark=pending]{background:transparent;color:var(--accent)}
.tools select{font:inherit;font-size:14px;min-height:44px;max-width:100%;padding:4px 8px;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:9px}
@media(prefers-reduced-motion:no-preference){
  .mark:active svg,.mark[data-bookmark=saving] svg{transform:scale(.86)}
  .mark[data-bookmark=pending] svg{animation:pd-pending-in 150ms ease-out}
  @keyframes pd-pending-in{from{opacity:.55;transform:scale(.9)}to{opacity:1;transform:scale(1)}}
}
.app ::selection{background:var(--wash);color:var(--ink)}@media(orientation:landscape) and (max-height:550px){.sheet{max-height:92dvh}.transcript{width:min(330px,44vw);max-height:75dvh}.chat-log{max-height:30dvh}}
`;
