import { applyAppearance } from './appearance';
import { iconButton, uiIcon } from './uiControls';
import { t as tr, localize, onDisplayLanguageChange , message, setText, setLocalizedAttribute, type UiText } from './i18n';
import { brandTokens, brandControls } from './brand';
import type { Cue } from './protocol';
import type { Settings } from './settings';
import { SUBTITLE_FALLBACK_NOTICE, type SubtitleRowRef } from './messages';
import { cueWords, fmtClock } from './cues';
import { matchSentenceBookmarks, type SavedSentence, type SentenceRange, type VideoRef } from './vocab';
import { normalizeExpressionInLanguage } from './languages';
import { shadowSelection } from './selection';
import { readingIcon, readingIconStyles, animateBookmark, type ReadingIcon } from './readingIcons';

import { subtitleIssueLabel, type SubtitleIssue } from './subtitleRecovery';

export interface WorkspaceState {
  videoId: string;
  generation: string;
  videoRef: VideoRef;
  cues: (Cue & SentenceRange)[];
  current: number;
  translations: Map<number, string>;
  statuses: Map<string, string>;
  sentences: SavedSentence[];
  sentenceVaultId?: string | null;
  savedCount: number;
  notice: string;
  chinese: boolean;
  fullTranslation?: boolean;
  translationBusy?: boolean;
  translationIssue?: SubtitleIssue;
  translationRetryable?: boolean;
  degradedFull?: boolean;
  translationSources?: Map<number,string>;
  /** 当前轨道语言（词次分词与查词边界用；缺省按英文兼容） */
  trackLang?: string;
}

/** Preserve view input identity when a fresh snapshot contains the same entries. */
export function stableWorkspaceMap<K, V>(old: Map<K, V> | undefined, next: Map<K, V>): Map<K, V> {
  return old && (old === next || (old.size === next.size && [...next].every(([key, value]) => old.has(key) && old.get(key) === value))) ? old : next;
}

