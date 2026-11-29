import { SUBTITLE_READER_PORT, type SubtitleReaderDemand } from '@/shared/messages';
import { applyAppearance } from '@/shared/appearance';
import { isDictionaryAudioUrl } from '@/shared/dictionaryAudio';
import { t as tr, localize, onDisplayLanguageChange, initDisplayLanguage, getDisplayLocale , message, setText, setLocalizedAttribute, languageLabel, type UiText } from '@/shared/i18n';
import '@/shared/theme.css';
import { mountSettings, openVaultPage } from '@/shared/settingsView';
import { createYoutubeWorkspace, stableWorkspaceMap, type WorkspaceState } from '@/shared/youtubeWorkspace';
import { isPanelView, panelStateKey, panelTransportFailure, type SelectionSnapshot, type PanelFrameState } from '@/shared/panel';
import { createTranslationPopup } from '@/shared/translationPopup';
import { createLookupPopup } from '@/shared/lookupPopup';
import { shadowSelection, classifyRangeIn } from '@/shared/selection';
import { buildMarkBuckets } from '@/shared/marker';
import { effectiveEntryLanguage, isRtlLanguage, langDisplayName } from '@/shared/languages';
import { appendSubtitleText } from '@/shared/subtitleText';
import { materialFromCandidate, type SelectionCandidate } from '@/shared/chat';
import { CHAT_ADD_ICON } from '@/shared/brand';
// 侧栏三个视图：生词本（词条 / 上下文 / 词形关联管理）、字幕（当前标签页
// 视频的原文列表 + 译文 + 播放控制）、复习（原句回忆，无 AI 调用）。
// 数据全部来自 background 的 IndexedDB；vocab-changed 广播后刷新。
// 字幕控制消息经 tabs.sendMessage 直达当前标签页，携带 videoId 防串页。

import { actionMenu, choiceMenu, iconButton, labelIcon, learningStatus, uiIcon } from '@/shared/uiControls';
import type { EntryView, SubViewState, ChatSourceInfo, SubtitleRowAction, SubtitleRowOperation, SubtitleRowRef } from '@/shared/messages';
import { videoContextUrl, reviewExpressionParts, generalMeaning, VOCAB_STATUS_LABEL, visibleVocabStatus, type LearningResult, type SavedSentence, type VideoRef, type VocabStatus } from '@/shared/vocab';
import { buildReviewQueue, refreshQueue, scopeEntries, type LearningScope, type ReviewItem } from '@/shared/review';
import { createArticleLearning, articleSource, collectionTab, type ArticleLearningSnapshot, type LearningCategory } from './articleLearning';
import { appendKnowledgeBody, knowledgeRow } from './knowledgeView';
import type { KnowledgeRecord } from '@/shared/knowledge';
import { vaultRecordJson } from '@/shared/vault';
import type { SourceDescriptor } from '@/shared/chat';
import { fmtClock } from '@/shared/cues';
import {
  attachSelectionCandidate,
  chatViewEnter,
  chatViewLeave,
  initChatView,
  subtitleAskAi,
  saveDraft,
  snapshotChat,restoreChat,setChatActive,type ChatViewSnapshot,
} from './chatView';

function send<T>(msg: unknown): Promise<T> {
  return new Promise((resolve) => {
    const failed = (error: unknown) => {
      console.warn('[pd] panel transport failed', { type: (msg as {type?:string}).type, reason: panelTransportFailure(error) });
      resolve(undefined as T);
    };
    try {
      const pending = browser.runtime.sendMessage(msg, (r: unknown) => {
        const error = browser.runtime.lastError;
        if (error) failed(error.message); else resolve(r as T);
      }) as unknown as Promise<unknown> | undefined;
      void pending?.catch(failed);
    } catch (error) { failed(error); }
  });
}

function tabSend<T>(tabId: number, msg: unknown): Promise<T | null> {
  return new Promise((resolve) => {
    browser.tabs.sendMessage(tabId, msg, (r: unknown) => {
      void browser.runtime.lastError;
      resolve((r as T) ?? null);
    });
  });
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string | UiText,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) setText(n,text);
  return n;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}



// ---- 视图切换 -------------------------------------------------------------------

let currentView = '';
let previousView = 'list';
let panelWindow = -1;
let floating = false;
let panelTabId=-1;
let activePanel=true;
let inVideoFullscreen=false;
let ready = false;
let panelDocumentId = '';
let workspaceInitialized = false;
let workspaceFailureStage = '';
const workspaceVersion = browser.runtime.getManifest().version;
function workspaceFailed(stage: string, error: unknown) {
  workspaceFailureStage = stage; ready = false;
  console.warn('[pd] workspace initialization failed', { stage, documentId: panelDocumentId, version: workspaceVersion, reason: error instanceof Error ? error.name : 'unknown-error' });
  feedback(message('工作区暂不可用，请使用浮动外壳的重试入口'));
}
browser.runtime.onMessage.addListener((m: unknown, _sender, reply) => {
  if ((m as {type?:string}).type !== 'pd-workspace-status') return;
  const phase: PanelFrameState['phase'] = !document.getElementById('views') ? 'document-empty'
    : workspaceFailureStage ? 'failed' : !workspaceInitialized ? 'loading' : ready ? 'ready' : 'standby';
  reply({ ok: phase === 'ready' || phase === 'standby', phase, documentId: panelDocumentId, version: workspaceVersion, reason: workspaceFailureStage || undefined } satisfies PanelFrameState);
});
let savedScroll: Record<string,number> = {};
interface ReturnedVideo {state:SubViewState;tabId:number;workspace:ReturnType<typeof videoWorkspace.snapshot>}
const returnedVideoSnapshot=(video:ReturnedVideo|null)=>video?{...video,state:{...video.state,cues:[]}}:null;
let returnedVideo:ReturnedVideo|null=null;
let restoreReturnedVideo=false;
let libraryId:string|null=null;
interface ReviewSession extends LearningScope { fromDirectory?:boolean; vaultId?:string|null;category: LearningCategory; source?: SourceDescriptor; returnTo: 'list' | 'article' | 'video'; article?: ArticleLearningSnapshot; video?: ReturnedVideo }
interface PanelSnapshot {settingsAi?:boolean;vaultId?:string|null;view?:string;previousView?:string;search?:string;reviewQueue?:ReviewItem[];reviewIdx?:number;revealed?:boolean;definitionRevealed?:boolean;reviewSession?:ReviewSession;knowledgeQueue?:KnowledgeRecord[];article?:ArticleLearningSnapshot;returnedVideo?:ReturnedVideo|null;scroll?:Record<string,number>;video?:{tab?:string;follow?:boolean;top?:number};chat?:ChatViewSnapshot}
const settingsView=mountSettings(document.getElementById('settings-body')!, {
  active: () => currentView === 'settings' && activePanel,
  tab: async () => floating ? (panelTabId >= 0 ? panelTabId : undefined) : (await browser.tabs.query({active:true,windowId:panelWindow >= 0 ? panelWindow : undefined,currentWindow:panelWindow < 0 ? true : undefined}))[0]?.id,
});
const selectionPopup=createTranslationPopup(send);
let closePanelSelectionActions = () => {document.getElementById('panel-selection-actions')?.remove();};
type EntryFocus = {key:string;vaultId:string|null};
let entryFocus: EntryFocus | undefined;
function showVocabEntry(target: EntryFocus) {
  entryFocus = target;
  if (currentView === 'list') return refresh();
  switchView('list');
}
async function consumeEntryFocus() {
  if (!activePanel || currentView !== 'list') return;
  const key = `vocab-focus:${panelWindow}`;
  const target = (await browser.storage.session.get(key))[key] as EntryFocus | undefined;
  if (!target || !activePanel || currentView !== 'list') return;
  await browser.storage.session.remove(key);
  if (activePanel && currentView === 'list') await showVocabEntry(target);
}
const lookupPopup=createLookupPopup({send,viewEntry:async(key,vaultId)=>{await showVocabEntry({key,vaultId});}});
let hoveredWord:HTMLElement|null=null;
let wordTimer:ReturnType<typeof setTimeout>|undefined;
let closeTimer:ReturnType<typeof setTimeout>|undefined;
let lookupTarget='';
const currentMain=()=>document.getElementById('view-'+currentView);
const searchInput = document.querySelector<HTMLInputElement>('#search')!;
const clearSearchButton = document.querySelector<HTMLButtonElement>('#clear-search')!;
const libraryViews = ['list','sentences','knowledge'];
const librarySyncNotice = document.getElementById('library-sync-notice')!;
const librarySyncAction = librarySyncNotice.querySelector('button')!;
let librarySyncing = false;
async function syncLibraryOnActivity() {
  if (!ready || !activePanel || document.hidden || !libraryViews.includes(currentView) || librarySyncing) return;
  librarySyncing = true;
  librarySyncAction.disabled = true;
  try {
    const result = await send<{ok:boolean;error?:string}>({type:'vaultFlush'});
    librarySyncNotice.hidden = !!result?.ok || result?.error === 'not-connected';
    if (librarySyncNotice.hidden) return;
    const needsAccess = result?.error === 'no-permission';
    setText(librarySyncNotice.querySelector('span')!, message(needsAccess ? '需要授权'
      : result?.error === 'conflict' ? '存在同一记录的修改冲突，双方内容已保留'
      : result?.error === 'format' ? '学习文档格式有误，请检查文档后重试'
      : '文件读写失败，未完成的内容仍保留在本机，请重试'));
    setText(librarySyncAction, message(needsAccess ? '允许访问' : '重试'));
    librarySyncAction.onclick = needsAccess ? () => void openVaultPage('authorize') : () => void syncLibraryOnActivity();
  } finally {
    librarySyncing = false;
    librarySyncAction.disabled = false;
  }
}
let listGeneration = 0;
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
const feedback=(text:string|UiText, transient=false)=>{
  clearTimeout(feedbackTimer);
  const n=document.getElementById('panel-feedback')!;n.hidden=!text;setText(n,text);
  if(transient)feedbackTimer=setTimeout(()=>{n.hidden=true;setText(n,'');},4000);
};
async function persistPanel() {
  if(!ready || !activePanel || panelWindow<0)return;
  savedScroll[currentView]=currentMain()?.scrollTop??0;
  await browser.storage.session.set({[panelStateKey(panelWindow)]:{vaultId:libraryId,view:currentView,previousView,search:(document.getElementById('search') as HTMLInputElement).value,reviewQueue,reviewIdx,revealed,definitionRevealed,reviewSession,knowledgeQueue,article:articleLearning.snapshot(),returnedVideo:returnedVideoSnapshot(returnedVideo),scroll:savedScroll,video:videoWorkspace.snapshot(),chat:snapshotChat()}});
}


function switchView(view: string): void {
  if (view === currentView) {if(view==='knowledge')void refresh();return;}
  feedback('');
  lookupPopup.close();document.querySelector<HTMLElement>('#language-filter :popover-open')?.hidePopover();closePanelSelectionActions();
  const prev = currentView;
  subsPollGeneration++;
  if (prev === 'subs' && view !== 'review') {articleLearning.follow();returnedVideo=null;}
  if (prev === 'chat' && view !== 'chat') chatViewLeave();
  savedScroll[prev]=currentMain()?.scrollTop??0;
  if(view==='settings' && prev!=='settings')previousView=prev||'list';
  currentView = view;
  if(view !== 'subs') releaseReader();
  history.replaceState(null,'',`#${view}`);
  for (const btn of document.querySelectorAll<HTMLButtonElement>('#views button')) {
    const selected = btn.dataset.view === (view==='review'&&reviewSession.returnTo!=='list'?'subs':['list','sentences','knowledge','review'].includes(view)?'list':view);
    btn.classList.toggle('active', selected);
    if (selected) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
  }
  renderWorkspaceTitle();
  document.getElementById('open-settings')!.setAttribute('aria-pressed',String(view==='settings'));
  document.getElementById('view-sentences')!.hidden = view !== 'sentences';
  document.getElementById('view-list')!.hidden = view !== 'list';
  document.getElementById('view-knowledge')!.hidden = view !== 'knowledge';
  document.getElementById('review-library')!.hidden = view === 'knowledge';
  document.getElementById('view-subs')!.hidden = view !== 'subs';
  document.getElementById('view-review')!.hidden = view !== 'review';
  document.getElementById('view-chat')!.hidden = view !== 'chat';
  document.getElementById('view-settings')!.hidden = view !== 'settings';
  document.getElementById('library-tools')!.hidden = !['list','sentences','knowledge'].includes(view);
  for (const tab of document.querySelectorAll<HTMLButtonElement>('.library-tabs button:not(#review-library)')) {
    const selected = tab.dataset.view===view;
    tab.classList.toggle('active',selected);
    tab.setAttribute('aria-pressed',String(selected));
  }
  currentMain()?.scrollTo(0,savedScroll[view]??0);
  document.getElementById('language-filter')!.hidden = view === 'sentences';
  setLocalizedAttribute(searchInput, 'aria-label', message(view === 'sentences' ? '搜索句子' : view === 'knowledge' ? '搜索知识点标题或正文' : '搜索表达'));
  // 侧栏各视图共用同一连接；显式停止或窗口关闭才停止生成
  if (view === 'chat') chatViewEnter();
  if (libraryViews.includes(view)) {void refresh();void syncLibraryOnActivity();}
  if (view === 'sentences') (libraryReview as HTMLButtonElement).disabled=false;
  if (view === 'subs') { articleLearning.invalidate(); void pollSubs(); }
  if (view === 'review') {if(reviewQueue.length||knowledgeQueue.length){renderReview();void refreshReviewQueue();}else void startReview();}
  if (view === 'settings')void settingsView.refresh();
  void persistPanel();
}

