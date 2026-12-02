import { buildSegmentedSubtitleViews, buildSubtitleViews } from '../../../shared/cues';
import { segmentWords } from '../../../shared/tokenize';
import { isLanguageTag } from '../../../shared/languages';
import { videoContextUrl } from '../../../shared/vocab';
import type { SourceFragment, SubtitleViews } from '../../../shared/protocol';
import type { DisplayUnit } from '../../../shared/subtitleLines';
import { clock } from '../../android/web/icons';
import { command, type Item } from './context';
import { LearningCard } from './card';
import { layout, predict } from './subtitles';
import { action, el, pressed } from './ui';

const watchId = () => location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') || '' : '';
const player = () => document.querySelector<HTMLElement>('#movie_player, #player-container-id, #player');
const video = () => player()?.querySelector('video') ?? document.querySelector('video');
const advertising = () => !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
const mediaPromise = (v: HTMLVideoElement, onError: () => void) => { void v.play().catch(onError); };
type Track = {id: string; lang: string; kind: 'manual' | 'asr'; title: string };

export class Watch {
  private id = '';
  private active = false;
  private expanded = false;
  private source?: Track;
  private views?: SubtitleViews;
  private study?: ReturnType<typeof layout>;
  private aligned: SourceFragment[] = [];
  private frozen = new Map<number, readonly DisplayUnit[]>();
  private translations = new Map<string, {text: string; source?: string}>();
  private allowRegular = false;
  private regularJob = '';
  private regularError = '';
  private manualCue = -1;
  private target = 'zh-Hans';
  private bilingual = true;
  private autoPause = false;
  private autoOverride = false;
  private autoByVideo = new Map<string, boolean>();
  private visits = new Map<string, {ms: number; paused: boolean; expanded: boolean; displayMs?: number}>();
  private returning = '';
  private restore?: {ms: number; paused: boolean; displayMs?: number};
  private stopped?: {ms: number; displayMs: number};
  private settingsRead = 0;
  private preferenceLang = '';
  private sourceLabel = '';
  private platformPending = false;
  private localPending = false;
  private request = '';
  private preferredTrack = '';
  private nativeLayer?: {node: HTMLElement; value: string; priority: string};
  private controller?: AbortController;
  private unit = -1;
  private index = -1;
  private follow = true;
  private page = 0;
  private listStart = -1;
  private selecting = false;
  private first = -1;
  private last = -1;
  private armed = -1;
  private replayEnd = -1;
  private pinned = -1;
  private frame = 0;
  private resume?: {media: HTMLVideoElement; id: string; t: number};
  private launcher = action('captions', '打开学习字幕', () => this.toggle(), 'launcher');
  private caption = el('section', 'caption');
  private pane = el('section', 'transcript');
  private rows = el('div', 'rows');
  private status = el('p', 'notice');
  private range = el('div', 'range');
  private step = action('step', '逐句暂停', () => {
    this.autoOverride = true;
    this.autoPause = !this.autoPause;
    this.autoByVideo.set(this.id, this.autoPause);
    this.armed = -1;
    pressed(this.step, this.autoPause);
    this.tick();
  });
  private pick = action('selectLines', '选择连续字幕', () => {
    this.selecting = !this.selecting;
    this.first = this.last = -1;
    this.follow = !this.selecting;
    this.updateRange();
    this.drawRows(true);
  });
  private locate = action('locate', '跟随当前句', () => {
    this.follow = true;
    this.selecting = false;
    this.first = this.last = -1;
    this.updateRange();
    this.drawRows(true);
    this.center();
  });
  private expand = action('list', '展开字幕列表', () => {
    this.expanded = !this.expanded;
    this.surface();
    if (this.expanded) { this.drawRows(true); this.center(); }
  }, 'launcher');
  private retry = action('replay', '重新读取字幕', () => this.acquire());
  constructor(private app: HTMLElement, private card: LearningCard, private marks: import('./marks').FirefoxMarks) {
    this.launcher.hidden = this.caption.hidden = this.pane.hidden = this.expand.hidden = true;
    this.caption.setAttribute('aria-label', '当前字幕');
    this.pane.setAttribute('aria-label', '字幕列表');
    const tools = el('div', 'tools');
    tools.append(action('prev', '上一句', () => this.jump(Math.max(0, this.index - 1))),
      action('replay', '重播当前句', () => this.jump(this.index, true)),
      action('next', '下一句', () => this.jump(Math.min((this.study?.rows.length ?? 1) - 1, this.index + 1))),
      this.step, this.pick, this.locate,
      action('expand', '切换学习全屏', () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else {
          const frame = player() || video()?.parentElement;
          void frame?.requestFullscreen().catch(() => { this.status.textContent = '播放器无法进入全屏'; });
        }
      }), this.retry);
    this.status.setAttribute('role', 'status');
    this.rows.addEventListener('wheel', () => { this.follow = false; pressed(this.locate, false); }, {passive:true});
    this.rows.addEventListener('touchmove', () => { this.follow = false; pressed(this.locate, false); }, {passive:true});
    this.pane.append(tools, this.range, this.status, this.rows);
    app.append(this.launcher, this.expand, this.caption, this.pane);
    window.addEventListener('message', e => this.message(e));
    document.addEventListener('peak-distance-track-change', event => {
      let change;
      try { change = JSON.parse((event as CustomEvent<string>).detail); } catch { return; }
      if (!this.active || change.id !== this.id || change.request !== this.request || typeof change.track !== 'string') return;
      this.card.close(false);
      this.preferredTrack = change.track;
      this.armed = this.replayEnd = this.pinned = -1;
      this.acquire();
    });
    document.addEventListener('seeking', e => {
      if (e.target !== video()) return;
      this.armed = -1;
      this.resume = undefined;
      if (this.stopped && Math.abs(video()!.currentTime * 1000 - this.stopped.ms) > 30) this.stopped = undefined;
      if (this.pinned >= 0 && Math.abs(video()!.currentTime * 1000 - (this.study?.rows[this.pinned]?.start ?? -Infinity)) > 150) {
        this.pinned = -1;
        this.replayEnd = -1;
      }
    }, true);
    for (const event of ['timeupdate','seeked','play','pause','ended','loadedmetadata']) {
      document.addEventListener(event, e => {
        if (e.target !== video() || !this.active) return;
        if (event === 'play') { this.resume = undefined; this.stopped = undefined; }
        this.tick();
      }, true);
    }
    window.addEventListener('resize', () => this.position());
    document.addEventListener('scroll', () => this.position(), {capture:true, passive:true});
    document.addEventListener('fullscreenchange', () => this.position());
    window.addEventListener('popstate', () => { this.returning = watchId(); this.sync(); });
    document.addEventListener('click', event => {
      if (!event.isTrusted || !this.active || document.fullscreenElement || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLElement>('button,[role="button"]'), p = player();
      if (!p || !button || !p.contains(button) || !p.requestFullscreen) return;
      const label = (button.className + ' ' + button.getAttribute('aria-label')).toLowerCase();
      if (!/full[- ]?screen|全[屏螢]|全螢幕/.test(label)) return;
      // Android's video-element fullscreen excludes every HTML sibling. Put the
      // existing YouTube player itself into fullscreen and keep its native controls.
      event.preventDefault();
      event.stopImmediatePropagation();
      void p.requestFullscreen().catch(() => { this.status.textContent = '播放器无法进入全屏'; });
    }, true);
    this.sync();
    // Mobile YouTube may replace both history and the player without a navigation event.
    setInterval(() => this.sync(), 600);
  }
  pauseForCard() {
    const media = video();
    if (!this.active || !media || media.paused || advertising()) return;
    this.resume = { media, id: this.id, t: media.currentTime };
    media.pause();
  }
  closeCard(allow: boolean) {
    const owned = this.resume;
    this.resume = undefined;
    if (allow && owned && !document.hidden && owned.id === watchId() && owned.media === video() &&
        owned.media.paused && Math.abs(owned.t - owned.media.currentTime) < .18)
      mediaPromise(owned.media, () => { this.status.textContent = '请轻点播放器继续'; });
  }
  translated(item: Item) {
    if (!item.translation || !this.source || item.videoId !== this.id || item.trackId !== this.source.id) return;
    this.translations.set(item.text, {text:item.translation, source:item.translationSource});
    this.regularError = '';
    this.allowRegular = true;
    this.manualCue = this.study?.rows.findIndex(row => row.from === item.from && row.to === item.to) ?? -1;
    this.refreshTranslations();
    this.fillNearby();
  }
  private sync() {
    const id = watchId();
    if (this.id !== id) {
      const previous = this.id;
      this.stop();
      this.id = id;
      this.autoOverride = this.autoByVideo.has(id);
      this.autoPause = this.autoByVideo.get(id) ?? false;
      if (previous) this.card.reset();
      const visit = this.returning === id ? this.visits.get(id) : undefined;
      this.returning = '';
      if (visit) {
        this.restore = visit;
        this.active = true;
        this.expanded = visit.expanded;
        this.surface();
        this.acquire();
      }
    }
    this.position();
  }
  private position() {
    const rect = (video() ?? player())?.getBoundingClientRect();
    const visible = !!this.id && !!rect && rect.height >= 40 && rect.width >= 80 && rect.bottom > 45 && rect.top < innerHeight;
    this.launcher.hidden = !visible;
    this.expand.hidden = !visible || !this.active;
    this.caption.hidden = !visible || !this.active || !this.caption.childNodes.length || advertising();
    const native = this.caption.hidden ? null : player()?.querySelector<HTMLElement>('.ytp-caption-window-container,.caption-window');
    if (this.nativeLayer && this.nativeLayer.node !== native) {
      const {node,value,priority} = this.nativeLayer;
      if (node.style.visibility === 'hidden') node.style.setProperty('visibility',value,priority);
      this.nativeLayer = undefined;
    }
    if (native && !this.nativeLayer) {
      this.nativeLayer = {node:native, value:native.style.visibility, priority:native.style.getPropertyPriority('visibility')};
      native.style.setProperty('visibility','hidden','important');
    }
    if (!visible || !rect) return;
    const top = Math.max(2, rect.top + 4);
    const right = Math.min(innerWidth - 4, rect.right - 4);
    this.launcher.style.cssText = 'left:' + right + 'px;top:' + top + 'px';
    this.expand.style.cssText = 'left:' + (right - 48) + 'px;top:' + top + 'px';
    this.caption.style.cssText = 'left:' + (rect.left + rect.width / 2) + 'px;top:' +
      Math.min(innerHeight, rect.bottom - (rect.height < 200 ? 8 : 40)) + 'px;max-width:' + (Math.min(720,rect.width) - 18) + 'px;width:max-content';
  }
  private surface() {
    this.pane.hidden = !this.active || !this.expanded;
    pressed(this.expand, this.expanded);
    pressed(this.launcher, this.active);
    this.launcher.title = this.active ? '关闭学习字幕' : '打开学习字幕';
    this.launcher.setAttribute('aria-label', this.launcher.title);
    this.expand.title = this.expanded ? '收起字幕列表' : '展开字幕列表';
    this.expand.setAttribute('aria-label', this.expand.title);
    pressed(this.step, this.autoPause);
    this.position();
  }
  private stop() {
    this.controller?.abort();
    this.controller = undefined;
    if (this.active) this.dispatch(true);
    this.active = this.expanded = false;
    this.request = '';
    this.resume = undefined;
    this.restore = undefined;
    this.stopped = undefined;
    this.preferenceLang = '';
    this.preferredTrack = '';
    this.settingsRead++;
    this.armed = this.replayEnd = this.pinned = -1;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.clearTrack();
    this.surface();
  }
  private clearTrack() {
    this.study = undefined;
    this.views = undefined;
    this.source = undefined;
    this.frozen.clear();
    this.translations.clear();
    this.manualCue = -1;
    this.regularJob = this.regularError = '';
    this.aligned = [];
    this.sourceLabel = '';
    this.platformPending = this.localPending = false;
    this.follow = true;
    this.selecting = false;
    this.first = this.last = this.listStart = this.index = this.unit = -1;
    this.caption.replaceChildren();
    this.rows.replaceChildren();
    this.updateRange();
  }
  private toggle() {
    if (this.active) { this.visits.delete(this.id); this.card.close(); this.stop(); return; }
    this.active = this.expanded = true;
    this.surface();
    this.acquire();
    this.refreshPreferences();
  }
  refreshPreferences() {
    if (!this.active) return;
    const id = this.id, revision = ++this.settingsRead;
    const item = this.item(Math.max(0,this.index)) ?? {title:document.title, text:'', url:location.href};
    void command('state', item).then(({data,status}) => {
      if (!this.active || id !== this.id || revision !== this.settingsRead) return;
      if (!data || status === 'error') { this.allowRegular = false; return; }
      this.app.classList.toggle('classic', data.theme === 'classic');
      this.allowRegular = true;
      this.regularError = '';
      if (!this.autoOverride) this.autoPause = data.autoPause === true;
      pressed(this.step, this.autoPause);
      const target = data.targetLang || 'zh-Hans', bilingual = data.translation !== false;
      if (target !== this.target || bilingual !== this.bilingual) {
        this.target = target; this.bilingual = bilingual; this.acquire();
      } else this.fillNearby();
    });
  }
  private dispatch(stop = false) {
    document.dispatchEvent(new CustomEvent('peak-distance-caption-request', {detail:JSON.stringify({
      id:this.id, request:this.request, track:this.preferredTrack, target:this.bilingual ? this.target : '', stop,
    })}));
  }
  private acquire() {
    this.controller?.abort();
    this.controller = new AbortController();
    this.request = crypto.randomUUID();
    this.clearTrack();
    this.position();
    this.status.textContent = '正在读取 YouTube 字幕…';
    this.dispatch();
  }
  private message(e: MessageEvent) {
    const d = e.data;
    if (!this.active || e.source !== window || e.origin !== location.origin || !d?.pdCaptions ||
        d.id !== this.id || d.id !== watchId() || d.request !== this.request) return;
    if (d.type === 'error') { this.platformPending = false; this.status.textContent = String(d.message); this.drawRows(true); return; }
    if (d.type === 'translation' && this.source?.id === d.trackId && Array.isArray(d.aligned)) {
      this.aligned = d.aligned;
      this.platformPending = false;
      this.sourceLabel = String(d.label);
      this.rebuild();
    }
    if (d.type !== 'blocks' || !Array.isArray(d.blocks) || !d.blocks.length || !isLanguageTag(d.lang) ||
        typeof d.trackId !== 'string' || !['manual','asr'].includes(d.kind)) return;
    this.clearTrack();
    this.platformPending = this.bilingual && this.target.toLowerCase() !== d.lang;
    this.localPending = true;
    const signal = this.controller!.signal;
    const source = this.source = {id:d.trackId, lang:d.lang, kind:d.kind, title:d.title || document.title.replace(/ - YouTube$/, '')};
    const blocks = d.blocks as SourceFragment[];
    this.views = buildSubtitleViews(blocks, source.kind, source.lang);
    this.rebuild();
    if (this.preferenceLang !== source.lang) {
      this.preferenceLang = source.lang;
      this.refreshPreferences();
    }
    void buildSegmentedSubtitleViews(blocks, source.kind, source.lang, passages => predict(passages, signal))
      .then(views => {
        if (signal.aborted || source !== this.source) return;
        this.localPending = false;
        this.views = views;
        this.rebuild();
      });
  }
  private rebuild() {
    if (!this.source || !this.views) return;
    this.study = layout(this.views, this.aligned, this.source.lang, this.target, this.frozen, this.translations);
    this.status.textContent = '';
    this.unit = -1;
    this.drawRows(true);
    this.tick(true);
  }
  private item(index: number): Item | undefined {
    const row = this.study?.rows[index], t = this.source;
    if (!row || !t || this.id !== watchId()) return;
    const fallback = this.translations.get(row.text);
    const platform = this.study!.platform[index]!, parts = this.study!.partsByCue[index]!;
    const sources = new Set(parts.map((p,n) => platform[n] ? this.sourceLabel : this.translations.get(p.text)?.source).filter(Boolean));
    return { title:t.title, text:row.text, videoId:this.id, trackId:t.id, trackKind:t.kind, trackLang:t.lang, uniqueLegacyCue:row.uniqueLegacyCue,
      lang:t.lang, url:videoContextUrl(this.id,row.start), startMs:row.start, endMs:row.start + row.dur,
      from:row.from, to:row.to, translation:fallback?.text || row.translation, translationSource:fallback?.source || [...sources].join(' + ') || undefined };
  }
  private fillNearby() {
    if (!this.active || !this.allowRegular || !this.bilingual || this.platformPending || this.localPending ||
        !this.study || this.unit < 0 || this.regularError || this.regularJob || document.hidden || this.source?.lang === this.target.toLowerCase()) return;
    const revision = this.regularJob = this.request;
    const source = this.source;
    const run = async () => {
      while (this.request === revision && this.study && this.unit >= 0 && !document.hidden && !this.localPending && !this.platformPending) {
        const study = this.study;
        const neighbors = study.units.slice(this.unit,this.unit+3);
        const refs = neighbors.flatMap(u => u.parts);
        if (this.manualCue >= 0) {
          const cue = this.manualCue;
          refs.unshift(...(study.partsByCue[cue] || []).map((_,part) => ({cue,part})));
        }
        const missing = refs.find(({cue,part}) => !study.rows[cue]?.segmentationFallback && !study.line(cue,part));
        if (!missing) break;
        const part = study.partsByCue[missing.cue]![missing.part]!, ref = this.item(missing.cue);
        if (!ref) break;
        const result = await command('lookup', {...ref, text:part.text, from:part.from, to:part.to, uniqueLegacyCue:false,
          targetLang:this.target, startMs:part.start, endMs:part.start+part.dur, url:videoContextUrl(this.id,part.start)});
        if (revision !== this.request || this.regularJob !== revision || source !== this.source) return;
        if (typeof result.data?.translation !== 'string' || !result.data.translation.trim()) {
          this.regularError = result.message || '常规翻译暂不可用';
          this.refreshTranslations();
          break;
        }
        this.translations.set(part.text,{text:result.data.translation,source:result.data.source || '常规翻译'});
        this.refreshTranslations();
      }
    };
    void run().finally(() => { if (this.regularJob === revision) this.regularJob = ''; });
  }
  private refreshTranslations() {
    this.paintCaptionTranslation();
    for (const node of this.rows.querySelectorAll<HTMLElement>('[data-row]')) {
      const i = Number(node.dataset.row), item = this.item(i);
      if (!item) continue;
      const slot = node.querySelector<HTMLElement>('.row-translation');
      if (slot) this.paintRowTranslation(slot,i,item);
    }
  }
  private paintCaptionTranslation() {
    const unit = this.study?.units[this.unit];
    if (!unit || !this.bilingual || !this.caption.firstChild || this.source?.lang === this.target.toLowerCase()) return;
    const text = this.study!.screen(unit);
    let line = this.caption.querySelector<HTMLElement>('.subline');
    if (!text && !this.regularError) { line?.remove(); return; }
    if (!line) {
      line = el('div','subline');
      line.onclick = () => line!.classList.toggle('expanded');
      this.caption.append(line);
    }
    line.textContent = text || this.regularError;
  }
  private paintRowTranslation(slot: HTMLElement, i: number, item: Item) {
    const row = this.study?.rows[i];
    if (!row || !this.bilingual || this.target.toLowerCase() === this.source?.lang) return;
    if (item.translation) { slot.textContent = item.translation; return; }
    if (row.segmentationFallback) { slot.textContent = this.localPending ? '正在整理句界…' : '句界未确认，保留原文'; return; }
    if (this.platformPending) { slot.textContent = '正在读取译文…'; return; }
    if (!slot.querySelector('button')) {
      slot.replaceChildren(action('translate','获取这句的译文', () => this.card.inspect(item,true)));
    }
  }
  private jump(index: number, replay = false) {
    const item = this.item(index), media = video();
    if (!media || !item || advertising()) return;
    this.resume = undefined; this.follow = true; this.pinned = index;
    this.replayEnd = replay ? item.endMs! : -1; this.armed = -1;
    media.currentTime = item.startMs! / 1000;
    this.index = index;
    mediaPromise(media, () => { this.status.textContent = '请轻点播放器继续'; });
    this.drawRows(true);
    this.tick(true);
  }
  private tick(force = false) {
    const media = video(), study = this.study;
    if (!this.active || !media || !study || !this.source || this.id !== watchId()) return;
    if (advertising()) { this.armed = -1; this.caption.hidden = true; return; }
    if (this.restore) {
      if (media.readyState < 1 || !Number.isFinite(media.duration)) return;
      const visit = this.restore;
      this.restore = undefined;
      media.currentTime = Math.min(media.duration, visit.ms / 1000);
      if (visit.displayMs !== undefined) this.stopped = {ms:media.currentTime*1000, displayMs:visit.displayMs};
      if (visit.paused) media.pause();
      else mediaPromise(media, () => { this.status.textContent = '请轻点播放器继续'; });
    }
    const ms = media.currentTime * 1000;
    this.visits.set(this.id, {ms, paused:media.paused, expanded:this.expanded, displayMs:this.stopped?.displayMs});
    if (!media.paused && !media.seeking && ((this.armed >= 0 && ms >= this.armed) || (this.replayEnd >= 0 && ms >= this.replayEnd))) {
      const boundary = Math.min(...[this.armed, this.replayEnd].filter(end => end >= 0));
      this.stopped = {ms, displayMs:Math.max(0,boundary - 1)};
      this.armed = this.replayEnd = -1;
      this.resume = undefined;
      media.pause();
      return;
    }
    const u = study.at(media.paused && this.stopped ? this.stopped.displayMs : ms), unit = study.units[u];
    if (unit) study.freeze(unit.block);
    if (!media.seeking && !media.paused) this.armed = this.autoPause && unit && unit.blockEnd > ms ? unit.blockEnd : -1;
    if (u !== this.unit || force) {
      this.unit = u;
      const pinned = study.rows[this.pinned];
      if (!pinned || ms < pinned.start - 100 || ms >= pinned.start + pinned.dur) this.pinned = -1;
      const i = this.pinned >= 0 ? this.pinned : unit?.parts[0]?.cue;
      if (i !== undefined) this.index = i;
      this.caption.replaceChildren();
      if (unit && i !== undefined) {
        const source = el('div');
        this.tokens(source, unit.text, i, unit.from);
        this.caption.append(source);
        this.paintCaptionTranslation();
        this.fillNearby();
      }
      this.position();
      if (!this.pane.hidden) { this.drawRows(); if (this.follow) this.center(); }
    }
    if (!media.paused && !this.frame && !document.hidden && (this.autoPause || this.replayEnd >= 0))
      this.frame = requestAnimationFrame(() => { this.frame = 0; this.tick(); });
  }
  private tokens(host: HTMLElement, text: string, index: number, base?: number) {
    let offset = 0;
    for (const piece of segmentWords(text, this.source!.lang)) {
      host.append(document.createTextNode(text.slice(offset, piece.start)));
      const b = el('button', 'word', piece.text);
      b.type = 'button';
      b.onclick = event => {
        if (!event.isTrusted) return;
        const u = this.study?.units[this.unit];
        const i = base === undefined ? index : u?.parts.find(p => {
          const r = this.study!.rows[p.cue]!;
          return base + piece.start >= r.from && base + piece.start < r.to;
        })?.cue ?? index;
        const item = this.item(i);
        if (item) this.card.inspect({...item, word:piece.text});
      };
      host.append(b);
      offset = piece.end;
    }
    host.append(document.createTextNode(text.slice(offset)));
    this.marks.subtitle(host, text, this.source!.lang);
  }
  private drawRows(force = false) {
    if (this.pane.hidden || !this.study) return;
    const {rows} = this.study;
    if (this.follow) this.page = Math.floor(Math.max(0,this.index) / 40);
    this.page = Math.max(0, Math.min(this.page, Math.floor((rows.length - 1) / 40)));
    const start = this.page * 40;
    if (force || start !== this.listStart) {
      const top = this.rows.scrollTop;
      this.listStart = start;
      this.rows.replaceChildren();
      const pageButton = (delta: number) => action(delta < 0 ? 'prev' : 'next', delta < 0 ? '前 40 句' : '后 40 句', () => {
        this.follow = false; this.page += delta; this.drawRows(true); this.rows.scrollTop = delta > 0 ? 0 : this.rows.scrollHeight;
      });
      if (start) this.rows.append(pageButton(-1));
      for (let i = start; i < Math.min(rows.length, start + 40); i++) {
        const r = rows[i]!, item = this.item(i)!;
        const row = el('div', 'row');
        row.dataset.row = String(i);
        const time = el('button', 'timestamp', clock(r.start / 1000));
        time.type = 'button';
        time.setAttribute('aria-label', '播放 ' + time.textContent);
        time.onclick = e => { if (e.isTrusted) this.jump(i); };
        const body = el('div', 'row-body'), text = el('div', 'sentence');
        if (this.selecting) {
          const choice = el('button', 'sentence', r.text);
          choice.onclick = e => {
            if (!e.isTrusted) return;
            if (this.first < 0 || this.last >= 0) { this.first = i; this.last = -1; }
            else this.last = i;
            this.updateRange(); this.drawRows();
          };
          text.append(choice);
        } else this.tokens(text, r.text, i);
        body.append(text);
        const slot = el('small','row-translation subline');
        this.paintRowTranslation(slot,i,item);
        body.append(slot);
        row.append(time, body);
        if (!this.selecting) row.append(action('more', '原句、翻译与收藏', () => this.card.inspect(item)));
        this.rows.append(row);
      }
      if (start + 40 < rows.length) this.rows.append(pageButton(1));
      this.rows.scrollTop = top;
    }
    for (const node of this.rows.querySelectorAll<HTMLElement>('[data-row]')) {
      const i = Number(node.dataset.row), end = this.last < 0 ? this.first : this.last;
      node.classList.toggle('current', i === this.index);
      node.classList.toggle('selected', this.selecting && i >= Math.min(this.first,end) && i <= Math.max(this.first,end));
    }
    pressed(this.locate, this.follow);
  }
  private center() {
    const list = this.rows, row = list.querySelector<HTMLElement>('[data-row="' + this.index + '"]');
    if (!row) return;
    const box = list.getBoundingClientRect(), current = row.getBoundingClientRect();
    if (current.top < box.top || current.bottom > box.bottom) list.scrollTop += current.top - box.top - (box.height - current.height) / 2;
  }
  private updateRange() {
    pressed(this.pick, this.selecting);
    this.range.replaceChildren();
    this.range.hidden = !this.selecting;
    if (!this.selecting) return;
    this.range.append(el('span','', this.first < 0 ? '点起始句，再点结束句' : this.last < 0 ? '点结束句，或直接提问' : '已选 ' + (Math.abs(this.last-this.first)+1) + ' 句'));
    if (this.first < 0) return;
    const end = this.last < 0 ? this.first : this.last;
    const a = Math.min(this.first,end), b = Math.max(this.first,end);
    const start = this.item(a), last = this.item(b);
    if (!start || !last) return;
    const rows = this.study!.rows.slice(a,b+1);
    const item: Item = {...start, uniqueLegacyCue:a === b && start.uniqueLegacyCue, text:rows.map(r => r.text).join(/^(zh|ja)/.test(start.trackLang!) ? '' : ' '),
      endMs:last.endMs, to:last.to, translation:rows.every(r => r.translation) ? rows.map(r => r.translation).join(' ') : undefined};
    this.range.append(action('chat','就所选字幕提问', () => this.card.ask(item)), action('book','查看或收藏所选字幕', () => this.card.inspect(item)));
  }
}
