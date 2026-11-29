import { iconButton, actionMenu, labelIcon, uiIcon } from '@/shared/uiControls';
import { t as tr, localize, onDisplayLanguageChange , message, setText, setLocalizedAttribute, materialLabel, scopeLabel, type UiText } from '@/shared/i18n';
import { knowledgeFromAnswer, type KnowledgeRecord } from '@/shared/knowledge';
import { knowledgeEditor } from './knowledgeView';
import {
  CHAT_MATERIAL_BUDGET_CHARS,
  CHAT_QUESTION_MAX_CHARS,
  SELECTION_MATERIAL_LABELS,
  buildSegments,
  materialFromCandidate,
  normalizeArticleUrl,
  parseAnswerCitations,
  pickDefaultSegment,
  snapshotChars,
  type ChatMessageRecord,
  type ChatRecordView,
  type MaterialPayload,
  type QuoteRef,
  type SelectionCandidate,
  type SourceDescriptor,
} from '@/shared/chat';
import {
  CHAT_PORT_NAME,
  type ChatActiveResult,
  type ChatEnsureResult,
  type ChatPortEvent,
  type ChatPortMessage,
  type ChatRecentItem,
  type ChatSourceInfo,
  type ChatTickResult,
  type SelectionCandidateResult,
  type SubtitleCueView,
  type SubViewState,
} from '@/shared/messages';
import { videoContextUrl } from '@/shared/vocab';
import { fmtClock } from '@/shared/cues';
import { createDeleteButton } from '@/shared/deleteButton';
import { panelTransportFailure } from '@/shared/panel';

export interface ChatViewDeps {
  getActiveView(): string;
  switchView(view: string): void;
  openAiSettings(): void;
  title(value: string | UiText): void;
}

interface ChatScope {
  snapshotVersion: number;
  segmentIndex: number;
}

// ---- 基础工具 -------------------------------------------------------------------