const workspaceTitle = document.getElementById('workspace-title')!;
const workspaceBack = document.getElementById('workspace-back')! as HTMLButtonElement;
const reviewProgress = document.getElementById('review-progress')!;
function renderWorkspaceTitle() {
  reviewProgress.hidden=currentView!=='review' || reviewSession.category!=='vocab' || !reviewQueue.length || reviewIdx>=reviewQueue.length;
  workspaceTitle.removeAttribute('title');
  workspaceBack.hidden = currentView !== 'settings' && currentView !== 'review';
  workspaceTitle.classList.toggle('reading-title',currentView==='subs');
  if (currentView === 'review') {
    const scope = reviewSession.source?.title || reviewSession.source?.url;
    if(reviewSession.category==='vocab'){
      setText(workspaceTitle,reviewSession.language ? message('{language}复习',{language:languageLabel(reviewSession.language)}) : message('词语复习'));
      if(scope)setLocalizedAttribute(workspaceTitle,'title',scope);
    }else setText(workspaceTitle, message('{scope} · {category}', {
      scope: scope || message(reviewSession.returnTo==='list'?'生词本':'当前内容'),
      category: message(reviewSession.category==='knowledge'?'知识点':'生词'),
    }));
    labelIcon(workspaceBack,'back',message(reviewSession.fromDirectory?'返回语言目录':reviewSession.returnTo==='list'?'返回生词本':'返回当前内容'));
  } else {
    const label = currentView==='settings' ? '设置' : currentView==='subs' ? '当前内容' : currentView==='chat' ? '空白对话标题' : '生词本';
    setText(workspaceTitle,message(label));
    if (currentView==='settings') labelIcon(workspaceBack,'back',message('返回'));
  }
}
function renderArticleTitle(source: SourceDescriptor | null) {
  if (currentView !== 'subs' || !document.getElementById('video-workspace')!.hidden) return;
  if (!source) {setText(workspaceTitle,message('当前内容'));return;}
  const old = workspaceTitle.querySelector('a');
  if (old?.href===source.url && old.dataset.sourceTitle===source.title) return;
  const link = el('a','article-source',source.title || message('当前内容'));
  link.href=source.url;link.title=source.url;link.dataset.sourceTitle=source.title;
  link.target='_blank';link.rel='noopener';
  setText(workspaceTitle,'');
  workspaceTitle.append(link);
}
function renderVideoTitle(title: string) {
  if (title) {
    if (workspaceTitle.textContent!==title || workspaceTitle.firstElementChild) setText(workspaceTitle,title);
  } else if (workspaceTitle.getAttribute('data-i18n')!=='当前内容') setText(workspaceTitle,message('当前内容'));
}
workspaceBack.onclick = () => currentView==='review' ? exitReview() : switchView(previousView);

for (const [view,icon,label] of [['subs','article','当前内容'],['list','library','生词本'],['chat','chat','AI 问答']] as const) {
  labelIcon(document.querySelector<HTMLElement>(`#views [data-view="${view}"]`)!,icon,message(label));
}
labelIcon(document.getElementById('open-settings')!,'settings',message('设置'));
labelIcon(document.getElementById('panel-close')!,'close',message('关闭面板'));
document.querySelector('.search-icon')!.innerHTML = uiIcon('search');
labelIcon(clearSearchButton,'close',message('清除搜索'));
clearSearchButton.onclick = () => {searchInput.value='';searchInput.focus();void refresh();};
const libraryReview = document.getElementById('review-library')!;
libraryReview.innerHTML = uiIcon('review');
setLocalizedAttribute(libraryReview, 'title', message('原句复习'));
setLocalizedAttribute(libraryReview, 'aria-label', message('原句复习'));

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  btn.addEventListener('click', () => { if (btn.dataset.view === 'review') beginReview({category:'vocab', returnTo:'list', language: localStorage.getItem('blc-lang-filter') === 'all' ? undefined : localStorage.getItem('blc-lang-filter') ?? undefined}); else switchView(btn.dataset.view!); });
}

document.getElementById('open-settings')!.addEventListener('click', () => switchView('settings'));
document.getElementById('panel-mode')!.addEventListener('click',async()=>{
  if(floating&&inVideoFullscreen){feedback(message('退出视频全屏后可使用固定侧栏'));return;}
  // Native sidePanel.open must run before the first await in the click handler.
  const nativeOpen=floating?browser.sidePanel.open({windowId:panelWindow}).then(()=>true,()=>false):Promise.resolve(false);
  lookupPopup.close();
  await saveDraft(true);await persistPanel();
  const r=await send<{ok:boolean;error?:string}>({type:'panelSwitch',mode:floating?'fixed':'floating',nativeOpened:await nativeOpen});
  if(!r?.ok)feedback(message(r?.error??'切换失败，请重试'));
});
document.getElementById('panel-close')!.addEventListener('click',async()=>{lookupPopup.close();closePanelSelectionActions();await persistPanel();setChatActive(false);activePanel=false;ready=false;releaseReader();const r=await send<{ok:boolean}>({type:'panelClose'});if(!r?.ok){activePanel=true;ready=true;setChatActive(true);feedback(message('关闭失败，请重试'));}});
document.addEventListener('pointerdown',()=>void send({type:'panelOutsideClick',at:performance.timeOrigin+performance.now()}),true);
document.addEventListener('click',()=>setTimeout(()=>void persistPanel(),0));
// 滚动以帧率触发，尾沿节流到 ≥400ms 一次持久化；点击路径保持立即
let scrollPersistQueued=false,scrollPersistAt=0;
document.addEventListener('scroll',()=>{
  if(scrollPersistQueued)return;
  scrollPersistQueued=true;
  setTimeout(()=>{scrollPersistQueued=false;scrollPersistAt=Date.now();void persistPanel();},Math.max(0,scrollPersistAt+400-Date.now()));
},true);


async function refreshSentences(): Promise<void> {
  const generation = ++listGeneration;
  const r = await send<{ ok:boolean; sentences:SavedSentence[]; vaultId:string|null }>({ type:'listSentences' });
  if (currentView !== 'sentences' || generation !== listGeneration) return;
  const body = document.getElementById('sentences-list')!;
  if (!r?.ok) { body.replaceChildren(searchReadError());return; }
  body.replaceChildren();
  const query = searchInput.value.trim().toLocaleLowerCase();
  const sentences = matchingSentences(r.sentences,query);
  if (!sentences.length) {
    if (query) await showSearchAlternatives(body,'sentences',query,r.vaultId,generation);
    else body.append(el('p','search-status',message('暂无收藏')));
  }
  for (const saved of sentences) body.append(renderSavedSentence(saved,r.vaultId));
}

function renderSavedSentence(saved: SavedSentence, vaultId: string|null, inVideo = false): HTMLElement {
  const card = el('article', 'entry'); card.append(el('p', 'sentence', saved.text));
  if (saved.zh) card.append(el('p', 'definition', saved.zh));
  const meta = el('div', 'meta');
  const link = savedVideoLink(saved.video);
  if (!inVideo) {
    link.onclick=null;
    link.textContent=`${saved.title} · ${fmtClock(saved.video.startMs)}`;
  }
  meta.append(link); appendUnsave(meta,{type:'deleteSentence',id:saved.id,vaultId});
  card.append(meta); return card;
}

function appendUnsave(parent: HTMLElement, request: {type:'deleteSentence';id:string;vaultId:string|null} |
  {type:'deleteVocabContext';contextId:number;vaultId:string|null}) {
  const remove = iconButton('saved', message('取消收藏'));
  remove.classList.add('sentence-bookmark');
  const error=el('span','sentence-save-error');error.hidden=true;error.setAttribute('role','status');
  remove.onclick = async () => {
    remove.disabled=true;remove.setAttribute('aria-busy','true');error.hidden=true;
    const result = await send<{ok:boolean}>(request);
    if (!result?.ok) {
      setText(error,message('删除失败，重试'));error.hidden=false;
      remove.disabled=false;remove.setAttribute('aria-busy','false');
    }
  };
  parent.append(remove,error);
}

