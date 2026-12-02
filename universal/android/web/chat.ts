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
  type AiServices,
} from '@/shared/aiConfig';
import {
  aiSettingsMarkup,
  mountAiSettings,
  openAiModels,
  sameEndpoint,
  withModel,
} from '@/shared/aiSettingsView';
import { buildAiRequest, parseAiResponse } from '@/lib/aiTransport';
import { lookupDictionarySource, type DictionarySense } from '@/lib/onlineDictionary';
import { googleLanguageCode, parseGoogleTranslation } from '@/lib/regularTranslation';
import { retryAfter } from '@/lib/translationDeadline';
import { normalizeExpressionInLanguage, primaryOfLang } from '@/shared/languages';
import { DEFAULT_SETTINGS } from '@/shared/settings';
import {
  buildChatMessages,
  buildSegments,
  editChatMaterial,
  emptyChat,
  historyForTurn,
  materialFromCandidate,
  parseAnswerCitations,
  refreshChatHistory,
  type ChatMessageRecord,
  type ChatRecord,
  type MaterialSnapshotRecord,
  type QuoteRef,
} from '@/shared/chat';
import { chatToVaultRecord, type VaultChatRecord } from '@/shared/vault';
import { selectionSource, type KnowledgeRecord } from '@/shared/knowledge';
import type { LibraryItem, MobileChat, mountLibrary } from './library';
import type { LearningResult } from '@/shared/vocab';
import { fmtClock } from '@/shared/cues';
import { localize } from '@/shared/i18n';
import { uiIcon } from '@/shared/uiControls';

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
  openSettings(): void;
  currentCue?(): ChatItem | null;
  cues?(): ChatItem[];
  library: Pick<ReturnType<typeof mountLibrary>, 'ready' | 'listChats' | 'saveChat' | 'finishAnswer' |
    'commandReceipt' | 'removeChat' | 'hasPoint' | 'savePoint' | 'removePoint' | 'chatNotes'>;
}

type Profile = Omit<AiProfile, 'apiKey'> & { configured?: boolean };
interface Services {
  active: AiProvider;
  profiles: Partial<Record<AiProvider, Profile>>;
}
interface LookupHit {
  definition: string;
  source: string;
  phonetic?: string;
  audioUrl?: string;
  senses?: DictionarySense[];
  result: LearningResult;
  degraded?: boolean;
}
const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const uid = () => crypto.randomUUID();
const effortNames = { '': '默认', off: '关闭', low: '低', high: '高', max: '最高' };
const icons = (action: string, glyph: Parameters<typeof uiIcon>[0], label: string, extra = '') =>
  `<button type="button" class="pdc-icon" data-action="${action}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}" ${extra}>${uiIcon(glyph)}</button>`;
function profileFor(state: Services, id: AiProvider): Profile {
  if (state.profiles[id]) return state.profiles[id]!;
  const base = defaultAiProfile(id);
  return id === 'openai' ? { ...base, model: 'gpt-6.1-sol', reasoningEffort: 'high' } : base;
}
function asConfig(profile: Profile): AiProfile {
  return { ...profile, apiKey: '' };
}

