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
const remote = [], liveCalls = [];
let lookupDelay;
function start() {
  const events = {};
  const event = (name) => ({ addListener(callback) { events[name] = callback; } });
  const browser = {
    runtime: { id: 'test', getURL: file => origin + '/' + file, onMessage: event('message'),
      onStartup: event('startup'), onInstalled: event('installed') },
    action: { onClicked: event('action') }, alarms: { create() {}, onAlarm: event('alarm') },
    tabs: { async sendMessage() {} },
    storage: { local: {
      async getKeys() { return [...storage.keys()]; },
      async get(k) { return Array.isArray(k) ? Object.fromEntries(k.map(key => [key, storage.get(key)])) : { [k]: storage.get(k) }; },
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
    remote.push(cmd);
    const saved = ['saveWord', 'savePoint', 'saveSentence', 'archiveTurn', 'enrichWord', 'enrichSelection'].includes(cmd.kind);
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
  const firefoxLearning = { async learningRequest(kind, item) {
    if (kind === 'preferences') return {status: 'ok', data: {targetLang: 'zh-Hans', markingEnabled: true, theme: 'minimal'}};
    liveCalls.push(kind);
    if (kind === 'lookup') {
      if (lookupDelay) await lookupDelay;
      return item.word ? {status: 'ok', data: {definition: '实际的'}} :
        {status: 'ok', data: {translation: '一个真实的句子', translationService: 'google-gtx', targetLang: 'zh-Hans'}};
    }
    if (kind === 'ask') return {status: 'ok', data: {answer: '语境回答', messageId: 'm', conversationId: 'c'}};
    throw Error('unexpected live command');
  } };
  vm.runInNewContext(wireCode + '\n' + source, { browser, firefoxLearning, fetch, setTimeout, clearTimeout, ...globals });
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
assert.equal((await app.page({ ...word, kind: 'lookup' })).data.definition, '实际的');
assert.equal(remote.length, 0);
assert.equal((await app.options('pair', key)).status, 'ok');
available = false;
const saves = await Promise.all([app.page(word), app.page({ ...word, kind: 'saveSentence' })]);
assert.deepEqual(saves.map(x => x.status), ['pending', 'pending']);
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
const answer = await app.page({ ...word, kind: 'ask', item: { ...word.item, question: '这是什么意思？',
  history: [{role:'assistant', content:'不归档历史副本'}] } });
assert.equal(answer.data.answer, '语境回答');
const point = { ...word, kind: 'savePoint', item: { ...word.item, ...answer.data } };
assert.equal((await app.page(point)).status, 'pending');
const archive = [...storage.values()].find(value => value.command?.kind === 'archiveTurn');
assert.equal(archive.command.item.answer, answer.data.answer);
assert.equal(archive.command.item.history, undefined);
rejectPoint = false;
await app.options('pair', key);
await app.options('sync');
assert.deepEqual(remote.slice(-2).map(cmd => cmd.kind), ['archiveTurn', 'savePoint']);
assert.equal(liveCalls.filter(k => k === 'ask').length, 1);

let unlock;
lookupDelay = new Promise(resolve => { unlock = resolve; });
const inProgress = { ...word.item, lookupId: 'first' };
const lookup = app.page({ ...word, kind: 'lookup', item: inProgress });
const saving = app.page({ ...word, item: inProgress });
unlock();
await saving;
await lookup;
await app.options('sync');
assert.equal(remote.at(-1).kind, 'enrichWord');
assert.equal(remote.at(-1).item.definition, '实际的');
lookupDelay = new Promise(resolve => { unlock = resolve; });
const excerpt = {text: word.item.text, url: 'https://x.com/sample/status/77', lookupId: 'second', purpose:'selection'};
const translating = app.page({ ...word, kind: 'lookup', item: excerpt });
const bookmarking = app.page({ ...word, kind: 'saveSentence', item: excerpt });
unlock();
await Promise.all([translating, bookmarking]);
await app.options('sync');
assert.equal(remote.at(-1).kind, 'enrichSelection');
assert.equal(remote.at(-1).item.translationService, 'google-gtx');
assert.ok(remote.every(cmd => !['lookup', 'ask', 'preferences', 'setPreferences'].includes(cmd.kind)));
console.log('Firefox outbox passed: independent lookup and AI, durable ordered archives, late definitions, pairing, lost receipts and revoke.');