function savedVideoLink(video: Pick<VideoRef,'videoId'|'startMs'>): HTMLAnchorElement {
  const link=el('a','source',fmtClock(video.startMs));
  link.href=videoContextUrl(video.videoId,video.startMs); link.target='_blank'; link.rel='noopener';
  link.onclick=async event=>{
    const tabId=subsTabId;
    if(tabId===null||subsState?.videoId!==video.videoId||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    const result=await tabSend<{ok:boolean}>(tabId,{type:'blc-sub-control',videoId:video.videoId,action:'seek',timeMs:video.startMs});
    if(result?.ok)await browser.tabs.update(tabId,{active:true});
    else await browser.tabs.create({url:link.href});
  };
  return link;
}

// ---- 生词本 ----------------------------------------------------------------------

function renderContextMeta(c: EntryView['contexts'][number]): HTMLElement {
  const meta = el('div', 'meta');
  const src = el('a', 'source');
  src.href = c.url;
  src.target = '_blank';
  src.rel = 'noopener';
  if (c.sourceType === 'video' && c.video) {
    src.textContent = `${c.title || 'YouTube'} · ${fmtClock(c.video.startMs)}`;
    setLocalizedAttribute(src,'title',message('{title} · {language} ({kind})',{title:c.title,language:languageLabel(c.video.trackLang),kind:message(c.video.trackKind==='asr'?'自动':'人工')}));
  } else {
    setText(src, c.title || message('打开来源'));
    src.title = c.title || c.url;
  }
  meta.appendChild(src);
  const type = el(
    'span',
    'src-type',
    c.sourceType === 'video' ? message('视频字幕') : message('网页'),
  );
  meta.appendChild(type);
  meta.appendChild(el('time', 'time', fmtTime(c.createdAt)));
  if(c.sourceType!=='video') {
    const locate=iconButton('locate',message('定位原句')),status=el('span','hint locate-state');locate.classList.add('locate');status.setAttribute('role','status');
    let noticeTimer: ReturnType<typeof setTimeout> | undefined;
    locate.onclick=async()=>{
      clearTimeout(noticeTimer);
      setText(status,'');
      if (!await locateSavedText(c.url,c.sentence)) {
        setText(status,message('页面已变化，显示保存的原文'));
        noticeTimer=setTimeout(()=>setText(status,''),4000);
      }
    };
    meta.append(locate,status);
  }
  return meta;
}

async function locateSavedText(url:string,text:string):Promise<boolean> {
  const source=articleSource(url,'');if(!source)return false;
  for(const tab of await browser.tabs.query({currentWindow:true})) {
    if(typeof tab.id!=='number')continue;
    const info=await tabSend<ChatSourceInfo>(tab.id,{type:'blc-chat-source'});
    if(info?.source?.sourceKey!==source.sourceKey)continue;
    const result=await tabSend<{found:boolean}>(tab.id,{type:'blc-chat-locate',text});
    if(result?.found){await browser.tabs.update(tab.id,{active:true});return true;}
  }
  return false;
}

function meaningSource(result: LearningResult): UiText {
  const source = result.kind === 'dictionary' ? (result.entry.source === 'youdao' ? '有道' : '剑桥英汉')
    : result.kind === 'translation' ? '翻译' : 'AI 释义';
  return message('{source} · {text}', {source: message('一般释义参考'), text: message(source)});
}

let stopPronunciation: (() => void) | undefined;

function playPronunciation(url: string, button: HTMLButtonElement, notice: HTMLElement) {
  stopPronunciation?.();
  const audio = new Audio(url);
  const stop = () => {
    if (stopPronunciation !== stop) return;
    stopPronunciation = undefined;
    audio.onended = audio.onerror = null;
    audio.pause();
    button.classList.remove('playing');
  };
  const fail = () => {
    if (stopPronunciation !== stop) return;
    stop();
    setText(notice, message('音频加载失败'));
  };
  stopPronunciation = stop;
  setText(notice, '');
  button.classList.add('playing');
  audio.onended = stop;
  audio.onerror = fail;
  void audio.play().catch(fail);
}

function renderEntry(entry: EntryView, vaultId: string | null, scoped = false, inVideo = false): HTMLElement {
  const card = el('article', 'entry');
  card.dataset.key = entry.key;

  const head = el('div', 'entry-head');
  const entryLang = effectiveEntryLanguage(entry);
  const entryLabel = entryLang ? message('{word}（{language}）',{word:entry.expression,language:languageLabel(entryLang)}) : entry.expression;
  const title = el('h2','entry-title');
  const word = el('button','expr',entry.expression);
  word.type='button';
  if (typeof entryLabel === 'string') word.setAttribute('aria-label',entryLabel);
  else setLocalizedAttribute(word,'aria-label',entryLabel);
  if (entryLang && isRtlLanguage(entryLang)) word.dir = 'rtl';
  title.append(word);
  const detail = el('div','entry-details');
  detail.hidden = true;
  const expand = iconButton('expand',message('原句与详情'));
  expand.classList.add('entry-expand');
  const toggle = (open: boolean) => {
    detail.hidden = !open;
    word.setAttribute('aria-expanded',String(open));
    expand.setAttribute('aria-expanded',String(open));
  };
  toggle(false);
  word.onclick = expand.onclick = () => toggle(detail.hidden);
  const statusNotice = el('p','hint entry-status-notice');
  statusNotice.setAttribute('role','status');
  if (!scoped) {
    for (const { result } of entry.contexts) {
      if (result?.kind !== 'dictionary' || result.entry.source !== 'cambridge') continue;
      const url = result.entry.audioUrl;
      if (!isDictionaryAudioUrl(url)) continue;
      const speaker = iconButton('speaker', message('播放 {word} 的发音', {word:entry.expression}));
      speaker.classList.add('entry-speaker');
      speaker.onclick = () => playPronunciation(url, speaker, statusNotice);
      title.append(speaker);
      break;
    }
  }
  const status = learningStatus(entry.expression,entry.status,async value=>{
    const result=await send<{ok:boolean}>({type:'setStatus',key:entry.key,status:value,vaultId});
    setText(statusNotice,result?.ok ? '' : message('保存失败，请重试'));
    return !!result?.ok;
  });
  head.append(title,status,expand);
  const kind = el('span', 'kind', entry.kind === 'word' ? message('词') : message('短语'));
  const identity = el('div','entry-identity');
  identity.append(kind);
  if (entryLang) identity.append(el('span','kind',languageLabel(entryLang)));
  const noteEdit = iconButton('edit', message('编辑笔记'));

  const del = iconButton('trash', message('删除'));
  del.classList.add('ui-danger');
  del.addEventListener('click', async () => {
    if (!confirm(tr('删除「{expression}」及其 {count} 条上下文？', {expression:entry.expression,count:entry.contexts.length}))) return;
    await send({ type: 'deleteEntry', key: entry.key, vaultId });
    // vocab-changed 广播会触发刷新
  });
  card.append(head,statusNotice);

  const first=entry.contexts[0];
  const contextual=first?.explanation?.text ?? first?.definition;
  const reference=generalMeaning(first?.result);
  const meaning=scoped ? contextual || reference : reference || first?.definition;
  if(meaning){
    card.append(el('p','entry-preview',!scoped&&first?.result?.kind==='ai-definition'?meaning.split('\n')[0]:meaning));
  }

  // Existing notes stay readable; editing is an explicit, compact state.
  let savedNote = entry.note ?? '';
  const noteBox = el('div','note-box');
  const noteReading = el('div','note-reading');
  const noteText = el('p','note-text');
  noteReading.append(noteText);
  const noteEditor = el('div'); noteEditor.hidden = true;
  const noteArea = el('textarea'); noteArea.rows = 2;
  setLocalizedAttribute(noteArea, 'placeholder', message('写下自己的理解'));
  setLocalizedAttribute(noteArea, 'aria-label', message('{expression} 我的笔记', {expression:entry.expression}));
  const noteState = el('p', 'ui-sr-only'); noteState.setAttribute('role', 'status');
  const noteSave = iconButton('check', message('保存笔记')); noteSave.classList.add('note-save');
  const noteCancel = iconButton('close', message('取消'));
  const noteRow = el('div', 'note-actions'); noteRow.append(noteState, noteCancel, noteSave);
  const noteLabel = el('label','note-label');
  noteLabel.append(el('span',undefined,message('我的笔记')),noteArea);
  noteEditor.append(noteLabel,noteRow);
  const sizeNote = () => { noteArea.style.height = 'auto'; noteArea.style.height = `${Math.min(noteArea.scrollHeight,160)}px`; };
  noteArea.oninput = sizeNote;
  const showNote = () => {
    noteText.textContent = savedNote;
    noteBox.hidden = !savedNote;
    noteReading.hidden = !savedNote;
    noteEditor.hidden = true; noteEditor.classList.remove('note-editor');
    setLocalizedAttribute(noteEdit, 'title', message(savedNote ? '编辑笔记' : '添加笔记'));
    setLocalizedAttribute(noteEdit, 'aria-label', message(savedNote ? '编辑笔记' : '添加笔记'));
    noteEdit.setAttribute('aria-expanded','false');
  };
  const editNote = () => {
    if (!noteEditor.hidden) { noteArea.focus(); return; }
    noteArea.value = savedNote; noteReading.hidden = true;
    noteBox.hidden = false;
    noteEditor.hidden = false; noteEditor.classList.add('note-editor');
    noteEdit.setAttribute('aria-expanded','true');
    labelIcon(noteSave,'check',message('保存笔记')); noteSave.classList.remove('ui-danger');
    setText(noteState, ''); sizeNote(); noteArea.focus();
  };
  noteEdit.onclick = editNote;
  noteCancel.onclick = () => { showNote(); noteEdit.focus(); };
  noteSave.onclick = async () => {
    noteSave.disabled = true; noteCancel.disabled = true; noteEdit.disabled = true;
    noteSave.setAttribute('aria-busy','true');
    setText(noteState, '');noteArea.readOnly=true;
    const note = noteArea.value.trim();
    const r = await send<{ok:boolean}>({type:'setNote', key:entry.key, note, vaultId});
    noteSave.disabled = false; noteCancel.disabled = false; noteEdit.disabled = false;
    noteSave.setAttribute('aria-busy','false');
    noteArea.readOnly=false;
    if (!r?.ok) {labelIcon(noteSave,'reset',message('重试保存'));noteSave.classList.add('ui-danger');setText(noteState,message('保存失败，请重试'));noteSave.focus();return;}
    savedNote = note; showNote(); noteEdit.focus();
  };
  showNote(); noteBox.append(noteReading, noteEditor);

  // 词形关联：查看 + 移除错误关联
  if (!scoped && entry.forms.length) {
    const forms = el('div', 'forms');
    forms.appendChild(el('span', 'form-label', message('词形关联：')));
    for (const f of entry.forms) {
      const chip = el('span', 'form-chip');
      chip.appendChild(document.createTextNode(f));
      const rm = el('button', undefined, '×');
      setLocalizedAttribute(rm, 'title', message('移除词形关联「{form}」', {form:f}));
      rm.addEventListener('click', async () => {
        await send({ type: 'removeForm', key: entry.key, form: f, vaultId });
      });
      chip.appendChild(rm);
      forms.appendChild(chip);
    }
    detail.append(forms);
  }

  for (const c of entry.contexts) {
    const box = el('div', 'context');
    box.appendChild(el('p', 'sentence', c.sentence));
    if (c.result?.kind === 'dictionary') {
      const result = c.result;
      const sense = result.entry.senses[result.selectedSense ?? 0];
      if (sense) box.appendChild(el('p', 'definition', message('{source} · {text}',{source:message(result.entry.source==='youdao'?'有道':'剑桥英汉'),text:`${sense.partOfSpeech??''} ${sense.definition}`})));
    } else if (c.result?.kind === 'translation') box.appendChild(el('p', 'definition', message('{source} · {text}',{source:message('翻译'),text:c.result.text})));
    else if (c.result?.kind === 'ai-definition') box.appendChild(el('p', 'definition', message('{source} · {text}',{source:message('AI 释义'),text:c.result.text})));
    if (c.explanation) box.appendChild(el('p', 'definition', message('{source} · {text}',{source:message('AI 语境解释'),text:c.explanation.text})));
    else if (c.definition) box.appendChild(el('p', 'definition', message('{source} · {text}',{source:message('已存语境释义'),text:c.definition})));
    const meta = inVideo && c.video ? el('div','meta') : renderContextMeta(c);
    if (inVideo && c.video) meta.append(savedVideoLink(c.video));
    if (inVideo) appendUnsave(meta,{type:'deleteVocabContext',contextId:c.id,vaultId});
    box.append(meta);
    detail.append(box);
  }
  const tools = el('div','entry-tools');
  tools.append(noteEdit);
  if (!scoped) tools.append(del);
  detail.append(noteBox,identity,tools);
  card.append(detail);
  return card;
}

function retryRow(retry: () => void): HTMLElement {
  const row = el('p','empty list-retry',message('加载失败，请重试'));
  const button = el('button',undefined,message('重试'));
  button.onclick = retry;
  row.append(button);
  return row;
}

function matchingSentences(rows: SavedSentence[], query: string) {
  return rows.filter(s=>s.text.toLocaleLowerCase().includes(query) || s.zh?.toLocaleLowerCase().includes(query));
}
function matchingKnowledge(rows: KnowledgeRecord[], query: string, filter: string) {
  return rows.filter(k=>(filter==='all'||k.language===filter) && `${k.title}\n${k.body}`.toLocaleLowerCase().includes(query));
}
function searchReadError() {
  const row=el('div','search-read-error');
  row.append(el('span',undefined,message('读取失败')));
  const retry=iconButton('reset',message('重试'));
  retry.onclick=()=>void refresh(); row.append(retry);return row;
}
async function showSearchAlternatives(body: HTMLElement, view: string, query: string, vaultId: string|null, generation: number) {
  const filter=localStorage.getItem('blc-lang-filter')??'all';
  const categories = [
    {view:'list',label:'词语',icon:'library'},
    {view:'sentences',label:'句子',icon:'article'},
    {view:'knowledge',label:'知识点',icon:'bookmark'},
  ] as const;
  const counts=await Promise.all(categories.map(async category=>{
    if(category.view===view)return 0;
    if(category.view==='list'){
      const r=await send<{ok:boolean;vaultId:string|null;entries:EntryView[]}>({type:'listEntries',query,language:filter});
      return r?.ok && r.vaultId===vaultId ? r.entries.length : null;
    }
    if(category.view==='sentences'){
      const r=await send<{ok:boolean;vaultId:string|null;sentences:SavedSentence[]}>({type:'listSentences'});
      return r?.ok && r.vaultId===vaultId ? matchingSentences(r.sentences,query).length : null;
    }
    const r=await send<{ok:boolean;vaultId:string|null;records:KnowledgeRecord[]}>({type:'listKnowledge'});
    if(!r?.ok||r.vaultId!==vaultId)return null;
    const active=r.records.some(k=>k.language===filter)?filter:'all';
    return matchingKnowledge(r.records,query,active).length;
  }));
  if(generation!==listGeneration || currentView!==view)return;
  body.replaceChildren();
  for(const [index,category] of categories.entries()){
    const count=counts[index];
    if(!count)continue;
    const row=el('button','search-route');
    row.innerHTML=uiIcon(category.icon);
    row.append(el('span',undefined,message(category.label)),el('small',undefined,message('{count} 条',{count})));
    row.insertAdjacentHTML('beforeend',uiIcon('next'));
    setLocalizedAttribute(row,'aria-label',message('查看{category}匹配（{count}）',{category:message(category.label),count}));
    row.onclick=()=>{switchView(category.view);document.querySelector<HTMLButtonElement>(`.library-tabs [data-view="${category.view}"]`)?.focus()};
    body.append(row);
  }
  if(body.childElementCount){
    const active=document.querySelector<HTMLElement>('.library-tabs .active')!;
    active.dataset.matches='0';
    setLocalizedAttribute(active,'aria-label',message('{category}，0 条匹配',{category:message(categories.find(c=>c.view===view)!.label)}));
  }
  if(counts.includes(null))body.append(searchReadError());
  else if(!body.childElementCount)body.append(el('p','search-status',message('无匹配结果')));
}

async function refresh(): Promise<void> {
  clearSearchButton.hidden=!searchInput.value;
  for(const tab of document.querySelectorAll<HTMLElement>('.library-tabs [data-matches]')){
    delete tab.dataset.matches;delete tab.dataset.i18nAriaLabel;tab.removeAttribute('data-i18n-aria-label-values');tab.removeAttribute('aria-label');
  }
  if (currentView === 'knowledge') return refreshKnowledge();
  if (currentView === 'sentences') return refreshSentences();
  const generation = ++listGeneration;
  const list = document.getElementById('list')!;
  const target = entryFocus;
  let q = searchInput.value.trim();
  const r = await send<{ ok: boolean; entries?: EntryView[]; vaultId: string | null }>({
    type: 'listEntries',
    query: target ? undefined : q || undefined,
  });
  if (currentView !== 'list' || generation !== listGeneration) return;
  if (!r?.ok || !r.entries) {
    list.querySelector('.list-retry')?.remove();
    list.prepend(retryRow(refresh));
    return;
  }
  if (target) {
    entryFocus = undefined;
    if (r.vaultId !== target.vaultId || !r.entries.some(e=>e.key===target.key)) {
      feedback(message('收藏已删除或无法打开'));
      return refresh();
    }
    q = searchInput.value = '';
    clearSearchButton.hidden = true;
  }
  const expanded = new Set([...list.querySelectorAll<HTMLElement>('.entry:has(.entry-expand[aria-expanded=true])')].map(row=>row.dataset.key));
  const scroll = currentMain()?.scrollTop ?? 0;
  list.replaceChildren();
  // 语言筛选：全部 / 待确认 / 出现过的语言（记住选择，spec 3.4）。
  const langs = [...new Set(r.entries.map((e) => effectiveEntryLanguage(e)).filter((l): l is string => !!l))].sort();
  let filter = localStorage.getItem('blc-lang-filter') ?? 'all';
  if (target && filter !== 'all' && effectiveEntryLanguage(r.entries.find(e=>e.key===target.key)!) !== filter) {
    filter = 'all';
    localStorage.setItem('blc-lang-filter',filter);
  }
  if (!q.trim() && filter !== 'all' && filter !== 'und' && !langs.includes(filter)) {
    filter = 'all'; // 存储语言已不存在（词条删除等）：回退全部并回写
    localStorage.setItem('blc-lang-filter', 'all');
  }
  renderLangControls(filter, langs, r.entries);
  const filtered = filter === 'all' ? r.entries : r.entries.filter((e) => effectiveEntryLanguage(e) === filter);
  (libraryReview as HTMLButtonElement).disabled = !buildReviewQueue(filtered).length;
  if (filtered.length === 0) {
    if(q){await showSearchAlternatives(list,'list',q.trim().toLocaleLowerCase(),r.vaultId,generation);return;}
    const empty = el('div', 'empty', message(filter !== 'all' ? '该语言暂无词条' : '暂无收藏'));
    if (filter!=='all') {
      const clear=iconButton('close',message('清除语言筛选'));clear.onclick=clearSearch;empty.append(clear);
    }
    list.append(empty);
    return;
  }
  for (const entry of filtered) {
    const row = renderEntry(entry,r.vaultId);
    if (target?.key === entry.key || expanded.has(entry.key)) row.querySelector<HTMLButtonElement>('.entry-expand')?.click();
    list.append(row);
  }
  currentMain()?.scrollTo(0,scroll);
  if (target) {
    const word = list.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(target.key)}"] .expr`);
    word?.focus({preventScroll:true});
    word?.scrollIntoView({block:'center'});
    void persistPanel();
  }
}