function learningQueries(call: Call) {
  const cache = new Map<string, Promise<any>>();
  function cached<T>(id: string, run: () => Promise<T>): Promise<T> {
    const existing = cache.get(id);
    if (existing) return existing;
    const request = run().catch((e) => {
      if (cache.get(id) === request) cache.delete(id);
      throw e;
    });
    cache.set(id, request);
    if (cache.size > 300) cache.delete(cache.keys().next().value!);
    return request;
  }
  const nativeFetch: typeof fetch = async (url) => {
    const raw = await call('learning.reference', { url: String(url) });
    const headers = raw.retryAfter ? { 'Retry-After': raw.retryAfter } : undefined;
    return new Response(raw.body, { status: raw.status, headers });
  };
  let blockedUntil = 0,
    queue = Promise.resolve();
  function translate(value: string, source: string, target = 'zh-Hans'): Promise<string> {
    const text = value.trim(),
      sl = source && source !== 'und' ? googleLanguageCode(source) : 'auto';
    const tl = googleLanguageCode(target);
    if (!text) return Promise.reject(Error('缺少待翻译原文'));
    if (sl === tl) return Promise.resolve(text);
    return cached(JSON.stringify(['translation', sl, tl, text]), () => {
      const next = queue.then(async () => {
        if (blockedUntil > Date.now()) throw Error('免费翻译暂时限流，请稍后重试');
        const query = new URLSearchParams({ client: 'gtx', sl, tl, dt: 't', q: text });
        const response = await nativeFetch(
          'https://translate.googleapis.com/translate_a/single?' + query,
        );
        if ([403, 429].includes(response.status)) {
          blockedUntil = retryAfter(response);
          throw Error('免费翻译暂时限流，请稍后重试');
        }
        if (!response.ok) throw Error('免费翻译暂不可用（HTTP ' + response.status + '）');
        const result = parseGoogleTranslation(await response.json());
        if (!result) throw Error('没有取得可用译文');
        return result;
      });
      queue = next.then(
        () => {},
        () => {},
      );
      return next;
    });
  }
  function lookup(item: LibraryItem, target = 'zh-Hans'): Promise<LookupHit> {
    const lang = item.trackLang || item.lang || 'und';
    const word = normalizeExpressionInLanguage(item.word || '', lang);
    if (!word) return Promise.reject(Error('请选择要查询的词'));
    return cached<LookupHit>(JSON.stringify(['lookup', lang, target, word]), async () => {
      let degraded = false;
      if (primaryOfLang(lang) === 'en' && primaryOfLang(target) === 'zh') {
        for (const dictionary of new Set([
          DEFAULT_SETTINGS.primaryDictionary,
          DEFAULT_SETTINGS.backupDictionary,
        ])) {
          const hit = await lookupDictionarySource(word, dictionary, undefined, nativeFetch);
          if (hit.ok) {
            const entry = hit.entry;
            return {
              source: dictionary === 'cambridge' ? '剑桥英汉' : '有道',
              result: { kind: 'dictionary', entry },
              definition: entry.senses
                .map((s) => [s.partOfSpeech, s.definition].filter(Boolean).join(' '))
                .join('\n'),
              ...(entry.phonetic && { phonetic: entry.phonetic }),
              ...(entry.audioUrl && { audioUrl: entry.audioUrl }),
              senses: entry.senses,
            };
          }
          if (hit.error !== 'not-found') degraded = true;
        }
      }
      const definition = await translate(item.word!, lang, target);
      return {
        definition,
        source: 'Google 翻译',
        result: { kind: 'translation', source: 'google-gtx', text: definition },
        degraded,
      };
    });
  }
  return { translate, lookup };
}

