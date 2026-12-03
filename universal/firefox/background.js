/* The token stays in extension storage. Only packaged extension pages can pair or revoke it. */
const endpoint = 'http://127.0.0.1:48127/v1/commands';
const pairingKey = 'receiver-token';
const prefix = 'outbox:';
const writes = new Set(['saveWord', 'saveSentence', 'savePoint']);
const reads = new Set(['state', 'vocabIndex']);
const live = new Set(['lookup', 'ask', 'preferences', 'setPreferences', 'videoPreferences']);
const inFlight = new Map();
const lookingUp = new Map();
const error = (message) => ({ status: 'error', message });
const pending = (message = '待同步') => ({ status: 'pending', message });

async function token() {
  return (await browser.storage.local.get(pairingKey))[pairingKey];
}

async function post(command, credential) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const key = await learningWire.key(credential);
    const envelope = await learningWire.seal(key, command, 'peak-distance:request:v1');
    const response = await fetch(endpoint, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(envelope), signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) return pending('配对凭据已失效，请重新配对');
    if (response.status === 429 || response.status >= 500) return pending('学习库暂时不可用');
    const reply = await learningWire.open(key, await response.json(), 'peak-distance:reply:v1:' + envelope.iv);
    if (!response.ok || !['saved', 'pending', 'ok', 'error'].includes(reply?.status)) {
      return error(reply?.message || '学习库未能处理这次操作');
    }
    return reply;
  } catch {
    return pending('未连接学习库');
  } finally {
    clearTimeout(timer);
  }
}

async function outbox() {
  const keys = (await browser.storage.local.getKeys()).filter(key => key.startsWith(prefix));
  return Object.values(await browser.storage.local.get(keys))
    .sort((a, b) => a.createdAt - b.createdAt);
}

async function queue(command, after) {
  if (new TextEncoder().encode(JSON.stringify(command)).length > 256 * 1024)
    throw Error('学习材料过长');
  const row = { command, createdAt: Date.now(), after };
  await browser.storage.local.set({ [prefix + command.id]: row });
  return row;
}

async function queuedBookmark(kind, item) {
  const key = firefoxLearning.bookmarkKey(kind, item);
  return (await outbox()).find(row => writes.has(row.command.kind) &&
    firefoxLearning.bookmarkKey(row.command.kind, row.command.item) === key);
}

function deliver(row) {
  const { command } = row;
  if (inFlight.has(command.id)) return inFlight.get(command.id);
  const delivery = (async () => {
    const credential = await token();
    // A saved answer or late definition must follow the record it belongs to.
    const dependency = credential && row.after && (await browser.storage.local.get(prefix + row.after))[prefix + row.after];
    const prerequisite = dependency && await deliver(dependency);
    const reply = !credential ? pending('已暂存，请在扩展设置中配对') :
      prerequisite && prerequisite.status !== 'saved' ? prerequisite : await post(command, credential);
    if (reply.status === 'saved') {
      await browser.storage.local.remove(prefix + command.id);
      return reply;
    }
    if (reply.status === 'error') {
      await browser.storage.local.set({ [prefix + command.id]: { ...row, failure: reply.message } });
      return { ...reply, queue:'failed' };
    }
    if (row.failure) {
      const { failure, ...retrying } = row;
      await browser.storage.local.set({ [prefix + command.id]: retrying });
    }
    return pending(reply.message || '等待学习库确认');
  })().finally(() => inFlight.delete(command.id));
  inFlight.set(command.id, delivery);
  return delivery;
}

const videoKey = tabId => 'video-mode:' + tabId;
function watchVideo(url) {
  const location = new URL(url);
  return location.protocol === 'https:' && /^(www\.|m\.)?youtube\.com$/.test(location.hostname) &&
    location.pathname === '/watch' ? location.searchParams.get('v') : null;
}

async function videoPreferences(tabId, item) {
  const key = videoKey(tabId);
  return navigator.locks.request(key, async () => {
    const prefs = await firefoxLearning.learningRequest('preferences', {});
    if (item.mode !== undefined) {
      if (!['regular','ai'].includes(item.mode)) return error('无法识别字幕译源');
      await browser.storage.session.set({ [key]: { videoId:item.videoId, mode:item.mode } });
      return { ...prefs, data:{ ...prefs.data, translationMode:item.mode } };
    }
    const saved = (await browser.storage.session.get(key))[key];
    if (saved?.videoId === item.videoId) prefs.data.translationMode = saved.mode;
    return prefs;
  });
}

