import './watch.css';
import { segmentWords } from '@/shared/tokenize';
import {
  isLanguageTag,
  normalizeExpressionInLanguage,
  normalizeLangTag,
  primaryOfLang,
} from '@/shared/languages';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';
import { buildSegmentedSubtitleViews } from '@/shared/cues';
import { buildSubtitleUnits, joinSubtitleLines, platformLineForPart } from '@/shared/subtitleLines';
import type { SourceFragment, SubtitleViews } from '@/shared/protocol';
import type { mountLibrary, LibraryItem } from './library';
import type { mountChat, ChatItem } from './chat';
import { icon, esc, clock } from './icons';

type Meta = { videoId: string; title: string; channel?: string; duration?: number };
type Row = {
  startMs: number;
  endMs: number;
  text: string;
  translation?: string;
  from?: number;
  to?: number;
  segmentationFallback?: boolean;
};
type Unit = Row & { cueIndex: number; blockStartMs: number; blockEndMs: number };
type Context = {
  library: ReturnType<typeof mountLibrary>;
  chat: ReturnType<typeof mountChat>;
  call(method: string, payload: object): Promise<any>;
  notify(message: string): void;
  openSettings(onClose?: () => void): void;
  openWordInBook(item: LibraryItem): void;
  backToOrigin(): void;
  layout(): void;
  active(): boolean;
  prefs(): { translation: boolean; autoPause: boolean };
  remember(meta: Meta, seconds: number, ended: boolean): void;
};
const perPage = 32;
const btn = (action: string, glyph: string, label: string, attrs = '') =>
  '<button type="button" class="icon-btn" data-watch="' +
  action +
  '" aria-label="' +
  esc(label) +
  '" title="' +
  esc(label) +
  '" ' +
  attrs +
  '>' +
  icon(glyph) +
  '</button>';
const err = (e: unknown) => (e instanceof Error ? e.message : String(e));
function predict(passages: string[], signal: AbortSignal): Promise<string[]> {
  if (signal.aborted) return Promise.resolve([]);
  return new Promise((resolve) => {
    const worker = new Worker('./subtitle-segmentation/worker.js');
    const done = (values: string[]) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      resolve(values);
    };
    const cancel = () => done([]);
    const timer = setTimeout(cancel, 20_000);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = (e) => done(Array.isArray(e.data?.results) ? e.data.results : []);
    worker.onerror = cancel;
    worker.postMessage(passages);
  });
}
function atTime(rows: Row[], ms: number) {
  let lo = 0,
    hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid]!.startMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  return i >= 0 && ms < rows[i]!.endMs ? i : -1;
}