async function refreshKnowledge(): Promise<void> {
  const generation = ++listGeneration;
  const target = document.getElementById('knowledge-list')!;
  if (target.querySelector('.knowledge-editor')) return;
  const r = await send<{ok:boolean;records:KnowledgeRecord[];vaultId:string|null}>({type:'listKnowledge'});
  if (currentView !== 'knowledge' || generation !== listGeneration || target.querySelector('.knowledge-editor')) return;
  if (!r?.ok) {target.querySelector('.list-retry')?.remove();target.prepend(retryRow(refreshKnowledge));return;}
  const focusKey = `knowledge-focus:${panelWindow}`;
  const requested = (await browser.storage.session.get(focusKey))[focusKey] as {id:string;vaultId:string|null}|undefined;
  if (currentView !== 'knowledge' || generation !== listGeneration) return;
  if (requested) {
    await browser.storage.session.remove(focusKey);
    if (requested.vaultId !== r.vaultId) feedback(message('学习库已切换，请重新打开翻译卡'));
    else if (!r.records.some(k=>k.id===requested.id)) feedback(message('收藏已删除或无法打开'));
    else {searchInput.value='';clearSearchButton.hidden=true;localStorage.setItem('blc-lang-filter','all');}
  }
  const query = (document.getElementById('search') as HTMLInputElement).value.trim().toLocaleLowerCase();
  const languages = [...new Set(r.records.map(k=>k.language))].sort();
  let filter = localStorage.getItem('blc-lang-filter') ?? 'all';
  if (filter !== 'all' && !languages.includes(filter)) filter = 'all';
  renderLangControls(filter,languages,r.records.map(k=>({key:k.id,language:k.language})));
  const opened = new Set([...target.querySelectorAll<HTMLDetailsElement>('details[open]')].map(n=>n.dataset.id));
  target.replaceChildren();
  for (const record of matchingKnowledge(r.records,query,filter)) {
    const row = knowledgeRow(record,r.vaultId,send,()=>void refresh());
    row.open = opened.has(record.id) || requested?.vaultId===r.vaultId && requested.id===record.id;
    target.append(row);
    if (row.open && requested?.id===record.id) row.scrollIntoView({block:'nearest'});
  }
  if (!target.children.length) {
    if(query){await showSearchAlternatives(target,'knowledge',query,r.vaultId,generation);return;}
    const empty=el('div','empty',message(filter!=='all' ? '没有匹配的学习记录' : '暂无收藏'));
    if (filter!=='all') {
      const clear=iconButton('close',message('清除语言筛选'));clear.onclick=clearSearch;empty.append(clear);
    }
    target.append(empty);
  }
}

searchInput.addEventListener('input', () => void refresh());

// ---- 语言筛选 -------------------------------------------------------------------

function clearSearch() {
  (document.getElementById('search') as HTMLInputElement).value = '';
  localStorage.setItem('blc-lang-filter', 'all');
  void refresh();
}

function renderLangControls(filter: string, langs: string[], entries: {key:string;language?:string}[]): void {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const language = effectiveEntryLanguage(entry) ?? '';
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  const label = filter === 'all' ? message('语言筛选') : message('语言筛选：{language}',{language:languageLabel(filter)});
  const choices = [
    {value:'all',label:message('全部语言'),count:entries.length},
    ...[...new Set(['und',...langs])].map(value => ({value,label:languageLabel(value),count:counts.get(value) ?? 0})),
  ];
  const mount = document.getElementById('language-filter')!;
  const focused = mount.contains(document.activeElement);
  const filterMenu = choiceMenu('globe',label,choices,filter,value=>{
    localStorage.setItem('blc-lang-filter',value);
    void refresh();
  });
  filterMenu.trigger.id = 'lang-filter';
  filterMenu.trigger.setAttribute('aria-pressed',String(filter!=='all'));
  mount.replaceChildren(filterMenu.wrap);
  if (focused) filterMenu.trigger.focus({preventScroll:true});
}

// ---- 字幕视图（当前标签页的视频） ---------------------------------------------------

let subsState: SubViewState | null = null;
let subsPollGeneration=0;
let subsTabId: number | null = null;
let cachedVideo: WorkspaceState | null=null;
type VideoCollectionCategory = 'vocab' | 'sentences' | 'knowledge';
interface VideoCollection {videoId:string;vaultId:string|null;entries:EntryView[];sentences:SavedSentence[];knowledge:KnowledgeRecord[]}
let videoCategory: VideoCollectionCategory = 'vocab';
let videoCollection: VideoCollection | null = null;
// 字幕视图轮询分快慢路径：快路径（1s）只做 blc-sub-get 与译文/当前句/提示的
// 轻量更新，签名不变直接跳过；慢路径（视频身份变化立即，平时 ≥5s 一次，或
// 收藏广播置脏）才重新读取学习记录。
let subsLibraryDirty=true;
let subsLibraryAt=0;
let subsLibraryRequest: { tabId: number; videoId: string; vaultId: string | null } | null = null;
const SUBS_LIBRARY_INTERVAL_MS=5000;
let subsSignatureCached='';
const subsSignature=(s:SubViewState)=>JSON.stringify([s.videoId,s.trackId,s.generation,s.cues,s.currentIndex,s.notice,s.chineseVisible!==false,s.fullTranslation,s.translationBusy,s.translationIssue,s.translationRetryable,s.degradedFull]);
function rebuildCachedVideo(state:SubViewState,library?:{cues?:WorkspaceState['cues'];statuses:WorkspaceState['statuses'];sentences:WorkspaceState['sentences']}):WorkspaceState{
  const cues=library?.cues??(cachedVideo&&cachedVideo.generation===state.generation&&cachedVideo.cues.length===state.cues.length
    ?cachedVideo.cues
    :state.cues.map(c=>({start:c.startMs,dur:c.endMs-c.startMs,text:c.text,lastOff:0,from:c.from,to:c.to})));
  return {videoId:state.videoId,generation:state.generation,videoRef:{videoId:state.videoId,trackId:state.trackId,trackKind:state.trackKind==='asr'?'asr':'manual',trackLang:state.trackLang,startMs:0},
    trackLang:state.trackLang||undefined,
    cues,current:state.currentIndex,translations:stableWorkspaceMap(cachedVideo?.translations,new Map(state.cues.filter(c=>c.zh).map(c=>[c.id,c.zh!]))),
    statuses:library?.statuses??cachedVideo?.statuses??new Map<string,string>(),
    sentences:videoCollection?.videoId===state.videoId ? library?.sentences??videoCollection.sentences : [],
    sentenceVaultId:videoCollection?.videoId===state.videoId ? videoCollection.vaultId : undefined,
    savedCount:videoCollection?.videoId===state.videoId
      ? videoCollection.entries.length+videoCollection.sentences.length+videoCollection.knowledge.length : 0,
    fullTranslation: !!state.fullTranslation, translationBusy: !!state.translationBusy,
    translationIssue: state.translationIssue, translationRetryable: state.translationRetryable, degradedFull: !!state.degradedFull,
    translationSources: stableWorkspaceMap(cachedVideo?.translationSources,
      new Map(state.cues.filter(c=>c.translationSource).map(c=>[c.id,c.translationSource!]))),
    notice:state.notice,chinese:state.chineseVisible!==false};
}
let reader: {tabId:number; port:ReturnType<typeof browser.tabs.connect>; signature:string} | null = null;
let workspaceVisible = false;
function releaseReader() {
  if (!reader) return;
  const {port} = reader;
  reader = null;
  port.disconnect();
}
function syncReader() {
  const viewport = videoWorkspace.readingViewport();
  if (!activePanel || !ready || document.hidden || !workspaceVisible || currentView !== 'subs' ||
      !subsState?.videoId || subsTabId === null || (viewport.tab !== 'subs' && viewport.tab !== 'words') ||
      document.getElementById('video-workspace')!.hidden) {
    releaseReader();
    return;
  }
  if (reader?.tabId !== subsTabId) {
    releaseReader();
    const port = browser.tabs.connect(subsTabId,{frameId:0,name:SUBTITLE_READER_PORT});
    reader = {tabId:subsTabId,port,signature:''};
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      if (reader?.port === port) reader = null;
    });
  }
  const demand: SubtitleReaderDemand = {videoId:subsState.videoId,generation:subsState.generation,
    view:viewport.tab, visible:viewport.generation === subsState.generation ? viewport.visible : []};
  const signature = JSON.stringify(demand);
  if (reader.signature !== signature) {
    reader.port.postMessage(demand);
    reader.signature = signature;
  }
}