async function runLive(command, tabId) {
  const { kind, item } = command;
  if (kind === 'lookup' && item.lookupId && (item.word || item.purpose === 'selection')) {
    const key = tabId + ':' + item.lookupId;
    const saves = [];
    lookingUp.set(key, saves);
    try {
      const reply = await firefoxLearning.learningRequest(kind, item);
      const hit = reply.data;
      if (hit?.definition || typeof hit?.translation === 'string') {
        const values = item.word ? { definition: hit.definition, result: hit.result } :
          { translation: hit.translation, translationSource: hit.source, translationService: hit.translationService,
            detectedLang: hit.detectedLang, targetLang: hit.targetLang };
        const recorded = await Promise.allSettled(saves.map(async saved => {
          const parent = await saved;
          const enriched = { ...parent.command.item, ...values };
          const row = await queue({ id: crypto.randomUUID(), kind: item.word ? 'enrichWord' : 'enrichSelection',
            item: enriched }, parent.command.id);
          void deliver(row);
        }));
        if (recorded.some(outcome => outcome.status === 'rejected'))
          return { ...reply, message: '查译已完成，本次收藏未能暂存完整释义' };
      }
      return reply;
    } finally { lookingUp.delete(key); }
  }
  const reply = await firefoxLearning.learningRequest(kind, item);
  if (kind !== 'ask' || !reply.data?.answer) return reply;
  const source = {};
  for (const field of ['title', 'text', 'url', 'word', 'definition', 'lang', 'targetLang', 'videoId', 'trackId', 'trackKind',
    'trackLang', 'startMs', 'endMs', 'from', 'to', 'cueCount']) {
    if (item[field] !== undefined) source[field] = item[field];
  }
  const { answer, messageId, conversationId, provider } = reply.data;
  try {
    const row = await queue({ id: crypto.randomUUID(), kind: 'archiveTurn',
      item: { ...source, question: item.question.trim(), answer, messageId, conversationId, provider, createdAt: Date.now() } });
    void deliver(row);
  } catch {
    return { ...reply, message: '回答尚未存入待同步记录，请先复制保留' };
  }
  return reply;
}

let draining;
function drain(retryFailures = false) {
  if (draining) return retryFailures ? draining.then(() => drain(true)) : draining;
  draining = (async () => {
    for (const row of await outbox()) {
      if (row.failure && !retryFailures) continue;
      if ((await deliver(row)).status === 'pending') break;
    }
  })().finally(() => { draining = undefined; });
  return draining;
}

