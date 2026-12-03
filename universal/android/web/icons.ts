const icons: Record<string, string> = {
  sidebar: '<path d="M4 8h16M4 16h11"/>',
  clip: '<path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.3"/><path d="m4 17 5-5 4 3 3-4 5 6"/>',
  external: '<path d="M8 5h11v11M19 5 6 18"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10m0-3c7 0 12-1 12-6"/>',
  warning: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/>',
  selectItems: '<circle cx="6" cy="7" r="3.3"/><path d="m4.7 7 1 1 1.8-2M13 7h8M13 17h8"/><circle cx="6" cy="17" r="3.3"/>',
  unlink: '<path d="m8 16-1 1a3.5 3.5 0 0 1-5-5l3-3a3.5 3.5 0 0 1 5 0m4 6a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M7 3l1 3m7 12 1 3M2 6l3 1m14 10 3 1"/>',
  shield: '<path d="m12 3 8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6Z"/><path d="m8.5 11.5 2.5 2.5 4.5-5"/>',
  box: '<path d="m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4m-9 4v10"/>',
  home: '<path d="m2.5 10 9.5-7.5 9.5 7.5-1.5 0v11h-6v-7h-4v7H4V10z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',
  book: '<path d="M3 5.5c3.5-1.5 6-1 9 1 3-2 5.5-2.5 9-1v14c-3.5-1.5-6-1-9 1-3-2-5.5-2.5-9-1z"/><path d="M12 6.5v13"/>',
  chat: '<path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-6 4v-4H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/><path d="M7.5 9h9m-9 4h6"/>',
  compose:
    '<path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l.5-3.5L18 3l3 3-7.5 7.5z"/>',
  history: '<path d="M3 5v5h5M3.5 9a9 9 0 1 1 0 7M12 7v5l3 2"/>',
  send: '<path d="m5 12 7-7 7 7m-7-7v15"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  share:
    '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="m8.2 10.7 7.6-4.4m-7.6 7 7.6 4.4"/>',
  back: '<path d="m14 5-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
  captions:
    '<rect class="caption-frame" x="2" y="4" width="20" height="16" rx="1"/><path class="caption-glyph" d="M5 9h8M9 7v2m3 0c-1 3-3 5-6 6m.5-4.5c.8 1.7 2.1 3 4 4M13 17l3-7 3 7m-5-2h4"/>',
  settings:
    '<path d="M3 6h6m4 0h8M3 12h11m4 0h3M3 18h2m4 0h12"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="7" cy="18" r="2"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>',
  selectLines: '<path d="M7 4H4v4m13-4h3v4M4 16v4h3m13-4v4h-3M8 9h8m-8 5h6"/>',
  screen: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  listen:
    '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="12" width="4" height="7" rx="2"/><rect x="17" y="12" width="4" height="7" rx="2"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  theme:
    '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="3.2"/>',
  prev: '<path d="m16 6-7 6 7 6M5 6v12"/>',
  next: '<path d="m8 6 7 6-7 6M19 6v12"/>',
  replay: '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
  review: '<rect x="3" y="7" width="15" height="13" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v10M7 12h7m-7 4h4"/>',
  loop: '<path d="m16 3 3 3-3 3M5 11V9a3 3 0 0 1 3-3h11M8 21l-3-3 3-3m11-2v2a3 3 0 0 1-3 3H5"/>',
  save: '<path d="M6 4h12v17l-6-4-6 4z"/>',
  done: '<path d="m4 12 5 5L20 6"/>',
  volume: '<path d="m3 9 4 0 5-4v14l-5-4H3zM16 8a5 5 0 0 1 0 8m3-11a9 9 0 0 1 0 14"/>',
  muted: '<path d="m3 9 4 0 5-4v14l-5-4H3zM16 9l6 6m0-6-6 6"/>',
  expand: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',
  locate:
    '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.6"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
  export: '<path d="M12 15V3m-4 4 4-4 4 4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  restore: '<path d="M12 3v12m-4-4 4 4 4-4M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  translate:
    '<path d="M2 6h12M8 3v3m4 0c-.8 5-5.1 9-9 10m2-7c1.2 2.4 3.3 4.7 6 6m2 6 4-10 4 10m-6.6-3h5.2"/>',
  step: '<path d="M4 18h5v-6h5V6h6"/>',
};
export const icon = (name: string) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
  icons[name] +
  '</svg>';
export const esc = (value: unknown) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
export const clock = (t: number) =>
  Math.floor(Math.max(0, t) / 60) + ':' + String(Math.floor(Math.max(0, t)) % 60).padStart(2, '0');