const videoWorkspace=createYoutubeWorkspace({
  onViewportChange:syncReader,
  retrySubtitles:()=>void control('retrySubtitles'),
  fullTranslation:enabled=>control('fullTranslation', undefined, enabled),
  retryTranslation:()=>void control('retryTranslation'),
  openAiSettings:()=>{switchView('settings');settingsView.showAi(true);},
  bindWords:host=>{
    const events=host.shadowRoot!;
    let selectedAt=0;
    let bubbleRange:Range|null=null,dismissedRange:Range|null=null;
    const sameRange=(a:Range|null,b:Range|null)=>!!a&&!!b&&a.startContainer===b.startContainer&&a.startOffset===b.startOffset&&a.endContainer===b.endContainer&&a.endOffset===b.endOffset;
    const closeSelection=(dismiss=true)=>{if(dismiss) dismissedRange=(bubbleRange??shadowSelection(events)?.range)?.cloneRange()??null;bubbleRange=null;document.getElementById('panel-selection-actions')?.remove();};
    closePanelSelectionActions=()=>closeSelection();
    const validSelection=()=>currentView==='subs'&&!document.getElementById('video-workspace')!.hidden?shadowSelection(events):null;
    const checkSelection=()=>{
      const current=validSelection();
      if(!current){closeSelection(false);dismissedRange=null;return;}
      if(dismissedRange&&!sameRange(dismissedRange,current.range))dismissedRange=null;
      if(bubbleRange&&(!bubbleRange.startContainer.isConnected||!bubbleRange.endContainer.isConnected||!sameRange(bubbleRange,current.range)))closeSelection(false);
    };
    const outsideSelection=(e:Event)=>{if(e.composedPath().some(n=>n instanceof Element&&n.id==='panel-selection-actions'))return;closeSelection();};
    const escapeSelection=(e:KeyboardEvent)=>{if(e.key==='Escape')closeSelection();};
    const clearSelection=()=>closeSelection();
    document.addEventListener('selectionchange',checkSelection);
    document.addEventListener('pointerdown',outsideSelection,true);
    document.addEventListener('keydown',escapeSelection);
    document.addEventListener('pd-popup-outside',clearSelection);
    host.addEventListener('pd-subtitle-selection-clear',clearSelection);
    const selectionObserver=new MutationObserver(checkSelection);selectionObserver.observe(events,{childList:true,subtree:true});
    // 只读取选区与原文行的交集，排除时间、译文及操作控件。
    const refOf = (node: Node) => {
      const row = (node instanceof Element ? node : node.parentElement)?.closest('[data-cue]');
      return row ? videoWorkspace.rowRef(row) : undefined;
    };
    function listSelectionInfo(range: Range, state: SubViewState) {
      const parts: { ref: SubtitleRowRef; en: Element; range: Range; text: string }[] = [];
      const from = refOf(range.startContainer)?.index ?? 0;
      const to = refOf(range.endContainer)?.index ?? state.cues.length - 1;
      if (range.startContainer.getRootNode() !== events || range.endContainer.getRootNode() !== events) return null;
      for (let i = from; i <= to; i++) {
        const row = events.querySelector('[data-cue="' + i + '"]');
        const en = row?.querySelector('.en');
        const ref = row && videoWorkspace.rowRef(row);
        if (!en || !ref || ref.generation !== state.generation || !range.intersectsNode(en)) continue;
        const clamped = document.createRange();
        clamped.selectNodeContents(en);
        if (range.compareBoundaryPoints(Range.START_TO_START, clamped) > 0) {
          clamped.setStart(range.startContainer, range.startOffset);
        }
        if (range.compareBoundaryPoints(Range.END_TO_END, clamped) < 0) {
          clamped.setEnd(range.endContainer, range.endOffset);
        }
        const text = clamped.toString().trim();
        if (text) parts.push({ ref, en, range: clamped, text });
      }
      const first = parts[0], last = parts.at(-1);
      if (!first || !last) return null;
      const firstIndex = first.ref.index, lastIndex = last.ref.index;
      const rect = range.getBoundingClientRect();
      if (first === last) {
        const cls = classifyRangeIn(first.en, first.range, state.trackLang.split('-')[0] || 'en');
        return cls && { ...cls, raw: first.text, ref: first.ref, firstIndex, lastIndex, count: 1, rect };
      }
      const raw = parts.map((part, i) => (i ? state.cues[part.ref.index]!.joinBefore : '') + part.text).join('');
      return {kind:'cross-cue' as const,raw,expression:null,ref:first.ref,firstIndex,lastIndex,count:parts.length,hasWord:false,rect};
    }
    function listSelectionCandidate(info:{kind:'word'|'phrase'|'sentence'|'cross-cue';raw:string;expression:string|null;firstIndex:number;lastIndex:number;count:number}, state:SubViewState):SelectionCandidate|null{
      if(!state?.videoId||!state.trackId||subsTabId===null)return null;
      const source:SelectionCandidate['source']={
        sourceType:'youtube',
        sourceKey:`yt:${state.videoId}`,
        title:state.title||state.videoId,
        url:`https://www.youtube.com/watch?v=${state.videoId}`,
        video:{videoId:state.videoId,trackId:state.trackId,trackKind:state.trackKind==='asr'?'asr':'manual',trackLang:state.trackLang},
      };
      const cue=state.cues[info.firstIndex];
      if(info.kind==='cross-cue'){
        return {at:Date.now(),pageUrl:source.url,text:info.raw,kind:'cross-cue',expression:null,source,
          crossFromMs:cue?.startMs??0,crossToMs:state.cues[info.lastIndex]?.endMs,crossCount:info.count};
      }
      if(!cue)return null;
      return {at:Date.now(),pageUrl:source.url,text:info.raw,kind:info.kind,
        expression:info.kind==='sentence'?null:info.expression,
        lang:state.trackLang||undefined,source,
        cue:{index:info.firstIndex,text:cue.text,startMs:cue.startMs,endMs:cue.endMs}};
    }
    const showSelection=(e:MouseEvent)=>{
      if(currentView!=='subs'||e.composedPath().some(n=>n instanceof Element&&n.matches('#panel-selection-actions,#blc-lookup-popup,#pd-translation')))return;
      const selection=shadowSelection(events);
      const state = subsState, tabId = subsTabId;
      if(!selection||!state||tabId===null||sameRange(dismissedRange,selection.range)){checkSelection();return;}
      const info=listSelectionInfo(selection.range,state);
      if(!info)return;
      selectedAt=Date.now();e.stopPropagation();
      closeSelection(false);bubbleRange=selection.range.cloneRange();
      const buttons=el('div','selection-actions');buttons.id='panel-selection-actions';
      buttons.addEventListener('pointerdown',event=>event.preventDefault());
      const rect=info.rect;
      const selectedVideo=state.videoId,selectedCue=state.cues[info.firstIndex];
      const candidate=listSelectionCandidate(info,state);
      if(candidate)void send({type:'selectionCandidateSet',tabId,candidate});
      // 词/短语翻译用补全/清洗后的有效表达；句段/跨行保持实际选文
      const snapshot:SelectionSnapshot={text:info.raw,title:state.title,url:videoContextUrl(selectedVideo,selectedCue?.startMs??0),source:candidate?.source,sourceLang:state.trackLang||undefined,languageEvidence:'track',position:{videoId:selectedVideo,trackId:state.trackId,trackKind:state.trackKind==='asr'?'asr':'manual',trackLang:state.trackLang||'und',startMs:selectedCue?.startMs??0,endMs:state.cues[info.lastIndex]?.endMs??selectedCue?.endMs??0}};
      // 分类表：word=查词+对话；phrase=查词+翻译+对话；sentence/cross-cue=翻译+对话
      if((info.kind==='word'||info.kind==='phrase')&&info.hasWord&&info.raw.length<=200){
        const lookup=iconButton('lookup',message('查词'));lookup.onclick=()=>{closeSelection();void videoAction(info.ref,{action:'lookup',word:info.expression??info.raw});};buttons.append(lookup);
      }
      if(info.kind!=='word'){
        const translate=iconButton('translate',message('翻译'));translate.onclick=async()=>{closeSelection();if(await validateRow(info.ref))selectionPopup.open(snapshot,rect);};buttons.append(translate);
      }
      const chat=el('button','blc-chat-add');setLocalizedAttribute(chat, 'title', message('添加到对话'));setLocalizedAttribute(chat, 'aria-label', message('添加到对话'));chat.innerHTML=CHAT_ADD_ICON;
      chat.onmousedown=e=>e.preventDefault();
      chat.onclick=async()=>{closeSelection();if(candidate&&await validateRow(info.ref))void attachSelectionCandidate(candidate,{tabId});};
      buttons.append(chat);
      const close=iconButton('close',message('关闭选区操作'));close.onclick=()=>closeSelection();buttons.append(close);document.body.append(buttons);
      const box=buttons.getBoundingClientRect(),below=rect.bottom+6;
      buttons.style.left=Math.max(8,Math.min(rect.left,innerWidth-box.width-8))+'px';
      buttons.style.top=Math.max(8,below+box.height<=innerHeight-8?below:rect.top-box.height-6)+'px';
    };
    document.addEventListener('mouseup',showSelection);
    const wordOf=(e:Event)=>(e.composedPath()[0] as Element)?.closest?.('.w') as HTMLElement|null;
    const openWord = (word: HTMLElement, compact: boolean) => {
      const ref = refOf(word);
      if (ref && word.isConnected) void openPanelWord(word.textContent ?? '', ref, word, compact);
    };
    events.addEventListener('pointerover',e=>{const word=wordOf(e);if((e as PointerEvent).buttons||!word||word===hoveredWord||(lookupPopup.isOpen()&&!lookupPopup.isCompact()))return;clearTimeout(wordTimer);clearTimeout(closeTimer);wordTimer=setTimeout(()=>{if(!getSelection()?.toString()){hoveredWord=word;openWord(word,true);}},180);});
    events.addEventListener('pointerdown',()=>{clearTimeout(wordTimer);});
    events.addEventListener('pointerout',()=>{clearTimeout(wordTimer);closeTimer=setTimeout(()=>{if(lookupPopup.isCompact()){lookupPopup.close();hoveredWord=null;}},220);});
    events.addEventListener('click',e=>{if(Date.now()-selectedAt<500||getSelection()?.toString())return;const w=wordOf(e);if(!w)return;clearTimeout(wordTimer);clearTimeout(closeTimer);if(w===hoveredWord&&lookupPopup.isOpen()){if(lookupPopup.isCompact())lookupPopup.expand();else lookupPopup.close();}else{hoveredWord=w;openWord(w,false);}});
    events.addEventListener('focusin',e=>{const w=wordOf(e);if(w&&w!==hoveredWord){hoveredWord=w;openWord(w,true);}});
    events.addEventListener('keydown',e=>{const key=e as KeyboardEvent,w=wordOf(e);if(w&&(key.key==='Enter'||key.key===' ')){key.preventDefault();hoveredWord=w;openWord(w,false);}});
    return ()=>{closeSelection();selectionObserver.disconnect();document.removeEventListener('selectionchange',checkSelection);document.removeEventListener('pointerdown',outsideSelection,true);document.removeEventListener('keydown',escapeSelection);document.removeEventListener('pd-popup-outside',clearSelection);document.removeEventListener('mouseup',showSelection);host.removeEventListener('pd-subtitle-selection-clear',clearSelection);};
  },
  words:(parent,text)=>appendSubtitleText(parent,text,cachedVideo?.trackLang || subsState?.trackLang || 'en'),
  control:action=>void control(action),
  seek:(ref,play)=>void videoAction(ref,{action:'seek',play}),lookup:(word,ref,anchor)=>void openPanelWord(word,ref,anchor,false),
  save:(ref,vaultId,removeId)=>videoAction(ref,{action:'save',vaultId,removeId}),ask:ref=>void askFromRow(ref),
},document.getElementById('video-workspace')!);
const videoSaved = el('div','video-saved');
videoWorkspace.host.append(videoSaved);
new IntersectionObserver(([entry]) => {
  workspaceVisible = !!entry?.isIntersecting;
  syncReader();
}).observe(videoWorkspace.host);
window.addEventListener('pagehide', releaseReader);
let renderedCollection: VideoCollection | null = null;
let renderedCategory: VideoCollectionCategory | null = null;

