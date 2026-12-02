/* The token stays in extension storage. Only packaged extension pages can pair or revoke it. */
const endpoint = 'http://127.0.0.1:48127/v1/commands';
const pairingKey = 'receiver-token';
const prefix = 'outbox:';
const writes = new Set(['saveWord', 'saveSentence', 'savePoint']);
const reads = new Set(['state', 'ask', 'lookup', 'vocabIndex']);
const inFlight = new Map();
const error = (message) => ({ status: 'error', message });
const pending = (message = '待同步') => ({ status: 'pending', message });

async function token() {
  return (await browser.storage.local.get(pairingKey))[pairingKey];
}

async function post(command, credential) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), command.kind === 'ask' ? 105000 : command.kind === 'lookup' ? 22000 : 9000);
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
  const keys = await browser.storage.local.get(null);
  return Object.entries(keys).filter(([key]) => key.startsWith(prefix)).map(([, value]) => value)
    .sort((a, b) => a.createdAt - b.createdAt);
}

function sameSource(saved, current) {
  const fields = ['url', 'videoId', 'trackId', 'startMs', 'from', 'to', 'text', 'word', 'messageId'];
  return fields.every(key => saved[key] === current[key]);
}

function deliver(row) {
  const { command } = row;
  if (inFlight.has(command.id)) return inFlight.get(command.id);
  const delivery = (async () => {
    const credential = await token();
    if (!credential) return pending('已暂存，请在扩展设置中配对');
    const reply = await post(command, credential);
    if (reply.status === 'saved') {
      await browser.storage.local.remove(prefix + command.id);
      if (row.tabId !== undefined)
        void browser.tabs.sendMessage(row.tabId, { type: 'pd-library-change' }).catch(() => {});
      return reply;
    }
    if (reply.status === 'error') {
      await browser.storage.local.set({ [prefix + command.id]: { ...row, failure: reply.message } });
      return reply;
    }
    return pending(reply.message || '等待学习库确认');
  })().finally(() => inFlight.delete(command.id));
  inFlight.set(command.id, delivery);
  return delivery;
}

let draining;
function drain(retryFailures = false) {
  if (!draining) draining = (async () => {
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
      if ((await browser.storage.local.get(key))[key]?.failure) await browser.storage.local.remove(key);
    } else if (message.type !== 'info') return error('未知操作');
    const rows = await outbox();
    const failed = rows.filter(row => row.failure).map(row => ({
      id: row.command.id, text: (row.command.item.word || row.command.item.text || '').slice(0, 70),
      message: row.failure,
    }));
    return { status: 'ok', data: { paired: Boolean(await token()), pending: rows.length - failed.length, failed } };
  }
  if (message.type !== 'pd-command' || !sender.tab || sender.frameId !== 0 ||
      !/^https?:\/\//.test(sender.url || '') || (!writes.has(message.kind) && !reads.has(message.kind))) {
    return error('无效的学习操作');
  }
  if (!message.item || typeof message.item !== 'object' || Array.isArray(message.item)) return error('缺少学习内容');
  const command = { id: crypto.randomUUID(), kind: message.kind, item: message.item };
  if (new TextEncoder().encode(JSON.stringify(command)).length > 256 * 1024)
    return error('所选内容过长，请缩短选区');
  if (writes.has(command.kind)) {
    const row = { command, createdAt: Date.now(), tabId: sender.tab.id };
    // Each user action has a separate key so concurrent tabs cannot overwrite one another.
    await browser.storage.local.set({ [prefix + command.id]: row });
    return deliver(row);
  }
  const credential = await token();
  if (command.kind === 'state') {
    const row = (await outbox()).find(row => sameSource(row.command.item, command.item));
    if (row?.failure) return error(row.failure);
    if (row) {
      void drain();
      return pending();
    }
  }
  if (!credential) return error('请先在扩展设置中配对学习库');
  const result = await post(command, credential);
  if (result.status === 'pending') return error(result.message || '请在 APK 开启接收后重试');
  if (result.status === 'ok' && command.kind === 'vocabIndex') void drain();
  return result;
}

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