async function handle(message, sender) {
  if (sender.id !== browser.runtime.id || !message) return error('无效来源');
  if (sender.url === browser.runtime.getURL('options.html')) {
    if (message.type === 'pd-command' && ['preferences', 'setPreferences'].includes(message.kind))
      return firefoxLearning.learningRequest(message.kind, message.item ?? {});
    if (message.type === 'pair') {
      const value = String(message.token || '').trim();
      if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return error('请粘贴 APK 中的完整配对码');
      const result = await post({ id: crypto.randomUUID(), kind: 'ping', item: {} }, value);
      if (result.status !== 'ok') return error(result.message || '请在 APK 中开启接收');
      await browser.storage.local.set({ [pairingKey]: value });
      void drain();
    } else if (message.type === 'disconnect') {
      await browser.storage.local.remove(pairingKey);
    } else if (message.type === 'sync') {
      await drain(true);
    } else if (message.type === 'discard') {
      const key = prefix + message.id;
      const row = (await browser.storage.local.get(key))[key];
      if (row?.failure) await browser.storage.local.remove(key);
    } else if (message.type !== 'info') return error('未知操作');
    const rows = await outbox();
    const failed = rows.filter(row => row.failure).map(row => ({
      id: row.command.id, text: (row.command.item.word || row.command.item.text || '').slice(0, 70),
      message: row.failure,
    }));
    return { status: 'ok', data: { paired: Boolean(await token()), pending: rows.length - failed.length, failed } };
  }
  if (message.type !== 'pd-command' || !sender.tab || sender.frameId !== 0 ||
      !/^https?:\/\//.test(sender.url || '') || (!writes.has(message.kind) && !reads.has(message.kind) && !live.has(message.kind))) {
    return error('无效的学习操作');
  }
  if (!message.item || typeof message.item !== 'object' || Array.isArray(message.item)) return error('缺少学习内容');
  const command = { id: crypto.randomUUID(), kind: message.kind, item: { ...message.item } };
  if (new TextEncoder().encode(JSON.stringify(command)).length > 256 * 1024)
    return error('所选内容过长，请缩短选区');
  if (command.kind === 'videoPreferences') {
    if (!command.item.videoId || watchVideo(sender.url) !== command.item.videoId) return error('视频已更换，请重新打开字幕');
    return videoPreferences(sender.tab.id, command.item);
  }
  if (live.has(command.kind)) return runLive(command, sender.tab.id);
  const lookupId = command.item.lookupId;
  delete command.item.lookupId;
  const prefsPromise = firefoxLearning.learningRequest('preferences', {});
  const prepareWrite = async () => {
    if (!command.item.targetLang) command.item.targetLang = (await prefsPromise).data.targetLang;
    const existing = await queuedBookmark(command.kind, command.item);
    if (existing) return existing;
    let dependency;
    if (command.kind === 'savePoint' && command.item.messageId) {
      dependency = (await outbox()).find(row => row.command.kind === 'archiveTurn' &&
        row.command.item.messageId === command.item.messageId && row.command.item.conversationId === command.item.conversationId);
    }
    return queue(command, dependency?.command.id);
  };
  if (writes.has(command.kind)) {
    const saved = prepareWrite();
    if ((command.kind === 'saveWord' && !command.item.definition) ||
        (command.kind === 'saveSentence' && !command.item.videoId && !command.item.translation)) {
      lookingUp.get(sender.tab.id + ':' + lookupId)?.push(saved);
    }
    return deliver(await saved);
  }
  const prefs = (await prefsPromise).data;
  if (command.kind === 'vocabIndex' && !prefs.markingEnabled)
    return { status: 'ok', data: { items: [], enabled: false, theme: prefs.theme } };
  if (command.kind !== 'vocabIndex' && !command.item.targetLang) command.item.targetLang = prefs.targetLang;
  const credential = await token();
  if (command.kind === 'state') {
    const kind = command.item.messageId ? 'savePoint' : command.item.word ? 'saveWord' : 'saveSentence';
    const row = await queuedBookmark(kind, command.item);
    if (row?.failure) return { ...error(row.failure), queue:'failed' };
    if (row) {
      void drain();
      return pending();
    }
  }
  if (!credential) return { ...error('请先在扩展设置中配对学习库'), queue:'absent' };
  const result = await post(command, credential);
  if (result.status === 'pending') return { ...error(result.message || '请在 APK 开启接收后重试'), queue:'absent' };
  if (result.status === 'ok' && command.kind === 'vocabIndex') {
    void drain();
    return { ...result, data: { items: result.data?.items ?? [], enabled: true, theme: prefs.theme } };
  }
  return result;
}

browser.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  const key = videoKey(tabId);
  return navigator.locks.request(key, async () => {
    const saved = (await browser.storage.session.get(key))[key];
    if (saved && saved.videoId !== watchVideo(change.url)) await browser.storage.session.remove(key);
  });
});
browser.tabs.onRemoved.addListener(tabId => browser.storage.session.remove(videoKey(tabId)));
browser.runtime.onMessage.addListener((message, sender) =>
  handle(message, sender).catch(() => error('无法读写扩展的本地存储，请重试')));
browser.action.onClicked.addListener(() => browser.runtime.openOptionsPage());
browser.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'sync-library') return drain(); });
function schedule() {
  browser.alarms.create('sync-library', { periodInMinutes: 1 });
  return drain();
}
browser.runtime.onInstalled.addListener(schedule);
browser.runtime.onStartup.addListener(schedule);