function renderVideoCollection() {
  const collection=videoCollection;
  if (!collection) {videoSaved.replaceChildren();renderedCollection=null;return;}
  if (renderedCollection===collection && renderedCategory===videoCategory) return;
  const sameVideo=renderedCollection?.videoId===collection.videoId && renderedCollection?.vaultId===collection.vaultId;
  if(sameVideo && renderedCategory===videoCategory && videoSaved.querySelector('.note-editor,.knowledge-editor'))return;
  const expanded=new Set(sameVideo ? [...videoSaved.querySelectorAll<HTMLElement>('.entry:has(.entry-expand[aria-expanded=true])')].map(row=>row.dataset.key) : []);
  const expandedKnowledge=new Set(sameVideo ? [...videoSaved.querySelectorAll<HTMLDetailsElement>('.knowledge-row[open]')].map(row=>row.dataset.id) : []);
  renderedCollection=collection;renderedCategory=videoCategory;
  const {entries,sentences,knowledge,vaultId}=collection;
  const toolbar=el('div','article-tools');
  for(const [category,label,count] of [['vocab','生词',entries.length],['sentences','整句〔分类〕',sentences.length],['knowledge','知识点',knowledge.length]] as const){
    toolbar.append(collectionTab(category,message(label),count,category===videoCategory,()=>{
      if(category===videoCategory)return;
      videoCategory=category;renderVideoCollection();
    }));
  }
  videoSaved.replaceChildren(toolbar);
  if(videoCategory==='vocab'){
    const review=iconButton('review',message('复习'));
    const reviewable=entries.filter(entry=>entry.status==='saved'||entry.status==='learning');
    review.hidden=!reviewable.length;
    review.onclick=()=>{
      if(subsState?.videoId!==collection.videoId||subsTabId===null)return;
      const sourceKey=`yt:${collection.videoId}`;
      const languages=[...new Set(reviewable.map(entry=>effectiveEntryLanguage(entry)??'und'))];
      beginReview({category:'vocab',sourceKey,language:languages.length===1?languages[0]:undefined,returnTo:'video',
        video:{state:{...subsState,cues:[]},tabId:subsTabId,workspace:videoWorkspace.snapshot()},
        source:{sourceType:'youtube',sourceKey,title:subsState.title,url:videoContextUrl(collection.videoId,0)}});
    };
    toolbar.append(review);
    for(const entry of entries){
      const row=renderEntry(entry,vaultId,true,true);
      if(expanded.has(entry.key))row.querySelector<HTMLButtonElement>('.entry-expand')?.click();
      videoSaved.append(row);
    }
  } else if(videoCategory==='sentences'){
    for(const sentence of sentences)videoSaved.append(renderSavedSentence(sentence,vaultId,true));
  } else {
    for(const record of knowledge){
      const position=record.origin.type==='translation'?record.origin.position:undefined;
      const row=knowledgeRow(record,vaultId,send,()=>{subsLibraryDirty=true;void pollSubs();},position?savedVideoLink(position):undefined);
      row.open=expandedKnowledge.has(record.id);videoSaved.append(row);
    }
  }
  if(videoSaved.childElementCount===1)videoSaved.append(el('p','empty',message('本视频暂无此类收藏')));
}
const articleLearning = createArticleLearning(document.getElementById('web-selection')!, {
  send, title:renderArticleTitle, entry: (entry,vaultId) => renderEntry(entry, vaultId,true), translate: snapshot => selectionPopup.open(snapshot), changed: () => void persistPanel(),
  review: article => beginReview({ category: article.category, sourceKey:article.source?.sourceKey, source:article.source ?? undefined, language:article.language==='all'?undefined:article.language, returnTo:'article', article }),
});
function rowSnapshot(ref: SubtitleRowRef) {
  const state = subsState, tabId = subsTabId, cue = state?.cues[ref.index];
  if (tabId === null || !state || !cue || ref.generation !== state.generation ||
    ref.videoId !== state.videoId || ref.trackId !== state.trackId || ref.text !== cue.text) return null;
  return { state, tabId, cue };
}
function sendRowAction(tabId: number, ref: SubtitleRowRef, operation: SubtitleRowOperation) {
  const action: SubtitleRowAction = { type: 'pd-video-action', ...ref, ...operation };
  return tabSend<{ok:boolean}>(tabId, action);
}
async function validateRow(ref: SubtitleRowRef) {
  const snapshot = rowSnapshot(ref);
  if (!snapshot || !(await sendRowAction(snapshot.tabId, ref, { action: 'validate' }))?.ok) return null;
  return rowSnapshot(ref);
}
async function askFromRow(ref: SubtitleRowRef, focus?: { expression: string; definition: string | null }) {
  const row = await validateRow(ref);
  if (row) await subtitleAskAi(row.state, row.cue, focus && {...focus, tabId:row.tabId});
}
async function openPanelWord(word: string, ref: SubtitleRowRef, anchor: HTMLElement, compact: boolean) {
  const row = rowSnapshot(ref);
  if (!row) return;
  const { state, tabId, cue } = row;
  if (lookupTarget !== state.generation) lookupPopup.close();
  lookupTarget = state.generation;
  const token = crypto.randomUUID();
  const resume = () => void sendRowAction(tabId, ref, { action: 'resumeLookup', token });
  if (!(await sendRowAction(tabId, ref, { action: 'pauseLookup', token }))?.ok) return;
  if (!anchor.isConnected || !rowSnapshot(ref)) { resume(); return; }
  lookupPopup.open({snapshot:{source:'video',expression:word,sentence:cue.text,title:state.title,lang:state.trackLang||undefined,video:{videoId:state.videoId,trackId:state.trackId,trackKind:state.trackKind==='asr'?'asr':'manual',trackLang:state.trackLang,startMs:cue.startMs}},anchor,compact,subLine:'YouTube · '+fmtClock(cue.startMs),onContinueAsk:ctx=>void askFromRow(ref,{expression:ctx.snapshot.expression, definition:ctx.definition}),onClose:resume});
  const card=lookupPopup.host()?.shadowRoot?.querySelector('.card');card?.addEventListener('pointerenter',()=>clearTimeout(closeTimer));card?.addEventListener('pointerleave',()=>{closeTimer=setTimeout(()=>{if(lookupPopup.isCompact()){lookupPopup.close();hoveredWord=null;}},220);});
}
async function videoAction(ref: SubtitleRowRef, operation: SubtitleRowOperation) {
  const row = rowSnapshot(ref);
  if (!row) return { ok: false };
  const r = await sendRowAction(row.tabId, ref, operation);
  if (!r?.ok) { if (operation.action !== 'save') feedback(message('视频操作失败，请回到原视频重试')); }
  else { if (operation.action === 'save') subsLibraryDirty = true; await pollSubs(); }
  return { ok: !!r?.ok };
}
async function refreshSubsLibrary(state:SubViewState):Promise<void> {
  if(subsTabId===null)return;
  const request={tabId:subsTabId,videoId:state.videoId,vaultId:libraryId};
  const previous=subsLibraryRequest;
  if(previous?.tabId===request.tabId&&previous.videoId===request.videoId&&previous.vaultId===request.vaultId)return;
  subsLibraryRequest=request;
  subsLibraryAt=Date.now();subsLibraryDirty=false;
  const [vocab,saved,index,knowledge]=await Promise.all([
    send<{ok:boolean;entries:EntryView[];vaultId:string|null}>({type:'listEntries'}),
    send<{ok:boolean;sentences:SavedSentence[];vaultId:string|null}>({type:'listSentences'}),
    send<{ok:boolean;items:import('@/shared/vocab').VocabIndexItem[]}>({type:'vocabIndex'}),
    send<{ok:boolean;records:KnowledgeRecord[];vaultId:string|null}>({type:'listKnowledge'}),
  ]);
  if(subsLibraryRequest!==request)return;
  subsLibraryRequest=null;
  const live=subsState;
  if(currentView!=='subs'||subsTabId!==request.tabId||live?.videoId!==request.videoId||libraryId!==request.vaultId)return;
  const stable=<T>(old:T,next:T):T=>JSON.stringify(old)===JSON.stringify(next)?old:next;
  if(vocab?.ok&&saved?.ok&&knowledge?.ok&&vocab.vaultId===request.vaultId&&vocab.vaultId===saved.vaultId&&vocab.vaultId===knowledge.vaultId){
    const sourceKey=`yt:${live.videoId}`;
    videoCollection=stable(videoCollection,{
      videoId:live.videoId,vaultId:vocab.vaultId,
      entries:scopeEntries(vocab.entries,{sourceKey}),
      sentences:saved.sentences.filter(s=>s.video.videoId===live.videoId),
      knowledge:knowledge.records.filter(record=>record.source.sourceKey===sourceKey),
    });
  } else {
    subsLibraryDirty=true;
  }
  const cues=live.cues.map(c=>({start:c.startMs,dur:c.endMs-c.startMs,text:c.text,lastOff:0,from:c.from,to:c.to}));
  cachedVideo=rebuildCachedVideo(live,{
    cues:cachedVideo?.videoId===live.videoId?stable(cachedVideo.cues,cues):cues,
    statuses:stableWorkspaceMap(cachedVideo?.statuses,buildMarkBuckets(index?.items??[]).get((live.trackLang||'en').split('-')[0]!)?.statusByKey??new Map<string,string>()),
    sentences:stable(cachedVideo?.sentences??[],videoCollection?.sentences??[])});
  renderVideoCollection();
  if(!videoCollection)videoSaved.replaceChildren(retryRow(()=>void pollSubs()));
  videoWorkspace.update(cachedVideo);
}
function renderSubtitleState(state:SubViewState):void {
  const signature=subsSignature(state);
  if(cachedVideo&&subsSignatureCached===signature)return;
  subsSignatureCached=signature;
  cachedVideo=rebuildCachedVideo(state);
  videoWorkspace.update(cachedVideo);
}
async function pollSubs():Promise<void> {
  if(currentView!=='subs'||!activePanel)return;
  const generation=++subsPollGeneration;
  const pinned=articleLearning.snapshot();
  if(pinned.pinned){releaseReader();closePanelSelectionActions();document.getElementById('video-workspace')!.hidden=true;document.getElementById('web-selection')!.hidden=false;await articleLearning.update(pinned.source,null);return;}
  const videoReturn=returnedVideo;
  if(videoReturn){
    const live=await tabSend<SubViewState>(videoReturn.tabId,{type:'blc-sub-get'});
    if(currentView!=='subs'||returnedVideo!==videoReturn||generation!==subsPollGeneration)return;
    if(live?.videoId===videoReturn.state.videoId&&live.trackId===videoReturn.state.trackId)videoReturn.state=live;
    subsTabId=videoReturn.tabId;subsState=videoReturn.state;
    renderVideoTitle(subsState.title);
    document.getElementById('video-workspace')!.hidden=false;document.getElementById('web-selection')!.hidden=true;
    if(cachedVideo?.videoId!==subsState.videoId||subsLibraryDirty||Date.now()-subsLibraryAt>=SUBS_LIBRARY_INTERVAL_MS)void refreshSubsLibrary(subsState);
    renderSubtitleState(subsState);
    syncReader();
    if(restoreReturnedVideo){videoWorkspace.restore(videoReturn.workspace);restoreReturnedVideo=false;}
    else videoReturn.workspace=videoWorkspace.snapshot();return;
  }
  const tab=(await browser.tabs.query({active:true,currentWindow:true}))[0];
  if(typeof tab?.id!=='number'){releaseReader();return;}
  const id=tab.id;
  const st=await tabSend<SubViewState>(id,{type:'blc-sub-get'});
  if(currentView!=='subs'||generation!==subsPollGeneration)return;
  const switched=subsTabId!==id||subsState?.videoId!==st?.videoId;
  if(switched || subsState?.generation !== st?.generation){
    lookupPopup.close();selectionPopup.close();closePanelSelectionActions();subsLibraryDirty=true;
  }
  if(switched){subsLibraryRequest=null;videoCategory='vocab';videoCollection=null;renderVideoCollection();}
  subsTabId=id;subsState=st?.type==='blc-sub-state'?st:null;
  document.getElementById('video-workspace')!.hidden=!subsState?.videoId;
  const web=document.getElementById('web-selection')!;web.hidden=!!subsState?.videoId;
  if(!subsState?.videoId){
    releaseReader();
    const r=await send<{ok:boolean;snapshot:SelectionSnapshot|null}>({type:'getSelectionSnapshot'});
    if(currentView!=='subs'||generation!==subsPollGeneration)return;
    const info=await tabSend<ChatSourceInfo>(id,{type:'blc-chat-source'});
    if(currentView!=='subs'||generation!==subsPollGeneration)return;
    await articleLearning.update(info?.source??null,r?.snapshot??null);
    return;
  }
  const state=subsState;
  renderVideoTitle(state.title);
  if(subsLibraryDirty||Date.now()-subsLibraryAt>=SUBS_LIBRARY_INTERVAL_MS)void refreshSubsLibrary(state);
  renderSubtitleState(state);
  syncReader();
}
setInterval(()=>void pollSubs(),1000);
browser.tabs.onActivated.addListener(()=>void pollSubs());
async function control(action:'seek'|'togglePlay'|'replay'|'next'|'prev'|'retrySubtitles'|'fullTranslation'|'retryTranslation',timeMs?:number,enabled?:boolean):Promise<void>{if(subsTabId!==null&&subsState?.videoId){await tabSend(subsTabId,{type:'blc-sub-control',videoId:subsState.videoId,action,timeMs,enabled,generation:subsState.generation});await pollSubs();}}