function attach(chat: ChatRecord, item: LibraryItem & { cueCount?: number }): boolean {
  const position =
    item.videoId && item.trackId && item.trackLang && item.trackKind && typeof item.startMs === 'number'
      ? {
          videoId: item.videoId,
          trackId: item.trackId,
          trackLang: item.trackLang,
          trackKind: item.trackKind,
          startMs: item.startMs,
          endMs: item.endMs ?? item.startMs,
        }
      : undefined;
  const url = position
    ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(position.videoId)
    : item.url;
  if (!url) return false;
  const source = selectionSource({ text: item.text, title: item.title, url, position });
  if (!source) return false;
  const candidate = materialFromCandidate({
    at: Date.now(),
    pageUrl: source.url,
    source,
    kind: item.word ? 'word' : position && (item.cueCount || 1) > 1 ? 'cross-cue' : 'sentence',
    text: item.word || item.text,
    expression: item.word || null,
    definition: item.definition,
    sentence: item.text,
    ...(position && {
      cue: { index: 0, text: item.text, startMs: position.startMs, endMs: position.endMs },
      crossFromMs: position.startMs,
      crossToMs: position.endMs,
      crossCount: item.cueCount,
    }),
  });
  if (!candidate) return false;
  editChatMaterial(chat, { source, ...candidate });
  return true;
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

function appendTurn(record: VaultChatRecord, edit: ChatRecord) {
  const now = Date.now();
  if (!record.id) {
    record.id = uid();
    record.title = Array.from(edit.draft.trim().replace(/\s+/g, ' ')).slice(0, 40).join('');
  }
  const turnId = uid(), mat = record.snapshots.find(s => s.version === record.activeSnapshotVersion);
  record.messages.push({
    id: uid(), turnId, at: now, role: 'user', text: edit.draft.trim(),
    ...(mat && { snapshotVersion: mat.version, segmentIndex: 0, scopeLabel: mat.label }),
    ...(edit.pendingQuote && { quote: structuredClone(edit.pendingQuote) }),
  });
  const answer: ChatMessageRecord = {
    id: uid(), turnId, at: now, role: 'assistant', text: '', requestId: uid(), state: 'streaming',
  };
  record.messages.push(answer);
  record.updatedAt = now;
  return answer;
}
function answerPoint(record: VaultChatRecord | undefined, messageId: string): KnowledgeRecord {
  const answer = record?.messages.find(m => m.id === messageId && m.role === 'assistant' && m.state === 'done');
  const q = answer && record?.messages.find(m => m.role === 'user' && m.turnId === answer.turnId);
  const mat = q && record?.snapshots.find(s => s.version === q.snapshotVersion);
  if (!record || !answer || !q || !mat) throw Error('找不到带引用的已完成回答');
  const cited = new Set(parseAnswerCitations(answer.text).flatMap(t => t.type === 'cite' ? [t.id] : []));
  const quotes = mat.blocks.filter(b => cited.has(b.id) || q.quote?.blockIds.includes(b.id) ||
    (['词句与字幕', '词句与原句'].includes(mat.label) && b.id === 'p2'));
  return {
    id: 'answer-' + record.id + '-' + messageId, title: q.text, body: answer.text,
    language: mat.source.video?.trackLang ?? 'und', source: mat.source,
    quotes: quotes.length ? quotes : [mat.blocks[0]!], origin: {chatId: record.id, messageId},
    createdAt: answer.at, updatedAt: Date.now(),
  };
}
export function mountChat(host: HTMLElement, context: ChatContext) {
  const { library, notify } = context;
  const call: Call = (method, payload) => context.call(method, payload);
  const queries = learningQueries(call);
  let services: Services = { active: 'openai', profiles: {} };
  let ready = false;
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
    document.dispatchEvent(new Event('learningserviceschange'));
    render();
  };
  async function saveProfile(provider: AiProvider, next: Profile, newKey = '', requireKey = false) {
    next.baseUrl = normalizeAiBaseUrl(next.baseUrl);
    const error = validateAiProfile({ ...next, apiKey: newKey || 'stored' });
    if (error) throw Error(error);
    updateState(await call('learning.save', { provider, profile: next, newKey, requireKey }));
  }
  // The extension editor only needs a presence marker for a key already held by Android.
  // The native layer resolves it against the saved provider, protocol and endpoint.
  const savedKey = 'stored-' + uid();
  function editorServices(): AiServices {
    const profiles: AiServices['profiles'] = {};
    for (const provider of Object.keys(AI_PRESETS) as AiProvider[]) {
      if (provider !== services.active && !services.profiles[provider]) continue;
      const profile = profileFor(services, provider);
      profiles[provider] = { ...asConfig(profile), apiKey: profile.configured ? savedKey : '' };
    }
    return { active: services.active, profiles };
  }
  function mountSettings(container: HTMLElement, onSaved?: () => void) {
    const editor = document.createElement('div');
    editor.className = 'plugin-ai-settings';
    editor.dataset.pdTheme = document.documentElement.dataset.pdTheme || '';
    container.replaceChildren(editor);
    const root = editor.attachShadow({ mode: 'open' });
    root.innerHTML =
      '<link rel="stylesheet" href="styles/theme.css"><link rel="stylesheet" href="styles/connection.css">' +
      aiSettingsMarkup;
    localize(root);
    const fields = root.getElementById('ai-fields')!;
    const key = root.getElementById('key') as HTMLInputElement;
    const provider = root.getElementById('ai-provider') as HTMLSelectElement;
    const url = root.getElementById('ai-url') as HTMLInputElement;
    const protocol = root.getElementById('ai-protocol') as HTMLSelectElement;
    fields.append(root.getElementById('save')!);
    key.autocapitalize = 'none';
    let saved = false;
    const controls = mountAiSettings(root.getElementById('ai-settings') as HTMLDetailsElement, {
      read: async () => ({ aiServices: editorServices() }),
      // Android makes the HTTPS request in the native service; no browser host grant is needed.
      authorize: async () => true,
      write: async (next) => {
        const cleared = (Object.keys(next.profiles) as AiProvider[]).find(
          (id) => services.profiles[id]?.configured && !next.profiles[id]?.apiKey,
        );
        if (cleared) updateState(await call('learning.clear', { provider: cleared }));
        else {
          const { apiKey, ...profile } = next.profiles[next.active]!;
          await saveProfile(next.active, profile, apiKey === savedKey ? '' : apiKey, true);
          saved = true;
        }
        // Return only presence markers to the shared component once the new secret has been stored.
        next.profiles = editorServices().profiles;
      },
    });
    function updateHint() {
      const previous = services.profiles[provider.value as AiProvider];
      key.placeholder =
        previous?.configured &&
        sameEndpoint(previous, { protocol: protocol.value as AiProfile['protocol'], baseUrl: url.value })
          ? '已保存，输入新密钥可替换'
          : '粘贴 API Key';
    }
    root.addEventListener('change', updateHint);
    url.addEventListener('input', updateHint);
    root.addEventListener(
      'keydown',
      (event) => {
        if (
          !(event instanceof KeyboardEvent) ||
          event.key !== 'Escape' ||
          (CSS.supports('selector(select:open)') && root.querySelector('select:open'))
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        container.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }));
      },
      true,
    );
    new MutationObserver(() => {
      if (!editor.isConnected) return;
      updateHint();
      if (saved && fields.hidden) {
        saved = false;
        if (onSaved) onSaved();
        else notify('AI 配置已保存');
      }
    }).observe(root.getElementById('ai-card')!, {
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    });
    const load = () => {
      if (!editor.isConnected) return;
      controls.load({ aiServices: editorServices() });
      controls.show(true);
      if (fields.hidden) root.getElementById('ai-view')!.click();
      updateHint();
    };
    if (ready) load();
    else void serviceReady.then(load).catch(() => controls.report('设置读取失败，请重新打开设置重试'));
  }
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
  const question = makeDialog('字幕提问', 'pdc-dialog pdc-question');
  const history = makeDialog('历史对话', 'pdc-dialog pdc-history');
  const service = makeDialog('AI 服务', 'pdc-dialog pdc-service');
  service.id = 'cinema-service';
  const page = document.createElement('div');
  page.className = 'pdc-page';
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
  const pending = new Map<string, { id: string; stopped: boolean }>();
  const unsaved = new Map<string, VaultChatRecord>();
  const current = () => (question.open ? question : page);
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
  function revealService() {
    menu = null;
    if (service.open) return;
    service.innerHTML = `<div class="sheet-grip"></div><header class="service-bar"><h2>AI 服务</h2>${icons('close-service', 'close', '关闭 AI 服务')}</header><section></section>`;
    service.showModal();
    mountSettings(service.querySelector('section')!, () => closeService());
  }
  function closeService() {
    service.close();
    service.replaceChildren();
    render();
  }
  function editableChat(stored?: MobileChat): ChatRecord {
    if (!stored) return emptyChat();
    const {localDraft, ...record} = structuredClone(stored);
    const edit: ChatRecord = { ...record, draft: localDraft?.question || '', pendingQuote: null };
    if (localDraft) attach(edit, localDraft.item);
    return edit;
  }
  function switchChat(record?: MobileChat) {
    const next = editableChat(record);
    if (question.open) sheetEdit = next;
    else pageEdit = next;
    active = next;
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
      return `<article class="pdc-user"><p>${escapeHtml(m.text)}</p>${snapshot ? citation(snapshot, m.quote, m.id) : ''}</article>`;
    }
    const busy = pending.get(record.id)?.id === m.requestId;
    const stopped = pending.get(record.id)?.stopped;
    const state = m.state === 'streaming' && !busy ? 'interrupted' : m.state;
    const q = record.messages.find((u) => u.role === 'user' && u.turnId === m.turnId);
    const mat = findSnapshot(record, q?.snapshotVersion);
    const text = m.text
      ? parseAnswerCitations(m.text)
          .map((t) => {
            if (t.type === 'text') return escapeHtml(t.text);
            return toItem(mat, undefined, t.id) && mat?.blocks.some((b) => b.id === t.id)
              ? `<button class="pdc-cite-btn" type="button" data-block="${escapeHtml(t.id)}" data-origin="${escapeHtml(q?.id)}">[${escapeHtml(t.id)}]</button>`
              : '[' + escapeHtml(t.id) + ']';
          })
          .join('')
      : '';
    let status = '';
    if (state === 'streaming') status = stopped ? '正在停止…' : '正在回答…';
    if (state === 'interrupted') status = '回答已中断。';
    if (state === 'stopped') status = '已停止。';
    if (state === 'error') status = m.errorKind || '请求失败，请重试。';
    const retry = ['interrupted', 'stopped', 'error'].includes(state || '') && !busy;
    const saved = library.hasPoint(pointId(m.id));
    return `<article class="pdc-answer"><p>${text}</p>${status ? `<span role="status">${escapeHtml(status)}</span>` : ''}
      ${retry ? `<div><button type="button" data-retry="${escapeHtml(m.id)}">重试</button><button type="button" data-action="service">服务设置</button></div>` : ''}
      ${m.state === 'done' && mat ? icons('point', saved ? 'saved' : 'bookmark', saved ? '移除知识点' : '收藏知识点', `data-id="${escapeHtml(m.id)}" aria-pressed="${saved}"`) : ''}</article>`;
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
      return `<div class="pdc-menu pdc-tools">${context.currentCue?.() ? '<button type="button" data-action="attach-current">引用当前字幕</button>' : ''}
      ${context.cues?.().length ? '<button type="button" data-action="choose-cue">选择字幕</button>' : '<span>观看有字幕的视频后可在此引用。</span>'}</div>`;
    if (menu === 'cues')
      return `<div class="pdc-menu pdc-tools">${picker.map((item, i) => `<button type="button" data-cue="${i}"><time>${fmtClock(item.startMs)}</time>${escapeHtml(item.text)}</button>`).join('')}</div>`;
    const p = profile();
    const levels = Object.keys(aiReasoningOptions(p)) as AiReasoningEffort[];
    return `<div class="pdc-menu pdc-model-menu" aria-label="模型与推理强度"><div class="pdc-model-list">${modelOptions()
      .map(
        ([id, label]) =>
          `<button type="button" data-model="${escapeHtml(id)}" aria-pressed="${id === p.model}">${escapeHtml(label)}${id === p.model ? uiIcon('check') : ''}</button>`,
      )
      .join('')}
      <details><summary>自定义模型</summary><div><input aria-label="模型 ID" placeholder="模型 ID" maxlength="200" autocapitalize="none" spellcheck="false">${icons('custom-model', 'check', '应用模型')}</div></details></div>
      ${levels.length ? `<div class="pdc-effort"><span>推理强度</span><div>${(['', ...levels] as const).map((id) => `<button type="button" data-effort="${id}" aria-pressed="${id === (p.reasoningEffort || '')}">${effortNames[id]}</button>`).join('')}</div></div>` : ''}
      <div class="pdc-model-error" role="alert"></div></div>`;
  }
  function render() {
    const root = current();
    const old = root.querySelector('textarea'),
      editing = old && document.activeElement === old;
    const caret = old?.selectionStart || 0;
    const oldLog = root.querySelector('.pdc-log');
    const logOffset =
      oldLog && oldLog.scrollHeight - oldLog.clientHeight - oldLog.scrollTop > 40
        ? oldLog.scrollTop
        : null;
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
    const currentRequest = pending.get(active.id);
    const label = modelOptions().find(([id]) => id === p.model)?.[1] || p.model;
    const note = active.id && library.chatNotes?.(active.id);
    root.innerHTML = `<header class="pdc-head">${question.open ? icons('return', 'back', '返回') : icons('history', 'paragraph', '历史对话')}
      <h1>${active.messages.length ? escapeHtml(active.title) : ''}</h1>${question.open ? icons('history', 'paragraph', '历史对话') : ''}${active.messages.length ? icons('new', 'new', '新对话') : ''}</header>
      <div class="pdc-log ${active.messages.length ? '' : 'pdc-empty'}" role="log" aria-label="对话记录">
      ${active.messages.length ? active.messages.map(messageHtml).join('') : `<div><h2>${prompt}</h2>${suggestions.map((q) => `<button type="button" data-suggestion="${q}">${q}</button>`).join('')}</div>`}
      ${note ? `<details class="pdc-citation"><summary>我的笔记</summary><p>${escapeHtml(note)}</p></details>` : ''}
      ${unsaved.has(active.id) ? '<button type="button" data-action="persist">回答尚未写入本机，重新保存</button>' : ''}</div>
      <form class="pdc-composer">${menuHtml()}${
        mat
          ? `<div class="pdc-attachment"><button type="button" data-action="preview" aria-expanded="${preview}">${uiIcon('paragraph')}<span>${escapeHtml(ref?.word || ref?.text || mat.label)}</span>${ref?.startMs !== undefined ? '<time>' + fmtClock(ref.startMs) + '</time>' : ''}${uiIcon('expand')}</button>${icons('detach', 'close', '移除引用')}</div>
        ${preview ? `<div class="pdc-preview"><p>${escapeHtml(ref?.text || mat.blocks.map((b) => b.text).join('\n'))}</p>${ref ? `<button type="button" data-origin="">${ref.videoId ? '回到原句' : '打开原文'}</button>` : ''}</div>` : ''}`
          : ''
      }
      <div class="pdc-shell"><textarea rows="1" maxlength="4000" aria-label="输入问题" placeholder="发消息">${escapeHtml(active.draft)}</textarea>
      ${context.cues ? icons('tools', 'add', '添加引用', `aria-expanded="${menu === 'tools' || menu === 'cues'}"`) : ''}
      <button type="button" class="pdc-model-button" data-action="models" aria-label="调整模型与推理强度" aria-expanded="${menu === 'models'}"><span>${escapeHtml(label)}</span>${p.reasoningEffort ? `<small>· ${effortNames[p.reasoningEffort]}</small>` : ''}${uiIcon('expand')}</button>
      ${supportsAiFast(p) ? icons('fast', 'bolt', 'Fast 按更高费率计费', `aria-pressed="${p.serviceTier === 'fast'}"`) : ''}
      ${currentRequest ? icons('stop', 'stop', '停止回答') : `<button type="submit" class="pdc-send" aria-label="发送" ${active.draft.trim() && !submitting ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 7-7 7 7m-7-7v15"/></svg></button>`}</div></form>`;
    const log = root.querySelector('.pdc-log')!;
    log.scrollTop = logOffset ?? log.scrollHeight;
    if (editing && !service.open && !history.open) {
      const input = root.querySelector('textarea')!;
      input.focus({ preventScroll: true });
      input.setSelectionRange(caret, caret);
    }
  }
  function drawHistory() {
    const term = history.querySelector('input')!.value.trim().toLowerCase();
    const rows = library
      .listChats()
      .filter((s) => [s.title, ...s.messages.map((m) => m.text)].join('\n').toLowerCase().includes(term))
      .sort((a, b) => b.updatedAt - a.updatedAt);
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
    menu = null;
    deleting = '';
    history.innerHTML = `<header><label>${uiIcon('search')}<input type="search" aria-label="搜索对话" placeholder="搜索对话"></label>${icons('close-history', 'close', '关闭侧栏')}</header>
      <button type="button" data-action="new">${uiIcon('new')}新对话</button><div class="pdc-history-rows"></div><button type="button" data-action="service">${uiIcon('settings')}AI 服务</button>`;
    history.querySelector('input')!.oninput = drawHistory;
    drawHistory();
    history.showModal();
    history.querySelector<HTMLButtonElement>('[data-action=close-history]')!.focus();
  }
  function closeSheet(resume = true) {
    if (!question.open) return;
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
    if (service.open) closeService();
    else if (history.open) history.close();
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
  async function storeResult(record: VaultChatRecord, answerId = record.messages.at(-1)!.id) {
    try {
      const saved = await library.finishAnswer(record, answerId);
      unsaved.delete(record.id);
      if (saved) syncRecord(saved);
      return saved;
    } catch (e) {
      unsaved.set(record.id, record);
      syncRecord(record);
      throw Error('保存回答失败：' + errorText(e));
    }
  }
  async function request(record: VaultChatRecord, answerId: string, p: Profile, provider: AiProvider) {
    const a = record.messages.find((m) => m.id === answerId)!;
    const q = record.messages.find((m) => m.role === 'user' && m.turnId === a.turnId)!;
    const mat = findSnapshot(record, q.snapshotVersion);
    const segment = mat
      ? buildSegments(mat.blocks, mat.source.sourceType)[q.segmentIndex || 0] || null
      : null;
    const messages = buildChatMessages({
      responseLanguage: 'zh-Hans',
      snapshot: mat || null,
      segment,
      question: q.text,
      quote: q.quote || null,
      history: historyForTurn(record.messages, q.turnId, q.snapshotVersion || 0),
    });
    const op = { id: a.requestId!, stopped: false };
    pending.set(record.id, op);
    syncRecord(record);
    try {
      const { body } = buildAiRequest({ ...asConfig(p), provider }, messages, false, 2048);
      const json = await call('learning.ask', { id: op.id, provider, profile: p, body });
      const reply = parseAiResponse(p.protocol, json).content;
      if (!reply) throw Error('服务商未返回可显示的回答');
      a.text = reply;
      a.state = 'done';
    } catch (e) {
      a.state = 'error';
      a.errorKind = errorText(e);
    }
    if (op.stopped) {
      a.state = 'stopped';
      a.text = '';
      delete a.errorKind;
    }
    if (pending.get(record.id) !== op) return;
    record.updatedAt = Date.now();
    try {
      return await storeResult(record, answerId);
    } finally {
      pending.delete(record.id);
      if (active.id === record.id) render();
    }
  }
  async function submit(retryId?: string) {
    if (submitting || pending.has(active.id) || firefoxWriting.has(active.id) || (!retryId && !active.draft.trim())) return;
    if (unsaved.has(active.id)) {
      notify('请先重新保存上一条回答');
      return;
    }
    if (!ready) await serviceReady;
    if (!profile().configured) {
      revealService();
      return;
    }
    const edit = active,
      p = { ...profile() },
      provider = services.active;
    const record = structuredClone(chatToVaultRecord(edit)),
      now = Date.now();
    let a: ChatMessageRecord;
    if (retryId) {
      a = record.messages.find((m) => m.id === retryId && m.role === 'assistant')!;
      if (!a || a.state === 'done') return;
      // A retry uses the question's committed material, independent of a new draft or attachment.
      const committed = library.listChats().find((r) => r.id === record.id);
      if (committed) {
        record.source = committed.source;
        record.sourceKey = committed.sourceKey;
        record.activeSnapshotVersion = committed.activeSnapshotVersion;
        record.snapshots = committed.snapshots;
      }
      a.state = 'streaming';
      a.requestId = uid();
      a.text = '';
      delete a.errorKind;
    } else a = appendTurn(record, edit);
    record.updatedAt = now;
    submitting = true;
    try {
      await library.saveChat(record);
      edit.id = record.id;
      edit.title = record.title;
      edit.messages = structuredClone(record.messages);
      edit.updatedAt = now;
      if (!retryId) {
        edit.draft = '';
        edit.pendingQuote = null;
      }
      preview = false;
      void request(record, a.id, p, provider).catch((e) => notify(errorText(e)));
    } finally {
      submitting = false;
    }
  }
  const firefoxWriting = new Set<string>();
  async function askFirefox(commandId: string, item: LibraryItem, questionText: string) {
    await initialized;
    const receipt = await library.commandReceipt(commandId);
    if (receipt?.conversationId) {
      const saved = library.listChats().find(r => r.id === receipt.conversationId);
      if (!saved) throw Error('这段对话已删除');
      if (receipt.draft) return { conversationId: saved.id, draft: true };
      const answer = saved.messages.find(m => m.id === receipt.messageId);
      if (answer?.state === 'done') return { conversationId: saved.id, messageId: answer.id, answer: answer.text };
      throw Error(answer?.errorKind || '回答已中断，请在对话中重试');
    }
    const question = questionText.trim();
    if (!question || question.length > 4000) throw Error('请输入 1 至 4000 字的问题');
    const previous = item.conversationId ? library.listChats().find(r => r.id === item.conversationId) : undefined;
    if (item.conversationId && !previous) throw Error('这段对话已删除');
    const edit = editableChat(previous);
    if (!attach(edit, item)) throw Error('缺少可引用的原文或来源');
    edit.draft = question;
    const record = chatToVaultRecord(edit);
    if (!record.id) {
      record.id = uid();
      record.title = Array.from(question.replace(/\s+/g, ' ')).slice(0, 40).join('');
    }
    const conversationId = record.id;
    if (pending.has(conversationId) || firefoxWriting.has(conversationId) || submitting) throw Error('请等待当前回答完成');
    firefoxWriting.add(conversationId);
    try {
      if (!profile().configured) {
        const draft: MobileChat = previous || { ...chatToVaultRecord(emptyChat()), id: conversationId, title: record.title };
        draft.localDraft = { question, item };
        draft.updatedAt = Date.now();
        await library.saveChat(draft, {id: commandId, receipt: {conversationId, draft: true}});
        return { conversationId, draft: true };
      }
      const answer = appendTurn(record, edit);
      await library.saveChat(record, {id: commandId, receipt: {conversationId, messageId: answer.id}});
      const saved = await request(record, answer.id, { ...profile() }, services.active);
      if (!saved) throw Error('对话已移除');
      if (answer.state !== 'done') throw Error(answer.errorKind || '回答已停止');
      return {conversationId, messageId: answer.id, answer: answer.text};
    } finally {
      firefoxWriting.delete(conversationId);
    }
  }
  async function click(event: Event) {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || !button.closest('.pdc-page,.pdc-question,.pdc-history,.pdc-service')) return;
    const d = button.dataset;
    if (d.session !== undefined) {
      const record = library.listChats().find((r) => r.id === d.session);
      if (record) {
        history.close();
        switchChat(unsaved.get(record.id) || record);
      }
    } else if (d.delete !== undefined) {
      if (deleting !== d.delete) return;
      const id = d.delete,
        request = pending.get(id);
      if (request) {
        pending.delete(id);
        request.stopped = true;
        void call('learning.cancel', { id: request.id }).catch((e) => notify(errorText(e)));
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
      button.disabled = true;
      if (!ready) await serviceReady;
      const next = asConfig(profile());
      const value =
        d.model ??
        (d.action === 'custom-model'
          ? current().querySelector<HTMLInputElement>('.pdc-model-menu input')?.value.trim()
          : undefined);
      const updated = value !== undefined ? withModel(next, value) : next;
      if (d.effort !== undefined)
        updated.reasoningEffort = (d.effort || undefined) as AiReasoningEffort | undefined;
      if (d.action === 'fast' && supportsAiFast(updated))
        updated.serviceTier = updated.serviceTier === 'fast' ? 'default' : 'fast';
      try {
        await saveProfile(services.active, updated);
      } catch (e) {
        const err = current().querySelector('.pdc-model-error');
        if (err) err.textContent = errorText(e);
        else notify(errorText(e));
      } finally {
        button.disabled = false;
      }
    } else if (d.cue !== undefined) {
      const item = picker[Number(d.cue)];
      if (item) attach(active, item);
      menu = null;
      preview = false;
      render();
    } else
      switch (d.action) {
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
        case 'close-service':
          closeService();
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
            await call('learning.cancel', { id: op.id });
          }
          break;
        }
        case 'point': {
          const answer = active.messages.find((m) => m.id === d.id)!;
          const q = active.messages.find((m) => m.role === 'user' && m.turnId === answer.turnId)!;
          const mat = findSnapshot(active, q.snapshotVersion);
          if (!mat) return;
          const id = pointId(answer.id);
          button.disabled = true;
          try {
            if (library.hasPoint(id)) await library.removePoint(id);
            else await library.savePoint(answerPoint(active, answer.id));
            render();
          } finally {
            button.disabled = false;
          }
          break;
        }
        case 'persist': {
          const saved = unsaved.get(active.id);
          if (saved) await storeResult(saved);
          break;
        }
      }
  }
  for (const el of [page, question, history, service])
    el.addEventListener('click', (e) => {
      void click(e).catch((e) => notify(errorText(e)));
    });
  for (const el of [page, question]) {
    el.addEventListener('input', (e) => {
      if (!(e.target instanceof HTMLTextAreaElement)) return;
      active.draft = e.target.value;
      const send = el.querySelector<HTMLButtonElement>('.pdc-send');
      if (send) send.disabled = !active.draft.trim() || submitting;
    });
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      void submit().catch((e) => notify(errorText(e)));
    });
    el.addEventListener('keydown', (e) => {
      if (!(e instanceof KeyboardEvent)) return;
      if (
        e.key === 'Enter' &&
        e.target instanceof HTMLTextAreaElement &&
        !e.shiftKey &&
        !e.isComposing
      ) {
        e.preventDefault();
        void submit().catch((e) => notify(errorText(e)));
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
    },
    true,
  );
  document.addEventListener('librarychange', () => {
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
    ...queries,
    askFirefox,
    answerPoint: (conversationId: string, messageId: string) =>
      answerPoint(library.listChats().find(r => r.id === conversationId), messageId),
    ready: initialized,
    serviceLabel,
    show() {
      menu = null;
      if (!question.open) active = pageEdit;
      render();
    },
    ask(item: LibraryItem & { cueCount?: number }, onReturn?: (resume: boolean) => void) {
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
    mountSettings,
    unmountSettings(container: HTMLElement) {
      container.replaceChildren();
    },
    get open() {
      return question.open;
    },
  };
}