export function mountWatch(host: HTMLElement, ctx: Context) {
  host.innerHTML =
    '<div class="stage-panel"><div id="player-slot" aria-label="YouTube 播放器"></div>' +
    '<div class="caption-band"><div class="focus-lines" aria-label="当前字幕"></div></div></div>' +
    '<div class="watch-title"><div class="watch-heading">' +
    btn('back', 'back', '返回') +
    '<h1></h1></div><div class="watch-actions">' +
    btn('ask', 'chat', '问这句') +
    btn('replay', 'replay', '重听当前句') +
    btn('share', 'share', '复制带时间的视频链接') +
    btn('full', 'expand', '切换全屏') +
    btn('settings', 'settings', '设置') +
    '</div></div>' +
    '<section id="workspace"><div class="side-tabs"><div class="tabs"></div>' +
    btn('range', 'selectLines', '选择连续字幕') +
    btn('follow', 'locate', '跟随当前句') +
    '</div><div class="watch-range" hidden></div><div id="list" tabindex="0" aria-label="当前视频学习内容"></div></section>' +
    '<dialog id="word-sheet" aria-label="词卡"><div class="sheet-grip"></div><article class="word-card"></article></dialog>';
  const $ = <E extends HTMLElement>(selector: string) => host.querySelector<E>(selector)!;
  const list = $<HTMLElement>('#list'),
    focus = $<HTMLElement>('.focus-lines'),
    sheet = $<HTMLDialogElement>('#word-sheet');
  const title = $<HTMLElement>('h1'),
    tabs = $<HTMLElement>('.tabs'),
    rangeBar = $<HTMLElement>('.watch-range');
  let meta: Meta = { videoId: '', title: '' },
    trackId = '',
    lang = 'und',
    kind: 'manual' | 'asr' = 'manual',
    platformSource = '';
  let rows: Row[] = [],
    units: Unit[] = [],
    seconds = 0,
    playing = false,
    started = false,
    startAt = 0,
    waitingSeek = false;
  let full = false,
    asking = false,
    tab = 0,
    page = 0,
    follow = true,
    cue = -1,
    unit = -1,
    phase = 'loading',
    issue = '',
    playbackError = '';
  let saved: LibraryItem[] = [],
    wordList: { word: string; i: number; count: number }[] | null = null;
  let points: ReturnType<typeof ctx.library.pointsForVideo> = [];
  let sentenceIds: (string | null)[] = [];
  type LearningItem = ChatItem & { from?: number; to?: number };
  let selection: number[] | null = null,
    card: LearningItem | null = null,
    lookup: Awaited<ReturnType<typeof ctx.chat.lookup>> | null = null;
  let wordError = '',
    wordPending = false,
    audio: HTMLAudioElement | null = null,
    resumeOwner = '',
    instance = 0;
  let lookupRequest: ReturnType<typeof ctx.chat.lookup> | null = null,
    allowStart = true;
  let requestedStop = -1,
    excerptEnd = -1,
    hasMoved = false,
    lastRemember = 0,
    replayEnd = -1;
  let pinnedMs = -1,
    seekSerial = 0,
    seekStarted = 0,
    languageRequest = '',
    segState = '';
  let platformPending = false;
  let acquisition: {
    key: string;
    ctrl: AbortController;
    raw: SourceFragment[];
    views?: SubtitleViews;
  } | null = null;
  const fallback = new Map<string, { value?: string; error?: string }>();
  const L = ctx.library;
  const ctl = (action: string, value = 0) => {
    void ctx.call('control', { action, seconds: value }).catch((e) => ctx.notify(err(e)));
  };
  const target = () => {
    const p = L.preference();
    return (
      p.comprehensionOverrides[normalizeLangTag(lang)] ||
      p.comprehensionOverrides[primaryOfLang(lang)] ||
      p.defaultComprehensionLang ||
      'zh-Hans'
    );
  };
  const needsTranslation = () =>
    ctx.prefs().translation && lang.toLowerCase() !== (languageRequest || target()).toLowerCase();
  const storedTranslation = (r: Row) => r.translation || fallback.get(r.text)?.value || '';
  function item(i: number): LearningItem | null {
    const r = rows[i];
    return r
      ? {
          videoId: meta.videoId,
          title: meta.title || meta.videoId,
          trackId,
          trackLang: lang,
          trackKind: kind,
          startMs: r.startMs,
          endMs: r.endMs,
          text: r.text,
          from: r.from,
          to: r.to,
          translation: storedTranslation(r),
        }
      : null;
  }
  const currentCue = () => item(cue);
  function persist(ended = false) {
    if (started && hasMoved) ctx.remember({ ...meta }, seconds, ended);
  }
  function pauseFor(owner: string) {
    resumeOwner = playing ? owner : '';
    allowStart = false;
    playing = false;
    ctl('pause');
    persist();
  }
  function release(owner: string, resume: boolean) {
    const can = resume && resumeOwner === owner && ctx.active() && !document.hidden;
    resumeOwner = '';
    if (can) ctl('play');
  }
  function setStop(value: number) {
    if (requestedStop === value) return;
    requestedStop = value;
    ctl('stopAt', value);
  }
  function updateStop() {
    const b = units[unit];
    const candidates = [
      excerptEnd,
      replayEnd,
      ctx.prefs().autoPause && b ? b.blockEndMs / 1000 : -1,
    ].filter((v) => v > seconds + 0.02);
    setStop(candidates.length ? Math.min(...candidates) : -1);
  }
  function jump(start: number, end = -1) {
    resumeOwner = '';
    replayEnd = end;
    excerptEnd = -1;
    follow = true;
    requestedStop = -1;
    pinnedMs = -1;
    ctl('seek', start);
    seconds = start;
    locate();
    ctl('play');
    updateStop();
  }
  function tokens(value: string, i: number, unitFrom?: number) {
    let offset = 0,
      html = '';
    for (const s of segmentWords(value, lang)) {
      let index = i;
      if (unitFrom !== undefined) {
        const at = unitFrom + s.start;
        let lo = 0,
          hi = rows.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if ((rows[mid]!.to ?? 0) <= at) lo = mid + 1;
          else hi = mid;
        }
        if ((rows[lo]?.from ?? Infinity) <= at) index = lo;
      }
      const source = item(index);
      const marked = source && L.hasWord({ ...source, word: s.text });
      html +=
        esc(value.slice(offset, s.start)) +
        '<button type="button" class="token' +
        (marked ? ' marked' : '') +
        '" data-word="' +
        esc(s.text) +
        '" data-i="' +
        index +
        '">' +
        esc(s.text) +
        '</button>';
      offset = s.end;
    }
    return html + esc(value.slice(offset));
  }
  function translation(r: Row, id: string) {
    if (!needsTranslation()) return '';
    const value = storedTranslation(r),
      entry = fallback.get(r.text);
    if (value) return '<p class="translation" dir="auto">' + esc(value) + '</p>';
    if (r.segmentationFallback)
      return (
        '<small class="watch-missing">' +
        (segState === 'pending' ? '正在整理句界…' : '句界未确认，保留原文') +
        '</small>'
      );
    if (platformPending) return '<small class="watch-missing">正在读取译文…</small>';
    const label = entry?.error ? '译文未取得，重试' : entry ? '正在翻译…' : '获取译文';
    return (
      '<button class="watch-missing" data-translate="' +
      id +
      '" ' +
      (entry && !entry.error ? 'disabled' : '') +
      '>' +
      label +
      '</button>'
    );
  }
  async function translateRow(r: Row) {
    if (
      r.translation ||
      fallback.get(r.text)?.value ||
      (fallback.has(r.text) && !fallback.get(r.text)?.error)
    )
      return;
    const marker = {};
    fallback.set(r.text, marker);
    try {
      const value = await ctx.chat.translate(r.text, lang, target());
      if (fallback.get(r.text) === marker) fallback.set(r.text, { value });
    } catch (e) {
      if (fallback.get(r.text) === marker) fallback.set(r.text, { error: err(e) });
    }
    if (!ctx.active() || fallback.get(r.text) === undefined) return;
    drawFocus();
    drawList(false);
  }
  function status() {
    if (playbackError) return '<p>视频恢复播放后可读取字幕</p>';
    if (phase === 'none') return '<p>这支视频没有可用字幕</p>';
    if (phase === 'error')
      return '<p>' + esc(issue || '字幕加载失败') + '</p>' + btn('retry', 'replay', '重试字幕');
    return '<p>' + (phase === 'loading' ? '正在读取字幕…' : '当前没有字幕') + '</p>';
  }
  function drawFocus() {
    const r = units[unit] || rows[cue];
    focus.parentElement!.hidden = !!playbackError && !r;
    if (!r) {
      focus.innerHTML = '<div class="watch-status">' + status() + '</div>';
      return;
    }
    focus.innerHTML =
      '<p class="original" dir="auto" lang="' +
      esc(lang) +
      '">' +
      tokens(r.text, cue, r.from) +
      '</p>' +
      translation(r, 'focus');
    if (
      needsTranslation() &&
      !platformPending &&
      !r.segmentationFallback &&
      !r.translation &&
      !fallback.has(r.text)
    )
      void translateRow(r);
  }
  function mark(i: number, record: ChatItem) {
    const on = !!sentenceIds[i] || L.hasSentence(record);
    return (
      '<button class="icon-btn mark-btn' +
      (on ? ' marked' : '') +
      '" data-watch="sentence" data-i="' +
      i +
      '" aria-pressed="' +
      on +
      '" aria-label="' +
      (on ? '取消收藏整句' : '收藏整句') +
      '">' +
      icon('save') +
      '</button>'
    );
  }
  function subtitleRow(i: number) {
    const r = rows[i]!,
      ref = item(i)!;
    if (selection) {
      const lo = Math.min(...selection),
        hi = Math.max(...selection),
        selected = i >= lo && i <= hi;
      return (
        '<button class="pick-line" data-pick="' +
        i +
        '" aria-pressed="' +
        selected +
        '"><time>' +
        clock(r.startMs / 1000) +
        '</time><span dir="auto">' +
        esc(r.text) +
        '</span>' +
        (selected ? icon('done') : '') +
        '</button>'
      );
    }
    return (
      '<article class="line' +
      (i === cue ? ' current' : '') +
      '" data-row="' +
      i +
      '"' +
      (i === cue ? ' aria-current="true"' : '') +
      '>' +
      '<button class="stamp" data-jump="' +
      i +
      '" aria-label="从 ' +
      clock(r.startMs / 1000) +
      ' 播放">' +
      clock(r.startMs / 1000) +
      '</button>' +
      '<div class="line-text"><p dir="auto" lang="' +
      esc(lang) +
      '">' +
      tokens(r.text, i) +
      '</p>' +
      translation(r, String(i)) +
      '</div>' +
      '<div class="line-actions">' +
      btn('ask', 'chat', '问这句', 'data-i="' + i + '"') +
      mark(i, ref) +
      '</div></article>'
    );
  }
  function words() {
    if (wordList) return wordList;
    const map = new Map<string, { word: string; i: number; count: number }>();
    rows.forEach((r, i) => {
      for (const token of segmentWords(r.text, lang)) {
        const key = normalizeExpressionInLanguage(token.text, lang),
          record = map.get(key);
        if (record) record.count++;
        else map.set(key, { word: token.text, i, count: 1 });
      }
    });
    return (wordList = [...map.values()]);
  }
  function drawList(top = false) {
    const names = ['字幕', '词语', '已收藏'];
    tabs.innerHTML = names
      .map(
        (name, i) =>
          '<button type="button" data-tab="' +
          i +
          '" aria-pressed="' +
          (i === tab) +
          '">' +
          name +
          (i === 2 && saved.length + points.length
            ? ' <small>' + (saved.length + points.length) + '</small>'
            : '') +
          '</button>',
      )
      .join('');
    host.querySelectorAll<HTMLElement>('[data-watch="follow"],[data-watch="range"]').forEach((el) => {
      el.hidden = tab !== 0;
    });
    $('[data-watch="follow"]').setAttribute('aria-pressed', String(follow));
    $('[data-watch="range"]').setAttribute('aria-pressed', String(!!selection));
    rangeBar.hidden = !selection;
    if (selection)
      rangeBar.innerHTML =
        '<span>' +
        (selection.length
          ? '已选 ' + (Math.abs(selection[selection.length - 1]! - selection[0]!) + 1) + ' 句'
          : '点选起句，再选结束句') +
        '</span><button data-watch="range-ask" class="film-primary" ' +
        (!selection.length ? 'disabled' : '') +
        '>就这段提问</button>' +
        btn('range', 'close', '取消选段');
    const n = tab === 0 ? rows.length : tab === 1 ? words().length : saved.length + points.length;
    const pages = Math.max(1, Math.ceil(n / perPage));
    page = Math.max(0, Math.min(page, pages - 1));
    let html = '';
    for (let idx = page * perPage; idx < Math.min(n, (page + 1) * perPage); idx++) {
      if (tab === 0) html += subtitleRow(idx);
      if (tab === 1) {
        const w = words()[idx]!;
        html +=
          '<article class="vocab-row"><button class="vocab-word" data-word="' +
          esc(w.word) +
          '" data-i="' +
          w.i +
          '"><strong dir="auto">' +
          esc(w.word) +
          '</strong><small>' +
          w.count +
          ' 次 · ' +
          clock(rows[w.i]!.startMs / 1000) +
          '</small></button></article>';
      }
      if (tab === 2) {
        if (idx >= saved.length) {
          const p = points[idx - saved.length]!;
          html +=
            '<article class="saved-row"><details class="watch-point"><summary>' +
            esc(p.title) +
            '</summary><p>' +
            esc(p.body) +
            '</p>' +
            (p.item.startMs !== undefined
              ? '<button class="text-action" data-point="' + (idx - saved.length) + '">回到原句</button>'
              : '') +
            '</details>' +
            btn('point-remove', 'save', '取消收藏知识点', 'data-index="' + (idx - saved.length) + '"') +
            '</article>';
          continue;
        }
        const s = saved[idx]!;
        html +=
          '<article class="saved-row"><button class="saved-open" data-saved="' +
          idx +
          '"><strong dir="auto">' +
          esc(s.word || s.text) +
          '</strong>' +
          '<small>' +
          clock((s.startMs || 0) / 1000) +
          ' · ' +
          esc(s.definition || s.translation || s.title) +
          '</small></button>' +
          btn('saved-remove', 'save', '取消收藏', 'data-index="' + idx + '"') +
          '</article>';
      }
    }
    if (!html)
      html =
        '<div class="watch-list-empty">' + (tab === 2 ? '还没有这支视频的收藏' : status()) + '</div>';
    if (pages > 1)
      html +=
        '<nav class="watch-pager" aria-label="分页"><button data-page-step="-1" ' +
        (!page ? 'disabled' : '') +
        '>上一页</button><small>' +
        (page + 1) +
        ' / ' +
        pages +
        '</small><button data-page-step="1" ' +
        (page + 1 === pages ? 'disabled' : '') +
        '>下一页</button></nav>';
    list.innerHTML = html;
    if (top) list.scrollTop = 0;
  }
  function centerCurrent() {
    const row = list.querySelector<HTMLElement>('[data-row="' + cue + '"]');
    if (!row) return;
    const rect = row.getBoundingClientRect(),
      area = list.getBoundingClientRect();
    if (rect.bottom > area.bottom || rect.top < area.top)
      list.scrollTop += rect.top - area.top - (area.height - rect.height) / 2;
  }
  function locate(force = false) {
    const position = pinnedMs >= 0 ? pinnedMs : seconds * 1000;
    const nextUnit = atTime(units, position),
      nextCue = units[nextUnit]?.cueIndex ?? atTime(rows, position);
    const oldCue = cue,
      changed = nextUnit !== unit || nextCue !== cue;
    cue = nextCue;
    unit = nextUnit;
    if (!force && !changed) return;
    drawFocus();
    if (follow && tab === 0 && !selection && cue >= 0 && page !== Math.floor(cue / perPage)) {
      page = Math.floor(cue / perPage);
      drawList(true);
    } else if (force) drawList();
    else if (tab === 0 && !selection) {
      const prior = list.querySelector('[data-row="' + oldCue + '"]'),
        now = list.querySelector('[data-row="' + cue + '"]');
      prior?.classList.remove('current');
      prior?.removeAttribute('aria-current');
      now?.classList.add('current');
      now?.setAttribute('aria-current', 'true');
    }
    if (follow && tab === 0 && !selection) centerCurrent();
  }
  function matchSentences() {
    sentenceIds =
      rows.length && rows.every((r) => r.from !== undefined && r.to !== undefined)
        ? L.matchSentences(rows.map((_, i) => item(i)!))
        : [];
  }
  function refreshSaved() {
    saved = L.forVideo(meta.videoId);
    points = L.pointsForVideo(meta.videoId);
    matchSentences();
  }
  function refresh() {
    if (!meta.videoId) return;
    syncTarget();
    refreshSaved();
    locate(true);
    updateStop();
    if (card) drawCard();
  }
  function syncTarget() {
    const wanted = target();
    if (!trackId || languageRequest === wanted) return;
    if (languageRequest) {
      fallback.clear();
      platformPending = true;
      rows = rows.map((r) => ({ ...r, translation: undefined }));
      units = units.map((u) => ({ ...u, translation: undefined }));
      acquisition?.ctrl.abort();
      acquisition = null;
    }
    languageRequest = wanted;
    void ctx.call('language', { language: wanted }).catch((e) => ctx.notify(err(e)));
  }
  function stopAudio() {
    audio?.pause();
    audio = null;
  }
  function drawCard() {
    if (!card) return;
    const on = L.hasWord(card),
      exact = L.hasWordContext(card),
      sound = lookup?.audioUrl;
    const definition = lookup?.definition || card.definition;
    $('.word-card').innerHTML =
      '<div class="card-head"><strong dir="auto">' +
      esc(card.word) +
      '</strong>' +
      (isDictionaryAudioUrl(sound) ? btn('audio', 'volume', '播放词语发音') : '') +
      '<button class="icon-btn mark-btn' +
      (on ? ' marked' : '') +
      '" data-watch="save-word" aria-pressed="' +
      on +
      '" aria-label="' +
      (on ? '打开已收藏的词条' : '收藏词条') +
      '">' +
      icon('save') +
      '</button>' +
      btn('close', 'close', '关闭词卡') +
      '</div>' +
      (lookup?.phonetic ? '<p class="ipa">' + esc(lookup.phonetic) + '</p>' : '') +
      '<p class="word-meaning" dir="auto">' +
      esc(definition || wordError || (wordPending ? '正在查词…' : '未取得释义')) +
      '</p>' +
      (lookup ? '<small class="watch-dictionary-source">' + esc(lookup.source) + '</small>' : '') +
      (wordError ? '<button data-watch="lookup" class="text-action">重试查词</button>' : '') +
      (on && !exact
        ? '<button class="text-action" data-watch="append-word">将这句加入词条</button>'
        : '') +
      '<button class="ask-word" data-watch="ask-word">' +
      icon('chat') +
      '结合原句问这个词</button>' +
      '<details class="word-example"><summary>原句与详情</summary><p dir="auto">' +
      esc(card.text) +
      '</p>' +
      (card.translation ? '<small>' + esc(card.translation) + '</small>' : '') +
      '</details>';
  }
  async function requestLookup() {
    const ref = card;
    if (!ref) return;
    wordPending = true;
    wordError = '';
    drawCard();
    try {
      const hit = await (lookupRequest = ctx.chat.lookup(ref, target()));
      if (card !== ref) return;
      lookup = hit;
      ref.definition = hit.definition;
    } catch (e) {
      if (card === ref) wordError = err(e);
    } finally {
      if (card === ref) {
        wordPending = false;
        drawCard();
      }
    }
  }
  function openCard(ref: ChatItem) {
    if (!sheet.open) {
      pauseFor('word');
      sheet.showModal();
    }
    stopAudio();
    card = ref;
    lookup = null;
    wordError = '';
    ctx.layout();
    void requestLookup();
  }
  function closeCard(resume = true) {
    if (!sheet.open) return;
    stopAudio();
    sheet.close();
    card = null;
    lookup = null;
    lookupRequest = null;
    ctx.layout();
    release('word', resume);
  }
  async function saveCard() {
    if (!card) return;
    const r = { ...card, result: lookup?.result },
      vault = L.identity(),
      pending = lookupRequest;
    await L.saveWord(r);
    if (!r.result && pending)
      void pending
        .then(
          (hit) => L.fillWord({ ...r, result: hit.result, definition: hit.definition }, vault),
          () => undefined,
        )
        .catch((e) => ctx.notify(err(e)));
    if (card) drawCard();
  }
  function ask(ref: ChatItem | null) {
    if (!ref) {
      ctx.notify('当前没有可提问的字幕');
      return;
    }
    if (sheet.open) {
      const resume = resumeOwner === 'word';
      closeCard(false);
      resumeOwner = resume ? 'chat' : '';
    } else pauseFor('chat');
    asking = true;
    const id = instance;
    ctx.chat.ask(ref, (canResume) => {
      if (id !== instance) return;
      asking = false;
      ctx.layout();
      release('chat', canResume);
    });
    ctx.layout();
  }
  function toggleFullscreen() {
    full = !full;
    host.classList.toggle('watch-full', full);
    ctx.layout();
  }
  function suspend() {
    resumeOwner = '';
    allowStart = false;
    playing = false;
    if (meta.videoId) {
      ctl('pause');
      persist();
    }
  }
  function leave() {
    suspend();
    instance++;
    acquisition?.ctrl.abort();
    acquisition = null;
    asking = false;
    closeCard(false);
    full = false;
    host.classList.remove('watch-full');
    selection = null;
    replayEnd = excerptEnd = -1;
    setStop(-1);
    ctx.layout();
  }
  function open(m: Meta, startSeconds = 0, endSeconds?: number) {
    instance++;
    meta = { ...m };
    seconds = startAt = Math.max(0, Number(startSeconds) || 0);
    excerptEnd = Number(endSeconds) > startAt ? Number(endSeconds) : -1;
    replayEnd = requestedStop = pinnedMs = -1;
    seekSerial = 0;
    playing = started = waitingSeek = hasMoved = full = asking = false;
    lastRemember = 0;
    resumeOwner = '';
    languageRequest = segState = '';
    platformPending = false;
    acquisition?.ctrl.abort();
    acquisition = null;
    allowStart = true;
    closeCard(false);
    host.classList.remove('watch-full');
    selection = null;
    rows = [];
    units = [];
    cue = unit = -1;
    trackId = '';
    lang = 'und';
    kind = 'manual';
    tab = page = 0;
    follow = true;
    phase = 'loading';
    issue = playbackError = '';
    wordList = null;
    fallback.clear();
    title.textContent = meta.title || 'YouTube';
    refreshSaved();
    drawFocus();
    drawList(true);
    ctx.layout();
  }
  function start() {
    if (started) return;
    started = true;
    if (meta.duration) startAt = Math.min(startAt, Math.max(0, meta.duration - 0.15));
    seconds = startAt;
    waitingSeek = startAt > 0;
    seekStarted = performance.now();
    if (startAt > 0) ctl('seek', startAt);
    if (excerptEnd > 0) setStop(excerptEnd);
    if (allowStart && !document.hidden) ctl('play');
  }
  function refine(raw: SourceFragment[], revision: number, acceptTranslations: boolean) {
    const key = JSON.stringify([instance, trackId, revision, languageRequest]);
    const source = acceptTranslations ? raw : raw.map((b) => ({ ...b, zh: undefined }));
    function apply(views: SubtitleViews, blocks: SourceFragment[]) {
      const { partsByCue, unitsByBlock } = buildSubtitleUnits(
        blocks,
        views.blockRanges,
        views.cues,
        lang,
        target(),
      );
      const joined = (lines: (string | undefined)[]) =>
        lines.length && lines.every(Boolean)
          ? joinSubtitleLines(lines as string[], target())
          : undefined;
      const line = (part: (typeof partsByCue)[number][number]) =>
        platformLineForPart(part, blocks, blocks);
      rows = views.cues.map((c, i) => ({
        text: c.text,
        from: c.from,
        to: c.to,
        startMs: c.start,
        endMs: c.start + c.dur,
        segmentationFallback: !!c.segmentationFallback,
        translation: joined(partsByCue[i]!.map(line)),
      }));
      units = unitsByBlock.flatMap((group, i) =>
        group
          .filter((u) => u.dur > 0)
          .map((u) => {
            const b = blocks[i]!;
            return {
              from: u.from,
              to: u.to,
              text: u.text,
              startMs: u.start,
              endMs: u.start + u.dur,
              cueIndex: u.parts[0]?.cue ?? -1,
              blockStartMs: b.start,
              blockEndMs: Math.min(b.start + b.dur, blocks[i + 1]?.start ?? Infinity),
              segmentationFallback: u.parts.some((p) => views.cues[p.cue]?.segmentationFallback),
              translation: joined(u.parts.map((p) => line(partsByCue[p.cue]![p.part]!))),
            };
          }),
      );
      wordList = null;
      matchSentences();
      locate(true);
      updateStop();
    }
    if (acquisition?.key === key) {
      acquisition.raw = source;
      if (acquisition.views) apply(acquisition.views, source);
      return;
    }
    acquisition?.ctrl.abort();
    const job = {
      key,
      ctrl: new AbortController(),
      raw: source,
      views: undefined as SubtitleViews | undefined,
    };
    acquisition = job;
    segState = 'pending';
    void buildSegmentedSubtitleViews(source, kind, lang, async (passages) => {
      if (passages.length > 20000 || passages.reduce((n, s) => n + s.length, 0) > 2_000_000) return [];
      return predict(passages, job.ctrl.signal);
    })
      .then((views) => {
        if (acquisition !== job || job.ctrl.signal.aborted) return;
        job.views = views;
        segState = views.segmentationFallback ? 'fallback' : 'ready';
        apply(views, job.raw);
      })
      .catch(() => {
        if (acquisition === job) {
          segState = 'fallback';
          drawFocus();
          drawList();
        }
      });
  }
  function event(type: string, data: any) {
    if (!meta.videoId || data?.videoId !== meta.videoId || !ctx.active()) return;
    if (type === 'fullscreen') {
      toggleFullscreen();
      return;
    }
    if (type === 'loading') {
      if (playbackError) {
        started = false;
        startAt = seconds;
      }
      playbackError = '';
      phase = 'loading';
      drawFocus();
      drawList();
      return;
    }
    if (type === 'meta') {
      if (data.title) meta.title = String(data.title);
      if (data.channel) meta.channel = String(data.channel);
      if (Number(data.duration) > 0) meta.duration = Number(data.duration);
      title.textContent = meta.title || meta.videoId;
      start();
    } else if (type === 'time') {
      start();
      const next = Number(data.seconds);
      if (!Number.isFinite(next)) return;
      if (data.duration > 0) {
        meta.duration = Number(data.duration);
        if (waitingSeek) startAt = Math.min(startAt, Math.max(0, meta.duration - 0.15));
      }
      if (waitingSeek && Math.abs(next - startAt) > 1.5 && performance.now() - seekStarted < 5000)
        return;
      const userSeek =
        (Number.isFinite(data.seekSerial) && data.seekSerial !== seekSerial) ||
        (!waitingSeek && next < seconds - 0.2);
      seekSerial = data.seekSerial ?? seekSerial;
      if (userSeek) {
        pinnedMs = -1;
        requestedStop = -1;
      }
      if (data.playing) pinnedMs = -1;
      else if (data.stoppedAt > 0) {
        pinnedMs = Math.max(0, data.stoppedAt * 1000 - 1);
        resumeOwner = '';
      } else if (!userSeek && playing && requestedStop > 0 && Math.abs(next - requestedStop) < 0.15)
        pinnedMs = Math.max(0, requestedStop * 1000 - 1);
      waitingSeek = false;
      seconds = next;
      hasMoved = true;
      playing = !!data.playing;
      if (excerptEnd >= 0 && next >= excerptEnd - 0.08 && !playing) {
        excerptEnd = -1;
        persist();
        ctx.backToOrigin();
        return;
      }
      if (replayEnd >= 0 && next >= replayEnd - 0.08 && !playing) replayEnd = -1;
      locate();
      // Keep an armed boundary through its final fractions of a second. The native
      // media clock owns the actual pause and sends the resulting stopped sample.
      if (
        (playing || userSeek) &&
        (requestedStop < 0 || seconds < requestedStop - 0.2 || seconds > requestedStop + 0.2)
      )
        updateStop();
      if (!playing || Math.abs(seconds - lastRemember) >= 3) {
        lastRemember = seconds;
        persist(!playing && !!meta.duration && seconds >= meta.duration - 0.25);
      }
    } else if (type === 'captions') {
      phase = String(data.status);
      issue = String(data.message || '');
      if (phase === 'ready') {
        const changed = trackId !== data.trackId;
        trackId = String(data.trackId);
        lang = isLanguageTag(data.trackLang) ? data.trackLang : 'und';
        kind = data.trackKind === 'asr' ? 'asr' : 'manual';
        platformSource = String(data.translationSource || '');
        const acceptTranslations =
          !data.targetLanguage || String(data.targetLanguage).toLowerCase() === target().toLowerCase();
        platformPending = !acceptTranslations || !!data.platformPending;
        rows = data.cues || [];
        units = data.units || [];
        wordList = null;
        if (!acceptTranslations) {
          rows = rows.map((r) => ({ ...r, translation: undefined }));
          units = units.map((u) => ({ ...u, translation: undefined }));
        }
        if (changed) {
          fallback.clear();
          selection = null;
        }
        syncTarget();
        if (data.rawBlocks?.length) refine(data.rawBlocks, data.revision, acceptTranslations);
        else {
          acquisition?.ctrl.abort();
          acquisition = null;
          segState = '';
        }
      } else {
        acquisition?.ctrl.abort();
        acquisition = null;
        rows = [];
        units = [];
        wordList = null;
      }
      matchSentences();
      locate(true);
      updateStop();
    } else if (type === 'error') {
      playbackError = String(data.message || '无法播放视频');
      drawFocus();
      drawList();
    }
  }
  function back() {
    if (sheet.open) {
      closeCard();
      return true;
    }
    if (selection) {
      selection = null;
      drawList();
      return true;
    }
    if (full) {
      toggleFullscreen();
      return true;
    }
    return false;
  }
  async function click(e: MouseEvent) {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    const d = b.dataset,
      i = Number(d.i ?? cue);
    if (d.word !== undefined) {
      const r = item(i);
      if (r) openCard({ ...r, word: d.word });
      return;
    }
    if (d.tab !== undefined) {
      tab = Number(d.tab);
      page = 0;
      selection = null;
      refreshSaved();
      drawList(true);
      return;
    }
    if (d.pageStep !== undefined) {
      follow = false;
      page += Number(d.pageStep);
      drawList(true);
      return;
    }
    if (d.jump !== undefined) {
      const r = rows[Number(d.jump)];
      if (r) jump(r.startMs / 1000);
      return;
    }
    if (d.pick !== undefined && selection) {
      const n = Number(d.pick);
      selection = selection.length === 1 ? [selection[0]!, n] : [n];
      drawList();
      return;
    }
    if (d.translate !== undefined) {
      const r = d.translate === 'focus' ? units[unit] || rows[cue] : rows[Number(d.translate)];
      if (r) await translateRow(r);
      return;
    }
    if (d.saved !== undefined) {
      const s = saved[Number(d.saved)];
      if (!s) return;
      if (s.word) {
        suspend();
        ctx.openWordInBook(s);
      } else jump((s.startMs || 0) / 1000, (s.endMs || 0) / 1000);
      return;
    }
    if (d.point !== undefined) {
      const p = points[Number(d.point)]?.item;
      if (p?.startMs !== undefined) jump(p.startMs / 1000, (p.endMs || 0) / 1000);
      return;
    }
    switch (d.watch) {
      case 'back':
        if (!back()) ctx.backToOrigin();
        break;
      case 'settings': {
        const id = instance;
        pauseFor('settings');
        ctx.openSettings(() => {
          if (instance === id) release('settings', true);
        });
        break;
      }
      case 'full':
        toggleFullscreen();
        break;
      case 'share':
        await ctx.call('copy', {
          url: 'https://www.youtube.com/watch?v=' + meta.videoId + '&t=' + Math.floor(seconds) + 's',
        });
        ctx.notify('已复制带时间的视频链接');
        break;
      case 'replay': {
        const u = units[unit],
          r = rows[cue];
        if (u) jump(u.blockStartMs / 1000, u.blockEndMs / 1000);
        else if (r) jump(r.startMs / 1000, r.endMs / 1000);
        else ctx.notify('当前没有可回放的字幕');
        break;
      }
      case 'follow':
        follow = true;
        locate(true);
        centerCurrent();
        break;
      case 'range':
        selection = selection ? null : [];
        follow = !selection;
        drawList();
        break;
      case 'range-ask': {
        if (!selection?.length) break;
        const a = Math.min(...selection),
          z = Math.max(...selection),
          r = item(a)!;
        ask({
          ...r,
          endMs: rows[z]!.endMs,
          text: rows
            .slice(a, z + 1)
            .map((row) => row.text)
            .join('\n'),
          cueCount: z - a + 1,
        });
        break;
      }
      case 'ask':
        ask(item(i));
        break;
      case 'ask-word':
        if (card) ask(card);
        break;
      case 'sentence': {
        const r = item(i),
          id = sentenceIds[i];
        if (r) {
          b.disabled = true;
          if (id || L.hasSentence(r)) await L.removeSentence({ ...r, ...(id ? { id } : {}) });
          else
            await L.saveSentence({
              ...r,
              translationSource: rows[i]?.translation
                ? platformSource
                : r.translation
                  ? 'google-gtx'
                  : undefined,
            });
        }
        break;
      }
      case 'save-word':
        if (card) {
          const r = { ...card, result: lookup?.result };
          if (L.hasWord(r)) {
            closeCard(false);
            suspend();
            ctx.openWordInBook(r);
          } else {
            b.disabled = true;
            await saveCard();
          }
        }
        break;
      case 'append-word':
        if (card) {
          b.disabled = true;
          await saveCard();
        }
        break;
      case 'point-remove': {
        const p = points[Number(d.index)];
        if (p) await L.removePoint(p.id);
        break;
      }
      case 'saved-remove': {
        const s = saved[Number(d.index)];
        if (s) {
          b.disabled = true;
          if (s.word) await L.removeWord(s);
          else await L.removeSentence(s);
        }
        break;
      }
      case 'lookup':
        await requestLookup();
        break;
      case 'audio':
        if (isDictionaryAudioUrl(lookup?.audioUrl)) {
          stopAudio();
          audio = new Audio(lookup.audioUrl);
          await audio.play();
        }
        break;
      case 'close':
        closeCard();
        break;
      case 'retry':
        phase = 'loading';
        issue = '';
        ctl('retry');
        drawFocus();
        drawList();
        break;
      case 'reload':
        started = false;
        startAt = seconds;
        playbackError = '';
        phase = 'loading';
        ctl('reload');
        drawFocus();
        drawList();
        break;
    }
  }
  host.addEventListener('click', (e) => {
    void click(e).catch((error) => {
      ctx.notify(err(error));
      refresh();
    });
  });
  function stopFollowing() {
    if (follow) {
      follow = false;
      $('[data-watch="follow"]').setAttribute('aria-pressed', 'false');
    }
  }
  list.addEventListener('touchmove', stopFollowing, { passive: true });
  list.addEventListener('wheel', stopFollowing, { passive: true });
  sheet.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeCard();
  });
  return {
    open,
    event,
    leave,
    back,
    currentCue,
    cues: () => rows.map((_, i) => item(i)!),
    fullscreen: () => full,
    toggleFullscreen,
    suspend,
    refresh,
    overlay: () => sheet.open || asking,
  };
}
