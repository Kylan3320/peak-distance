import './chat.css';
import {
  AI_PRESETS,
  aiReasoningOptions,
  defaultAiProfile,
  normalizeAiBaseUrl,
  supportsAiFast,
  validateAiProfile,
  type AiProfile,
  type AiProvider,
  type AiReasoningEffort,
} from '@/shared/aiConfig';
import { openAiModels, sameEndpoint, withModel } from '@/shared/aiSettingsView';
import { runAgentTurn, agentCapabilities, type AgentMode } from './agent-provider';
import { readAgentPermissions, type SettingsTarget } from './agent-settings';
import { isSearchSuggestions } from '@/shared/chat';
import { mountSearchSuggestions } from './search-suggestions';
import { readDeepSeekAnswer, type VoiceProvider } from './voice';
import { createVoicePanel, spokenMessages, withSpokenMessages, type VoiceMode } from './voice-chat';
import {
  inferMode,
  modeLabels,
  namedProvider,
  offerText,
  resultsMarkup,
  type Mode,
} from './chat-agent-ui';
import {
  buildChatMessages,
  buildSegments,
  editChatMaterial,
  emptyChat,
  historyForTurn,
  parseAnswerCitations,
  refreshChatHistory,
  type ChatFileRef,
  type ChatMessageRecord,
  type ChatSourceRef,
  type ChatRecord,
  type MaterialSnapshotRecord,
  type QuoteRef,
} from '@/shared/chat';
import { chatToVaultRecord, type VaultChatRecord } from '@/shared/vault';
import { appendTurn, answerPoint, attach } from './chat-record';
import type { LibraryItem, MobileChat, mountLibrary } from './library';
import { fmtClock } from '@/shared/cues';
import { uiIcon } from '@/shared/uiControls';
import { captureModelMenu, enableHistorySwipe } from './chat-motion';
import { controlFeedback } from './control-motion';
import { icon } from './icons';
import { visibleMessages, versionsOf, regenerateAnswer, selectAnswer, branchAt } from './answer-turns';
import { copyAnswer, createSourceSheet, formatAnswer, isKeyError, webAddress } from './answer-view';
import { layoutComposer } from './composer-layout';
import { icon as mobileIcon } from './icons';

export interface ChatItem {
  videoId: string;
  title: string;
  trackId: string;
  trackLang: string;
  trackKind: 'manual' | 'asr';
  startMs: number;
  endMs: number;
  text: string;
  translation?: string;
  word?: string;
  definition?: string;
  cueCount?: number;
}
type Call = (method: string, payload: Record<string, unknown>) => Promise<any>;
interface ChatContext {
  call: Call;
  notify(message: string): void;
  openSource(item: LibraryItem): void;
  openSettings(target?: SettingsTarget): Promise<boolean>;
  openLearning?(id: string): boolean;
  currentCue?(): ChatItem | null;
  cues?(): ChatItem[];
  library: ReturnType<typeof mountLibrary>;
}

type Profile = Omit<AiProfile, 'apiKey'> & { configured?: boolean };
interface Services {
  active: AiProvider;
  profiles: Partial<Record<AiProvider, Profile>>;
}
const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const uid = () => crypto.randomUUID();
const waveform =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4m4-8v12m4-15v18m4-15v12m4-8v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const effortNames = { '': '默认', off: '关闭', low: '低', high: '高', max: '最高' };
const icons = (action: string, glyph: Parameters<typeof uiIcon>[0], label: string, extra = '') =>
  `<button type="button" class="pdc-icon" data-action="${action}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" ${extra}>${uiIcon(glyph)}</button>`;
function profileFor(state: Services, id: AiProvider): Profile {
  const base = defaultAiProfile(id);
  return state.profiles[id]
    ? { ...base, ...state.profiles[id] }
    : { ...base, ...(id === 'openai' ? { model: 'gpt-6.1-sol', reasoningEffort: 'high' as const } : {}) };
}
function asConfig(profile: Profile): AiProfile {
  return { ...profile, apiKey: '' };
}

