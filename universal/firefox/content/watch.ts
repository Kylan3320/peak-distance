import { buildSegmentedSubtitleViews, buildSubtitleViews } from '../../../shared/cues';
import { segmentWords } from '../../../shared/tokenize';
import { isLanguageTag } from '../../../shared/languages';
import { videoContextUrl } from '../../../shared/vocab';
import type { SourceFragment, SubtitleViews } from '../../../shared/protocol';
import { joinSubtitleLines, type DisplayUnit } from '../../../shared/subtitleLines';
import type { SubtitleTranslationRecord, SubtitleVariant } from '../../../shared/messages';
import { subtitleIssue, subtitleIssueLabel } from '../../../shared/subtitleRecovery';
import { clock } from '../../android/web/icons';
import { command, preferences, videoPreferences, type Item, type Preferences, type Reply, type TranslationMode } from './context';
import { LearningCard } from './card';
import { layout, predict } from './subtitles';
import { action, css, el, pressed } from './ui';

import transcriptCss from './transcript.css' with { type: 'text' };
import buttonCss from './transcriptButton.css' with { type: 'text' };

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
  private translations = new Map<number, SubtitleTranslationRecord>();
  private mode: TranslationMode = 'regular';
  private translationJob = '';
  private translationError = '';
  private failures = new Map<number,string>();
  private retryTimer = 0;
  private revision = '';
  private platformNotice = '';
  private target = 'zh-Hans';
  private bilingual = true;
  private autoPause = false;
  private visits = new Map<string, {ms: number; paused: boolean; expanded: boolean; displayMs?: number}>();
  private returning = '';
  private restore?: {ms: number; paused: boolean; displayMs?: number};
  private stopped?: {ms: number; displayMs: number};
  private settingsRead = 0;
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
  private chrome = el('div','watch-chrome');
  private size = 15;
  private resizing = false;
  private lastInteraction = performance.now();
  private typeButton = el('button','type-button','Aa');
  private sizeTray = el('div','size-tray');
  private sizeText = el('output');
  private sizeError = el('span','size-error');
  private minus = el('button','','−');
  private plus = el('button','','+');
  private stack = el('div','caption-stack');
  private caption = el('section', 'caption');
  private inlineHost = document.createElement('peak-distance-transcript');
  private triggerHost = document.createElement('peak-distance-transcript-button');
  private triggerRoot = this.triggerHost.attachShadow({mode:'closed'});
  private inlineApp = el('div','app mobile-transcript inline-watch');
  private transcriptFold = el('div','fold');
  private pane = el('section', 'transcript');
  private rows = el('div', 'rows');
  private status = el('p', 'notice');
  private range = el('div', 'range');
  private modeTrigger = action('translate','选择字幕译源',() => this.showModes(true),'source-trigger');
  private modeText = el('span');
  private modes = el('div','source-choices');
  private locate = action('locate', '跟随当前句', () => {
    this.follow = true;
    this.selecting = false;
    this.first = this.last = -1;
    this.updateRange();
    this.drawRows(true);
    this.center();
  });
  private expand = action('list', '展开字幕列表', () => this.setExpanded(true), 'open-transcript');
  private collapse = action('chevron','收起字幕列表',()=>this.setExpanded(false));
  private retry = action('replay', '重新读取字幕', () => {
    if (this.request) this.acquire(); else this.refreshPreferences();
  });
  constructor(private app: HTMLElement, private card: LearningCard, private marks: import('./marks').FirefoxMarks) {
    this.chrome.hidden = this.caption.hidden = this.inlineHost.hidden = this.sizeTray.inert = true;
    this.caption.setAttribute('aria-label', '当前字幕');
    this.pane.setAttribute('aria-label', '字幕列表');
    this.pane.id='pd-transcript';
    this.expand.append(el('span','','字幕'));
    this.expand.setAttribute('aria-controls',this.pane.id);
    this.modeTrigger.append(this.modeText);
    this.modes.setAttribute('role','group');
    this.modes.setAttribute('aria-label','字幕译源');
    for(const mode of ['regular','ai'] as const){
      const button=el('button','',mode==='ai'?'AI':'常规');
      button.dataset.mode=mode;
      button.onclick=e=>{
        if(!e.isTrusted)return;
        this.showModes(false);
        this.modeTrigger.focus({preventScroll:true});
        if(mode===this.mode)return;
        this.refreshPreferences(false, mode);
      };
      this.modes.append(button);
    }
    this.showModes(false);
    this.syncMode();
    this.modes.addEventListener('focusout',e=>{if(!this.modes.contains(e.relatedTarget as Node|null))this.showModes(false);});
    const header=el('header','transcript-head'), tools=el('footer','tools cue-nav');
    const picker = el('div','source-picker');
    picker.append(this.modeTrigger,this.modes);
    header.append(el('strong','','字幕'),picker,this.collapse);
    tools.append(action('prev', '上一句', () => this.jump(Math.max(0, this.index - 1))),
      action('replay', '重播当前句', () => this.jump(this.index, true),'replay'),
      action('next', '下一句', () => this.jump(Math.min((this.study?.rows.length ?? 1) - 1, this.index + 1))),
      this.locate);
    this.status.setAttribute('role', 'status');
    this.rows.addEventListener('wheel', () => { this.follow = false; }, {passive:true});
    this.rows.addEventListener('touchmove', () => { this.follow = false; }, {passive:true});
    this.rows.addEventListener('scroll',()=>this.syncLocate(),{passive:true});
    this.retry.hidden = true;
    const statusRow=el('div','status-row');
    statusRow.append(this.status,this.retry);
    this.pane.append(header,this.range,statusRow,this.rows,tools);
    const clip = el('div','fold-body');
    clip.append(this.pane);
    this.transcriptFold.inert = true;
    this.transcriptFold.append(clip);
    this.inlineApp.append(this.expand,this.transcriptFold);
    const root=this.inlineHost.attachShadow({mode:'closed'}), style=el('style');
    style.textContent=css+transcriptCss+buttonCss+'\n:host{position:relative!important;inset:auto!important;z-index:auto!important;pointer-events:auto!important}:host([hidden]){display:none!important}';
    root.append(style,this.inlineApp);
    const triggerStyle=el('style');
    triggerStyle.textContent=`
      :host{display:inline-flex;flex:none;vertical-align:middle;margin-inline:5px}
      :host([hidden]),[hidden]{display:none!important}
      ${buttonCss}
    `;
    this.triggerRoot.append(triggerStyle);
    for(const surface of [root,this.triggerRoot]){
      for(const event of ['click','pointerdown','pointerup','touchstart','touchend','keydown'])
        surface.addEventListener(event,e=>e.stopPropagation());
    }
    this.inlineApp.addEventListener('keydown',e=>{
      if(e.key!=='Escape')return;
      if(!this.modes.inert){this.showModes(false);this.modeTrigger.focus();}
      else this.setExpanded(false);
    });
    this.typeButton.setAttribute('aria-label','调整字幕字号');
    this.typeButton.onclick=e=>{if(e.isTrusted)this.showSize(this.sizeTray.inert);};
    this.minus.setAttribute('aria-label','缩小字幕');
    this.plus.setAttribute('aria-label','放大字幕');
    this.minus.onclick=e=>{if(e.isTrusted)void this.changeSize(-1);};
    this.plus.onclick=e=>{if(e.isTrusted)void this.changeSize(1);};
    this.sizeError.setAttribute('role','status');
    this.sizeTray.append(this.minus,this.sizeText,this.plus,this.sizeError);
    this.chrome.append(this.launcher,this.typeButton,this.sizeTray);
    this.stack.append(this.caption);
    app.append(this.chrome,this.stack);
    app.addEventListener('pointerdown',e=>{if(!(e.target instanceof Node) || !this.chrome.contains(e.target))this.showSize(false);});
    const overlayHost=(app.getRootNode() as ShadowRoot).host;
    document.addEventListener('pointerdown',e=>{
      if(e.target!==overlayHost)this.showSize(false);
      this.wakeChrome(e);
    },true);
    document.addEventListener('pointermove',e=>this.wakeChrome(e),{passive:true});
    this.chrome.addEventListener('keydown',e=>{if(e.key==='Escape'){this.showSize(false);this.typeButton.focus();}});
    this.applySize(15);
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
  private sync() {
    const id = watchId();
    if (this.id !== id) {
      const previous = this.id;
      this.stop();
      this.id = id;
      if (previous) this.card.reset();
      const visit = this.returning === id ? this.visits.get(id) : undefined;
      this.returning = '';
      if (visit) {
        this.restore = visit;
        this.active = true;
        this.expanded = visit.expanded;
        this.surface();
        this.refreshPreferences();
      }
    }
    this.placeTranscript();
    this.position();
  }
  private placeTranscript() {
    if (!this.id) { this.inlineHost.remove();this.triggerHost.remove();return; }
    const metadata=[...document.querySelectorAll<HTMLElement>('ytm-slim-video-metadata-section-renderer,ytm-watch-metadata,ytd-watch-metadata')]
      .find(node=>node.offsetHeight>0);
    const anchor=metadata ?? document.querySelector('#player-container-id,ytm-player') ?? player();
    if(anchor && anchor.nextElementSibling!==this.inlineHost) anchor.after(this.inlineHost);
    // Some mobile layouts put the entire title inside a native disclosure.
    // In that case use the action row rather than nesting a button inside it.
    const slot=metadata && [...metadata.querySelectorAll<HTMLElement>('h1,h2,[role="heading"],.slim-video-action-bar-actions,#actions-inner')]
      .find(node=>node.offsetHeight>0 && !node.closest('button,a,summary,[role="button"],[tabindex="0"]'));
    if(slot){
      if(this.triggerHost.parentElement!==slot)slot.append(this.triggerHost);
      if(this.expand.parentNode!==this.triggerRoot)this.triggerRoot.append(this.expand);
    } else {
      this.triggerHost.remove();
      if(this.expand.parentNode!==this.inlineApp)this.inlineApp.prepend(this.expand);
    }
  }
  private setExpanded(open: boolean) {
    if(open && !this.active)this.toggle();
    this.expanded=open;
    this.follow=true;
    this.selecting=false;
    this.first=this.last=-1;
    this.showModes(false);
    this.updateRange();
    this.surface();
    if(open){this.drawRows(true);this.center();}
    (open?this.collapse:this.expand).focus({preventScroll:true});
    const visit=this.visits.get(this.id);
    if(visit)visit.expanded=open;
  }
  private showModes(open: boolean) {
    this.modeTrigger.inert=open;this.modes.inert=!open;
    this.modeTrigger.setAttribute('aria-expanded',String(open));
    if(open)this.modes.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
  }
  private syncMode() {
    this.modeText.textContent=this.mode==='ai'?'AI':'常规';
    for(const b of this.modes.querySelectorAll('button'))pressed(b,b.dataset.mode===this.mode);
  }
  private showSize(open: boolean) {
    this.sizeTray.inert=!open;
    this.typeButton.setAttribute('aria-expanded',String(open));
    if(!open)this.sizeError.textContent='';
  }
  private wakeChrome(event: PointerEvent) {
    if(!this.id || !event.isTrusted || !(event.target instanceof Element) ||
      (!event.target.closest('#movie_player,#player-container-id,#player,video') && event.target!==(this.app.getRootNode() as ShadowRoot).host))return;
    this.lastInteraction=performance.now();
    this.chrome.classList.remove('idle');
  }
  private applySize(value: number) {
    this.size=value;
    this.app.style.setProperty('--caption-size',value+'px');
    this.sizeText.textContent=String(value);
    this.minus.disabled=this.resizing||value<=12;
    this.plus.disabled=this.resizing||value>=25;
  }
  private async changeSize(delta: number) {
    if(this.resizing)return;
    const previous=this.size,next=Math.max(12,Math.min(25,previous+delta));
    if(next===previous)return;
    this.resizing=true;this.applySize(next);
    const result=await preferences({captionSize:next});
    this.resizing=false;
    this.applySize(result.data?.captionSize??previous);
    this.sizeError.textContent=result.data?'':result.message||'未能保存字号';
  }
  private position() {
    const rect = (video() ?? player())?.getBoundingClientRect();
    const visible = !!this.id && !!rect && rect.height >= 40 && rect.width >= 80 && rect.bottom > 45 && rect.top < innerHeight;
    this.chrome.hidden = !visible;
    this.stack.hidden = !visible;
    this.inlineHost.hidden = !this.id || !!document.fullscreenElement;
    this.triggerHost.hidden = this.inlineHost.hidden || this.expanded;
    this.typeButton.hidden = !this.active;
    this.caption.hidden = !visible || !this.active || !this.caption.childNodes.length || advertising() ||
      this.expanded && !!this.caption.querySelector('.caption-error');
    const native = this.caption.hidden || !this.study ? null : player()?.querySelector<HTMLElement>('.ytp-caption-window-container,.caption-window');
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
    const media=video(), container=player();
    const idle=!!media && !media.paused && this.sizeTray.inert && !this.card.open && performance.now()-this.lastInteraction>2400;
    this.chrome.classList.toggle('idle',idle);
    let top = Math.max(4, rect.top + 8);
    let right = Math.min(innerWidth - 8, rect.right - 8);
    const controlsVisible=!!media?.paused || !idle && !container?.classList.contains('ytp-autohide');
    if(!idle && controlsVisible && container){
      const width=this.chrome.offsetWidth;
      const initialRight=right;
      const buttons=[...container.querySelectorAll<HTMLElement>('button[aria-label],.ytp-chrome-top-buttons,.player-controls-top-right')]
        .map(node=>node.getBoundingClientRect()).filter(b=>b.width>0 && b.height>0 && b.top<top+36 && b.bottom>top)
        .sort((a,b)=>b.right-a.right);
      let bottom=top;
      for(const b of buttons){
        if(b.right<=right-width-4 || b.left>=right+4)continue;
        right=b.left-4;bottom=Math.max(bottom,b.bottom+4);
      }
      if(right-width<rect.left+4){right=initialRight;top=bottom;}
    }
    this.chrome.style.cssText = 'left:' + right + 'px;top:' + top + 'px';
    this.stack.style.cssText = 'left:' + (rect.left + rect.width / 2) + 'px;top:' +
      Math.min(innerHeight, rect.bottom - (controlsVisible ? Math.min(48,rect.height*.23) : 12)) + 'px;max-width:' + Math.min(rect.width*.92,760) + 'px';
  }
  private surface() {
    this.transcriptFold.inert = !this.active || !this.expanded;
    this.expand.hidden = !this.transcriptFold.inert;
    this.expand.setAttribute('aria-expanded',String(!this.transcriptFold.inert));
    pressed(this.launcher, this.active);
    this.launcher.title = this.active ? '关闭学习字幕' : '打开学习字幕';
    this.launcher.setAttribute('aria-label', this.launcher.title);
    this.position();
  }
  private stop() {
    this.controller?.abort();
    this.controller = undefined;
    if (this.active) this.dispatch(true);
    this.active = this.expanded = false;
    this.showSize(false);
    this.request = '';
    this.resume = undefined;
    this.restore = undefined;
    this.stopped = undefined;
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
    this.failures.clear();
    clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    this.translationJob = this.translationError = this.platformNotice = this.revision = '';
    this.retry.hidden = true;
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
    this.active = true;
    this.expanded = false;
    this.lastInteraction=performance.now();
    this.surface();
    this.refreshPreferences();
  }
  refreshPreferences(retryTranslation = true, mode?: TranslationMode) {
    if (!this.active) return;
    const id = this.id, revision = ++this.settingsRead;
    void videoPreferences(id, mode).then(({data,message}) => {
      if (!this.active || id !== this.id || revision !== this.settingsRead) return;
      if (!data) { this.status.textContent = message || '无法读取 Firefox 字幕设置'; return; }
      this.applyPreferences(data,retryTranslation);
    });
  }
  private applyPreferences(data: Preferences, retryTranslation: boolean) {
    this.app.classList.toggle('classic', data.theme === 'classic');
    this.applySize(data.captionSize);
    this.autoPause = data.autoPause;
    const mode = data.translationMode;
    const changed = data.targetLang !== this.target || data.translation !== this.bilingual || mode !== this.mode;
    this.target = data.targetLang;
    this.bilingual = data.translation;
    this.mode = mode;
    this.syncMode();
    if (!this.request || changed) {
      if (changed) this.card.close(false);
      this.acquire();
    } else if(retryTranslation) {
      if (!this.retryTimer && this.translationError) {
        this.translationError = '';
        this.failures.clear();
      }
      this.fillNearby();
    }
  }
  private dispatch(stop = false) {
    document.dispatchEvent(new CustomEvent('peak-distance-caption-request', {detail:JSON.stringify({
      id:this.id, request:this.request, track:this.preferredTrack, target:this.bilingual && this.mode === 'regular' ? this.target : '', stop,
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
    if (d.type === 'error') {
      this.platformPending = false;
      this.status.textContent = String(d.message);
      this.retry.hidden = false;
      if(!this.study){
        const message=el('span','caption-error',String(d.message));
        this.caption.replaceChildren(message);
        this.position();
      }
      this.drawRows(true); return;
    }
    if (d.type === 'translation' && this.source?.id === d.trackId && Array.isArray(d.aligned)) {
      this.aligned = d.aligned;
      this.platformPending = false;
      this.sourceLabel = String(d.label);
      if (Number.isFinite(d.retryAt) && d.retryAt > Date.now()) {
        this.platformNotice = 'YouTube 译文请求受限（429），已切换到常规翻译。平台重试时间 ' + new Date(d.retryAt).toLocaleTimeString();
      }
      this.rebuild();
    }
    if (d.type !== 'blocks' || !Array.isArray(d.blocks) || !d.blocks.length || !isLanguageTag(d.lang) || typeof d.revision !== 'string' ||
        typeof d.trackId !== 'string' || !['manual','asr'].includes(d.kind)) return;
    this.clearTrack();
    this.revision = d.revision;
    this.platformPending = this.mode === 'regular' && this.bilingual && this.target.toLowerCase() !== d.lang;
    this.localPending = true;
    const signal = this.controller!.signal;
    const source = this.source = {id:d.trackId, lang:d.lang, kind:d.kind, title:d.title || document.title.replace(/ - YouTube$/, '')};
    const blocks = d.blocks as SourceFragment[];
    this.views = buildSubtitleViews(blocks, source.kind, source.lang);
    this.rebuild();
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
    this.status.textContent = this.platformNotice;
    this.unit = -1;
    this.drawRows(true);
    this.tick(true);
  }
  private item(index: number): Item | undefined {
    const row = this.study?.rows[index], t = this.source;
    if (!row || !t || this.id !== watchId()) return;
    const record = this.translations.get(index);
    const label = (source: string) => source === 'youtube' ? this.sourceLabel : source === 'ai' ? 'AI 翻译' :
      source === 'browser-native' ? '浏览器内置翻译' : 'Google 常规翻译';
    const lines = record ? [...new Set(record.lineSources.map(label))].join(' + ') : undefined;
    const translationSource = record?.fullSource && this.mode === 'regular' ?
      '逐块字幕 + 整句译文（降级） · ' + lines + ' / ' + label(record.fullSource) : lines ?? (row.translation ? this.sourceLabel : undefined);
    return { title:t.title, text:row.text, videoId:this.id, trackId:t.id, trackKind:t.kind, trackLang:t.lang, uniqueLegacyCue:row.uniqueLegacyCue,
      lang:t.lang, languageEvidence:'track', url:videoContextUrl(this.id,row.start), startMs:row.start, endMs:row.start + row.dur,
      from:row.from, to:row.to, translation:row.translation, translationSource, targetLang:this.target };
  }
  private async fetchRows(ids: number[], variant: SubtitleVariant): Promise<string> {
    const study = this.study!, ref = this.item(ids[0]!)!;
    const items = ids.map(id => {
      const {text,from,to} = study.rows[id]!;
      const parts = study.partsByCue[id]!.map((part,n) => {
        const platformText = study.platform[id]![n];
        return platformText ? {...part,platformText} : part;
      });
      return {id,text,from,to,parts};
    });
    const reply = await command('lookup',{...ref,purpose:'subtitle', translationMode:this.mode, variant, items, revision:this.revision});
    if (this.study !== study) return '字幕已经更新，请重新选择';
    const data = reply.data;
    for (const record of data?.translations ?? []) {
      // A completed full-sentence request also owns its aligned lines.
      if (record.full || !this.translations.get(record.id)?.full) this.translations.set(record.id,record);
      this.failures.delete(record.id);
    }
    const missing = ids.filter(id => !data?.translations?.some(r => r.id === id));
    let message = '';
    for (const id of missing) {
      const failure = data?.failures?.[id] ?? data?.failure ?? (data?.error ? {ok:false as const,error:data.error,retryAt:data.retryAt} : undefined);
      const issue = subtitleIssue(failure);
      message = reply.message || subtitleIssueLabel(issue);
      this.failures.set(id,message);
      if (issue === 'cooldown') {
        this.translationError = subtitleIssueLabel(issue);
        clearTimeout(this.retryTimer);
        this.retryTimer = window.setTimeout(() => {
          this.retryTimer = 0;
          this.translationError = '';
          this.failures.clear();
          this.fillNearby();
        }, Math.min(2147483647, Math.max(1000, (failure?.retryAt ?? Date.now()+60_000)-Date.now())));
      } else if (issue === 'setup') this.translationError = message;
    }
    this.refreshTranslations();
    return message;
  }
  async translateSentence(item: Item): Promise<Reply> {
    const study = this.study;
    if (this.retryTimer) return {status:'error',message:this.translationError};
    if (!study || item.videoId !== this.id || item.trackId !== this.source?.id || this.localPending) {
      return {status:'error',message:'字幕正在更新，请重新选择'};
    }
    const first = study.rows.findIndex(row => row.from === item.from);
    const last = study.rows.findIndex(row => row.to === item.to);
    if (first < 0 || last < first) return {status:'error',message:'无法定位这段字幕，请重新选择'};
    for (let start = first; start <= last; start += 8) {
      const ids = study.rows.slice(start, Math.min(start+8,last+1)).map((_,i) => start+i);
      const message = await this.fetchRows(ids,'B');
      if (message) return {status:'error',message};
    }
    this.failures.clear();
    this.translationError = '';
    this.fillNearby();
    const rows = study.rows.slice(first,last+1);
    const source = [...new Set(rows.map((_,i) => this.item(first+i)?.translationSource))].filter(Boolean).join(' + ');
    return {status:'ok',data:{translation:joinSubtitleLines(rows.map(row => row.translation), this.target),source}};
  }
  private fillNearby() {
    if (!this.active || !this.bilingual || this.platformPending || this.localPending || !this.study || this.unit < 0 ||
        this.translationError || this.translationJob || document.hidden || this.source?.lang === this.target.toLowerCase()) return;
    const study = this.study;
    const missing = (unit: DisplayUnit) => unit.parts.filter(({cue,part}) => !study.rows[cue]?.segmentationFallback &&
      !this.failures.has(cue) && !study.line(cue,part)).map(ref => ref.cue);
    const current = missing(study.units[this.unit]!);
    const nearby = current.length ? current : study.units.slice(this.unit+1,this.unit+3).flatMap(missing);
    const ids = [...new Set(nearby)].slice(0,8);
    if (!ids.length) return;
    const request = this.translationJob = this.request;
    void this.fetchRows(ids,'A').finally(() => {
      if (this.translationJob !== request) return;
      this.translationJob = '';
      this.fillNearby();
    });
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
    const error = this.translationError || unit.parts.map(({cue}) => this.failures.get(cue)).find(Boolean);
    if (!text && !error) { line?.remove(); return; }
    if (!line) {
      line = el('div','subline');
      line.onclick = () => line!.classList.toggle('expanded');
      this.caption.append(line);
    }
    line.textContent = text || error || '';
  }
  private paintRowTranslation(slot: HTMLElement, i: number, item: Item) {
    const row = this.study?.rows[i];
    if (!row || !this.bilingual || this.target.toLowerCase() === this.source?.lang) return;
    if (item.translation) { slot.textContent = item.translation; return; }
    if (row.segmentationFallback) { slot.textContent = this.localPending ? '正在整理句界…' : '句界未确认，保留原文'; return; }
    if (this.platformPending) { slot.textContent = '正在读取译文…'; return; }
    if (!slot.querySelector('button')) {
      const translate = action('translate','获取这句的译文', () => this.card.inspect(item,true));
      translate.append(el('span','','获取译文'));
      slot.replaceChildren(translate);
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
      if (!this.transcriptFold.inert) { this.drawRows(); if (this.follow) this.center(); }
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
        if (item) this.card.inspect({...item, word:piece.text},false,base!==undefined?this.stack:undefined);
      };
      host.append(b);
      offset = piece.end;
    }
    host.append(document.createTextNode(text.slice(offset)));
    this.marks.subtitle(host, text, this.source!.lang);
  }
  private drawRows(force = false) {
    if (this.transcriptFold.inert || !this.study) return;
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
        if (!this.selecting) row.append(action('more', '原句、翻译与收藏', () => {
          const latest = this.item(i);
          if (latest) this.card.inspect(latest,false,undefined,()=>{
            this.selecting=true;this.follow=false;
            this.first=i;this.last=-1;
            this.updateRange();this.drawRows(true);
          });
        }));
        this.rows.append(row);
      }
      if (start + 40 < rows.length) this.rows.append(pageButton(1));
      this.rows.scrollTop = top;
    }
    for (const node of this.rows.querySelectorAll<HTMLElement>('[data-row]')) {
      const i = Number(node.dataset.row), end = this.last < 0 ? this.first : this.last;
      if (i === this.index) node.setAttribute('aria-current', 'time');
      else node.removeAttribute('aria-current');
      node.classList.toggle('selected', this.selecting && i >= Math.min(this.first,end) && i <= Math.max(this.first,end));
    }
    this.syncLocate();
  }
  private syncLocate() {
    const row=this.rows.querySelector<HTMLElement>('[data-row="'+this.index+'"]');
    const bounds=this.rows.getBoundingClientRect(),active=row?.getBoundingClientRect();
    this.locate.hidden=this.follow || !!active && active.bottom>bounds.top+8 && active.top<bounds.bottom-8;
  }
  private center() {
    const list = this.rows, row = list.querySelector<HTMLElement>('[data-row="' + this.index + '"]');
    if (!row) return;
    const box = list.getBoundingClientRect(), current = row.getBoundingClientRect();
    if (current.top < box.top || current.bottom > box.bottom) list.scrollTop += current.top - box.top - (box.height - current.height) / 2;
  }
  private updateRange() {
    this.range.replaceChildren();
    this.range.hidden = !this.selecting;
    if (!this.selecting) return;
    this.range.append(el('span','', this.last < 0 ? '点选结束句' : '已选 ' + (Math.abs(this.last-this.first)+1) + ' 句'),
      action('close','退出选段',()=>{this.selecting=false;this.first=this.last=-1;this.updateRange();this.drawRows(true);}));
    if (this.first < 0) return;
    const end = this.last < 0 ? this.first : this.last;
    const a = Math.min(this.first,end), b = Math.max(this.first,end);
    const start = this.item(a), last = this.item(b);
    if (!start || !last) return;
    const rows = this.study!.rows.slice(a,b+1);
    const item: Item = {...start, cueCount:rows.length, uniqueLegacyCue:a === b && start.uniqueLegacyCue, text:rows.map(r => r.text).join(/^(zh|ja)/.test(start.trackLang!) ? '' : ' '),
      endMs:last.endMs, to:last.to, translation:rows.every(r => r.translation) ? rows.map(r => r.translation).join(' ') : undefined};
    this.range.append(action('chat','就所选字幕提问', () => this.card.ask(item)), action('book','查看或收藏所选字幕', () => this.card.inspect(item)));
  }
}