function send<T>(msg: unknown): Promise<T | null> {
  return new Promise((resolve) => {
    const failed = (reason: unknown) => {
      console.warn('[pd] chat transport failed', { type: (msg as {type?:string}).type, reason: panelTransportFailure(reason) });
      resolve(null);
    };
    try {
      const pending = browser.runtime.sendMessage({ ...(msg as object), windowId: chatWindowId, editId: chatRecord?.editId }, (r: unknown) => {
        const error = browser.runtime.lastError;
        if (error) failed(error.message); else resolve((r as T) ?? null);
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

const ERROR_LABEL: Record<string, string> = {
  'commit-failed': '保存失败，内容已保留，请重试',
  'invalid-config': '请在设置中检查 AI 接口与模型',
  permission: '请在设置中重新保存 AI 配置并允许访问服务地址',
  'no-key': '尚未配置 API key',
  auth: 'API key 无效或无权限',
  'rate-limit': '请求过于频繁',
  network: '网络错误',
  http: '服务返回异常',
  'bad-response': '响应无法解析（可重试）',
  timeout: '等待超时（可重试）',
  'no-material': '材料缺失',
  busy: '当前对话已有回答在生成',
  'material-changed': '材料已改变，请按当前材料重新提问',
  'question-too-long': '问题超过 {limit} 字',
  'empty-question': '先输入问题',
};

// ---- 状态 -----------------------------------------------------------------------

let deps: ChatViewDeps | null = null;

let chatWindowId = -1;
let chatId = '';
let restoreState: 'loading' | 'ready' | 'error' = 'loading';
let historyOpen = false;
const generating = new Set<string>();
let sending: string | null = null;
let submittedInput = '';
let submittedQuoteKey = '';
let chatTabId: number | null = null;
// 内容脚本发起 chatEnsure 时由 background 记账的来源标签页（无 tabs 权限，
// tab.url 读不到，只能拿账面 tabId 回验）
let chatSourceTabId: number | null = null;
function noteSourceTab(r: { sourceTabId?: number | null } | null | undefined): void {
  chatSourceTabId = typeof r?.sourceTabId === 'number' ? r.sourceTabId : null;
}
let chatSource: SourceDescriptor | null = null;
let chatRecord: ChatRecordView | null = null;
let chatQuote: QuoteRef | null = null;
let chatSegmentIndex = 0;
let retainedOnly = false;
let autoScroll = true;
let messageScrollTop=0;
let port: ReturnType<typeof browser.runtime.connect> | null = null;
let subscribedKey: string | null = null;
let pendingAskFocus = false; // 从字幕列表带入引用后聚焦输入
let panelActive = true;
let operation = 0;
export interface ChatViewSnapshot {chatId:string;materialVersion:number|null;quoteKey:string;segmentIndex:number;historyOpen:boolean;retainedOnly:boolean;autoScroll:boolean;top:number}
export function snapshotChat():ChatViewSnapshot {const list=document.getElementById('chat-list');return {chatId,materialVersion:chatRecord?.activeSnapshotVersion??null,quoteKey:JSON.stringify(chatQuote),segmentIndex:chatSegmentIndex,historyOpen,retainedOnly,autoScroll,top:list?.clientHeight?list.scrollTop:messageScrollTop};}
export function setChatActive(active:boolean) {panelActive=active;if(!active)operation++;}
export async function restoreChat(snapshot?:ChatViewSnapshot) {
  const op = ++operation;
  restoreState='loading';
  renderChat();
  const r=await send<ChatActiveResult>({type:'chatActive'});
  if(op !== operation || !panelActive) return;
  restoreState=r?.ok?'ready':'error';
  if(!r?.ok||!r.chat){renderChat();return;}
  noteSourceTab(r);
  await acceptRecord(r.chat,false);
  (document.getElementById('chat-input') as HTMLTextAreaElement).value=r.chat.draft??'';
  if(snapshot?.chatId===chatId&&snapshot.materialVersion===(r.chat.activeSnapshotVersion??null)&&snapshot.quoteKey===JSON.stringify(chatQuote)){chatSegmentIndex=snapshot.segmentIndex;historyOpen=snapshot.historyOpen;retainedOnly=snapshot.retainedOnly;autoScroll=snapshot.autoScroll;messageScrollTop=snapshot.top;}
  renderChat();
  if(snapshot?.chatId===chatId&&!snapshot.autoScroll)document.getElementById('chat-list')!.scrollTop=snapshot.top;
}

// ---- 长连接 ---------------------------------------------------------------------

function connectPort(): void {
  if (port) return;
  try {
    port = browser.runtime.connect({ name: CHAT_PORT_NAME });
  } catch {
    port = null;
    return;
  }
  port.onMessage.addListener((ev: unknown) => onPortEvent(ev as ChatPortEvent));
  port.onDisconnect.addListener(() => {
    port = null;
    subscribedKey = null;
  });
  if (chatId) subscribe(chatId);
}

function subscribe(chatId: string): void {
  connectPort();
  if (!port) return;
  if (subscribedKey === chatId) return;
  subscribedKey = chatId;
  try {
    port.postMessage({ type: 'chat-subscribe', chatId } satisfies ChatPortMessage);
  } catch {
    /* ignore */
  }
}

function portSend(m: ChatPortMessage): void {
  connectPort();
  if (!port) {
    sending = null;
    inlineError(message('连接不可用，请重试'));
    return;
  }
  try {
    port.postMessage(m);
  } catch {
    port = null;
    sending = null;
    inlineError(message('连接中断，请重试'));
  }
}

function onPortEvent(ev: ChatPortEvent): void {
  if (!ev) return;
  if (ev.type === 'chat-active') {
    if (ev.active) generating.add(ev.chatId); else generating.delete(ev.chatId);
  } else if (ev.type === 'chat-ev') {
    if (ev.kind === 'start' || ev.kind === 'delta') generating.add(ev.chatId); else generating.delete(ev.chatId);
  }
  renderGenerationState();
  if (ev.type === 'chat-ack') {
    onAck(ev);
    return;
  }
  if (ev.type === 'chat-active') {
    if (ev.chatId === chatId && (ev.active || chatRecord?.messages.some(msg => msg.state === 'streaming'))) void reloadRecord();
    return;
  }
  if (ev.type !== 'chat-ev') return;
  if (ev.chatId !== chatId) return; // 其它来源：不动当前视图
  if (!chatRecord) {
    void reloadRecord();
    return;
  }
  const msg = chatRecord.messages.find((m) => m.requestId === ev.requestId);
  if (!msg) {
    void reloadRecord();
    return;
  }
  msg.text = ev.text;
  if (ev.kind === 'delta' || ev.kind === 'start') msg.state = 'streaming';
  else if (ev.kind === 'done') {
    msg.state = 'done';
    (msg as ChatMessageRecord & { saved?: boolean }).saved = ev.saved === true;
  } else if (ev.kind === 'stopped') msg.state = 'stopped';
  else if (ev.kind === 'error' || ev.kind === 'interrupted') {
    msg.state = ev.kind;
    msg.errorKind = ev.errorKind;
  }
  if (ev.kind === 'delta' && updateStreamingMessage(msg)) {
    renderInputState();
    renderGenerationState();
    return;
  }
  renderMessages();
  renderInputState();
  renderGenerationState();
}

function inlineError(text: string | UiText): void {
  const box = document.getElementById('chat-meta-error');
  if (box) {
    setText(box,text);
    box.hidden = false;
  }
}

/** 失败信息保留到重试或下一次操作：新操作开始时清除。 */
function clearInlineError(): void {
  document.getElementById('chat-settings')!.hidden = true;
  const box = document.getElementById('chat-meta-error');
  if (box) {
    box.textContent = '';
    box.hidden = true;
  }
}

// ---- 记录与材料 -------------------------------------------------------------------

async function reloadRecord(): Promise<void> {
  if (!chatId) return;
  const id = chatId, op = operation;
  const r = await send<ChatActiveResult>({ type: 'chatActive' });
  if (r?.ok && r.chat && id === chatId && op === operation) { noteSourceTab(r); await acceptRecord(r.chat); }
}

function resetCitePanel(): void {
  const panel = document.getElementById('chat-cite-panel');
  if (panel) { panel.hidden = true; panel.textContent = ''; }
}

// 草稿写回防抖：键入路径 400ms 尾沿合并；离开页面 / 发送 / 切面板模式显式 flush
let draftTimer: ReturnType<typeof setTimeout> | null = null;
export function saveDraft(flush = false): Promise<void> {
  if (!panelActive || !chatRecord) return Promise.resolve();
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = null; }
  if (!flush) {
    draftTimer = setTimeout(() => { draftTimer = null; void saveDraft(true); }, 400);
    return Promise.resolve();
  }
  const input = document.getElementById('chat-input') as HTMLTextAreaElement;
  return send({ type: 'chatSetDraft', chatId, draft: input.value.slice(0, 8000) }).then(() => {});
}

async function acceptRecord(record: ChatRecordView, revealQuote = true): Promise<void> {
  if(!panelActive)return;
  const changed = chatId !== record.id || chatRecord?.editId !== record.editId;
  if (changed) {
    resetCitePanel();
    chatQuote = null;
    chatSegmentIndex = 0;
    retainedOnly = false;
    (document.getElementById('chat-input') as HTMLTextAreaElement).value = record.draft ?? '';
  }
  // 迟到的旧快照不回退终态：同一回答（同 requestId）已完成/停止/出错时，
  // 生成中每 1.5s 的兜底拉取可能在完成前读取、完成后返回，不能把端口事件
  // 已落定的终态改回“生成中”；新尝试（requestId 变化）整体采纳
  for (const m of record.messages) {
    if (m.role !== 'assistant' || m.state !== 'streaming') continue;
    const local = chatRecord?.messages.find((x) => x.id === m.id);
    if (local && local.requestId === m.requestId && local.state && local.state !== 'streaming') m.state = local.state;
  }
  chatId = record.id;
  chatRecord = record;
  chatSource = record.source;
  syncTickKey(record);
  if (record.pendingQuote && JSON.stringify(record.pendingQuote)!==JSON.stringify(chatQuote)) {
    chatQuote = record.pendingQuote;
    const snap = latestSnapshot();
    if (snap) chatSegmentIndex = pickDefaultSegment(buildSegments(snap.blocks, snap.source.sourceType), chatQuote.blockIds[0] ?? null);
    if(revealQuote){pendingAskFocus = true;deps?.switchView('chat');}
  }
  if(!record.pendingQuote)chatQuote=null;
  subscribe(chatId);
  renderChat();
  renderGenerationState();
}

let polling = false;
// 轮询瘦身：先比对 chatTick 身份签名，变化才发全量 chatActive（整条会话记录）
let tickKey = '';
let tickGenerating = false;
function syncTickKey(chat: ChatRecordView): void {
  tickKey = `${chat.id}|${chat.editId ?? ''}|${chat.updatedAt}|${JSON.stringify(chat.pendingQuote ?? null)}|done`;
}
async function pollChatSource(): Promise<void> {
  if (polling || !panelActive) return;
  const op = operation;
  polling = true;
  try {
    const t = await send<ChatTickResult>({ type: 'chatTick' });
    if (op !== operation) return;
    // generating 参与签名：生成中每轮 tick 都全量拉取（端口事件丢失时的
    // 兜底流式）；true→false 翻转时无论签名是否相同都再拉一次收尾，
    // 端口事件丢失也能在完成后的第一轮轮询内取回终态
    const generating = !!t && t.ok && t.generating;
    const key = t?.ok ? `${t.chatId}|${t.editId ?? ''}|${t.updatedAt}|${t.pendingQuoteKey}|${generating ? 'gen' : 'done'}` : '';
    const changed = generating !== tickGenerating || key !== tickKey;
    tickGenerating = generating;
    if (changed) {
      const r = await send<ChatActiveResult>({ type: 'chatActive' });
      if (op !== operation) return;
      if (r?.ok && r.chat) {
        noteSourceTab(r);
        syncTickKey(r.chat);
        if (r.chat.editId !== chatRecord?.editId || r.chat.id !== chatId || JSON.stringify(r.chat.pendingQuote??null)!==JSON.stringify(chatQuote) || r.chat.updatedAt !== chatRecord?.updatedAt) {
          await acceptRecord(r.chat);
        }
      }
    }
    if (historyOpen) void refreshHistory();
  } finally { polling = false; }
}

/** 附加选区候选（菜单入口与字幕列表直接附加共用）：材料+焦点，成功聚焦输入框。 */
export async function attachSelectionCandidate(candidate: SelectionCandidate, opts: { tabId?: number } = {}): Promise<boolean> {
  const op = operation;
  clearInlineError();
  const built = materialFromCandidate(candidate);
  if (!built) { inlineError(message('选区内容无法附加，请重新选择')); return false; }
  const r = await send<ChatEnsureResult>({
    type: 'chatEnsure', chatId, source: candidate.source, material: built.material, quote: built.quote,
  });
  if (r?.ok && r.chat && op === operation) {
    noteSourceTab(r);
    if (typeof opts.tabId === 'number') chatTabId = opts.tabId;
    chatSegmentIndex = 0;
    pendingAskFocus = true;
    await acceptRecord(r.chat);
    deps?.switchView('chat');
    return true;
  }
  if (op === operation) inlineError(message('附加失败，材料未改变'));
  return false;
}

/** 候选是否仍与当前页面/视频轨道一致（导航、切视频、换轨道后失效）。 */
function candidateStale(c: SelectionCandidate, info: ChatSourceInfo | null): boolean {
  if (!info) return true;
  if (normalizeArticleUrl(c.pageUrl) !== normalizeArticleUrl(info.pageUrl ?? '')) return true;
  if (c.source.sourceType === 'youtube') {
    const nowVideo = info.source?.video;
    const candVideo = c.source.video;
    if (!nowVideo || !candVideo) return true;
    if (nowVideo.videoId !== candVideo.videoId || nowVideo.trackId !== candVideo.trackId) return true;
  }
  return false;
}

async function attachMaterial(kind: 'page' | 'selection' | 'video'): Promise<void> {
  const op = operation;
  clearInlineError();
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (typeof tab?.id !== 'number') { inlineError(message('找不到当前页面，请重试')); return; }
  if (kind === 'selection') {
    const [info, got] = await Promise.all([
      tabSend<ChatSourceInfo>(tab.id, { type: 'blc-chat-source' }),
      send<SelectionCandidateResult>({ type: 'selectionCandidateGet', tabId: tab.id }),
    ]);
    if (op !== operation) return;
    if (!info) { inlineError(message('无法连接当前页面，请刷新后重试')); return; }
    if (!got?.ok) { inlineError(message('选区信息读取失败，请重试')); return; }
    const candidate = got.candidate;
    if (!candidate) { inlineError(selectionMissingReason(info)); return; }
    if (candidateStale(candidate, info)) { inlineError(message('选区与当前页面不一致，请重新选择')); return; }
    await attachSelectionCandidate(candidate, { tabId: tab.id });
    return;
  }
  const info = await tabSend<ChatSourceInfo>(tab.id, { type: 'blc-chat-source' });
  if (op !== operation) return;
  if (!info) { inlineError(message('无法连接当前页面，请刷新后重试')); return; }
  if (!info.source || (kind === 'video' && info.source.sourceType !== 'youtube') || (kind === 'page' && info.source.sourceType === 'youtube')) {
    inlineError(info.source ? (kind === 'video' ? message('当前页面没有可附加的视频字幕') : message('当前页面无法附加材料，仍可直接提问')) : (info.hint ? message(info.hint) : message('当前页面无法附加材料，仍可直接提问')));
    return;
  }
  const material = await tabSend<{ material: MaterialPayload | null }>(tab.id, { type: 'blc-chat-material' });
  if (op !== operation) return;
  if (!material) { inlineError(message('材料提取失败，请重试')); return; }
  if (!material.material) {
    // 提取失败 ≠ 没有选区：按来源给出实际原因
    inlineError(info.hint ? message(info.hint) : (kind === 'video' ? message('字幕尚未就绪，稍后再试') : message('未识别到可附加的正文')));
    return;
  }
  const r = await send<ChatEnsureResult>({ type: 'chatEnsure', chatId, source: info.source, material: material.material });
  if (r?.ok && r.chat && op === operation) { noteSourceTab(r); chatTabId = tab.id; chatQuote = null; chatSegmentIndex = 0; await acceptRecord(r.chat); }
  else if (op === operation) inlineError(message('附加失败，材料未改变'));
}

/** 无候选的实际原因（页面能力而非“选区丢失”）。 */
function selectionMissingReason(info: ChatSourceInfo): UiText {
  if (info.source?.sourceType === 'youtube' && !info.source.video?.trackId) return message('字幕尚未就绪，等字幕出现后再选择');
  if (info.source?.sourceType === 'x') return message('还没有可用选区：在目标帖子里选择文字');
  return message('还没有可用选区：在页面或字幕中选择文字');
}

async function newConversation(): Promise<void> {
  const op = ++operation;
  clearInlineError();
  const r = await send<{ ok: boolean; chat: ChatRecordView }>({ type: 'chatNew' });
  if (r?.ok && op === operation) { historyOpen = false; await acceptRecord(r.chat); }
}

function renderGenerationState(): void {
  const tab = document.querySelector('[data-view="chat"]');
  if (tab) {
    const label = generating.size ? message('AI 问答 · 生成中') : message('AI 问答');
    setLocalizedAttribute(tab,'title',label);
    setLocalizedAttribute(tab,'aria-label',label);
    tab.toggleAttribute('data-generating',!!generating.size);
  }
}

// ---- 发送 / 停止 / 重试 ----------------------------------------------------------

function latestSnapshot() {
  return chatRecord?.snapshots.find(s => s.version === chatRecord?.activeSnapshotVersion) ?? null;
}

function currentSegments() {
  const snap = latestSnapshot();
  if (!snap) return null;
  const chars = snapshotChars(snap.blocks);
  if (chars <= CHAT_MATERIAL_BUDGET_CHARS) {
    return { overBudget: false, snap, segments: [{ index: 0, label: snap.label, blocks: snap.blocks }] };
  }
  return {
    overBudget: true,
    snap,
    segments: buildSegments(snap.blocks, snap.source.sourceType),
  };
}

function scopeOf(msg: ChatMessageRecord): ChatScope | null {
  const user = chatRecord?.messages.find(
    (m) => m.role === 'user' && m.turnId === msg.turnId,
  );
  if (!user?.snapshotVersion) return null;
  return { snapshotVersion: user.snapshotVersion, segmentIndex: user.segmentIndex ?? 0 };
}

function validCitationIds(msg: ChatMessageRecord): Set<string> {
  const scope = scopeOf(msg);
  if (!scope || !chatRecord) return new Set();
  const snap = chatRecord.snapshots.find((s) => s.version === scope.snapshotVersion);
  if (!snap) return new Set();
  const chars = snapshotChars(snap.blocks);
  if (chars <= CHAT_MATERIAL_BUDGET_CHARS) {
    return new Set(snap.blocks.map((b) => b.id));
  }
  const segments = buildSegments(snap.blocks, snap.source.sourceType);
  const seg = segments[Math.min(scope.segmentIndex, segments.length - 1)];
  return new Set(seg ? seg.blocks.map((b) => b.id) : []);
}

async function doSend(): Promise<void> {
  const input = document.getElementById('chat-input') as HTMLTextAreaElement;
  const question = input.value.trim();
  if (!question) return;
  clearInlineError();
  if (question.length > CHAT_QUESTION_MAX_CHARS) {
    inlineError(message(ERROR_LABEL['question-too-long']!,{limit:CHAT_QUESTION_MAX_CHARS}));
    return;
  }
  if (!chatRecord || sending === chatId || chatRecord.messages.some(m => m.state === 'streaming')) return;
  const id = chatId;
  const snapshotVersion = latestSnapshot()?.version ?? 0;
  const quote = chatQuote;
  const segmentIndex = chatSegmentIndex;
  sending = id;
  const editId = chatRecord.editId;
  submittedInput = input.value;
  submittedQuoteKey = JSON.stringify(chatQuote);
  await saveDraft(true);
  if (id !== chatId || editId !== chatRecord?.editId) { if (sending === id) sending = null; return; }
  portSend({
    type: 'chat-send',
    chatId: id,
    windowId: chatWindowId, editId,
    question,
    quote,
    snapshotVersion,
    segmentIndex,
  });

}

function doStop(): void {
  if (chatId) portSend({ type: 'chat-stop', chatId });
}

function doRetry(turnId: string): void {
  if (chatId) portSend({ type: 'chat-retry', chatId, turnId, windowId: chatWindowId });
}

function onAck(
  payload: Extract<ChatPortEvent, { type: 'chat-ack' }>,
): void {
  if (sending === payload.chatId) sending = null;
  if (payload.chatId !== chatId || payload.editId && payload.editId !== chatRecord?.editId) return;
  if (!payload.ok) {
    if (payload.error === 'no-key') document.getElementById('chat-settings')!.hidden = false;
    inlineError(message(ERROR_LABEL[payload.error ?? ''] ?? '发送失败',{limit:CHAT_QUESTION_MAX_CHARS}));
    return;
  }
  if (!payload.editId) { void reloadRecord(); return; }
  chatId = payload.submittedChatId ?? chatId;
  subscribe(chatId);
  const input = document.getElementById('chat-input') as HTMLTextAreaElement;
  if (input.value === submittedInput) input.value = '';
  if (JSON.stringify(chatQuote) === submittedQuoteKey) chatQuote = null;
  pendingAskFocus = true;
  void reloadRecord();
}

// ---- 引用 -----------------------------------------------------------------------

async function openCitation(msg: ChatMessageRecord, blockId: string): Promise<void> {
  if (!chatRecord) return;
  const scope = scopeOf(msg);
  if (!scope) return;
  const snap = chatRecord.snapshots.find((s) => s.version === scope.snapshotVersion);
  const block = snap?.blocks.find((b) => b.id === blockId);
  if (!block || !snap) return;
  const isVideo = snap.source.sourceType === 'youtube';
  if (isVideo && typeof block.startMs === 'number') {
    const videoId = snap.source.video?.videoId;
    if (!videoId) return;
    // 复用 tabId + videoId 校验；原标签页已换视频则打开来源时间链接
    if (
      chatTabId !== null &&
      chatSource?.sourceType === 'youtube' &&
      chatSource.video?.videoId === videoId
    ) {
      const r = await tabSend<{ ok: boolean }>(chatTabId, {
        type: 'blc-sub-control',
        videoId,
        action: 'seek',
        timeMs: block.startMs,
      });
      if (r?.ok) {
        showCitationPanel(blockId, block.text, isVideo, true, snap.source);
        return;
      }
    }
    window.open(videoContextUrl(videoId, block.startMs), '_blank', 'noopener');
    showCitationPanel(blockId, block.text, isVideo, true, snap.source);
    return;
  }
  // 网页 / X：无 tabs 权限读不到 Tab.url，只能按账面 tabId 回验当前页面
  // 地址后再滚动定位；验证不过即显示保存原文
  let located = false;
  const sourceTabId = chatTabId ?? chatSourceTabId;
  if (typeof sourceTabId === 'number') {
    const info = await tabSend<ChatSourceInfo>(sourceTabId, { type: 'blc-chat-source' });
    if (info && normalizeArticleUrl(info.pageUrl ?? '') === normalizeArticleUrl(snap.source.url)) {
      const r = await tabSend<{ found: boolean }>(sourceTabId, {
        type: 'blc-chat-locate',
        text: block.text,
      });
      located = !!r?.found;
    }
  }
  showCitationPanel(blockId, block.text, isVideo, located, snap.source);
}

function showCitationPanel(blockId: string, text: string, isVideo: boolean, located: boolean, source: SourceDescriptor): void {
  const panel = document.getElementById('chat-cite-panel')!;
  panel.textContent = '';
  const head = el('div', 'cite-head');
  const title = el('span', undefined, message('引用 {id}',{id:blockId}));
  head.appendChild(title);
  if (!isVideo && !located) {
    head.appendChild(el('span', 'cite-state', message('页面已变化，显示保存的原文')));
  }
  const close = el('button', 'cite-close', '×');
  close.addEventListener('click', () => {
    panel.hidden = true;
  });
  head.appendChild(close);
  panel.appendChild(head);
  panel.appendChild(el('div', 'cite-text', text));
  if (source) {
    const link = el('a', 'cite-link', message('打开来源'));
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener';
    panel.appendChild(link);
  }
  panel.hidden = false;
}

// ---- 渲染 -----------------------------------------------------------------------

function renderChat(): void {
  if (!deps || deps.getActiveView() !== 'chat') return;
  renderHead();
  renderAttachment();
  renderMessages();
  renderInputState();
}

function renderHead(): void {
  const head = document.getElementById('chat-head')!;
  const top = head.scrollTop;
  head.textContent = '';
  const row = el('div', 'chat-meta');
  deps?.title(chatRecord?.title==='新对话'&&!chatRecord.messages.length ? message('空白对话标题') : chatRecord?.title ?? message('空白对话标题'));
  const create = iconButton('new', message('新对话'));
  create.onclick = () => void newConversation();
  const history = iconButton('history', message('历史'));
  history.onclick = () => { historyOpen = !historyOpen; renderChat(); };
  history.setAttribute('aria-expanded', String(historyOpen));
  const marked = iconButton(retainedOnly?'saved':'bookmark', message('只看本对话已标记回答'));
  marked.onclick = () => { retainedOnly = !retainedOnly; renderChat(); };
  marked.setAttribute('aria-pressed', String(retainedOnly));
  const actions = actionMenu(); actions.wrap.id = 'chat-actions';
  actions.menu.append(clearButton.element);
  actions.menu.addEventListener('beforetoggle', event => {
    if ((event as ToggleEvent).newState === 'closed') clearButton.reset();
  });
  row.append(create, history, marked, actions.wrap);
  head.appendChild(row);
  updateClearAction();
  historyList.hidden = !historyOpen;
  historyMeta.hidden = !historyOpen;
  head.append(historyMeta);
  head.append(historyList);
  head.scrollTop = top;
  if (historyOpen) void refreshHistory();
}

// ---- 附件区（输入框上方）：预览、焦点、超预算分段 -----------------------------------

let attachmentExpanded = false;

/** 当前材料预览摘要：选区显示原文，页面/字幕全文显示标题。 */
function attachmentSummary(snap: NonNullable<ReturnType<typeof latestSnapshot>>): string {
  if (SELECTION_MATERIAL_LABELS.has(snap.label)) {
    const focus = chatQuote?.expression || snap.blocks[0]?.text || '';
    return focus.replace(/\s+/g, ' ').trim() || snap.label;
  }
  return snap.source.title || snap.label;
}

function renderAttachment(): void {
  const zone = document.getElementById('chat-attachment')!;
  const chip = document.getElementById('chat-attachment-chip')!;
  const summary = document.getElementById('chat-attachment-summary')!;
  const kind = document.getElementById('chat-attachment-kind')!;
  const detail = document.getElementById('chat-attachment-detail')!;
  const focusRow = document.getElementById('chat-attachment-focus')!;
  const snap = latestSnapshot();
  if (!snap) {
    zone.hidden = true;
    detail.hidden = true;
    attachmentExpanded = false;
    renderSegments();
    return;
  }
  zone.hidden = false;
  setText(kind,materialLabel(snap.label));
  summary.textContent = attachmentSummary(snap);
  summary.title = attachmentSummary(snap);
  // 焦点（引用）行：当前材料内的关注点与已有释义
  focusRow.textContent = '';
  if (chatQuote) {
    const label = el('span', 'attach-focus-label', message('焦点：{text}', {text:chatQuote.expression || chatQuote.note || chatQuote.blockIds.join(', ')}));
    const remove = el('button', 'chat-tool', message('移除焦点'));
    remove.addEventListener('click', async () => {
      const op = operation;
      const r = await send<{ ok: boolean }>({ type: 'chatTakeQuote', chatId });
      if (op !== operation) return;
      if (r?.ok) { chatQuote = null; if (chatRecord) chatRecord.pendingQuote = null; renderChat(); }
      else inlineError(message('移除失败，请重试'));
    });
    focusRow.append(label, remove);
  }
  // 展开详情：实际材料 + 上下文 + 来源 + 已有释义（长内容有界滚动）
  if (attachmentExpanded) {
    detail.textContent = '';
    const meta = el('div', 'attach-meta');
    const link = el('a', 'attach-source', snap.source.title || snap.source.url);
    link.href = snap.source.url; link.target = '_blank'; link.rel = 'noopener';
    meta.append(el('span', undefined, message('{label} · {count} 块', {label:materialLabel(snap.label),count:snap.blocks.length})), link);
    if (chatQuote?.definition) meta.append(el('span', undefined, message('已有释义：{text}',{text:chatQuote.definition.slice(0,120)})));
    detail.append(focusRow, meta);
    const body = el('div', 'attach-blocks');
    for (const b of snap.blocks) {
      body.append(el('p', 'attach-block', typeof b.startMs === 'number' ? `${fmtClock(b.startMs)} · ${b.text}` : b.text));
    }
    detail.append(body);
    detail.hidden = false;
  } else detail.hidden = true;
  chip.setAttribute('aria-expanded', String(attachmentExpanded));
  renderSegments();
}

const historyList = el('div', 'chat-recent-list');
const historyMeta = el('div', 'chat-history-meta');
const historyTotal = el('span');
historyTotal.setAttribute('role', 'status');
historyMeta.append(historyTotal);
const historyRows = new Map<string, { item: HTMLElement; open: HTMLButtonElement; dispose():void }>();
let historyRequest = 0;
const clearButton = createDeleteButton({ buttonText: '清空', onDelete: () => void clearConversation() });
async function refreshHistory(): Promise<void> {
  const request = ++historyRequest;
  const r = await send<{ ok: boolean; chats: ChatRecentItem[] }>({ type: 'chatRecent' });
  if (request !== historyRequest) return;
  if (!r?.ok) { if (!historyRows.size) setText(historyList, message('历史加载失败，请重试')); return; }
  setText(historyTotal, message('历史 · {count} 个对话',{count:r.chats.length}));
  if (!historyRows.size) historyList.textContent = '';
  const ids = new Set(r.chats.map(c => c.chatId));
  for (const [id, row] of historyRows) if (!ids.has(id)) { row.dispose();row.item.remove(); historyRows.delete(id); }
  for (const c of r.chats) {
    let row = historyRows.get(c.chatId);
    if (!row) {
      const item = el('div', 'chat-recent-row');
      const open = el('button', 'chat-tool');
      const error = el('span', 'chat-delete-error'); error.setAttribute('role', 'status');
      open.addEventListener('click', async () => {
        if (chatId === c.chatId) return;
        const op = ++operation;
        const selected = await send<{ ok: boolean; chat: ChatRecordView }>({ type: 'chatSelect', chatId: c.chatId });
        if (selected?.ok && op === operation) { historyOpen = false; await acceptRecord(selected.chat); }
        else if (!selected?.ok) setText(error, message('切换失败，请重试'));
      });
      const remove = createDeleteButton({ onDelete: () => {
        remove.setDisabled(true); error.textContent = '';
        const current = chatId === c.chatId;
        const op = current ? ++operation : operation;
        void send<{ ok: boolean }>({ type: 'chatDelete', chatId: c.chatId }).then(async result => {
          if (!result?.ok) { remove.setDisabled(false); setText(error, message('删除失败，请重试')); return; }
          historyRequest++;
          remove.dispose();item.remove(); historyRows.delete(c.chatId);
          setText(historyTotal, message('历史 · {count} 个对话',{count:historyRows.size}));
          if (current && op === operation) {
            const active = await send<ChatActiveResult>({ type: 'chatActive' });
            if (active?.ok && active.chat && op === operation) { noteSourceTab(active); await acceptRecord(active.chat); }
          }
          if (!historyRows.size) setText(historyList, message('还没有历史对话'));
        });
      } });
      item.append(open, remove.element, error); row = { item, open, dispose:remove.dispose }; historyRows.set(c.chatId, row);
    }
    setText(row.open, message('{title} · {count} 问',{title:c.title,count:c.questions}));
    if (!row.item.isConnected) historyList.append(row.item);
  }
  if (!r.chats.length) setText(historyList, message('还没有历史对话'));
}

function renderSegments(): void {
  // 超预算分段选择放在附件区：预览与发送范围一致
  const box = document.getElementById('chat-segments')!;
  box.textContent = '';
  if (!chatRecord) return;
  const cur = currentSegments();
  if (!cur || !cur.overBudget || !cur.segments.length) return;
  const label = el('div', 'seg-label', message('材料超出单次预算，选择讨论范围：'));
  box.appendChild(label);
  const row = el('div', 'seg-row');
  for (const seg of cur.segments) {
    const b = el('button', seg.index === chatSegmentIndex ? 'seg on' : 'seg', scopeLabel(seg.label));
    b.addEventListener('click', () => {
      chatSegmentIndex = seg.index;
      renderChat();
    });
    row.appendChild(b);
  }
  box.appendChild(row);
}

function assistantStateChip(msg: ChatMessageRecord): HTMLElement {
  if (msg.state === 'streaming') {
    return el('span', 'state streaming', msg.text ? message('生成中…') : message('正在准备回答'));
  }
  if (msg.state === 'stopped') return el('span', 'state stopped', message('已停止'));
  if (msg.state === 'interrupted') return el('span', 'state stopped', message(msg.errorKind === 'truncated' ? '回答达到长度上限' : '已中断'));
  if (msg.state === 'error') {
    return el('span', 'state error', message('失败：{error}', {error:message(ERROR_LABEL[msg.errorKind ?? ''] ?? '服务返回异常',{limit:CHAT_QUESTION_MAX_CHARS})}));
  }
  const saved = (msg as ChatMessageRecord & { saved?: boolean }).saved;
  const chip=el('span','state done',saved===false?message('已回答（未保存）'):'');
  chip.hidden=saved!==false;
  return chip;
}

function renderAnswerText(box: HTMLElement, msg: ChatMessageRecord): void {
  const valid = validCitationIds(msg);
  for (const token of parseAnswerCitations(msg.text)) {
    if (token.type === 'text') {
      box.appendChild(document.createTextNode(token.text));
      continue;
    }
    if (valid.has(token.id)) {
      const b = el('button', 'cite', `[${token.id}]`);
      setLocalizedAttribute(b, 'title', message('点击查看 / 跳转到原文'));
      b.addEventListener('click', () => void openCitation(msg, token.id));
      box.appendChild(b);
    } else {
      box.appendChild(document.createTextNode(`[${token.id}]`));
    }
  }
}

/** 流式 delta 快路径：该条消息 DOM 已在列表时只更新状态 chip 与正文。 */
function updateStreamingMessage(msg: ChatMessageRecord): boolean {
  if (!deps || deps.getActiveView() !== 'chat' || !msg.requestId) return false;
  const item = document.querySelector<HTMLElement>(`#chat-list [data-request-id="${CSS.escape(msg.requestId)}"]`);
  if (!item) return false;
  item.querySelector('.a-head .state')?.replaceWith(assistantStateChip(msg));
  const body = el('div', 'a-text');
  renderAnswerText(body, msg);
  if (msg.state === 'streaming' && !msg.text) body.appendChild(el('span', 'pending', '……'));
  item.querySelector('.a-text')?.replaceWith(body);
  if (autoScroll) {
    const list = document.getElementById('chat-list');
    if (list) list.scrollTop = list.scrollHeight;
  }
  return true;
}

let knowledgeRead = 0;
let knowledgeDirty=true;
function setKnowledgeAction(button:HTMLButtonElement,id:string) {
  button.dataset.record=id;
  labelIcon(button,id?'library':'save',message(id?'查看知识点':'保存知识点'));
}

async function refreshKnowledgeButtons() {
  const nodes=[...document.querySelectorAll<HTMLElement>('#chat-list .knowledge-save')];
  if(!nodes.length||deps?.getActiveView()!=='chat')return;
  knowledgeDirty=false;
  const version=++knowledgeRead;
  const result=await send<{ok:boolean;vaultId:string|null;records:KnowledgeRecord[]}>({type:'listKnowledge'});
  if(version!==knowledgeRead || deps?.getActiveView()!=='chat')return;
  const records=new Map<string,string>();
  if(result?.ok)for(const record of result.records){
    if('chatId' in record.origin)records.set(JSON.stringify([record.origin.chatId,record.origin.messageId]),record.id);
  }
  for(const node of nodes){
    if(!node.isConnected)continue;
    const button=node.querySelector<HTMLButtonElement>(':scope > button')!;
    if(!result?.ok || node.dataset.owner!==(result.vaultId??'')){
      delete button.dataset.record;
      labelIcon(button,'reset',message('重试'));button.disabled=false;continue;
    }
    setKnowledgeAction(button,records.get(node.dataset.origin!)??'');button.disabled=false;
  }
}

function renderMessages(): void {
  if (!deps || deps.getActiveView() !== 'chat') return;
  const list = document.getElementById('chat-list')!;
  let hasNewKnowledgeButtons=false;
  const knowledgeTools = new Map([...list.querySelectorAll<HTMLElement>('.knowledge-save')].map(node => [node.dataset.origin, node]));
  list.textContent = '';
  document.getElementById('view-chat')!.classList.toggle('is-empty', !chatRecord?.messages.length);
  // 附加成功 / 带入引用后的聚焦：空白对话也必须消费
  if (pendingAskFocus) {
    pendingAskFocus = false;
    (document.getElementById('chat-input') as HTMLTextAreaElement)?.focus();
  }
  const msgs = chatRecord?.messages ?? [];
  if (!msgs.length) {
    if (restoreState === 'loading') {
      const loading=el('p','chat-hint',message('正在读取对话…'));
      loading.setAttribute('role','status');list.append(loading);
    } else if (restoreState === 'error') {
      const error=el('div','chat-hint',message('加载失败，请重试'));
      const retry=el('button',undefined,message('重试'));retry.onclick=()=>void restoreChat();
      error.append(retry);list.append(error);
    }
    return;
  }
  const items: ChatMessageRecord[] = [];
  if (retainedOnly) {
    for (const m of msgs) {
      if (m.role === 'assistant' && m.retained) {
        const user = msgs.find((x) => x.role === 'user' && x.turnId === m.turnId);
        if (user) items.push(user);
        items.push(m);
      }
    }
    if (!items.length) {
      list.appendChild(el('div', 'chat-hint', message('还没有保留的解释。回答完成后点“保留解释”存档。')));
      return;
    }
  } else {
    items.push(...msgs);
  }
  for (const m of items) {
    const item = el('div', `msg ${m.role}`);
    if (m.role === 'user') {
      if (m.scopeLabel) item.appendChild(el('div', 'scope', message('[范围：{scope}]',{scope:scopeLabel(m.scopeLabel)})));
      item.appendChild(el('div', 'q', m.text));
      if (m.quote?.expression) {
        item.appendChild(el('div', 'quote-ref', message('引用：{text}',{text:m.quote.expression})));
      }
    } else {
      // 流式中的消息带请求标记：delta 快路径只更新这一条，不重建列表
      if (m.state === 'streaming' && m.requestId) item.dataset.requestId = m.requestId;
      const headRow = el('div', 'a-head');
      headRow.appendChild(assistantStateChip(m));
      if (m.state === 'streaming' && m.requestId && m.requestId === chatRecord?.localRequestId) {
        const stop = el('button', 'mini', message('停止'));
        stop.addEventListener('click', doStop);
        headRow.appendChild(stop);
      } else if (m.state === 'error' || m.state === 'interrupted' || m.state === 'stopped') {
        const retry = el('button', 'mini', message('重试'));
        retry.addEventListener('click', () => doRetry(m.turnId));
        headRow.appendChild(retry);
      }
      item.appendChild(headRow);
      const body = el('div', 'a-text');
      renderAnswerText(body, m);
      if (m.state === 'streaming' && !m.text) {
        body.appendChild(el('span', 'pending', '……'));
      }
      item.appendChild(body);
      const answerTools=el('div','answer-tools');
      if (m.state === 'done' || m.state === 'stopped') {
        const retain = iconButton(m.retained?'saved':'bookmark',m.retained ? message('取消保留') : message('保留解释'));
        retain.setAttribute('aria-pressed',String(!!m.retained));
        retain.addEventListener('click', async () => {
          if (!chatId) return;
          await send({
            type: 'chatRetain',
            chatId,
            messageId: m.id,
            retained: !m.retained,
          });
          m.retained = !m.retained;
          renderMessages();
        });
        answerTools.append(retain);
      }
      item.append(answerTools);
      const content = chatRecord && knowledgeFromAnswer(chatRecord, m.id);
      if (content && chatRecord) {
        const origin=JSON.stringify([chatRecord.id,m.id]);
        const previous=knowledgeTools.get(origin);
        if(previous && previous.dataset.owner===(chatRecord.vaultId??'')){answerTools.append(previous);list.appendChild(item);continue;}
        const tools=el('div','knowledge-save');tools.dataset.origin=origin;
        const savedChatId = chatRecord.id, vaultId = chatRecord.vaultId ?? null;
        tools.dataset.owner=vaultId??'';hasNewKnowledgeButtons=true;
        const save=iconButton('save',message('保存知识点'));save.disabled=true;
        save.onclick = async () => {
          if(tools.querySelector('.knowledge-editor'))return;
          const id=save.dataset.record;
          if(id===undefined){void refreshKnowledgeButtons();return;}
          if(id){
            await browser.storage.session.set({[`knowledge-focus:${chatWindowId}`]:{id,vaultId}});
            if(tools.isConnected && deps?.getActiveView()==='chat')deps.switchView('knowledge');
            return;
          }
          knowledgeEditor(tools, content, async (title, body) => {
            const result = await send<{ ok: boolean; record: {id:string}; existing: boolean }>({ type: 'saveKnowledge', chatId: savedChatId, messageId: m.id, title, body, vaultId });
            if (!result?.ok) return false;
            setKnowledgeAction(save,result.record.id);
            void refreshKnowledgeButtons();
            return true;
          });
        };
        tools.append(save);answerTools.append(tools);
      }
    }
    list.appendChild(item);
  }
  if(hasNewKnowledgeButtons||knowledgeDirty)void refreshKnowledgeButtons();
  const listEl = document.getElementById('chat-list')!;
  listEl.scrollTop = autoScroll ? listEl.scrollHeight : messageScrollTop;
}

function updateClearAction(): void {
  const empty = !chatId && !chatQuote && !latestSnapshot() && !(document.getElementById('chat-input') as HTMLTextAreaElement).value;
  clearButton.setDisabled(empty);
  const actions = document.getElementById('chat-actions');
  if (actions) actions.hidden = empty;
}

function renderInputState(): void {
  const input = document.getElementById('chat-input') as HTMLTextAreaElement | null;
  const starters = document.getElementById('chat-starters')!;
  if (!input) return;
  starters.textContent = '';
  if (latestSnapshot() && !chatRecord?.messages.length) {
    for (const promptKey of ['解释这句','梳理观点','举例说明']) {
      const b = el('button', 'starter', message(promptKey));
      b.addEventListener('click', () => {
        const prompt=tr(promptKey);
        input.value = chatQuote?.expression
          ? `${prompt}：${chatQuote.expression}`
          : tr('{prompt}（材料中你最关注的部分）',{prompt});
        input.focus();
        updateCount();
      });
      starters.appendChild(b);
    }
  }
  const streaming = !!chatRecord?.messages.some(m => m.state === 'streaming');
  document.getElementById('chat-send')!.hidden = streaming;
  document.getElementById('chat-stop')!.hidden = !streaming || !chatRecord?.localRequestId;
  updateCount();
  updateClearAction();
}

function updateCount(): void {
  const input = document.getElementById('chat-input') as HTMLTextAreaElement | null;
  const count = document.getElementById('chat-count');
  if (!input || !count) return;
  (document.getElementById('chat-send') as HTMLButtonElement).disabled = !input.value.trim();
  const n = input.value.length;
  count.hidden = n === 0;
  setText(count, n > CHAT_QUESTION_MAX_CHARS ? message('{count} / {limit}（超限）',{count:n,limit:CHAT_QUESTION_MAX_CHARS}) : n ? `${n} / ${CHAT_QUESTION_MAX_CHARS}` : message('Enter 发送，Shift + Enter 换行'));
  count.classList.toggle('over', n > CHAT_QUESTION_MAX_CHARS);
}

async function clearConversation(): Promise<void> {
  const op = ++operation;
  clearButton.setDisabled(true);
  const r = await send<{ ok: boolean }>({ type: chatId ? 'chatClear' : 'chatNew', chatId });
  if (op !== operation) return;
  if (!r?.ok) { clearButton.setDisabled(false); inlineError(message('清空失败，请重试')); return; }
  const active = await send<ChatActiveResult>({ type: 'chatActive' });
  if (active?.ok && active.chat && op === operation) { noteSourceTab(active); await acceptRecord(active.chat); }
}

// ---- 字幕列表「问 AI」入口 ---------------------------------------------------------

export async function subtitleAskAi(subs: SubViewState, cue: SubtitleCueView, focus?: { expression: string; definition: string | null; tabId: number }): Promise<void> {
  if (!subs.videoId || !subs.trackId) return;
  const source: SourceDescriptor = {
    sourceType: 'youtube',
    sourceKey: `yt:${subs.videoId}`,
    title: subs.title || subs.videoId,
    url: `https://www.youtube.com/watch?v=${subs.videoId}`,
    video: {
      videoId: subs.videoId,
      trackId: subs.trackId,
      trackKind: subs.trackKind === 'asr' ? 'asr' : 'manual',
      trackLang: subs.trackLang,
    },
  };
  if (focus) {
    await attachSelectionCandidate({
      at: Date.now(), pageUrl: source.url, text: focus.expression, kind: 'word', expression: focus.expression,
      lang: subs.trackLang, source, cue: { index: cue.id, text: cue.text, startMs: cue.startMs, endMs: cue.endMs },
      ...(focus.definition ? { definition: focus.definition } : {}),
    }, {tabId:focus.tabId});
    return;
  }
  const material: MaterialPayload = {
    label: '当前轨道完整字幕',
    blocks: subs.cues.map((c, i) => ({
      id: `p${i + 1}`,
      text: c.id === cue.id && cue.zh ? `${c.text}\n${cue.zh}` : c.text,
      startMs: c.startMs,
      endMs: c.endMs,
    })),
  };
  const quote: QuoteRef = {
    blockIds: [`p${cue.id + 1}`],
    note: `${fmtClock(cue.startMs)} · ${cue.text.slice(0, 80)}`,
  };
  const r = await send<ChatEnsureResult>({
    type: 'chatEnsure',
    source,
    material,
    quote,
  });
  if (!r?.ok) return;
  noteSourceTab(r);
  // 未发送引用留在会话中，直到提交或明确移除；容器切换不会消费它。
  if (r.chat) await acceptRecord(r.chat);
  deps?.switchView('chat');
}

// ---- 附加菜单：按来源显示入口，附加选区显示候选摘要 -----------------------------------

let attachMenuBusy = false;
async function refreshAttachMenu(): Promise<void> {
  if (attachMenuBusy) return;
  attachMenuBusy = true;
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    const tabId = typeof tabs[0]?.id === 'number' ? tabs[0]!.id : null;
    const info = tabId === null ? null : await tabSend<ChatSourceInfo>(tabId, { type: 'blc-chat-source' });
    const got = tabId === null ? null : await send<SelectionCandidateResult>({ type: 'selectionCandidateGet', tabId });
    const sourceType = info?.source?.sourceType;
    // 菜单按来源显示对应入口：视频页不显示“附加页面”，非视频页不显示“附加视频字幕”
    (document.getElementById('chat-attach-page') as HTMLElement).hidden = sourceType === 'youtube';
    (document.getElementById('chat-attach-video') as HTMLElement).hidden = sourceType !== 'youtube';
    const summary = document.getElementById('chat-attach-selection-summary')!;
    const candidate = got?.ok ? got.candidate : null;
    if (candidate && info && !candidateStale(candidate, info)) {
      setText(summary,message('{source} · {text}',{source:message(candidate.source.sourceType==='youtube'?'视频字幕':candidate.source.sourceType==='x'?'X 帖子':'网页'),text:`${candidate.text.replace(/\s+/g,' ').slice(0,40)}${candidate.text.length>40?'…':''}`}));
    } else {
      setText(summary, candidate ? message('选区与当前页面不一致，请重新选择') : selectionMissingReason(info ?? ({ type: 'blc-chat-source-info', source: null, canMaterial: false, hint: '', pageUrl: '' } satisfies ChatSourceInfo)));
    }
  } finally {
    attachMenuBusy = false;
  }
}

// ---- 生命周期 ---------------------------------------------------------------------

export function initChatView(d: ChatViewDeps): void {
  deps = d;
  browser.runtime.onMessage.addListener((event: unknown) => {
    const type=(event as {type?:string})?.type;
    if (type === 'vault-changed' && chatRecord?.messages.some(m => m.state === 'streaming' && m.requestId !== chatRecord?.localRequestId)) void reloadRecord();
    if(type==='knowledge-changed'||type==='vault-changed'){knowledgeDirty=true;void refreshKnowledgeButtons();}
  });
  for (const [id, label] of [['chat-stop','停止'],['chat-attachment-remove','移除材料']] as const) {
    const button = document.getElementById(id)!;
    button.innerHTML=uiIcon(id==='chat-stop'?'stop':'close');
    setLocalizedAttribute(button,'title',message(label));
    setLocalizedAttribute(button,'aria-label',message(label));
  }
  const attachments = document.getElementById('chat-attachments') as HTMLDetailsElement;
  attachments.addEventListener('toggle', () => { if (attachments.open) void refreshAttachMenu(); });
  for (const kind of ['page', 'selection', 'video'] as const) document.getElementById(`chat-attach-${kind}`)?.addEventListener('click', () => { attachments.open = false; void attachMaterial(kind); });
  document.getElementById('view-chat')?.addEventListener('click', e => { if (!attachments.contains(e.target as Node)) attachments.open = false; });
  attachments.addEventListener('keydown', e => { if (e.key === 'Escape') { attachments.open = false; attachments.querySelector('summary')?.focus(); } });
  // 附件区：预览点击原位展开；× 移除材料及焦点、保留问题
  document.getElementById('chat-attachment-chip')?.addEventListener('click', () => {
    attachmentExpanded = !attachmentExpanded;
    renderAttachment();
  });
  document.getElementById('chat-attachment-remove')?.addEventListener('click', async () => {
    const op = operation;
    clearInlineError();
    const r = await send<{ ok: boolean; chat: ChatRecordView }>({ type: 'chatRemoveMaterial', chatId });
    if (r?.ok && op === operation) { chatQuote = null; chatSegmentIndex = 0; attachmentExpanded = false; resetCitePanel(); await acceptRecord(r.chat); }
    else if (op === operation) inlineError(message('移除失败，请重试'));
  });
  document.getElementById('chat-settings')?.addEventListener('click', () => deps?.openAiSettings());
  void browser.windows.getCurrent().then(w => {
    chatWindowId = w.id ?? -1;
    connectPort();
    void pollChatSource();
    setInterval(() => void pollChatSource(), 1500);
  });
  window.addEventListener('pagehide', () => { void saveDraft(true); port?.disconnect(); });
  const input = document.getElementById('chat-input') as HTMLTextAreaElement | null;
  const resize = document.getElementById('chat-resize')!;
  let resizing: { y: number; height: number } | null = null;
  resize.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    resizing = { y: e.clientY, height: input!.offsetHeight };
    resize.setPointerCapture(e.pointerId);
  });
  resize.addEventListener('pointermove', e => {
    if (resizing) input!.style.height = `${Math.max(40, resizing.height + resizing.y - e.clientY)}px`;
  });
  resize.addEventListener('lostpointercapture', () => { resizing = null; });
  resize.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Home') return;
    e.preventDefault();
    input!.style.height = `${e.key === 'Home' ? 40 : Math.max(40, input!.offsetHeight + (e.key === 'ArrowUp' ? 20 : -20))}px`;
  });
  input?.addEventListener('input', () => {
    updateCount();
    void saveDraft();
    updateClearAction();
  });
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      void doSend();
    }
  });
  document.getElementById('chat-send')?.addEventListener('click', () => void doSend());
  document.getElementById('chat-stop')?.addEventListener('click', doStop);
  const list = document.getElementById('chat-list');
  list?.addEventListener('scroll', () => {
    if (!list || !list.clientHeight) return;
    messageScrollTop=list.scrollTop;
    const nearBottom = list.scrollTop + list.clientHeight >= list.scrollHeight - 60;
    autoScroll = nearBottom;
    const btn = document.getElementById('chat-latest');
    if (btn) btn.hidden = nearBottom;
  });
  document.getElementById('chat-latest')?.addEventListener('click', () => {
    const l = document.getElementById('chat-list');
    if (l) {
      autoScroll = true;
      l.scrollTop = l.scrollHeight;
      const btn = document.getElementById('chat-latest');
      if (btn) btn.hidden = true;
    }
  });
}

export function chatViewEnter(): void {
  connectPort();
  renderChat();
  void pollChatSource();
}

export function chatViewLeave(): void {
  const list=document.getElementById('chat-list');
  if(list?.clientHeight)messageScrollTop=list.scrollTop;
  void saveDraft(true);
}
