import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
const wireCode = await readFile(new URL('../wire.js', import.meta.url), 'utf8');
const globals = { crypto, AbortController, TextEncoder, TextDecoder, atob, btoa };
const wire = vm.runInNewContext(wireCode + '\nlearningWire;', globals);
const storage = new Map();
const applied = new Set();
const origin = 'moz-extension://fixture';
const key = 'p'.repeat(43);
let received = 0, available = true, dropReply = false, rejectPoint = false, unrelatedListener = false;
function start() {
  const events = {};
  const event = (name) => ({ addListener(callback) { events[name] = callback; } });
  const browser = {
    runtime: { id: 'test', getURL: file => origin + '/' + file, onMessage: event('message'),
      onStartup: event('startup'), onInstalled: event('installed') },
    action: { onClicked: event('action') }, alarms: { create() {}, onAlarm: event('alarm') },
    tabs: { async sendMessage() {} },
    storage: { local: {
      async get(k) { return k === null ? Object.fromEntries(storage) : { [k]: storage.get(k) }; },
      async set(record) { for (const [k, v] of Object.entries(record)) storage.set(k, structuredClone(v)); },
      async remove(k) { storage.delete(k); },
    } },
  };
  async function fetch(url, request) {
    assert.equal(url, 'http://127.0.0.1:48127/v1/commands');
    assert.equal(request.redirect, 'error');
    if (!available) throw Error('offline');
    assert.equal(request.headers.Authorization, undefined);
    assert.ok(!request.body.includes(key));
    assert.ok(!request.body.includes('An actual sentence'));
    if (unrelatedListener) return { ok: true, status: 200, async json() { return { status: 'saved' }; } };
    const envelope = JSON.parse(request.body), pairedKey = await wire.key(key);
    const cmd = await wire.open(pairedKey, envelope, 'peak-distance:request:v1');
    const saved = ['saveWord', 'savePoint', 'saveSentence'].includes(cmd.kind);
    const denied = rejectPoint && cmd.kind === 'savePoint';
    if (saved && !denied) {
      received++;
      applied.add(cmd.id);
      if (dropReply) { dropReply = false; throw Error('response lost after commit'); }
    }
    return { ok: true, status: 200, async json() {
      const reply = denied ? { status: 'error', message: '原对话已删除' } : { status: saved ? 'saved' : 'ok' };
      return wire.seal(pairedKey, reply, 'peak-distance:reply:v1:' + envelope.iv);
    } };
  }
  vm.runInNewContext(wireCode + '\n' + source, { browser, fetch, setTimeout, clearTimeout, ...globals });
  const sender = { id: 'test', url: 'https://x.com/sample/status/77', frameId: 0, tab: { id: 4 } };
  return {
    options: (type, token) => events.message({ type, token }, { id: 'test', url: origin + '/options.html' }),
    page: (message) => events.message(message, sender),
    startup: () => events.startup(),
  };
}

let app = start();
const word = { type: 'pd-command', kind: 'saveWord', item: { text: 'An actual sentence', word: 'actual' } };
assert.equal((await app.page({ type: 'pair', token: key })).status, 'error');
assert.equal((await app.options('pair', key)).status, 'ok');
available = false;
const saves = await Promise.all([app.page(word), app.page({ ...word, kind: 'saveSentence' })]);
assert.deepEqual(saves.map(x => x.status), ['pending', 'pending']);
assert.equal((await app.page({ ...word, kind: 'ask' })).status, 'error');
assert.equal((await app.options('info')).data.pending, 2);
app = start();
available = true;
dropReply = true;
await app.startup();
assert.equal((await app.options('info')).data.pending, 2);
await app.options('sync');
assert.equal((await app.options('info')).data.pending, 0);
assert.equal(received, 3);
assert.equal(applied.size, 2);
assert.equal((await app.page(word)).status, 'saved');
unrelatedListener = true;
assert.equal((await app.page({ ...word, kind: 'savePoint' })).status, 'pending');
assert.equal((await app.page(word)).status, 'pending');
unrelatedListener = false;
rejectPoint = true;
const retried = await app.options('sync');
assert.equal(retried.data.pending, 0);
assert.equal(retried.data.failed.length, 1);
await app.options('disconnect');
assert.equal((await app.page(word)).status, 'pending');
console.log('Firefox outbox passed: pairing isolation, concurrent saves, restart, lost receipt, explicit AI and revoke.');