function toItem(
  mat: MaterialSnapshotRecord | undefined,
  quote?: QuoteRef,
  blockId?: string,
): LibraryItem | null {
  if (!mat) return null;
  const withSentence = mat.label === '词句与字幕' || mat.label === '词句与原句';
  const block =
    mat.blocks.find(
      (b) => b.id === (blockId || (quote?.expression && withSentence ? 'p2' : quote?.blockIds[0])),
    ) || mat.blocks[0];
  if (!block || !/^https?:\/\//i.test(mat.source.url)) return null;
  const item = {
    title: mat.source.title,
    url: mat.source.url,
    text: block.text,
    word: quote?.expression,
    definition: quote?.definition,
  };
  return mat.source.video && block.startMs !== undefined
    ? { ...item, ...mat.source.video, startMs: block.startMs, endMs: block.endMs ?? block.startMs }
    : item;
}

export function mountChat(host: HTMLElement, context: ChatContext) {
  const { library, notify } = context;
  const call: Call = (method, payload) => context.call(method, payload);
  let services: Services = { active: 'openai', profiles: {} };
  let ready = false;
  let savingModel = Promise.resolve();
  const serviceReady = call('learning.services', {}).then((state) => {
    services = state;
    ready = true;
  });
  function profile() {
    return profileFor(services, services.active);
  }
  function serviceLabel() {
    return profile().configured ? AI_PRESETS[services.active].label : '未配置';
  }
  const updateState = (state: Services) => {
    services = state;
    document.dispatchEvent(new CustomEvent('learningserviceschange', { detail: state }));
    render();
  };
  async function saveProfile(provider: AiProvider, next: Profile, newKey = '', requireKey = false) {
    next.baseUrl = normalizeAiBaseUrl(next.baseUrl);
    const error = validateAiProfile({ ...next, apiKey: newKey || 'stored' });
    if (error) throw Error(error);
    updateState(await call('learning.save', { provider, profile: next, newKey, requireKey }));
  }
  document.addEventListener('learningserviceschange', (event) => {
    const state = (event as CustomEvent<Services>).detail;
    if (state) {
      services = state;
      if (ready) render();
    }
  });
  function makeDialog(label: string, className: string) {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', label);
    dialog.className = className;
    document.body.append(dialog);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      back();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const b = dialog.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) back();
    });
    return dialog;
  }
  const question = makeDialog('字幕提问', 'pdc-dialog pdc-question chat-surface');
  const history = makeDialog('历史对话', 'pdc-dialog pdc-history');
  const sourceSheet = createSourceSheet(openCitation,notify);
  const page = document.createElement('div');
  page.className = 'pdc-page chat-surface';
  host.append(page);
  let pageEdit = emptyChat(),
    sheetEdit = emptyChat(),
    active = pageEdit;
  let afterSheet: ((resume: boolean) => void) | undefined;
  let menu: 'models' | 'tools' | 'cues' | null = null;
  let picker: ChatItem[] = [];
  let preview = false,
    deleting = '';
  let submitting = false;
  interface Operation {
    id: string;
    stopped: boolean;
    controller: AbortController;
    status: string;
    liveText: string;

  }
  const pending = new Map<string, Operation>();
  const drafts = new WeakMap<ChatRecord, { files: ChatFileRef[]; mode: Mode }>();
  function draftFor(record = active) {
    let d = drafts.get(record);
    if (!d) {
      d = { files: [], mode: 'auto' };
      drafts.set(record, d);
    }
    return d;
  }
  let expanded = false;
  let reading: AbortController | undefined;
  let voiceOpening = false;
  let liveCall: { owner: ChatRecord; panel: ReturnType<typeof createVoicePanel> } | undefined;
  let voiceChoice: { owner: ChatRecord; prompt: string; excerpt: string } | undefined;
  const voiceWrites = new WeakMap<ChatRecord, () => Promise<void>>();
  const imageUrls = new Map<string, string>();
  let imageOwner = '';
  async function previewImages(root: HTMLElement) {
    if (imageOwner !== active.id) {
      for (const url of imageUrls.values()) URL.revokeObjectURL(url);
      imageUrls.clear();
      imageOwner = active.id;
    }
    for (const img of root.querySelectorAll<HTMLImageElement>('img[data-image-id]')) {
      const id = img.dataset.imageId!;
      let url = imageUrls.get(id);
      if (!url) {
        try {
          const f = await library.readFile(id);
          if (!img.isConnected) continue;
          const bytes = Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0));
          url = imageUrls.get(id) || URL.createObjectURL(new Blob([bytes], { type: f.mime }));
          imageUrls.set(id, url);
        } catch {
          img.alt = '图片暂时无法读取';
          continue;
        }
      }
      img.src = url;
    }
  }
  const unsaved = new Map<string, {record:VaultChatRecord;answerId:string}>();
  const current = () => (question.open ? question : page);
  enableHistorySwipe(history, () =>
    current().querySelector<HTMLElement>('[data-action=history]')?.focus({ preventScroll: true }),
  );
  const findSnapshot = (record: VaultChatRecord, version: number | null | undefined) =>
    record.snapshots.find((s) => s.version === version);
  function stamp(item: LibraryItem) {
    return item.startMs === undefined
      ? ''
      : ' · ' +
          fmtClock(item.startMs) +
          (item.endMs !== undefined && item.endMs > item.startMs ? '–' + fmtClock(item.endMs) : '');
  }
  function pointId(messageId: string) {
    return 'answer-' + active.id + '-' + messageId;
  }
  async function revealService(provider?: AiProvider, needsKey = false) {
    menu = null;
    if (history.open) history.close();
    const saved = await context.openSettings({ section: 'service', provider, needsKey });
    if (saved) {
      services = await call('learning.services', {});
      render();
    }
    return saved;
  }
  function editableChat(stored?: MobileChat): ChatRecord {
    if (!stored) return emptyChat();
    const { localDraft, ...record } = structuredClone(stored);
    const edit: ChatRecord = { ...record, draft: localDraft?.question || '', pendingQuote: null };
    if (localDraft) attach(edit, localDraft.item);
    return edit;
  }
  function switchChat(record?: MobileChat) {
    liveCall?.panel.close();
    voiceChoice = undefined;
    const next = editableChat(record);
    if (question.open) sheetEdit = next;
    else pageEdit = next;
    active = next;
    expanded = false;
    preview = false;
    menu = null;
    render();
  }
  function citation(mat: MaterialSnapshotRecord, quote?: QuoteRef, messageId = '') {
    const item = toItem(mat, quote);
    return `<details class="pdc-citation"><summary>${uiIcon('paragraph')} ${escapeHtml(quote?.expression || mat.label)}${item ? stamp(item) : ''}</summary>
      <p>${escapeHtml(
        item?.text ||
          mat.blocks
            .filter((b) => !quote?.blockIds.length || quote.blockIds.includes(b.id))
            .map((b) => b.text)
            .join('\n'),
      )}</p>
      ${item ? `<button type="button" data-origin="${escapeHtml(messageId)}">${uiIcon('undo')}${item.videoId ? '回到原句' : '打开原文'}</button>` : ''}</details>`;
  }
  function messageHtml(m: ChatMessageRecord) {
    const record = active;
    if (m.role === 'user') {
      const snapshot = findSnapshot(record, m.snapshotVersion);
      return `<article class="pdc-user" data-message-id="${escapeHtml(m.id)}"><p>${escapeHtml(m.text)}</p>${snapshot ? citation(snapshot, m.quote, m.id) : ''}${resultsMarkup(m)}</article>`;
    }
    const busy = !!m.requestId && pending.get(record.id)?.id === m.requestId;
    const stopped = pending.get(record.id)?.stopped;
    const state = m.state === 'streaming' && !busy ? 'interrupted' : m.state;
    const q = record.messages.find((u) => u.role === 'user' && u.turnId === m.turnId);
    const mat = findSnapshot(record, q?.snapshotVersion);
    const body = formatAnswer(m, (slice) =>
      parseAnswerCitations(slice)
        .map((t) => {
          if (t.type === 'text') return escapeHtml(t.text);
          return toItem(mat, undefined, t.id) && mat?.blocks.some((b) => b.id === t.id)
            ? `<button class="pdc-cite-btn" type="button" data-block="${escapeHtml(t.id)}" data-origin="${escapeHtml(q?.id)}">[${escapeHtml(t.id)}]</button>`
            : '[' + escapeHtml(t.id) + ']';
        })
        .join(''),
    );
    let status = '';
    if (state === 'streaming')
      status = stopped ? '正在停止…' : pending.get(record.id)?.status || '正在回答…';
    if (state === 'interrupted') status = '回答已中断。';
    if (state === 'stopped') status = '已停止。';
    if (state === 'error') status = m.errorKind || '请求失败，请重试。';
    const retry = ['interrupted', 'stopped', 'error'].includes(state || '') && !busy;
    const saved = library.hasPoint(pointId(m.id));
    const versions = versionsOf(record,m), selected = versions.findIndex(v=>v.id === m.id);
    const target = m.agent?.provider || q?.agent?.provider;
    const auth = retry && !!target && isKeyError(m.errorKind);
    const configured = target && Object.hasOwn(AI_PRESETS,target) && profileFor(services,target as AiProvider).configured;
    if (auth && target && Object.hasOwn(AI_PRESETS,target))
      status = AI_PRESETS[target as AiProvider].label + (configured ? ' 密钥未通过验证。' : ' 还未配置密钥。');
    else if (state === 'error' && /超时|timed?\s*out|timeout/i.test(m.errorKind || ''))
      status = q?.agent?.mode === 'search' ? '这次搜索超时了。' : '这次请求超时了。';
    const recovery = auth ? (configured ? '更换密钥' : '配置并继续') : q?.agent?.mode === 'search' ? '重新搜索' : '重试';
    const disabled = pending.has(record.id) || submitting ? ' disabled' : '';
    const action = (name:string,label:string,svg:string,attrs='') =>
      '<button type="button" data-action="'+name+'" data-id="'+escapeHtml(m.id)+'" aria-label="'+escapeHtml(label)+'" title="'+escapeHtml(label)+'" '+attrs+'>'+svg+'</button>';
    const showTools = m.state === 'done' && !m.agent?.handoff;
    const tools = showTools ? [
      action('copy-answer','复制回答',uiIcon('copy')),
      q && !m.agent?.voice ? action('regenerate','重新生成回答',icon('replay'),disabled) : '',
      q && m.text.trim() ? action('point', saved ? '取消收藏回答' : '收藏回答', uiIcon(saved?'saved':'bookmark'), 'aria-pressed="'+saved+'"') : '',
      '<details class="answer-more"><summary aria-label="更多回答操作">'+uiIcon('more')+'</summary><div><button type="button" data-action="branch" data-id="'+escapeHtml(m.id)+'">'+icon('branch')+'从这里新建分支</button>'+
        (q && toItem(mat,q.quote) ? '<button type="button" data-action="collect-original" data-id="'+escapeHtml(q.id)+'">'+icon('book')+'收藏学习原句</button>' : '')+'</div></details>',
      body.sources.length ? '<button type="button" class="answer-sources" aria-haspopup="dialog" data-action="sources" data-id="'+escapeHtml(m.id)+'">'+uiIcon('globe')+'来源</button>' : '',
    ].join('') : '';
    const versionControl = (step:number,label:string) => {
      const version = versions[selected+step];
      return '<button type="button" aria-label="'+label+'" data-direction="'+(step>0?'next':'prev')+'" data-version="'+
        escapeHtml(version?.id || '')+'" '+(!version ? 'disabled' : disabled)+'>'+icon('back')+'</button>';
    };
    const versionBar = versions.length > 1 ? '<div class="answer-versions">'+versionControl(-1,'上一版回答')+
      '<span>'+ (selected+1)+' / '+versions.length+'</span>'+versionControl(1,'下一版回答')+'</div>' : '';
    return `<article class="pdc-answer" data-message-id="${escapeHtml(m.id)}" data-answer="${escapeHtml(m.id)}"><p>${body.html || (busy ? escapeHtml(pending.get(record.id)?.liveText || '') : '')}</p>${resultsMarkup(m)}${m.searchSuggestions ? '<div class="pd-search-suggestions"></div>' : ''}${status ? `<span role="status"${retry ? ' class="pd-answer-error"' : ''}>${retry ? icon('warning') : ''}${escapeHtml(status)}</span>` : ''}
      ${m.text.includes('访问权限中开启') || m.text.includes('读取学习库已关闭') ? '<button type="button" data-action="permissions">AI 访问权限</button>' : ''}
      ${retry ? `<button type="button" class="pd-recover" data-retry="${escapeHtml(m.id)}"${disabled}>${recovery}${icon(auth?'arrow':'replay')}</button>` : ''}
      ${m.agent?.handoff === 'live' && m.id === visibleMessages(record.messages).at(-1)?.id && services.active === 'deepseek' ? '<button type="button" data-action="dictate">录音转文字</button>' : ''}
      ${m.agent?.provider === 'deepseek' && m.state === 'done' && !m.agent.handoff ? icons('read-answer', 'speaker', '朗读回答', `data-id="${escapeHtml(m.id)}"`) : ''}
      ${tools || versionBar ? '<div class="answer-tools" role="group" aria-label="回答操作">'+tools+versionBar+'</div>' : ''}</article>`;
  }
  function modelOptions() {
    const p = profile(),
      preset = Object.values(AI_PRESETS).find((v) => v.baseUrl && sameEndpoint(v, p));
    const choices: [string, string][] =
      preset === AI_PRESETS.openai ? openAiModels.map(([a, b]) => [a, b]) : [];
    if (preset) choices.push([preset.model, preset.model]);
    if (!choices.some(([id]) => id === p.model)) choices.unshift([p.model, p.model]);
    return choices;
  }
  function menuHtml() {
    if (!menu) return '';
    if (menu === 'tools')
      return `<div class="pdc-menu pdc-tools chat-tool-menu" role="group" aria-label="附件与工具"><button type="button" data-action="pick-files">${mobileIcon('clip')}添加文件</button>${(['image', 'search', 'library'] as const).map((id) => `<button type="button" data-mode="${id}">${id === 'search' ? uiIcon('globe') : mobileIcon(id === 'library' ? 'book' : 'image')}${modeLabels[id]}</button>`).join('')}${context.currentCue?.() ? '<button type="button" data-action="attach-current">引用当前字幕</button>' : ''}
      ${context.cues?.().length ? '<button type="button" data-action="choose-cue">选择字幕</button>' : ''}</div>`;
    if (menu === 'cues')
      return `<div class="pdc-menu pdc-tools">${picker.map((item, i) => `<button type="button" data-cue="${i}"><time>${fmtClock(item.startMs)}</time>${escapeHtml(item.text)}</button>`).join('')}</div>`;
    const p = profile();
    const levels = Object.keys(aiReasoningOptions(p)) as AiReasoningEffort[];
    return `<div class="pdc-menu pdc-model-menu" aria-label="模型与推理强度"><div class="pdc-model-list">${modelOptions()
      .map(
        ([id, label]) =>
          `<button type="button" data-model="${escapeHtml(id)}" aria-pressed="${id === p.model}">${escapeHtml(label)}${id === p.model ? '<i class="selectionInk" aria-hidden="true"></i>' + uiIcon('check') : ''}</button>`,
      )
      .join('')}
      <details><summary>自定义模型</summary><div><input aria-label="模型 ID" placeholder="模型 ID" maxlength="200" autocapitalize="none" spellcheck="false">${icons('custom-model', 'check', '应用模型')}</div></details></div>
      ${levels.length ? `<div class="pdc-effort"><span>推理强度</span><div>${(['', ...levels] as const).map((id) => `<button type="button" data-effort="${id}" aria-pressed="${id === (p.reasoningEffort || '')}">${id === (p.reasoningEffort || '') ? '<i class="selectionInk" aria-hidden="true"></i>' : ''}${effortNames[id]}</button>`).join('')}</div></div>` : ''}
      <div class="pdc-model-error" role="alert"></div></div>`;
  }
  function syncComposer() {
    const root = current();
    const form = root.querySelector<HTMLElement>('.pd-agent-composer');
    const input = form?.querySelector<HTMLTextAreaElement>('.pdc-shell textarea');
    if (!form || !input) return;
    const draft = draftFor(), hasInput = !!active.draft.trim() || !!draft.files.length;
    const hints: Partial<Record<Mode,string>> = {search:'想查什么？', image:'描述你想生成的图片', library:'想找哪个词或句子？'};
    const hint = hints[draft.mode] ?? (active.messages.at(-1)?.agent?.handoff ? '回复…' : active.messages.length ? '' : '问点什么…');
    layoutComposer(form, input, expanded || hasInput || !!menu || draft.mode !== 'auto' || !!active.activeSnapshotVersion, hint);
    const send = form.querySelector<HTMLButtonElement>('.pdc-send');
    if (send) { send.disabled = !hasInput || submitting; send.hidden = !hasInput; }
    const mic = form.querySelector<HTMLButtonElement>('[data-action=voice]');
    if (mic) mic.hidden = hasInput;
  }
  function render() {
    const root = current();
    const settleMenu = captureModelMenu(root);
    const old = root.querySelector('textarea'),
      editing = old && document.activeElement === old;
    const caret = old?.selectionStart || 0;
    const oldLog = root.querySelector('.pdc-log');
    const logOffset =
      oldLog && oldLog.scrollHeight - oldLog.clientHeight - oldLog.scrollTop > 40 ? oldLog.scrollTop : null;
    const p = profile(),
      mat = findSnapshot(active, active.activeSnapshotVersion);
    const ref = mat ? toItem(mat, active.pendingQuote || undefined) : null;
    const suggestions =
      active.messages.length || !mat
        ? []
        : ref?.word
          ? ['解释这个词', '在这里怎么用？']
          : ['解释意思', '分析句子结构'];
    const prompt = !mat
      ? '有什么可以帮你？'
      : ref?.word
        ? '想问这个词什么？'
        : mat.label === '跨字幕选段'
          ? '想问这段什么？'
          : '想问这句什么？';
    const currentRequest = pending.get(active.id),
      draft = draftFor();
    const hasInput = !!active.draft.trim() || !!draft.files.length;
    const isExpanded = expanded || hasInput || !!menu || draft.mode !== 'auto' || !!mat;
    const label = modelOptions().find(([id]) => id === p.model)?.[1] || p.model;
    const note = active.id && library.chatNotes?.(active.id);
    const headButton = (action: string, name: string, title: string) => `<button type="button" data-action="${action}" aria-label="${title}">${mobileIcon(name)}</button>`;
    root.innerHTML = `<header class="pdc-head">${question.open ? headButton('return', 'back', '返回') : headButton('history', 'sidebar', '历史对话')}
      <h1>${active.messages.length ? escapeHtml(active.title) : ''}</h1>${!question.open && !active.messages.length ? headButton('settings', 'settings', '设置') : ''}${question.open ? headButton('history', 'sidebar', '历史对话') : ''}${active.messages.length ? headButton('new', 'compose', '新对话') : ''}</header>
      <div class="pdc-log ${active.messages.length ? '' : 'pdc-empty'}" role="log" aria-label="对话记录">
      ${active.messages.length ? visibleMessages(active.messages).map(messageHtml).join('') : `<div><h2>${prompt}</h2>${suggestions.map((q) => `<button type="button" data-suggestion="${q}">${q}</button>`).join('')}</div>`}
      ${note ? `<details class="pdc-citation"><summary>我的笔记</summary><p>${escapeHtml(note)}</p></details>` : ''}
      ${unsaved.has(active.id) ? '<button type="button" data-action="persist">回答尚未写入本机，重新保存</button>' : ''}</div>
      <form class="pdc-composer pd-agent-composer ${isExpanded ? 'expanded' : ''}">${menuHtml()}${
        mat
          ? `<div class="pdc-attachment"><button type="button" data-action="preview" aria-expanded="${preview}">${uiIcon('paragraph')}<span>${escapeHtml(ref?.word || ref?.text || mat.label)}</span>${ref?.startMs !== undefined ? '<time>' + fmtClock(ref.startMs) + '</time>' : ''}${uiIcon('expand')}</button>${icons('detach', 'close', '移除引用')}</div>
        ${preview ? `<div class="pdc-preview"><p>${escapeHtml(ref?.text || mat.blocks.map((b) => b.text).join('\n'))}</p>${ref ? `<button type="button" data-origin="">${ref.videoId ? '回到原句' : '打开原文'}</button>` : ''}</div>` : ''}`
          : ''
      }
      <div class="pdc-shell">${draft.files.length || draft.mode !== 'auto' ? `<div class="pd-drafts">${draft.files.map((f) => `<button type="button" data-drop="${escapeHtml(f.id)}" aria-label="移除 ${escapeHtml(f.name)}">${uiIcon('article')}${escapeHtml(f.name)}${uiIcon('close')}</button>`).join('')}${draft.mode !== 'auto' ? `<button type="button" data-mode="auto">${modeLabels[draft.mode]}${uiIcon('close')}</button>` : ''}</div>` : ''}<textarea rows="1" maxlength="4000" aria-label="输入问题">${escapeHtml(active.draft)}</textarea>
      ${icons('tools', 'add', '附件与工具', `aria-expanded="${menu === 'tools' || menu === 'cues'}"`)}
      <button type="button" class="pdc-model-button" data-action="models" aria-label="调整模型与推理强度" aria-expanded="${menu === 'models'}"><span>${escapeHtml(label)}</span>${p.reasoningEffort ? `<small>· ${effortNames[p.reasoningEffort]}</small>` : ''}${uiIcon('expand')}</button>
      ${supportsAiFast(p) ? icons('fast', 'bolt', 'Fast 按更高费率计费', `aria-pressed="${p.serviceTier === 'fast'}"`) : ''}
       ${currentRequest ? icons('stop', 'stop', '停止回答') : `<button type="button" data-action="voice" class="pdc-icon" aria-label="开始语音" ${hasInput ? 'hidden' : ''}>${waveform}</button><button type="submit" class="pdc-send" aria-label="发送" ${hasInput ? '' : 'hidden'} ${!submitting ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 7-7 7 7m-7-7v15"/></svg></button>`}</div></form>`;
    syncComposer();
    const log = root.querySelector<HTMLElement>('.pdc-log')!;
    if (voiceChoice?.owner === active) {
      log.classList.remove('pdc-empty');
      if (!active.messages.length) log.replaceChildren();
      const row = document.createElement('article');
      row.className = 'pdc-answer';
      const explanation = document.createElement('p');
      explanation.textContent = offerText('live', services.active, destinations('live'), []) +
        (voiceChoice.excerpt ? ' 本次会附上选中的原文：“' + voiceChoice.excerpt + '”。' : '');
      row.append(explanation);
      if (services.active === 'deepseek') {
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.action = 'dictate'; button.textContent = '录音转文字';
        row.append(button);
      }
      log.append(row);
    }
    if (liveCall?.owner === active) liveCall.panel.paint(root);
    if (voiceWrites.has(active)) {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.dataset.action = 'save-voice'; retry.textContent = '重新保存语音转写';
      log.append(retry);
    }
    log.scrollTop = logOffset ?? log.scrollHeight;
    settleMenu();
    void previewImages(root);
    for (const target of root.querySelectorAll<HTMLElement>('.pd-search-suggestions')) {
      const message = active.messages.find(
        (m) => m.id === target.closest<HTMLElement>('[data-answer]')?.dataset.answer,
      );
      if (message?.searchSuggestions)
        mountSearchSuggestions(target, message.searchSuggestions, (url) => {
          void call('open.link', { url }).catch((e) => notify(errorText(e)));
        });
    }
    if (editing && !history.open && !liveCall) {
      const input = root.querySelector('textarea');
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(caret, caret);
    }
  }
  function drawHistory() {
    const term = history.querySelector('input')!.value.trim().toLowerCase();
    const rows = library
      .listChats()
      .filter((s) => [s.title, ...s.messages.map((m) => m.text)].join('\n').toLowerCase().includes(term))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    history.querySelector<HTMLElement>('h2')!.hidden = !rows.length;
    history.querySelector('.pdc-history-rows')!.innerHTML = rows.length
      ? rows
          .map((r) =>
            deleting === r.id
              ? `<div class="pdc-delete"><span>删除这段对话？</span><button type="button" data-action="keep">取消</button><button type="button" data-delete="${escapeHtml(r.id)}">删除</button></div>`
              : `<div class="pdc-history-row"><button type="button" data-session="${escapeHtml(r.id)}" aria-current="${r.id === active.id}">${r.localDraft ? '草稿 · ' : ''}${escapeHtml(r.title)}</button>${icons('delete', 'trash', '删除对话', `data-id="${escapeHtml(r.id)}"`)}</div>`,
          )
          .join('')
      : `<p>${term ? '没有找到相关对话' : '还没有对话'}</p>`;
  }
  function openHistory() {
    liveCall?.panel.close();
    menu = null;
    deleting = '';
    history.innerHTML = `<header><label>${uiIcon('search')}<input type="search" aria-label="搜索对话" placeholder="搜索对话"></label>${icons('close-history', 'close', '关闭侧栏')}</header>
      <button type="button" data-action="new">${mobileIcon('compose')}新对话</button><h2>最近对话</h2><div class="pdc-history-rows"></div><footer><button type="button" data-action="settings">${mobileIcon('settings')}设置</button></footer>`;
    history.querySelector('input')!.oninput = drawHistory;
    drawHistory();
    history.showModal();
    history.querySelector<HTMLButtonElement>('[data-action=close-history]')!.focus();
  }
  function closeSheet(resume = true) {
    if (!question.open) return;
    if (liveCall?.owner === active) liveCall.panel.close();
    if (voiceChoice?.owner === active) voiceChoice = undefined;
    question.close();
    question.replaceChildren();
    menu = null;
    preview = false;
    active = pageEdit;
    render();
    const callback = afterSheet;
    afterSheet = undefined;
    callback?.(resume);
  }
  function back() {
    if (sourceSheet.back()) return true;
    if (history.open) history.close();
    else if (liveCall) liveCall.panel.close();
    else if (voiceChoice?.owner === active) { voiceChoice = undefined; render(); }
    else if (menu && (question.open || page.getClientRects().length)) {
      menu = null;
      render();
    } else if (question.open) closeSheet();
    else return false;
    return true;
  }
  function syncRecord(record: VaultChatRecord) {
    for (const edit of [pageEdit, sheetEdit]) {
      if (edit.id !== record.id) continue;
      refreshChatHistory(edit, { ...structuredClone(record), draft: '', pendingQuote: null });
    }
    if (active.id === record.id) render();
    if (history.open) drawHistory();
  }
  async function storeResult(record: VaultChatRecord, answerId:string) {
    try {
      const saved = await library.finishAnswer(record, answerId);
      unsaved.delete(record.id);
      if (saved) syncRecord(saved);
      return saved;
    } catch (e) {
      unsaved.set(record.id, {record,answerId});
      syncRecord(record);
      throw Error('保存回答失败：' + errorText(e));
    }
  }
  function quoteExcerpt(q: ChatMessageRecord, record: VaultChatRecord) {
    const mat = q.snapshotVersion ? findSnapshot(record, q.snapshotVersion) : undefined;
    const block = mat?.blocks.find((b) => q.quote?.blockIds.includes(b.id));
    return (block?.text || q.quote?.expression || '').trim().slice(0, 360);
  }
  function supported(mode: Mode, provider: AiProvider) {
    const capability = agentCapabilities(provider, profileFor(services, provider));
    if (mode === 'search') return capability.web;
    if (mode === 'dictation') return provider === 'deepseek' && capability.voice;
    if (mode === 'live' || mode === 'image' || mode === 'analysis' || mode === 'library')
      return capability[mode];
    return true;
  }
  function destinations(mode: Mode) {
    return (['openai', 'gemini', 'deepseek'] as AiProvider[]).filter((p) => supported(mode, p));
  }
  async function request(record: VaultChatRecord, answerId: string) {
    const a = record.messages.find((m) => m.id === answerId)!;
    const q = record.messages.find((m) => m.role === 'user' && m.turnId === a.turnId)!;
    const plan = q.agent || {},
      provider = (plan.provider as AiProvider) || services.active;
    const mode = plan.mode || 'auto',
      prompt = plan.operationText || q.text,
      p = profileFor(services, provider);
    const files = q.files || [],
      op: Operation = {
        id: a.requestId!,
        stopped: false,
        controller: new AbortController(),
        status: '正在准备',
        liveText: '',
      };
    pending.set(record.id, op);
    syncRecord(record);
    const update = (field: 'status' | 'liveText', value: string) => {
      if (op[field] === value || op.stopped) return;
      op[field] = value;
      if (active.id !== record.id) return;
      const el = current().querySelector<HTMLElement>('[data-answer="' + CSS.escape(a.id) + '"]');
      const target = el?.querySelector(field === 'status' ? '[role=status]' : 'p');
      if (target) target.textContent = value;
      if (field === 'status' && value === '正在录音') render();
    };
    const askSwitch = (operation: 'image' | 'analysis' | 'live') => {
      a.agent = {
        ...plan,
        handoff: operation,
        provider,
        operationText: prompt,
        fileIds: files.map((f) => f.id),
      };
      const fragment = quoteExcerpt(q, record);
      if (fragment) a.agent.operationText = prompt + '\n用户选中的原文节选：' + fragment;
      a.text =
        offerText(operation, provider, destinations(operation), files) +
        (fragment ? ' 本次还会附上这段原文：“' + fragment + '”。' : '');
    };
    a.agent = { ...plan, provider };
    a.files = [];
    a.sources = [];
    delete a.searchSuggestions;
    try {
      const perms = readAgentPermissions();
      if ((mode === 'search' && !perms.web) || (mode === 'library' && !perms.library)) {
        a.text =
          mode === 'search'
            ? '联网搜索已关闭。可以在 AI 访问权限中开启，或直接附上材料。'
            : '读取学习库已关闭。可以开启权限，或主动附上原句。';
      } else if (
        (mode === 'image' || mode === 'analysis' || mode === 'live') &&
        !supported(mode, provider)
      ) {
        askSwitch(mode);
      } else if (!p.configured) {
        throw Error('请先配置 ' + AI_PRESETS[provider].label + ' 的 API Key');

      } else {
        const same = provider === services.active && !plan.sendTo;
        const mat = same && q.snapshotVersion ? findSnapshot(record, q.snapshotVersion) : undefined;
        const segment = mat
          ? buildSegments(mat.blocks, mat.source.sourceType)[q.segmentIndex || 0] || null
          : null;
        const messages = buildChatMessages({
          responseLanguage: 'zh-Hans',
          snapshot: mat || null,
          segment,
          question: prompt,
          quote: same ? q.quote || null : null,
          history: same
            ? historyForTurn(
                visibleMessages(record.messages).filter((m) => m.agent?.provider === provider),
                q.turnId,
                q.snapshotVersion || 0,
              )
            : [],
        });
        messages[0]!.content +=
          '\n你是手机上的学习助手。仅按真实可用工具回答。联网搜索' +
          (perms.web ? '已开启' : '已关闭') +
          '，学习库' +
          (perms.library ? '可读' : '禁止检索') +
          '，其他对话' +
          (perms.chats ? '可读' : '禁止检索') +
          '。权限关闭且任务需要时请说明。';
        if (mode === 'library')
          messages[0]!.content += ' 本轮请调用 search_library 查找真实收藏并标注出处。';
        if (mode === 'materials') messages[0]!.content += ' 本轮只使用用户附入的材料。';
        const inputFiles = [];
        for (const ref of files) {
          op.controller.signal.throwIfAborted();
          inputFiles.push(await library.readFile(ref.id));
        }
        const permitted = { ...perms, ...(!same ? { library: false, chats: false } : {}) };
        const result = await runAgentTurn(
          {
            id: op.id,
            provider,
            profile: p,
            messages,
            files: inputFiles,
            mode: mode === 'library' ? 'auto' : (mode as AgentMode),
            permissions: permitted,
          },
          {
            call,
            signal: op.controller.signal,
            onStatus: (v) => update('status', v),
            onText: (v) => update('liveText', v),
            lookup: async (scope, query) => {
              if (!permitted[scope] || !readAgentPermissions()[scope]) throw Error('此项访问权限已关闭');
              return library.lookup(scope, query, record.id);
            },
          },
        );
        op.controller.signal.throwIfAborted();
        if (result.handoff) askSwitch(result.handoff.mode);
        else {
          a.text = result.text;
          const ids = new Map<string, string>();
          for (const artifact of result.artifacts) {
            const ref = await library.storeFile(artifact);
            ids.set(artifact.id, ref.id);
            a.files.push(ref);
          }
          a.sources = result.sources.map((src) => ({ ...src, id: ids.get(src.id) || src.id }));
          if (isSearchSuggestions(result.searchSuggestions)) a.searchSuggestions = result.searchSuggestions;
          if (!a.text && !a.files.length) throw Error('服务商没有返回可显示的结果');
        }
      }
      a.state = 'done';
    } catch (error) {
      a.state = 'error';
      a.errorKind = errorText(error);
      a.text = op.liveText;
    }
    if (op.stopped) {
      a.state = 'stopped';
      a.text = op.liveText;
      delete a.errorKind;
    }
    if (pending.get(record.id) !== op) return;
    pending.delete(record.id);
    record.updatedAt = Date.now();
    const saved = await storeResult(record, a.id);
    if (saved && active.id === saved.id && a.state === 'done' && versionsOf(saved,a).length > 1)
      controlFeedback(current().querySelector('[data-action="regenerate"][data-id="'+CSS.escape(a.id)+'"] svg'),'retry');
    return saved;
  }
  function selectedVoiceExcerpt(owner: ChatRecord) {
    const snapshot = findSnapshot(owner, owner.activeSnapshotVersion);
    return (snapshot?.blocks.find(b => owner.pendingQuote?.blockIds.includes(b.id))?.text ||
      owner.pendingQuote?.expression || '').trim().slice(0, 360);
  }

  async function beginVoice(mode: VoiceMode, provider: AiProvider, prompt = '', single = false, agreedExcerpt?: string) {
    const owner = active;
    if (voiceOpening || liveCall || pending.has(owner.id) || voiceWrites.has(owner)) return;
    voiceOpening = true;
    try {
      await serviceReady;
      if (active !== owner || document.hidden || !current().getClientRects().length) return;
      const excerpt = agreedExcerpt ?? selectedVoiceExcerpt(owner);
      if (!supported(mode, provider)) {
        voiceChoice = { owner, prompt, excerpt };
        if (owner.draft.trim() === prompt) owner.draft = '';
        menu = null; render(); return;
      }
      if (!profileFor(services, provider).configured && !await revealService(provider)) return;
      if (active !== owner || document.hidden || !current().getClientRects().length) return;
      const history = !single && provider === services.active ? historyForTurn(
        visibleMessages(owner.messages).filter(m => m.agent?.provider === provider), '', owner.activeSnapshotVersion || 0,
      ).slice(-2).map(h => h.question + '\n' + h.answer).join('\n').slice(-3000) : '';
      const context = [history, prompt, excerpt].filter(Boolean).join('\n');
      voiceChoice = undefined; menu = null;
      if (owner.draft.trim() === prompt) owner.draft = '';
      const target = provider as VoiceProvider;
      const panel = createVoicePanel(target, mode, context, call, (lines, dictated, error) => {
        liveCall = undefined;
        if (error) notify(error);
        if (dictated) { owner.draft = dictated; expanded = true; }
        const messages = mode === 'live' ? spokenMessages(lines, target) : [];
        if (messages.length) {
          let writing = false;
          const save = async () => {
            if (writing) return;
            writing = true;
            try {
              const latest = owner.id ? library.listChats().find(chat => chat.id === owner.id) : undefined;
              if (owner.id && !latest) { voiceWrites.delete(owner); return; }
              const record = withSpokenMessages(latest || chatToVaultRecord(owner), messages);
              await library.saveChat(record);
              owner.id = record.id; owner.title = record.title;
              voiceWrites.delete(owner);
              syncRecord(record);
            } finally { writing = false; }
          };
          voiceWrites.set(owner, save);
          void save().catch(e => { notify('保存语音转写失败：' + errorText(e)); if (active === owner) render(); });
        }
        if (active === owner) render();
      });
      liveCall = { owner, panel };
      reading?.abort();
      render();
      void panel.start();
    } finally { voiceOpening = false; }
  }
  async function submit(retryId?: string) {
    if (submitting || liveCall || voiceOpening || pending.has(active.id)) return;
    if (voiceWrites.has(active)) { notify('请先重新保存语音转写'); return; }
    if (!retryId && voiceChoice?.owner === active) {
      const answer = active.draft.trim(), choice = voiceChoice;
      if (/^(取消|算了|不用了|不用|不需要)[。！]?$/.test(answer)) {
        voiceChoice = undefined; active.draft = ''; render(); return;
      }
      const provider = namedProvider(answer, true);
      const recorded = services.active === 'deepseek' && /录音|转写/.test(answer);
      if (!provider && !recorded) { notify('请选择服务商、录音转写，或取消'); return; }
      if (provider && !supported('live', provider)) { notify('这家服务商不支持实时语音'); return; }
      active.draft = '';
      await beginVoice(recorded ? 'dictation' : 'live', recorded ? 'deepseek' : provider!, choice.prompt, true, choice.excerpt);
      return;
    }
    if (unsaved.has(active.id)) {
      notify('请先重新保存上一条回答');
      return;
    }
    if (!ready) await serviceReady;
    const edit = active,
      draft = draftFor(edit),
      record = structuredClone(chatToVaultRecord(edit));
    let a: ChatMessageRecord,
      localReply = '';
    if (retryId) {
      const prior = record.messages.find((m) => m.id === retryId && m.role === 'assistant');
      if (!prior) return;
      const original = record.messages.find(m => m.role === 'user' && m.turnId === prior.turnId);
      if (prior.state !== 'done' && (original?.agent?.mode === 'live' || original?.agent?.mode === 'dictation')) {
        await beginVoice(original.agent.mode, (original.agent.provider as AiProvider) || services.active,
          original.agent.operationText || original.text, !!original.agent.sendTo);
        return;
      }

      if (prior.state === 'done') {
        if (prior.agent?.voice || prior.agent?.handoff) return;
        a = regenerateAnswer(record,prior);
      } else {
        a = prior;
        a.state = 'streaming';
        a.text = '';
        a.requestId = uid();
        delete a.errorKind;
      }
    } else {
      const text = edit.draft.trim() || (draft.files.length ? '请阅读这些文件' : '');
      if (!text) return;
      const last = visibleMessages(record.messages).at(-1),
        awaiting = last?.role === 'assistant' && last.agent?.handoff;
      const prev =
        last?.role === 'assistant'
          ? record.messages.find((m) => m.turnId === last.turnId && m.role === 'user')
          : undefined;
      const named = namedProvider(text, !!awaiting || last?.state === 'error');
      let target = named || services.active,
        mode = inferMode(text, draft.mode),
        operationText = text;
      let refs = [...draft.files],
        oneTime = !!named && target !== services.active;
      const lastResult =
        last?.role === 'assistant' && last.state === 'done' && (last.files?.length || prev?.files?.length)
          ? last
          : undefined;
      if (awaiting && last?.agent) {
        if (/^(?:取消|算了|不用了|不用|不需要)[。！]?$/u.test(text)) localReply = '好，已取消这次操作。';
        else if (!named) {
          localReply = offerText(awaiting, services.active, destinations(awaiting), prev?.files || []);
        } else {
          mode = awaiting;
          operationText = last.agent.operationText || prev?.text || text;
          refs = prev?.files || [];
          oneTime = true;
        }
      } else if (last?.state === 'error' && named && prev && !draft.files.length) {
        mode = prev.agent?.mode || 'auto';
        operationText = prev.agent?.operationText || prev.text;
        refs = prev.files || [];
        oneTime = true;
      } else if (
        !refs.length &&
        lastResult &&
        /(?:编辑|重画|修改|换掉|调亮|改成|换成).{0,12}(?:这[张幅]|上[张幅一]|图片|色调|背景)|(?:这[张幅]|上一张|刚才的)(?:图片?|词卡)|(?:这份|这个|上一份|刚才的)(?:表格?|文件|附件|文档|统计)|^(?:请)?(?:只看|只算|只统计|去掉|排除|只计算).{0,18}(?:年|月|行|列|组|周|季度)|^(?:重新统计|换成浅色|换成深色)/.test(
          text,
        )
      ) {
        const oldQuestion = record.messages.find(
          (m) => m.turnId === lastResult.turnId && m.role === 'user',
        );
        const editImage = mode === 'image' || /图.{0,8}(?:改|换)|换成浅色|换成深色/.test(text);
        const priorFiles = editImage
          ? (lastResult.files || []).filter((f) => f.mime.startsWith('image/'))
          : oldQuestion?.files || [];
        if (!editImage && priorFiles.length && /统计|计算|只算|只看|排除|去掉/.test(text))
          mode = 'analysis';
        refs = [...priorFiles];
        if (refs.some((f) => f.mime.startsWith('image/')) && /改|画|编辑/.test(text)) mode = 'image';
        if (refs.length && lastResult.agent?.provider && lastResult.agent.provider !== target) {
          localReply =
            '参考文件来自 ' +
            AI_PRESETS[lastResult.agent.provider as AiProvider]?.label +
            '。修改需要发送 ' +
            refs.map((f) => '「' + f.name + '」').join('、') +
            ' 和本次要求。你想用哪家？';
          mode = mode === 'image' ? 'image' : 'analysis';
        }
      }
      if (!localReply && (mode === 'live' || mode === 'dictation')) {
        if (awaiting && named && last?.agent) {
          delete last.agent.handoff;
          await library.saveChat(record);
          syncRecord(record);
        }
        await beginVoice(mode, target, operationText, oneTime, awaiting ? '' : undefined);
        return;
      }
      a = appendTurn(record, { ...edit, draft: text });
      const q = record.messages.find((m) => m.role === 'user' && m.turnId === a.turnId)!;
      q.agent = { provider: target, mode, operationText, ...(oneTime ? { sendTo: target } : {}) };
      q.files = refs;
      if (oneTime) {
        const excerpt = quoteExcerpt(q, record);
        if (!awaiting && excerpt)
          q.agent.operationText = operationText + '\n本轮手动引用的原文节选：' + excerpt;
        delete q.snapshotVersion;
        delete q.quote;
        delete q.segmentIndex;
      }
      if (localReply) {
        a.text = localReply;
        a.state = 'done';
        if (awaiting && !named && !localReply.startsWith('好，')) {
          a.agent = { ...last!.agent };
          q.files = prev?.files || [];
          q.agent.operationText = last!.agent?.operationText || prev?.text;
        } else if (!awaiting) a.agent = { ...q.agent, handoff: mode as 'image' | 'analysis' };
      }
    }
    record.updatedAt = Date.now();
    submitting = true;
    try {
      await library.saveChat(record);
      edit.id = record.id;
      edit.title = record.title;
      edit.messages = structuredClone(record.messages);
      edit.updatedAt = record.updatedAt;
      if (!retryId) {
        edit.draft = '';
        edit.pendingQuote = null;
        draft.files = [];
        draft.mode = 'auto';
      }
      expanded = false;
      preview = false;
      menu = null;
      if (a.state === 'done') {
        syncRecord(record);
        return;
      }
      void request(record, a.id).catch((e) => notify(errorText(e)));
    } finally {
      submitting = false;
    }
  }
  async function openCitation(src: ChatSourceRef) {
    if (src.kind === 'web') {
      const url = webAddress(src.url);
      if (!url) throw Error('来源地址无效');
      await call('open.link', { url:url.href });
    } else if (src.kind === 'file') await library.openFile(src.id, src.location);
    else if (src.kind === 'library') {
      closeSheet(false);
      if (!context.openLearning?.(src.id)) notify('原收藏已移除');
    } else if (src.kind === 'chat') {
      const chat = library.listChats().find(c => c.id === src.location);
      if (!chat || !chat.messages.some(m => m.id === src.id)) {notify('引用的对话或消息已删除'); return;}
      if (!visibleMessages(chat.messages).some(m=>m.id===src.id)) {
        if (pending.has(chat.id)) {notify('这段对话正在回答，请稍后查看旧版本');return;}
        selectAnswer(chat,src.id);
        await library.saveChat(chat);
      }
      switchChat(chat);
      current().querySelector('[data-message-id="' + CSS.escape(src.id) + '"]')?.scrollIntoView({block:'center'});
    }
  }
  async function click(event: Event) {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || !button.closest('.pdc-page,.pdc-question,.pdc-history,.pdc-service')) return;
    const d = button.dataset;
    const item = active.messages.find((m) => m.id === d.mid);
    if (d.drop) {
      const draft = draftFor();
      draft.files = draft.files.filter((f) => f.id !== d.drop);
      render();
      return;
    }
    if (d.mode) {
      draftFor().mode = d.mode as Mode;
      expanded = true;
      menu = null;
      render();
      current().querySelector('textarea')?.focus();
      return;
    }
    if (item && (d.fileIndex !== undefined || d.saveIndex !== undefined)) {
      const ref = item.files?.[Number(d.fileIndex ?? d.saveIndex)];
      if (ref) {
        if (d.saveIndex !== undefined) await library.saveFile(ref.id);
        else await library.openFile(ref.id);
      }
      return;
    }
    if (item && d.sourceIndex !== undefined) {
      const src = formatAnswer(item).sources[Number(d.sourceIndex)];
      if (src) await openCitation(src);
      return;
    }
    if (d.version) {
      if (submitting || pending.has(active.id)) return;
      const record = structuredClone(chatToVaultRecord(active));
      selectAnswer(record,d.version);
      submitting = true;
      try { await library.saveChat(record); }
      finally { submitting = false; }
      syncRecord(record);
      current().querySelector<HTMLButtonElement>('[data-answer="'+CSS.escape(d.version)+'"] .answer-versions button:not(:disabled)')?.focus({preventScroll:true});
      return;
    }
    if (d.session !== undefined) {
      const record = library.listChats().find((r) => r.id === d.session);
      if (record) {
        history.close();
        switchChat(unsaved.get(record.id)?.record || record);
      }
    } else if (d.delete !== undefined) {
      if (deleting !== d.delete) return;
      const id = d.delete,
        request = pending.get(id);
      if (request) {
        pending.delete(id);
        request.stopped = true;
        request.controller.abort();

      }
      await library.removeChat(id);
      unsaved.delete(id);
      if (pageEdit.id === id) pageEdit = emptyChat();
      if (sheetEdit.id === id) sheetEdit = emptyChat();
      active = question.open ? sheetEdit : pageEdit;
      deleting = '';
      drawHistory();
      render();
    } else if (d.origin !== undefined) {
      const q = active.messages.find((m) => m.id === d.origin);
      const item = toItem(
        findSnapshot(active, q ? q.snapshotVersion : active.activeSnapshotVersion),
        q?.quote || active.pendingQuote || undefined,
        d.block,
      );
      if (item) {
        closeSheet(false);
        context.openSource(item);
      }
    } else if (d.retry !== undefined) {
      const answer = active.messages.find((m) => m.id === d.retry);
      const chatId = active.id;
      const provider = (answer?.agent?.provider ?? active.messages.find(m=>m.role==='user' && m.turnId===answer?.turnId)?.agent?.provider) as AiProvider | undefined;
      if (provider && Object.hasOwn(AI_PRESETS,provider) && (isKeyError(answer?.errorKind) || !profileFor(services,provider).configured)) {
        if (!(await revealService(provider,true)) || active.id !== chatId) return;
      }
      await submit(d.retry);
    } else if (d.suggestion !== undefined) {
      active.draft = d.suggestion;
      render();
      current().querySelector('textarea')?.focus();
    } else if (
      d.model !== undefined ||
      d.effort !== undefined ||
      d.action === 'custom-model' ||
      d.action === 'fast'
    ) {
      const value =
        d.model ??
        (d.action === 'custom-model'
          ? current().querySelector<HTMLInputElement>('.pdc-model-menu input')?.value.trim()
          : undefined);
      // A second tap can arrive while the Android bridge is writing the first.
      // Derive each edit from the most recently acknowledged profile.
      savingModel = savingModel
        .then(async () => {
          if (!ready) await serviceReady;
          const next = asConfig(profile());
          const updated = value !== undefined ? withModel(next, value) : next;
          if (d.effort !== undefined)
            updated.reasoningEffort = (d.effort || undefined) as AiReasoningEffort | undefined;
          if (d.action === 'fast' && supportsAiFast(updated))
            updated.serviceTier = updated.serviceTier === 'fast' ? 'default' : 'fast';
          await saveProfile(services.active, updated);
        })
        .catch((e) => {
          const err = current().querySelector('.pdc-model-error');
          if (err) err.textContent = errorText(e);
          else notify(errorText(e));
        });
    } else if (d.cue !== undefined) {
      const item = picker[Number(d.cue)];
      if (item) attach(active, item);
      menu = null;
      preview = false;
      render();
    } else
      switch (d.action) {
        case 'copy-answer': {
          const answer=active.messages.find(m=>m.id===d.id);
          if (!answer) return;
          if (await copyAnswer(formatAnswer(answer).copyText,button)) {
            button.innerHTML=uiIcon('check');
            controlFeedback(button.querySelector('svg'));
            setTimeout(()=>{ if(button.isConnected) button.innerHTML=uiIcon('copy'); },1200);
            notify('已复制回答');
          } else notify('已选中回答，可使用系统复制');
          break;
        }
        case 'regenerate':
          controlFeedback(button.querySelector('svg'),'retry');
          await submit(d.id);
          break;
        case 'branch': {
          if (submitting || pending.has(active.id)) {notify('请先完成当前回答');return;}
          const owner=active,branch=branchAt(owner,d.id!);
          submitting=true;
          try { await library.saveChat(branch); }
          finally { submitting=false; }
          if (active===owner) {switchChat(branch);notify('已在新分支中继续');}
          break;
        }
        case 'sources': {
          const answer=active.messages.find(m=>m.id===d.id);
          if (answer) sourceSheet.show(formatAnswer(answer).sources,button);
          break;
        }
        case 'collect-original': {
          const q = active.messages.find(m=>m.role==='user' && m.id===d.id);
          const original = q && toItem(findSnapshot(active,q.snapshotVersion),q.quote);
          if (!original) return;
          if (original.videoId) await library.saveSentence(original);
          else await library.saveSelection(original,library.preference().defaultComprehensionLang,uid());
          const menu = button.closest('details');
          if (menu) menu.open = false;
          notify('已收藏到学习库');
          break;
        }
        case 'pick-files': {
          const edit = active;
          menu = null;
          render();
          const files = await library.pickFiles();
          if (active !== edit) return;
          const data = draftFor(edit);
          for (const f of files) if (!data.files.some((x) => x.id === f.id)) data.files.push(f);
          expanded = true;
          render();
          current().querySelector('textarea')?.focus();
          break;
        }
        case 'settings':
          if (history.open) history.close();
          await context.openSettings();
          break;
        case 'voice':
          await beginVoice('live', services.active); break;
        case 'dictate':
          await beginVoice('dictation', 'deepseek', voiceChoice?.prompt || '', true, voiceChoice?.excerpt); break;
        case 'save-voice':
          await voiceWrites.get(active)?.(); break;
        case 'read-answer': {
          const answer = active.messages.find((m) => m.id === d.id);
          if (!answer) return;
          if (reading) {
            reading.abort();
            reading = undefined;
            return;
          }
          const abort = new AbortController();
          reading = abort;
          try {
            await readDeepSeekAnswer(answer.text, call, abort.signal);
          } finally {
            if (reading === abort) reading = undefined;
          }
          break;
        }
        case 'permissions':
          await context.openSettings({ section: 'permissions' });
          break;
        case 'return':
          closeSheet();
          break;
        case 'history':
          openHistory();
          break;
        case 'close-history':
          history.close();
          break;
        case 'new':
          if (history.open) history.close();
          switchChat();
          break;
        case 'delete':
          deleting = d.id!;
          drawHistory();
          break;
        case 'keep':
          deleting = '';
          drawHistory();
          break;
        case 'service':
          if (history.open) history.close();
          revealService();
          break;

        case 'models':
          menu = menu === 'models' ? null : 'models';
          render();
          break;
        case 'tools':
          menu = menu === 'tools' ? null : 'tools';
          render();
          break;
        case 'choose-cue':
          picker = context.cues?.() || [];
          menu = 'cues';
          render();
          break;
        case 'attach-current': {
          const ref = context.currentCue?.();
          if (ref) attach(active, ref);
          menu = null;
          preview = false;
          render();
          break;
        }
        case 'detach':
          editChatMaterial(active, { removeMaterial: true });
          preview = false;
          render();
          break;
        case 'preview':
          preview = !preview;
          render();
          break;
        case 'stop': {
          const op = pending.get(active.id);
          if (op) {
            op.stopped = true;
            render();
            op.controller.abort();

          }
          break;
        }
        case 'point': {
          const answer = active.messages.find((m) => m.id === d.id)!;
          const selected = window.getSelection()?.toString().trim();
          const view = formatAnswer(answer);
          const record = { ...active, messages:active.messages.map(m => m === answer ? {...m,text:view.plain,sources:view.sources} : m) };
          const point = answerPoint(record,answer.id,selected && view.plain.includes(selected) ? selected : undefined);
          button.disabled = true;
          try {
            const remove = library.hasPoint(point.id);
            if (remove) await library.removePoint(point.id);
            else await library.savePoint(point);
            render();
            controlFeedback(current().querySelector('[data-action="point"][data-id="' + CSS.escape(answer.id) + '"] svg'));
            notify(remove ? '已取消收藏' : '已收藏到学习库');
          } finally {
            button.disabled = false;
          }
          break;
        }
        case 'persist': {
          const saved = unsaved.get(active.id);
          if (saved) await storeResult(saved.record,saved.answerId);
          break;
        }
      }
  }
  for (const el of [page, question, history])
    el.addEventListener('click', (e) => {
      void click(e).catch((e) => notify(errorText(e)));
    });
  for (const el of [page, question]) {
    el.addEventListener('focusin', (e) => {
      if (e.target instanceof HTMLTextAreaElement) {
        expanded = true;
        syncComposer();
      }
    });
    el.addEventListener('input', (e) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      active.draft = e.target.value;
      syncComposer();
    });
    el.addEventListener('focusout', (e) => {
      if (e.target instanceof HTMLTextAreaElement) requestAnimationFrame(() => syncComposer());
    });
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      void submit().catch((e) => notify(errorText(e)));
    });
    el.addEventListener('keydown', (e) => {
      if (!(e instanceof KeyboardEvent)) return;
      if (e.key === 'Enter' && e.target instanceof HTMLTextAreaElement && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        void submit().catch((e) => notify(errorText(e)));
      } else if (menu && ['ArrowDown','ArrowUp','Home','End'].includes(e.key) &&
          e.target instanceof HTMLElement && e.target.closest('.pdc-menu') && !(e.target instanceof HTMLInputElement)) {
        const items = Array.from(e.target.closest('.pdc-menu')!.querySelectorAll<HTMLElement>('button:not(:disabled),summary')).filter(el => el.getClientRects().length);
        const i = items.indexOf(e.target), n = items.length;
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : (i + (e.key === 'ArrowUp' ? -1 : 1) + n) % n;
        items[next]?.focus();
        e.preventDefault();
      } else if (
        e.key === 'Enter' &&
        e.target instanceof HTMLInputElement &&
        e.target.closest('.pdc-model-menu')
      ) {
        e.preventDefault();
        el.querySelector<HTMLButtonElement>('[data-action=custom-model]')?.click();
      } else if (e.key === 'Escape' && menu) {
        e.preventDefault();
        e.stopPropagation();
        menu = null;
        render();
      }
    });
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (menu && !(e.target as Element).closest('.pdc-menu,[data-action=models],[data-action=tools]')) {
        menu = null;
        current().querySelector('.pdc-menu')?.remove();
        current()
          .querySelectorAll('[data-action=models],[data-action=tools]')
          .forEach((b) => b.setAttribute('aria-expanded', 'false'));
      }
      if (!(e.target as Element).closest('.pdc-composer') && expanded) {
        expanded = false;
        syncComposer();
      }
    },
    true,
  );
  function endAudio() {
    reading?.abort();
    liveCall?.panel.close();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) endAudio();
  });
  document.addEventListener('agentVoice', endAudio);
  document.addEventListener('librarychange', (event) => {
    const archivedId = (event as CustomEvent).detail?.archivedChatId;
    if (archivedId && (archivedId === pageEdit.id || archivedId === sheetEdit.id)) {
      const chat = library.listChats().find((record) => record.id === archivedId);
      if (chat) syncRecord(chat);
    }
    if (history.open) drawHistory();
    // The library can be restored while the chat tab is in the background.
    if (!active.messages.length && !active.draft && !active.id && page.getClientRects().length) render();
  });
  const initialized = Promise.all([serviceReady, library.ready]).then(() => {
    render();
  });
  void initialized.catch((e) => notify(errorText(e)));
  render();
  return {
    ready: initialized,
    serviceLabel,
    show() {
      menu = null;
      if (!question.open) active = pageEdit;
      render();
    },
    ask(item: LibraryItem & { cueCount?: number }, onReturn?: (resume: boolean) => void) {
      liveCall?.panel.close();
      if (!question.open) sheetEdit = emptyChat();
      if (!attach(sheetEdit, item)) {
        notify('缺少可引用的原文或来源');
        onReturn?.(true);
        return;
      }
      if (!question.open) question.showModal();
      afterSheet = onReturn;
      active = sheetEdit;
      menu = null;
      preview = false;
      render();
    },
    back,
    dismiss: closeSheet,

    get open() {
      return question.open;
    },
  };
}