// 快捷键：输入框 / 编辑区 / 弹窗内不截获
document.addEventListener('keydown', (e) => {
  if (currentView !== 'subs' || !subsState?.videoId) return;
  const t = e.target as HTMLElement | null;
  if (
    t &&
    (t.tagName === 'INPUT' ||
      t.tagName === 'TEXTAREA' ||
      t.tagName === 'SELECT' ||
      t.isContentEditable)
  ) {
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'j') void control('next');
  else if (k === 'k') void control('prev');
  else if (k === 'r') void control('replay');
  else return;
  e.preventDefault();
});

// ---- 复习视图（M4：原句回忆，无 AI） -------------------------------------------------

let reviewQueue: ReviewItem[] = [];
let knowledgeQueue: KnowledgeRecord[] = [];
let reviewSession: ReviewSession = { category: 'vocab', returnTo: 'list' };
let reviewIdx = 0;
let revealed = false;
let definitionRevealed = false;
let reviewOperation = 0;

function moveReview(index: number) {
  reviewIdx = index;
  revealed = false;
  definitionRevealed = false;
  renderReview();
}

function shuffleReview() {
  const queue: (ReviewItem | KnowledgeRecord)[] = reviewSession.category === 'knowledge' ? knowledgeQueue : reviewQueue;
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j]!, queue[i]!];
  }
  moveReview(0);
}

function beginReview(session: ReviewSession) {
  reviewSession = {...structuredClone(session),vaultId:libraryId}; reviewQueue = []; knowledgeQueue = []; reviewIdx = 0; revealed = false; definitionRevealed = false;
  if(currentView==='review')void startReview();else switchView('review');
}
function exitReview() {
  if(reviewSession.fromDirectory){
    beginReview({...reviewSession,language:undefined,fromDirectory:false});return;
  }
  if (reviewSession.returnTo === 'article' && reviewSession.article) articleLearning.restore({ ...reviewSession.article, pinned: true });
  if(reviewSession.returnTo==='video' && reviewSession.video){returnedVideo=structuredClone(reviewSession.video);restoreReturnedVideo=true;}
  switchView(reviewSession.returnTo === 'list' ? 'list' : 'subs');
}

async function startReview(): Promise<void> {
  const operation=++reviewOperation, session=reviewSession;
  if(session.vaultId===undefined)session.vaultId=libraryId;
  if(session.category==='knowledge') {
    const r=await send<{ok:boolean;records:KnowledgeRecord[];vaultId:string|null}>({type:'listKnowledge'});
    if(currentView!=='review'||operation!==reviewOperation)return;
    if(!r?.ok){document.getElementById('review-body')!.replaceChildren(retryRow(startReview));return;}
    if(r.vaultId!==session.vaultId){void checkLearningLibrary();return;}
    knowledgeQueue=r.records.filter(k=>(!session.sourceKey||k.source.sourceKey===session.sourceKey)&&(!session.language||k.language===session.language));
    moveReview(0);return;
  }
  const r = await send<{ ok: boolean; entries?: EntryView[];vaultId:string|null }>({ type: 'listEntries' });
  if (currentView !== 'review'||operation!==reviewOperation) return;
  if(!r?.ok||!r.entries){document.getElementById('review-body')!.replaceChildren(retryRow(startReview));return;}
  if(r.vaultId!==session.vaultId){void checkLearningLibrary();return;}
  if(!session.language) {
    renderWorkspaceTitle();
    const body=document.getElementById('review-body')!;
    const languages=new Map(r.entries.map(e=>[e.key,effectiveEntryLanguage(e)??'und']));
    const counts=new Map<string,number>();
    for(const item of buildReviewQueue(r.entries,session)){
      const language=languages.get(item.key)!;
      counts.set(language,(counts.get(language)??0)+1);
    }
    body.replaceChildren();
    for(const [language,count] of [...counts].sort(([a],[b])=>a.localeCompare(b))){
      const button=el('button','review-language-row');
      const code=el('span','review-language-code',language==='und'?'—':language.split('-')[0]!.toUpperCase());
      code.setAttribute('aria-hidden','true');
      button.append(code,el('span',undefined,languageLabel(language)),el('small',undefined,message('{count} 题',{count})));
      button.onclick=()=>{session.language=language;session.fromDirectory=session.returnTo==='list';void startReview();};
      body.append(button);
    }
    if(!counts.size)body.append(el('p','empty',message('本范围内暂无待复习的词条')));
    void persistPanel();return;
  }
  reviewQueue = buildReviewQueue(r.entries,session);
  moveReview(0);
}

function renderReview(): void {
  if (currentView !== 'review') return;
  const body = document.getElementById('review-body')!;
  body.textContent = '';
  const knowledge=reviewSession.category==='knowledge';
  const length=knowledge?knowledgeQueue.length:reviewQueue.length;
  renderWorkspaceTitle();
  if (!knowledge && !reviewSession.language) {void startReview();return;}
  if (knowledge && reviewSession.language) body.append(el('p','hint review-language',languageLabel(reviewSession.language)));
  void persistPanel();

  if (!length) {
    body.appendChild(
      el('div', 'empty', message(knowledge?'本范围内没有知识点':'本范围内暂无待复习的词条')),
    );
    return;
  }
  const navigation = el('div', 'review-navigation');
  const previous = iconButton('previous',message('上一条'));
  previous.disabled = reviewIdx === 0;
  previous.onclick = () => moveReview(reviewIdx - 1);
  const jump = el('select');
  setLocalizedAttribute(jump, 'aria-label', message('跳转题目'));
  if (reviewIdx >= length) {
    const placeholder = el('option', undefined, message('跳转题目'));
    placeholder.value = ''; placeholder.disabled = true; jump.append(placeholder);
  }
  for (let index = 0; index < length; index++) {
    const option = el('option', undefined, `${index + 1} / ${length}`);
    option.value = String(index); jump.append(option);
  }
  jump.value = reviewIdx >= length ? '' : String(reviewIdx);
  jump.onchange = () => moveReview(Number(jump.value));
  const last=!knowledge && reviewIdx===length-1;
  const next = iconButton(last?'check':'next',message(last?'完成复习':'下一条'));
  next.disabled = reviewIdx >= length;
  next.onclick = () => moveReview(reviewIdx + 1);
  const shuffle = iconButton('shuffle',message('打乱顺序'));
  shuffle.disabled = length < 2; shuffle.onclick = shuffleReview;
  if(knowledge || reviewIdx>=length){navigation.append(previous,jump,next,shuffle);body.append(navigation);}
  else reviewProgress.replaceChildren(jump);
  if (reviewIdx >= length) {
    body.appendChild(el('div', 'empty', message('本轮复习完成 🎉')));
    const row = el('div', 'review-actions');
    const again = iconButton('reset',message('再来一轮'));
    again.addEventListener('click', () => void startReview());
    row.appendChild(again);
    body.appendChild(row);
    return;
  }

  if(knowledge) {
    const item=knowledgeQueue[reviewIdx]!;
    body.append(el('h2',undefined,item.title));
    if(revealed)appendKnowledgeBody(body,item);
    const actions=el('div','review-actions');
    const reveal=iconButton('reveal',message('揭示'));reveal.onclick=()=>{revealed=true;renderReview();};
    const source=el('a','source',message('返回来源'));source.href=item.source.url;source.target='_blank';source.rel='noopener';
    if(!revealed)actions.append(reveal);
    labelIcon(source,'external',message('返回来源'));source.classList.add('ui-icon-button');
    actions.append(source);body.append(actions);return;
  }
  const it = reviewQueue[reviewIdx]!;
  const card = el('div', 'review-card');
  const sentence=el('p','sentence');
  const parts=reviewExpressionParts(it.sentence,it.expression);
  const words: {button:HTMLButtonElement; text:string}[]=[];
  function gap(text:string){
    const button=el('button','review-gap');
    words.push({button,text});
    button.onclick=()=>{revealed=!revealed;updateAnswers();void persistPanel();};
    return button;
  }
  parts.forEach((part,i)=>sentence.append(i%2 ? gap(part) : part));
  if(parts.length===1){
    sentence.append(' ',gap(it.expression));
    setLocalizedAttribute(sentence,'title',message('（原句中未找到该表达的精确匹配）'));
  }

  const footer=el('div','review-footer');
  const meaningToggle=el('button','review-meaning',message('释义'));
  const annotation=el('div','review-annotation');
  const meaning=it.definition || generalMeaning(it.reference);
  if(!it.definition && meaning && it.reference)annotation.append(el('p','hint',meaningSource(it.reference)));
  annotation.append(meaning?el('p','definition',meaning):el('p','no-def',message('未保存释义')));
  annotation.id='review-meaning-text';
  meaningToggle.setAttribute('aria-controls',annotation.id);
  meaningToggle.onclick=()=>{definitionRevealed=!definitionRevealed;updateAnswers();void persistPanel();};

  const more=actionMenu();
  const menuAction=(label:UiText,run:()=>void)=>{
    const b=el('button',undefined,label);
    b.onclick=()=>{more.menu.hidePopover();run();};
    more.menu.append(b);return b;
  };
  menuAction(message('打乱顺序'),shuffleReview).disabled=length<2;
  menuAction(message('返回来源'),()=>{
    if(it.sourceType==='video')window.open(it.url,'_blank','noopener');
    else void locateSavedText(it.url,it.sentence).then(found=>feedback(found?'':message('页面已变化，显示保存的原文'),!found));
  });
  const remove=menuAction(message('将整个词条移出复习'),()=>void reviewStatus('known'));
  function updateAnswers(){
    for(const {button,text} of words){
      button.textContent=revealed?text:'···';
      button.setAttribute('aria-pressed',String(revealed));
      const label=revealed?message('隐藏{word}',{word:text}):message('显示单词');
      setLocalizedAttribute(button,'aria-label',label);setLocalizedAttribute(button,'title',label);
    }
    meaningToggle.setAttribute('aria-expanded',String(definitionRevealed));
    setLocalizedAttribute(meaningToggle,'aria-label',message(definitionRevealed?'隐藏释义':'显示释义'));
    annotation.hidden=!definitionRevealed;
    remove.hidden=!revealed;
  }
  updateAnswers();
  const controls=el('div','review-steps');
  controls.append(more.wrap,previous,next);
  footer.append(meaningToggle,annotation,controls);
  card.append(sentence,footer);
  body.append(card);
}