const css = `
  ${brandTokens}:host { display:block;height:100%;min-height:0;color-scheme:light; font:var(--pd-text-body)/1.6 var(--pd-font-ui);color:var(--pd-ink); } ${brandControls}
  * { box-sizing:border-box; } [hidden] { display:none!important; }
  button,select { font:inherit; color:inherit; border:1px solid var(--pd-line); background:var(--pd-surface); border-radius:5px; padding:5px 9px; cursor:pointer; }
  button:hover { background:var(--pd-selected); } button:focus-visible,select:focus-visible,.w:focus-visible { outline:2px solid var(--pd-blue); outline-offset:2px; }
  .panel { height:100%; display:flex; flex-direction:column; overflow:hidden; }
  .head,.controls { display:flex; gap:4px; padding:6px 0; align-items:center; flex-wrap:wrap; border-bottom:1px solid var(--pd-line); }
  .head {gap:4px 16px;padding-block:8px 0}
  .head button {position:relative;min-height:36px;padding:4px 0 10px;border:0;border-radius:0;background:transparent;color:var(--pd-muted);font-size:var(--pd-text-nav);font-weight:500} .head button.active {color:var(--pd-blue)}
  .head button.active::after {content:'';position:absolute;inset-inline:0;bottom:0;height:2px;background:currentColor;border-radius:2px}
  .head .close { margin-left:auto; } .body { overflow:auto; min-height:0; flex:1; overscroll-behavior:contain; }
  .row { padding:12px; border-bottom:1px solid var(--pd-line); } .row.current { background:var(--pd-selected);  }
  .row.current .en {font-weight:600}
  .en { font:16px/1.65 var(--pd-font-reading);line-height:1.65;overflow-wrap:anywhere; } .zh { font-size:var(--pd-text-body);line-height:1.65;color:var(--pd-muted);margin-top:6px; }
  .meta { display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin-top:8px; color:var(--pd-muted); font-size:12px; }
  .meta button {font-size:var(--pd-text-meta);padding:2px 7px} .meta button[data-playback] {min-height:28px;padding:2px 4px;border:0;background:transparent;color:var(--pd-muted);font-variant-numeric:tabular-nums} .meta button[data-playback]:hover {background:var(--pd-selected);color:var(--pd-blue)} .muted { color:var(--pd-muted); padding:12px; }
  .w { cursor:pointer; border-radius:3px; } .w:hover { background:var(--pd-selected); }

.panel-word {cursor:pointer}
.panel-word:hover {text-decoration:underline;text-underline-offset:3px}
.panel-word-active {color:white;background:var(--pd-blue)}
[data-gloss-lang]:focus-visible .panel-word-cursor {outline:2px solid var(--pd-blue)}
  .saved,.known { border-bottom:2px solid var(--pd-blue); }
  .word-heading {display:flex;align-items:baseline;gap:8px;min-width:0}
  button.word-action {min-width:0;max-width:100%;padding:2px 0;border:0;background:transparent;text-align:start;font:400 22px/1.35 var(--pd-font-reading);overflow-wrap:anywhere}
  button.word-action:hover {background:transparent;color:var(--pd-blue)}
  button.word-action.saved {border:0;text-decoration:underline;text-decoration-color:var(--pd-blue);text-decoration-thickness:1px;text-underline-offset:4px}
  .word-count {flex:none;color:var(--pd-muted);font-size:12px}
  .row:has(.word-details) {position:relative}
  .word-heading {padding-inline-end:38px}
  .word-details summary {position:absolute;inset:12px 12px auto auto;cursor:pointer;list-style:none}
  .word-details summary::-webkit-details-marker {display:none}
  .word-details[open] summary svg {transform:rotate(180deg)}
  .word-details .meta {align-items:baseline;margin-top:4px}
  .word-details .occurrence {min-width:0;max-width:100%;padding:2px 4px;border:0;background:transparent;text-align:start;overflow-wrap:anywhere}
  .word-details .occurrence:hover {background:var(--pd-selected)}
  ${readingIconStyles}
  .controls[hidden],.translation-feedback[hidden] {display:none}
  .full-translation {margin-inline-start:auto;position:relative}
  .translation-feedback {display:flex;align-items:center;gap:4px;min-inline-size:0}
  .translation-feedback span {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .translation-feedback button {flex:none}
  .translation-feedback,.translation-source {font-size:12px;color:var(--pd-muted)}
  .save-error {color:var(--pd-danger);font-size:12px;flex-basis:100%}
  ::selection {background:var(--pd-selected);color:var(--pd-ink)}
`;

