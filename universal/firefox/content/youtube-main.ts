import { alignBlockTranslations, parseJson3 } from '../../../shared/cues';
import { captionTrackOf, normTrackKey, trackOfUrl, type PlayerCaptionTrack } from '../../../shared/subtitleTracker';
import type { SourceFragment } from '../../../shared/protocol';
import { retryAfter } from '../../../lib/translationDeadline';

// Page-world boundary. Only read the current watch page's player and its caption resources.
// Cookie-bearing URLs never leave this world.
interface TrackList {
  captionTracks?: unknown[];
  defaultAudioTrackIndex?: number;
  audioTracks?: { defaultCaptionTrackIndex?: number; captionTrackIndices?: number[] }[];
}
interface PlayerResponse {
  videoDetails?: {videoId?: string; title?: string};
  playabilityStatus?: {status?: string; reason?: string};
  captions?: {playerCaptionsTracklistRenderer?: TrackList};
}
type Player = HTMLElement & {
  getPlayerResponse?(): PlayerResponse;
  getVideoData?(): {video_id?: string};
  getOption?(module: string, key: string): unknown;
  loadModule?(module: string): void;
  unloadModule?(module: string): void;
  setOption?(module: string, key: string, value: unknown): void;
};
const currentId = () => location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') : null;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let run: AbortController | undefined;
let platformRetryAt = 0;

function captionURL(raw: string, id: string): URL | undefined {
  if (!raw) return;
  try {
    const u = new URL(raw, location.href);
    if (u.protocol === 'https:' && /^(www\.|m\.)?youtube\.com$/.test(u.hostname) && u.pathname === '/api/timedtext' &&
        !u.username && !u.password && u.searchParams.get('v') === id) return u;
  } catch { /* A resource timing entry can also be a non-URL name. */ }
}