async function reviewStatus(status: VocabStatus): Promise<void> {
  const it = reviewQueue[reviewIdx];
  if (!it) return;
  const session=reviewSession;
  // Advance before the broadcast can rebuild the queue around the following card.
  revealed = false;
  definitionRevealed = false;
  reviewIdx++;
  renderReview();
  const r=await send<{ok:boolean}>({ type: 'setStatus', key: it.key, status, vaultId:session.vaultId });
  if(!r?.ok&&session===reviewSession){reviewIdx=Math.max(0,reviewQueue.findIndex(item=>item.key===it.key));feedback(message('保存失败，请重试'));renderReview();}
}

// 词条被删除 / 改状态后队列及时更新（保持位置）
async function refreshReviewQueue(): Promise<void> {
  if (currentView !== 'review') return;
  const session=reviewSession;
  if(session.category==='knowledge') {
    const r=await send<{ok:boolean;records:KnowledgeRecord[];vaultId:string|null}>({type:'listKnowledge'});
    if(currentView!=='review'||session!==reviewSession||!r?.ok)return;
    if(r.vaultId!==session.vaultId){void checkLearningLibrary();return;}
    const done=knowledgeQueue.length>0&&reviewIdx>=knowledgeQueue.length;
    const key=knowledgeQueue[reviewIdx]?.id;
    const old=knowledgeQueue[reviewIdx];
    const following=knowledgeQueue.slice(reviewIdx+1).map(item=>item.id),previousIndex=reviewIdx;
    const order = new Map(knowledgeQueue.map((item,index)=>[item.id,index]));
    knowledgeQueue=r.records.filter(k=>(!session.sourceKey||k.source.sourceKey===session.sourceKey)&&(!session.language||k.language===session.language))
      .sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
    let idx=knowledgeQueue.findIndex(k=>k.id===key);
    if(idx<0){const next=following.find(id=>knowledgeQueue.some(k=>k.id===id));idx=next?knowledgeQueue.findIndex(k=>k.id===next):Math.min(previousIndex,knowledgeQueue.length);}
    reviewIdx=done?knowledgeQueue.length:idx;
    if(vaultRecordJson(old)!==vaultRecordJson(knowledgeQueue[reviewIdx]))revealed=false;
    renderReview();return;
  }
  if(!session.language){await startReview();return;}
  const r = await send<{ ok: boolean; entries?: EntryView[];vaultId:string|null }>({ type: 'listEntries' });
  if (currentView !== 'review' ||session!==reviewSession|| !r?.ok || !r.entries) return;
  if(r.vaultId!==session.vaultId){void checkLearningLibrary();return;}
  const done=reviewQueue.length>0&&reviewIdx>=reviewQueue.length;
  const old=reviewQueue[reviewIdx];
  const currentKey = reviewQueue[reviewIdx]?.key ?? null;
  const { queue, currentIndex } = refreshQueue(reviewQueue, currentKey, r.entries, session);
  reviewQueue = queue;
  reviewIdx = done?queue.length:currentIndex;
  if(vaultRecordJson(old)!==vaultRecordJson(reviewQueue[reviewIdx])){revealed=false;definitionRevealed=false;}
  if (reviewIdx >= reviewQueue.length) {revealed=false;definitionRevealed=false;}
  renderReview();
}

// ---- 广播 -----------------------------------------------------------------------

browser.runtime.onMessage.addListener((msg: unknown) => {
  const t = (msg as { type?: string })?.type;
  if (t === 'vocab-changed') {
    articleLearning.invalidate();
    subsLibraryDirty=true;
    if (currentView === 'list' && !document.querySelector('#list .note-editor') || ['knowledge','sentences'].includes(currentView) && searchInput.value.trim()) void refresh();
    if (currentView === 'review') void refreshReviewQueue();
    if (currentView === 'subs') void pollSubs();
  }
  if(t==='knowledge-changed') {
    if(currentView==='knowledge' || ['list','sentences'].includes(currentView) && searchInput.value.trim() && !document.querySelector('#list .note-editor'))void refresh();
    articleLearning.invalidate();
    subsLibraryDirty=true;
    if(currentView==='subs')void pollSubs();
    if(currentView==='review'&&reviewSession.category==='knowledge')void refreshReviewQueue();
  }
  if(t==='vault-changed'){
    articleLearning.invalidate();
    subsLibraryRequest=null;subsLibraryDirty=true;
    void checkLearningLibrary();
  }
  if (t === 'sentences-changed') {
    subsLibraryDirty=true;
    if (currentView === 'sentences' || libraryViews.includes(currentView) && searchInput.value.trim()) void refresh();
    if (currentView === 'subs') void pollSubs();
  }
  if (t === 'settings-changed') {
    /* 内容标记开关变化不影响侧栏自身展示 */
  }
});

initChatView({ getActiveView: () => currentView, switchView, title: title => setText(workspaceTitle,title), openAiSettings: () => {switchView('settings');settingsView.showAi(true);} });
async function checkLearningLibrary() {
  const r=await send<{ok:boolean;records:KnowledgeRecord[];vaultId:string|null}>({type:'listKnowledge'});
  if(!r?.ok||r.vaultId===libraryId)return;
  libraryId=r.vaultId;videoWorkspace.clearSavedFeedback();reviewOperation++;subsPollGeneration++;reviewQueue=[];knowledgeQueue=[];reviewIdx=0;revealed=false;definitionRevealed=false;reviewSession={category:'vocab',returnTo:'list'};
  articleLearning.reset();returnedVideo=null;subsLibraryDirty=true;subsLibraryRequest=null;cachedVideo=null;videoCollection=null;renderVideoCollection();
  if(currentView==='review')switchView('list');else if(currentView==='subs')void pollSubs();else if(libraryViews.includes(currentView))void refresh();
  void persistPanel();
}
onDisplayLanguageChange(()=>{document.documentElement.lang=getDisplayLocale();localize(document);});

async function boot(){
 applyAppearance(document.documentElement);
 await initDisplayLanguage();
 document.documentElement.lang=getDisplayLocale();localize(document);
 const ctx=await send<{ok:boolean;windowId:number;tabId:number;documentId:string;floating:boolean;fullscreen:boolean;active:boolean}>({type:'panelContext'});
 if(!ctx?.ok){workspaceFailed('context',new Error('panel-context-unavailable'));return;}
 panelDocumentId=ctx.documentId;
 const library=await send<{ok:boolean;vaultId:string|null}>({type:'listKnowledge'});libraryId=library?.vaultId??null;
 panelWindow=ctx.windowId;panelTabId=ctx.tabId;floating=ctx.floating;inVideoFullscreen=ctx.fullscreen;
 activePanel=ctx.active;setChatActive(activePanel);
 const mode=document.getElementById('panel-mode')!,modeLabel=floating?message('切换为固定侧栏'):message('切换为浮动面板');mode.innerHTML=uiIcon(floating?'dock':'float');setLocalizedAttribute(mode,'title',modeLabel);setLocalizedAttribute(mode,'aria-label',modeLabel);
 const snapshot=(await browser.storage.session.get(panelStateKey(panelWindow)))[panelStateKey(panelWindow)] as PanelSnapshot|undefined;
 const stored=snapshot?.vaultId===libraryId?snapshot:undefined;
 if(stored){savedScroll=stored.scroll??{};reviewQueue=stored.reviewQueue??[];reviewIdx=stored.reviewIdx??0;revealed=!!stored.revealed;definitionRevealed=!!stored.definitionRevealed;previousView=stored.previousView??'list';(document.getElementById('search') as HTMLInputElement).value=stored.search??'';}
 if(stored?.reviewSession)reviewSession=stored.reviewSession;else reviewQueue=[];
 knowledgeQueue=stored?.knowledgeQueue??[];
 if(stored?.article)articleLearning.restore(stored.article);
 returnedVideo=stored?.returnedVideo??null;
 restoreReturnedVideo=!!returnedVideo;
 const hash=location.hash.slice(1);switchView(isPanelView(hash)?hash:isPanelView(stored?.view)?stored.view:'subs');
 if(currentView==='settings'&&snapshot?.settingsAi)settingsView.showAi(true);
 await restoreChat(stored?.chat);
 if(stored?.video){await pollSubs();videoWorkspace.restore(stored.video);}
 // 启动时不由可见性事件打断恢复；就绪后按实际可见性同步聊天状态。
 ready=activePanel;syncReader();setChatActive(activePanel&&document.visibilityState!=='hidden');document.body.inert=!activePanel;
 workspaceInitialized=true;
 void syncLibraryOnActivity();
 browser.runtime.onMessage.addListener((m:unknown)=>{const v=m as {type?:string;windowId?:number;tabId?:number;mode?:string;view?:unknown;origin?:string;at?:number};if(v.type==='pd-popup-outside'&&v.windowId===panelWindow&&v.origin==='page'){document.dispatchEvent(new CustomEvent('pd-popup-outside',{detail:{at:v.at}}));return;}if(v.type==='pd-panel-closed'&&v.windowId===panelWindow){closePanelSelectionActions();void restoreChat();return;}if(v.type==='pd-panel-view'&&v.windowId===panelWindow){activePanel=v.mode===(floating?'floating':'fixed')&&(!floating||v.tabId===panelTabId);closePanelSelectionActions();setChatActive(false);restoreVersion++;ready=false;releaseReader();document.body.inert=true;if(activePanel)void restorePanel(v.view).catch(error=>workspaceFailed('restore',error));}});
 void consumeEntryFocus();
 if(floating)void send({type:'panelReady'});
 browser.runtime.onMessage.addListener((m:unknown)=>{const v=m as {type?:string;tabId?:number;fullscreen?:boolean};if(v.type==='pd-panel-fullscreen'&&v.tabId===panelTabId)inVideoFullscreen=!!v.fullscreen;});
}
let restoreVersion=0;
async function restorePanel(view?:unknown) {
  const version=++restoreVersion;
  ready=false;document.body.inert=true;setChatActive(false);
  const snapshot=(await browser.storage.session.get(panelStateKey(panelWindow)))[panelStateKey(panelWindow)] as PanelSnapshot|undefined;
  const s=snapshot?.vaultId===libraryId?snapshot:undefined;
  if(version!==restoreVersion)return;
  if(s) {
    savedScroll=s.scroll??{};previousView=s.previousView??'list';
    reviewQueue=s.reviewQueue??[];reviewIdx=s.reviewIdx??0;revealed=!!s.revealed;definitionRevealed=!!s.definitionRevealed;
    reviewSession=s.reviewSession??{category:'vocab',returnTo:'list'};knowledgeQueue=s.knowledgeQueue??[];
    if(!s.reviewSession)reviewQueue=[];
    if(s.article)articleLearning.restore(s.article);
    returnedVideo=s.returnedVideo??null;
    restoreReturnedVideo=!!returnedVideo;
    (document.getElementById('search') as HTMLInputElement).value=s.search??'';
    if(isPanelView(view))switchView(view);else if(isPanelView(s.view))switchView(s.view);
    if(currentView==='settings'&&s.settingsAi)settingsView.showAi(true);
    if(currentView==='review')renderReview();
    setChatActive(activePanel);await restoreChat(s.chat);
    if(version!==restoreVersion)return;
    if(s.video){await pollSubs();videoWorkspace.restore(s.video);}
    currentMain()?.scrollTo(0,savedScroll[currentView]??0);
  }
  if(version!==restoreVersion)return;
  if(!s && isPanelView(view))switchView(view);
  workspaceFailureStage='';setChatActive(activePanel&&document.visibilityState!=='hidden');ready=true;syncReader();document.body.inert=false;
  await consumeEntryFocus();
  void syncLibraryOnActivity();
}
document.addEventListener('visibilitychange',()=>{syncReader();if(!ready)return;if(document.visibilityState==='hidden'){closePanelSelectionActions();void saveDraft(true);void persistPanel();setChatActive(false);}else {setChatActive(activePanel);void syncLibraryOnActivity();}});
browser.windows.onFocusChanged.addListener(windowId => {if(windowId===panelWindow)void syncLibraryOnActivity();});
void boot().catch(error=>workspaceFailed('boot',error));