export function createYoutubeWorkspace(actions: {
  onViewportChange?: () => void;
  retrySubtitles?: () => void;
  fullTranslation: (enabled:boolean) => Promise<void>;
  retryTranslation: () => void;
  openAiSettings: () => void;
  bindWords: (host: HTMLElement) => () => void;
  words: (parent: HTMLDivElement, text: string) => void;
  control: (action: 'prev' | 'next' | 'replay') => void;
  seek: (row: SubtitleRowRef, play?: boolean) => void;
  lookup: (word: string, row: SubtitleRowRef, anchor: HTMLElement) => void;
  save: (row: SubtitleRowRef, vaultId: string | null, removeId: string | null) => Promise<{ok:boolean}>;
  ask: (row: SubtitleRowRef) => void;
}, mount: HTMLElement) {
  const host = document.createElement('aside'); host.id = 'blc-learning-panel';
  applyAppearance(host);
  const root = host.attachShadow({ mode: 'open' });
  const unlocalize = onDisplayLanguageChange(()=>localize(root));
  root.innerHTML = `<style>${css}</style><section class="panel" data-i18n-aria-label="视频学习侧栏" aria-label="${tr("视频学习侧栏")}"><div class="head"></div><div class="controls"></div><div class="body"></div></section>`;
  localize(root);
  const head = root.querySelector<HTMLDivElement>('.head')!;
  const controls = root.querySelector<HTMLDivElement>('.controls')!;
  const body = root.querySelector<HTMLDivElement>('.body')!;
  let state: WorkspaceState;
  let bookmarks: ReturnType<typeof matchSentenceBookmarks> = [];
  let follow = true;
  let selectionHeld = false;
  let expectedScrollTop: number | null = null;
  let userScrollUntil = 0;
  let scrollbarDragging = false;
  const scrollPositions = new Map<string, number>();
  let tab = 'subs', renderedTab = '', lastCues: Cue[] | null = null;
  const savedSlot = document.createElement('slot');
  let lastStatuses: Map<string, string> | null = null;
  let lastTranslations: Map<number, string> | undefined;
  let lastChinese: boolean | undefined;
  let lastDegraded = false;
  let lastSavedSentences: SavedSentence[] | undefined;
  let lastCurrent = -1;
  let lastIdentity = '';
  const rowRefs = new WeakMap<Element, SubtitleRowRef>();
  const visibleRows = new Set<number>();
  const viewportObserver = actions.onViewportChange ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.target.parentElement !== body) continue;
      const index = Number((entry.target as HTMLElement).dataset.cue);
      if (entry.isIntersecting) visibleRows.add(index);
      else visibleRows.delete(index);
    }
    actions.onViewportChange?.();
  }, {root:body}) : null;
  const saveButtons = new Map<number, HTMLButtonElement>();
  const pendingSaves = new Set<string>();
  // A real mutation reply can precede a competing library poll. Retain its
  // confirmed state until the library snapshot catches up.
  const confirmedSaves = new Map<string, boolean>();
  const button = (parent: HTMLElement, label: string | UiText, action: () => void) => {
    const b = document.createElement('button'); b.type = 'button'; setText(b,label); b.addEventListener('click', action); parent.append(b); return b;
  };
  const icon = (parent: HTMLElement, name: ReadingIcon, label: UiText, action: () => void) => {
    const b = button(parent, '', action); b.className = 'reading-icon'; b.innerHTML = readingIcon(name);
    setLocalizedAttribute(b, 'title', label); setLocalizedAttribute(b, 'aria-label', label); return b;
  };
  const setScroll = (top: number) => {
    if (Math.abs(body.scrollTop - top) < 1) return;
    body.scrollTop = top; expectedScrollTop = body.scrollTop;
  };
  const identity = () => state.generation;
  const rowRef = (index: number): SubtitleRowRef => ({
    index, text: state.cues[index]!.text, videoId: state.videoId, trackId: state.videoRef.trackId, generation: state.generation,
  });
  const cueId = (index:number) => bookmarks[index]!.id;
  const storedSaved = (index:number) => !!bookmarks[index]!.saved;
  const isSaved = (index:number) => confirmedSaves.get(cueId(index)) ?? storedSaved(index);
  function updateSaveButton(index:number, b:HTMLButtonElement) {
    const saved=isSaved(index), busy=pendingSaves.has(cueId(index));
    b.disabled=busy||state.sentenceVaultId===undefined;
    if (b.getAttribute('aria-pressed') === String(saved) && b.getAttribute('aria-busy') === String(busy)) return;
    b.classList.toggle('is-saved',saved); b.setAttribute('aria-busy',String(busy)); b.setAttribute('aria-pressed',String(saved));
    const label=message(busy?'保存中…':saved?'取消收藏':'收藏整句');
    setLocalizedAttribute(b,'title',label);setLocalizedAttribute(b,'aria-label',label);
  }
  async function toggleSave(ref: SubtitleRowRef, b:HTMLButtonElement, error:HTMLElement) {
    if (ref.generation !== identity()) return;
    const { sentenceVaultId } = state;
    if (sentenceVaultId === undefined) return;
    const index = ref.index;
    const key=cueId(index); if(pendingSaves.has(key))return;
    const wasSaved=isSaved(index), savedIdentity=identity();
    pendingSaves.add(key); error.hidden=true; updateSaveButton(index,b);
    const removeId = wasSaved ? bookmarks[index]!.saved?.id ?? key : null;
    let result:{ok:boolean};try {result=await actions.save(ref,sentenceVaultId,removeId);}catch {result={ok:false};}
    pendingSaves.delete(key);
    if(identity()!==savedIdentity||!b.isConnected)return;
    if(state.sentenceVaultId!==sentenceVaultId){updateSaveButton(index,b);return;}
    if(result.ok) {
      // Awaited persistence is authoritative even before the next library poll.
      if(storedSaved(index)!==!wasSaved)confirmedSaves.set(key,!wasSaved);else confirmedSaves.delete(key);
      b.classList.toggle('is-saved',!wasSaved);b.setAttribute('aria-pressed',String(!wasSaved));
      const label=message(wasSaved?'收藏整句':'取消收藏');setLocalizedAttribute(b,'title',label);setLocalizedAttribute(b,'aria-label',label);
      if(!wasSaved)animateBookmark(b);
    }else {updateSaveButton(index,b);setText(error,message('保存失败，请重试'));error.hidden=false;}
    b.disabled=false;b.setAttribute('aria-busy','false');
  }
  const savedCount = document.createElement('span'); savedCount.className = 'word-count';
  for (const [id, label] of [['subs', message('字幕')], ['words', message('词语')], ['saved', message('已保存〔视频〕')]] as const) {
    const b = button(head, label!, () => { scrollPositions.set(tab, body.scrollTop); tab = id!; render(); }); b.dataset.tab = id;
    if (id === 'saved') { const caption=document.createElement('span');setText(caption,label);b.removeAttribute('data-i18n');b.replaceChildren(caption,' ',savedCount); }
  }

  icon(controls, 'previous', message('上一句'), () => actions.control('prev'));
  icon(controls, 'replay', message('重播'), () => actions.control('replay'));
  icon(controls, 'next', message('下一句'), () => actions.control('next'));
  controls.querySelectorAll('button').forEach(b => b.dataset.playback = '');
  const back = icon(controls, 'locate', message('回到当前句'), () => {
    if(shadowSelection(root))getSelection()?.removeAllRanges();
    host.dispatchEvent(new CustomEvent('pd-subtitle-selection-clear'));
    selectionHeld=false; follow=true; userScrollUntil=0; highlight(true);
  });
  back.hidden = true;
  const toggle = iconButton('paragraph', message('显示完整译文'));
  toggle.classList.add('full-translation');
  controls.append(toggle);
  let switching = false;
  toggle.addEventListener('click', async () => {
    if (switching || !state?.cues.length) return;
    switching = true;
    try { await actions.fullTranslation(!state.fullTranslation); }
    finally { switching = false; }
  });
  const feedback = document.createElement('div');
  feedback.className = 'translation-feedback';
  feedback.setAttribute('role','status');
  const failureLabel = document.createElement('span');
  feedback.append(failureLabel);
  const retryLines = icon(feedback,'reset',message('重试'),()=>actions.retryTranslation());
  const aiSettings = button(feedback,message('AI 设置'),()=>actions.openAiSettings());
  controls.insertBefore(feedback,toggle);
  const recovery = document.createElement('div');
  recovery.hidden = true;
  const explanation = document.createElement('span');
  setText(explanation,message(SUBTITLE_FALLBACK_NOTICE));
  recovery.append(explanation,' ');
  icon(recovery,'reset',message('重试字幕'),()=>actions.retrySubtitles?.());
  body.before(recovery);
  body.addEventListener('scroll', () => {
    if(expectedScrollTop!==null&&Math.abs(body.scrollTop-expectedScrollTop)<1){expectedScrollTop=null;return;}
    expectedScrollTop=null;if(tab==='subs'&&(scrollbarDragging||performance.now()<userScrollUntil)){follow=false;back.hidden=false;}
  }, {passive:true});
  const scrollInput=()=>{userScrollUntil=performance.now()+400;};
  for(const event of ['wheel','touchmove'])body.addEventListener(event,scrollInput,{passive:true});
  body.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key))scrollInput();});
  body.addEventListener('pointerdown',e=>{
    const box=body.getBoundingClientRect();
    if(e.target===body&&(e.clientX>=box.left+body.clientLeft+body.clientWidth||e.clientX<box.left+body.clientLeft)){scrollbarDragging=true;scrollInput();}
  });
  const endScrollbar=()=>{if(scrollbarDragging)scrollInput();scrollbarDragging=false;};
  document.addEventListener('pointerup',endScrollbar);
  document.addEventListener('pointercancel',endScrollbar);
  const selectionChanged = () => {
    const inOriginal=(node:Node)=>(node instanceof Element?node:node.parentElement)?.closest('.en');
    const selected=shadowSelection(root), held=!!selected&&!!(inOriginal(selected.range.startContainer)||inOriginal(selected.range.endContainer));
    if(selectionHeld===held)return;selectionHeld=held;
    if(!held&&follow&&state)highlight(true);
  };
  document.addEventListener('selectionchange',selectionChanged);
  const unbindWords=actions.bindWords(host);

  mount.append(host);
  function line(index: number) {
    const cue = state.cues[index]!;
    const row = document.createElement('div'); row.className = 'row'; row.dataset.cue = String(index);
    rowRefs.set(row, rowRef(index));
    const en = document.createElement('div'); en.className = 'en'; actions.words(en, cue.text); row.append(en);
    const zh = document.createElement('div'); zh.className = 'zh'; row.append(zh);
    return row;
  }
  function meta(row: HTMLElement) { const el = document.createElement('div'); el.className = 'meta'; row.append(el); return el; }
  function empty(text: string | UiText) { const el = document.createElement('p'); el.className = 'muted'; setText(el,text); body.append(el); }
  function render() {
    if (!state) return;
    head.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    controls.hidden = tab !== 'subs';
    toggle.disabled = !state.cues.length;
    const toggleLabel = message(state.fullTranslation ? '显示逐行译文' : '显示完整译文');
    setLocalizedAttribute(toggle,'aria-label',toggleLabel);
    setLocalizedAttribute(toggle,'title',toggleLabel);
    toggle.setAttribute('aria-pressed', String(!!state.fullTranslation));
    toggle.setAttribute('aria-busy', String(!!state.translationBusy));
    feedback.hidden = !state.chinese || (!state.translationIssue && !state.translationBusy);
    retryLines.hidden = !state.translationRetryable;
    aiSettings.hidden = state.translationIssue !== 'setup';
    const feedbackText = state.translationIssue
      ? message(state.fullTranslation && state.translationIssue === 'retry' ? '部分完整译文暂不可用' : subtitleIssueLabel(state.translationIssue))
      : message('正在翻译…');
    setText(failureLabel,feedbackText);

    const count=String(state.savedCount ?? 0);
    if(savedCount.textContent!==count)savedCount.textContent=count;
    const contentChanged=lastIdentity!==identity()||!lastCues||(lastCues!==state.cues&&(lastCues.length!==state.cues.length||lastCues.some((cue,i)=>{const next=state.cues[i]!;return cue.start!==next.start||cue.dur!==next.dur||cue.text!==next.text;})));
    const rebuild = renderedTab !== tab || (tab !== 'saved' && contentChanged);
    let restoreTop: number | undefined;
    if (rebuild) {
      restoreTop = renderedTab === tab ? body.scrollTop : scrollPositions.get(tab) ?? 0;
      viewportObserver?.disconnect(); visibleRows.clear();
      body.replaceChildren();
      saveButtons.clear();
      if(contentChanged){selectionHeld=false;host.dispatchEvent(new CustomEvent('pd-subtitle-selection-clear'));}
      if (tab === 'subs') {
        if (!state.cues.length) empty(message(state.notice || '正在读取字幕…'));
        state.cues.forEach((cue, i) => {
          const row = line(i), tools = meta(row), ref = rowRefs.get(row)!;
          button(tools, fmtClock(cue.start), () => actions.seek(ref)).dataset.playback = '';
          const error=document.createElement('span');error.className='save-error';error.hidden=true;error.setAttribute('role','status');
          const save=icon(tools,'bookmark',message('收藏整句'),()=>void toggleSave(ref,save,error));saveButtons.set(i,save);
          save.addEventListener('pointerdown',e=>{if(shadowSelection(root))e.preventDefault();});
          icon(tools, 'ask', message('问 AI'), () => actions.ask(ref));tools.append(error); body.append(row);
          viewportObserver?.observe(row);
        });
      } else if (tab === 'words') {
        if (!state.cues.length) empty(message(state.notice || '字幕尚未就绪'));
        for (const item of cueWords(state.cues, state.trackLang || undefined)) {
          const row = document.createElement('div'); row.className = 'row';
          const heading = document.createElement('div'); heading.className = 'word-heading'; row.append(heading);
          const first = rowRef(item.positions[0]!);
          const word = button(heading, item.word, () => actions.lookup(item.word, first, word));
          word.className = 'word-action'; word.dataset.word = item.word;
          setLocalizedAttribute(word, 'aria-label', message('{word} · {count} 次',{word:item.word,count:item.count}));
          const count = document.createElement('span'); count.className = 'word-count'; count.setAttribute('aria-hidden','true'); setText(count, message('{count} 次',{count:item.count})); heading.append(count);
          const details = document.createElement('details'), summary = document.createElement('summary'); details.className = 'word-details'; summary.className='ui-icon-button';summary.innerHTML=uiIcon('expand');
          setLocalizedAttribute(summary,'title',message('字幕位置'));setLocalizedAttribute(summary,'aria-label',message('字幕位置'));details.append(summary);
          for (const i of item.positions) {
            const cue = state.cues[i]!, place = meta(details), ref = rowRef(i);
            button(place, fmtClock(cue.start), () => actions.seek(ref)).dataset.playback = '';
            const lookup = button(place, cue.text, () => actions.lookup(item.word, ref, lookup)); lookup.className = 'occurrence'; lookup.dataset.word = item.word;
          }
          row.append(details); body.append(row);
        }
      } else {
        body.append(savedSlot);
      }
      renderedTab = tab; lastCues = state.cues;
      lastIdentity=identity();
    }
    if (rebuild || lastStatuses !== state.statuses) {
      const lang = (state.trackLang || 'en').split('-')[0]!;
      body.querySelectorAll<HTMLElement>('.w,[data-word]').forEach(el => {
        const word = el.dataset.word ?? el.textContent ?? '';
        const key = normalizeExpressionInLanguage(word, lang), status = state.statuses.get(key);
        if (!rebuild && lastStatuses?.get(key) === status) return;
        el.classList.remove('saved', 'learning', 'known');
        if (status) el.classList.add(status);
      });
      lastStatuses = state.statuses;
    }
    recovery.hidden = tab === 'saved' || state.notice !== SUBTITLE_FALLBACK_NOTICE;
    const readingTop=restoreTop??body.scrollTop;
    if(!state.cues.length&&(tab==='subs'||tab==='words')){
      const notice=body.querySelector<HTMLElement>(':scope > .muted');
      if(notice)setText(notice,message(state.notice||(tab==='subs'?'正在读取字幕…':'字幕尚未就绪')));
    }
    const translationsChanged = rebuild || lastTranslations !== state.translations || lastChinese !== state.chinese;
    if (tab === 'subs' && translationsChanged) body.querySelectorAll<HTMLElement>('[data-cue]').forEach(row => {
      const zh = row.querySelector<HTMLElement>('.zh')!; const value = state.translations.get(Number(row.dataset.cue)) ?? '';
      if (zh.textContent !== value) zh.textContent = value; zh.hidden = !state.chinese || !value;
    });
    if (tab === 'subs' && (rebuild || state.degradedFull || lastDegraded)) {
      for (const row of body.querySelectorAll<HTMLElement>('.row')) {
        const source = state.degradedFull && state.chinese && state.translationSources?.get(Number(row.dataset.cue));
        let label = row.querySelector<HTMLElement>('.translation-source');
        if (!source) { label?.remove(); continue; }
        if (!label) { label = document.createElement('small'); label.className = 'translation-source'; row.querySelector('.zh')!.after(label); }
        if (label.textContent !== source) label.textContent = source;
      }
    }
    lastDegraded = !!state.degradedFull;
    if (tab === 'subs') {
      if (rebuild || lastSavedSentences !== state.sentences) saveButtons.forEach((b,i)=>{const key=cueId(i);if(confirmedSaves.get(key)===storedSaved(i))confirmedSaves.delete(key);updateSaveButton(i,b);});
      lastSavedSentences = state.sentences;
      lastTranslations = state.translations; lastChinese = state.chinese;
      if (translationsChanged && !rebuild) setScroll(readingTop);
    }
    highlight(rebuild);
    // Restore after translations and bold current-row styling establish final geometry.
    if (rebuild && (tab !== 'subs' || !follow || selectionHeld)) setScroll(restoreTop!);
    if (rebuild) actions.onViewportChange?.();
  }
  function highlight(force = false) {
    if (back.hidden !== follow) back.hidden = follow;
    if (tab !== 'subs' || (!force && lastCurrent === state.current)) return;
    body.querySelector('.current')?.classList.remove('current');
    const row = body.querySelector<HTMLElement>(`[data-cue="${state.current}"]`); row?.classList.add('current');
    if (row && follow && !selectionHeld && !scrollbarDragging && performance.now() >= userScrollUntil) setScroll(body.scrollTop + row.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 3);
    lastCurrent = state.current;
  }
  return {
    host,
    readingViewport: () => ({tab, generation:state?.generation, visible: [...visibleRows].sort((a,b)=>a-b)}),
    rowRef: (element: Element) => rowRefs.get(element),
    snapshot: () => ({ tab, follow, top:body.scrollTop }),
    restore(value: {tab?:string;follow?:boolean;top?:number}) { if(value.tab && ['subs','words','saved'].includes(value.tab))tab=value.tab;follow=value.follow!==false;render();setScroll(value.top??0); },
    update(next: WorkspaceState) {
      next = {...next, statuses:stableWorkspaceMap(state?.statuses, next.statuses), translations:stableWorkspaceMap(state?.translations, next.translations)};
      if (state && state.sentenceVaultId !== next.sentenceVaultId) { confirmedSaves.clear(); lastSavedSentences=undefined; }
      if (!state || next.generation !== state.generation || next.cues !== state.cues || next.sentences !== state.sentences) {
        bookmarks = matchSentenceBookmarks(next.videoRef, next.cues, next.sentences);
      }
      state = next;
      render();
    },
    clearSavedFeedback() {confirmedSaves.clear();lastSavedSentences=undefined;},
    destroy() {viewportObserver?.disconnect();document.removeEventListener('selectionchange',selectionChanged);document.removeEventListener('pointerup',endScrollbar);document.removeEventListener('pointercancel',endScrollbar);unbindWords();unlocalize();host.remove();},
  };
}

export const subtitleFontSize = (size: Settings['subtitleSize']) => size === 'small' ? 23 : size === 'large' ? 34 : 28;
