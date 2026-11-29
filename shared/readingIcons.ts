import { uiIcon } from './uiControls';

const paths = {
  previous: '<path d="M5 4v16M19 5l-10 7 10 7z"/>',
  next: '<path d="M19 4v16M5 5l10 7-10 7z"/>',
  replay: '<path d="M4 10a8 8 0 1 1 1 8M4 3v7h7"/>',
  words: '<path d="M4 20 10 4h4l6 16M7 14h10"/>',
  usageAdd:'<path d="M3 6h15M3 12h10M3 18h7M18 13v8m-4-4h8"/>',
  usageKept:'<path d="M3 6h15M3 12h10M3 18h7m4-1 3 3 5-7"/>',
  sentences: '<path d="M4 6h16M4 12h16M4 18h11"/>',
  ask: '<path d="M21 11a8 8 0 0 1-8 8H8l-5 3V11a9 9 0 0 1 18 0ZM9 8a3 3 0 0 1 6 0c0 2-3 2-3 4M12 15h.01"/>',
  explain: '<path d="M4 8h8M4 12h8M4 16h13M18 3l1 2.8L22 7l-3 1.1-1 2.9-1-2.9L14 7l3-1.2 1-2.8z"/>',
} as const;

export type ReadingIcon = keyof typeof paths | Parameters<typeof uiIcon>[0];
export const readingIcon = (name: ReadingIcon) => name in paths
  ? `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name as keyof typeof paths]}</svg>`
  : uiIcon(name as Parameters<typeof uiIcon>[0]);

export const readingIconStyles = `
  button.reading-icon {display:inline-flex;align-items:center;justify-content:center;flex:none;width:var(--pd-control-size);height:var(--pd-control-size);min-height:var(--pd-control-size);padding:0;border-color:transparent;background:transparent;color:var(--pd-muted)}
  button.reading-icon:hover:not(:disabled) {background:var(--pd-hover)}
  .reading-icon svg {width:var(--pd-icon-size);height:var(--pd-icon-size);fill:none;stroke:currentColor;stroke-width:var(--pd-icon-stroke);stroke-linecap:round;stroke-linejoin:round}
  button.reading-icon.is-saved {color:var(--pd-blue)}
  button.reading-icon.is-saved:disabled:not([aria-busy=true]) {opacity:1;cursor:default}
  .reading-icon.is-saved svg {fill:currentColor}
  .reading-icon[aria-busy=true] {cursor:wait}
  @keyframes pd-bookmark-saved {0% {transform:scale(.84)} 65% {transform:scale(1.12)} 100% {transform:scale(1)}}
  .save-complete svg {animation:pd-bookmark-saved 180ms cubic-bezier(.16,1,.3,1)}
  @media(prefers-reduced-motion:reduce) {.save-complete svg {animation:none}}
`;

/** Run only in the successful mutation callback, never in a render path. */
export function animateBookmark(button: HTMLButtonElement) {
  button.classList.add('save-complete');
  setTimeout(() => button.classList.remove('save-complete'), 180);
}
