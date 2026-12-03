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

export type BookmarkState = 'empty' | 'saving' | 'pending' | 'saved' | 'error';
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
.sheet,.pill{pointer-events:auto;position:fixed;background:var(--paper);border:1px solid var(--line);box-shadow:0 5px 22px #13271e24}
.sheet{inset:auto max(8px,env(safe-area-inset-right)) max(8px,env(safe-area-inset-bottom)) auto;width:min(420px,calc(100% - 16px));border-radius:16px;padding:12px 16px;overflow:auto;max-height:min(66dvh,650px);overscroll-behavior:contain}
.sheet{z-index:3}.rows{overflow:auto;overscroll-behavior:contain;scrollbar-color:var(--line) transparent}.row{display:flex;width:100%;align-items:flex-start;border-radius:7px;padding:5px 6px;gap:6px}.row.current,.row.selected{background:var(--wash)}.row.selected{box-shadow:inset 3px 0 var(--accent)}.row-body{flex:1;min-width:0}.row .timestamp{font-size:12px;font-variant-numeric:tabular-nums;color:var(--muted)}.sentence{display:block;white-space:pre-wrap;text-align:start;font-size:16px}.word{display:inline;padding:0;min-height:0;min-width:0;border-radius:3px;line-height:inherit;font:inherit;vertical-align:baseline}.word:active{background:var(--wash);color:var(--accent)}
.tools,.heading,.pill,.range{display:flex;align-items:center;gap:2px}.heading h2,.heading strong{flex:1;min-width:0;margin:0;overflow-wrap:anywhere}.heading h2{font-size:22px}.range{border-top:1px solid var(--line);font-size:13px}.range span{flex:1}.tools{flex-wrap:wrap}.tools .spacer{flex:1}.pill{border-radius:12px;padding:2px;z-index:2}
.caption .word:active{color:#fff;background:#ffffff40}.caption .subline{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.caption .subline.expanded{-webkit-line-clamp:unset}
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
.app ::selection{background:var(--wash);color:var(--ink)}@media(orientation:landscape) and (max-height:550px){.sheet{max-height:92dvh}.chat-log{max-height:30dvh}}
.watch-chrome,.caption-stack{position:fixed;pointer-events:none}
.watch-chrome{z-index:1;transform:translateX(-100%);display:flex;align-items:center;border-radius:24px;background:#11201ece;color:white;backdrop-filter:blur(7px)}
.watch-chrome button{pointer-events:auto;border-radius:24px;color:inherit}
.watch-chrome .launcher[aria-pressed=true]{color:white;background:#ffffff19}
.watch-chrome .launcher[aria-pressed=true] .caption-frame{fill:white;stroke:white}
.watch-chrome .launcher[aria-pressed=true] .caption-glyph{stroke:#24322e}
.watch-chrome .type-button{font:17px/1 Georgia,serif}
.watch-chrome.idle:not(:has(:focus-visible)){opacity:0}.watch-chrome.idle:not(:has(:focus-visible)) button{pointer-events:none}
.size-tray{position:absolute;right:0;top:calc(100% + 4px);pointer-events:auto;background:#162622f5;border-radius:13px;display:grid;grid-template-columns:44px auto 44px;align-items:center;text-align:center}
.size-tray output{min-width:24px;font-size:13px;font-variant-numeric:tabular-nums}
.size-error{grid-column:1/-1;font-size:12px}.size-error:empty{display:none}
.caption-stack{transform:translate(-50%,-100%);display:grid;justify-items:center;gap:3px;width:max-content}
.caption-stack .caption{pointer-events:auto;text-align:center;color:white;font:550 var(--caption-size,15px)/1.28 system-ui,sans-serif}
.caption>div,.caption-error{width:fit-content;max-width:100%;margin-inline:auto;padding:2px 7px 3px;border-radius:4px;background:rgba(10,18,16,.74)}
.caption .subline{margin-top:2px;color:#eff4ef;font-size:.84em;font-weight:450}
.caption-stack .compact-word{position:static;inset:auto;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:2px;width:fit-content;max-width:100%;padding:3px 5px 3px 10px;border-radius:10px}
.compact-word .heading{display:contents}.compact-word .heading h2{flex:none;font:500 16px/1.3 Georgia,serif}
.compact-word .meaning{order:1;min-width:0;max-width:min(210px,45vw);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;text-align:start;font-size:13px;line-height:1.35;margin:0 4px}
.compact-word .heading button{order:2;min-width:34px;min-height:38px}.compact-word .heading button svg{width:16px;height:16px}
.compact-word .more-word{order:3!important}.compact-word .heading>button:last-child{order:4}
.compact-word .tools,.compact-word details,.compact-word .muted{display:none}.compact-word .notice{order:5;width:100%;margin:0}
.inline-watch{width:100%;padding-inline:10px;background:var(--paper)}
.inline-watch .open-transcript{display:flex;align-items:center;gap:5px;margin-inline-start:auto;padding-inline:12px;border-radius:22px;color:var(--muted);font-size:13px}
.inline-watch .open-transcript svg{width:16px;height:16px}
.inline-watch .transcript{width:100%;max-height:min(62dvh,560px);overflow:hidden;display:flex;flex-direction:column}
.transcript-head,.status-row{display:flex;align-items:center;gap:4px}
.transcript-head{min-height:48px}.transcript-head>strong{flex:1;padding-inline:8px}.transcript-head .source-trigger{gap:5px;font-size:12px;color:var(--muted)}
.transcript-head .source-trigger svg{width:15px;height:15px}
.source-choices{display:flex;border-radius:22px;padding:3px;background:color-mix(in srgb,var(--line) 55%,var(--paper))}
.source-choices button{min-height:36px;font-size:12px;border-radius:18px}
.source-choices button[aria-pressed=true]{background:var(--paper);box-shadow:0 1px 3px #20382c20}
.status-row .notice{flex:1;margin-inline:8px}.status-row .notice:empty{margin:0}
.inline-watch .rows{min-height:0;scrollbar-width:none;overflow:auto}
.inline-watch .rows::-webkit-scrollbar{display:none}
.inline-watch .row{padding-block:9px;gap:4px}.inline-watch .sentence{font:450 15px/1.45 system-ui,sans-serif}
.inline-watch .row.current{box-shadow:inset 2px 0 var(--accent)}
.inline-watch .row.current .sentence{font-weight:550}
.inline-watch .cue-nav{position:relative;justify-content:center;flex-wrap:nowrap;gap:10px;border-top:1px solid var(--line);padding-block:5px}
.cue-nav button{border-radius:24px}.cue-nav .replay{background:var(--wash);color:var(--accent)}
.cue-nav button:last-child{position:absolute;left:3px}
@media(prefers-reduced-motion:no-preference){
  .watch-chrome{transition:opacity .17s}
  button{transition:transform .14s ease,background-color .16s,color .16s}
  button:active:not(:disabled){transform:scale(.96)}
  .size-tray,.source-choices,.inline-watch .transcript,.sheet:not([hidden]){animation:pd-show .17s ease-out}
  @keyframes pd-show{from{opacity:0;translate:0 3px}to{opacity:1;translate:0 0}}
}
`;