async function acquire(id: string, target: string, request: string, preferred: string, controller: AbortController) {
  const signal = controller.signal;
  const active = () => !signal.aborted && currentId() === id;
  const post = (type: string, fields: object) => {
    if (active()) window.postMessage({ pdCaptions: true, id, request, type, ...fields }, location.origin);
  };
  const tried = new Set<string>();
  const own = new Set<string>();
  let issue = '', nudged = '';
  const deadline = Date.now() + 30_000;
  let restore = () => {};
  function playerRead<T>(read: () => T) {
    try { return read(); }
    catch { issue = 'YouTube 字幕模块尚未就绪'; }
  }
  const native = () => captionTrackOf(playerRead(() => (document.getElementById('movie_player') as Player | null)?.getOption?.('captions','track')));
  let observed = native()?.id;
  let expected: {id?: string; until: number} | undefined;
  const expect = (track?: string) => { expected = {id:track, until:performance.now()+2000}; };
  function checkNative(event?: Event) {
    if (!active()) { controller.abort(); return; }
    const next = native()?.id;
    if (next === observed) return;
    observed = next;
    if (expected?.id === next && expected && expected.until >= performance.now()) { expected = undefined; return; }
    if (!next) return; // Toggling native CC off keeps the study source.
    event?.preventDefault();
    controller.abort();
    document.dispatchEvent(new CustomEvent('peak-distance-track-change', {detail:JSON.stringify({id, request, track:next})}));
  }
  const monitor = setInterval(checkNative, 300);
  document.addEventListener('peak-distance-track-check',checkNative);
  signal.addEventListener('abort', () => {
    clearInterval(monitor);
    document.removeEventListener('peak-distance-track-check',checkNative);
    restore();
  }, {once:true});
  function candidates(t: PlayerCaptionTrack) {
    const urls = new Set<string>();
    for (const e of performance.getEntriesByType('resource').reverse()) {
      if (!e.name.includes('/api/timedtext') || own.has(e.name)) continue;
      const url = captionURL(e.name, id);
      if (url && !url.searchParams.has('tlang') && trackOfUrl(url.href)?.id === t.id) urls.add(url.href);
    }
    const direct = captionURL(t.url, id);
    if (direct) urls.add(direct.href);
    return urls;
  }
  async function read(raw: string, translated = false) {
    const remaining = deadline - Date.now();
    if (remaining <= 0 || !active()) throw Error('字幕请求超时');
    const u = new URL(raw);
    u.searchParams.set('fmt', 'json3');
    own.add(u.href);
    const response = await fetch(u, { credentials: 'include', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(10_000,remaining))]) });
    if (translated && response.status === 429) platformRetryAt = Math.max(Date.now()+1000, retryAfter(response));
    if (!response.ok) throw Error('字幕请求失败（HTTP ' + response.status + '）');
    const body = await response.text();
    if (!body.trim()) throw Error('YouTube 返回了空字幕');
    let blocks: SourceFragment[];
    try { blocks = parseJson3(JSON.parse(body)); }
    catch { throw Error('YouTube 的字幕格式无法解析'); }
    if (!blocks.length) throw Error('当前轨道没有可读字幕');
    return blocks;
  }
  async function readCurrent() {
    while (active() && Date.now() < deadline) {
      const p = document.getElementById('movie_player') as Player | null;
      const initial = (window as Window & {ytInitialPlayerResponse?: PlayerResponse}).ytInitialPlayerResponse;
      const live = playerRead(() => p?.getPlayerResponse?.());
      const navigated = performance.getEntriesByType('navigation')[0]?.name;
      const response = [live, initial].find(r => r?.videoDetails?.videoId === id) ??
        (!live?.videoDetails && playerRead(() => p?.getVideoData?.()?.video_id) === id ? live : undefined) ??
        (!initial?.videoDetails && navigated && new URL(navigated).searchParams.get('v') === id ? initial : undefined);
      const problem = response?.playabilityStatus;
      if (problem?.status && problem.status !== 'OK') {
        post('error', { message: problem.reason || 'YouTube 限制了此视频的播放' });
        return;
      }
      const list = response?.captions?.playerCaptionsTracklistRenderer;
      const raw = list?.captionTracks?.length ? list.captionTracks : playerRead(() => p?.getOption?.('captions', 'tracklist'));
      const tracks = (Array.isArray(raw) ? raw : []).map(captionTrackOf).filter((t): t is PlayerCaptionTrack => !!t);
      const audio = list?.audioTracks?.[list.defaultAudioTrackIndex ?? 0];
      const selected = captionTrackOf(playerRead(() => p?.getOption?.('captions', 'track')));
      const base = tracks.find(t => t.id === selected?.id) ?? tracks[audio?.defaultCaptionTrackIndex ?? audio?.captionTrackIndices?.[0] ?? 0];
      const track = preferred ? tracks.find(t => t.id === preferred) ?? (selected?.id === preferred ? selected : undefined) :
        tracks.find(t => base?.kind === 'asr' && t.kind === 'manual' && t.lang === base.lang) ?? base;
      if (track) {
        for (const rawUrl of candidates(track)) {
          if (tried.has(rawUrl)) continue;
          tried.add(rawUrl);
          let blocks: SourceFragment[];
          try { blocks = await read(rawUrl); }
          catch (e) { issue = e instanceof TypeError ? '字幕网络请求失败' : (e as Error).name === 'TimeoutError' ? '字幕请求超时' : (e as Error).message; continue; }
          if (!active()) return;
          const canonical = new URL(rawUrl);
          canonical.hostname = 'www.youtube.com';
          const trackId = normTrackKey(canonical.href, location.href);
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(blocks)));
          const revision = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
          post('blocks', { blocks, trackId, revision, lang: track.lang, kind: track.kind, title: response?.videoDetails?.title });
          if (!target || target.toLowerCase() === track.lang) return;
          const choices = new Set<string>();
          const matches = tracks.filter(t => t.lang === target.toLowerCase() ||
            (target === 'zh-Hans' && /^(zh|zh-cn)$/.test(t.lang)) || (target === 'zh-Hant' && t.lang === 'zh-tw'));
          const parallel = matches.find(t => t.kind === 'manual') ?? matches[0];
          if (parallel) for (const src of candidates(parallel)) choices.add(src);
          const automatic = new URL(rawUrl);
          automatic.searchParams.set('tlang', target);
          choices.add(automatic.href);
          for (const src of choices) {
            if (!active()) return;
            if (Date.now() < platformRetryAt) break;
            try {
              const aligned = alignBlockTranslations(blocks, await read(src, true));
              if (aligned.some(c => c.zh)) {
                post('translation', { trackId, aligned, label: src === automatic.href ? 'YouTube 自动翻译' : 'YouTube 字幕' });
                return;
              }
            } catch { /* Try the next platform track, then continue with regular translation. */ }
          }
          post('translation', { trackId, aligned: [], label: '', retryAt: platformRetryAt > Date.now() ? platformRetryAt : undefined });
          return;
        }
        // Prefer the site-provided resource. Only activate its native captions
        // when the player has to supply a fresh request; restore its user's choice.
        if (nudged !== track.id && p?.setOption && active()) {
          nudged = track.id;
          const toggle = p.querySelector('[aria-pressed].ytp-subtitles-button,button[aria-pressed][aria-label*="caption" i]');
          const wasOff = toggle ? toggle.getAttribute('aria-pressed') !== 'true' : !selected;
          const before = wasOff ? null : selected;
          restore = () => {
            restore = () => {};
            if (currentId() !== id) return;
            const actual = native();
            if (actual && actual.id !== track.id && actual.id !== before?.id) return;
            expect(before?.id);
            playerRead(() => p.setOption?.('captions','track',before?.native ?? {}));
            if (wasOff) playerRead(() => p.unloadModule?.('captions'));
          };
          expect(track.id);
          playerRead(() => { p.loadModule?.('captions'); p.setOption?.('captions','track',track.native); });
        }
      } else {
        if (response && problem?.status === 'OK' && Date.now() > deadline - 26_000) {
          post('error', { message: '此视频没有提供字幕轨道' });
          return;
        }
      }
      if (active()) await sleep(Math.min(500, Math.max(0, deadline - Date.now())));
    }
    post('error', { message: issue || '等待 YouTube 字幕超时' });
  }
  try { await readCurrent(); } finally { restore(); }
}

document.addEventListener('peak-distance-caption-request', event => {
  let options;
  try { options = JSON.parse((event as CustomEvent<string>).detail); } catch { return; }
  if (typeof options?.request !== 'string' || options.id !== currentId()) return;
  run?.abort();
  if (options.stop) return;
  const controller = run = new AbortController(), signal = controller.signal;
  void acquire(options.id, typeof options.target === 'string' ? options.target : '', options.request, options.track || '', controller)
    .catch(() => {
      if (!signal.aborted && options.id === currentId()) window.postMessage({ pdCaptions: true, request: options.request,
        id: options.id, type: 'error', message: 'YouTube 播放器暂时无法读取，请重试' }, location.origin);
    });
});
