import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bundle = (await build({absWorkingDir: repo, entryPoints: ['universal/firefox/learning.ts'],
  bundle: true, write: false, format: 'iife', globalName: 'firefoxLearning', target: 'firefox142',
  alias: {'@': repo}})).outputFiles[0].text;
function storageArea(values = {}) {
  return {
    async get(keys) {
      return Object.fromEntries((Array.isArray(keys) ? keys : [keys])
        .filter(key => Object.hasOwn(values, key)).map(key => [key, structuredClone(values[key])]));
    },
    async set(changes) { Object.assign(values, structuredClone(changes)); },
  };
}

const storage = {local: storageArea(), session: storageArea()};
const calls = [];
let respond = () => { throw Error('unexpected network request'); };
let allow = true;
function launch() {
  // Firefox supplies the browser namespace with neither Chrome's offscreen API nor Translator.
  const browser = {runtime: {getURL: f => 'moz-extension://test/' + f}, storage,
    permissions: {contains: async ({origins}) => allow && origins[0] === 'https://fixture.invalid/*'}};
  const ctx = vm.createContext({browser, fetch: async (url, options) => {
    calls.push({url: String(url), options});
    return respond(new URL(url), options);
  }, crypto, TextDecoder, TextEncoder, AbortController, AbortSignal, DOMException, URL, URLSearchParams,
    setTimeout, clearTimeout, structuredClone, atob, console});
  vm.runInContext(bundle, ctx);
  return async (kind, item = {}) => structuredClone(await ctx.firefoxLearning.learningRequest(kind, item));
}
const request = launch();
const before = await request('preferences');
assert.deepEqual(before.data, {theme: 'classic', translation: true, autoPause: false, targetLang: 'zh-Hans',
  translationMode: 'regular', selectionTranslationMode: 'regular', markingEnabled: true, captionSize:15});
for (const unsafe of [{apiKey: 'bad'}, {aiServices: {}}, {baseUrl: 'https://other.invalid'},
  {translationMode: 'ai', provider: 'custom'}, {aiLookupFallback: true}, {translation: 'no'}, {captionSize:26}, {captionSize:11}, {captionSize:14.5}]) {
  assert.equal((await request('setPreferences', unsafe)).status, 'error');
}
assert.deepEqual((await request('preferences')).data, before.data);
assert.equal((await request('setPreferences', {captionSize:12})).data.captionSize, 12);
assert.equal((await launch()('preferences')).data.captionSize, 12);
assert.equal((await request('setPreferences', {autoPause: true, theme: 'minimal'})).data.theme, 'minimal');
assert.equal((await launch()('preferences')).data.autoPause, true);
assert.equal(calls.length, 0);

// The Cambridge entry contains the original sense, example, audio and forms.
const word = {word: 'Distance', lang: 'en', text: 'The distance was short.'};
respond = url => {
  assert.equal(url.hostname, 'dictionary.cambridge.org');
  return new Response('<div class="entry-body__el"><span class="headword">distance</span><span class="pos">noun</span>' +
    '<span class="ipa">dɪstəns</span><audio><source type="audio/mpeg" src="/media/english/us_pron/d/dis/dista/distance.mp3"></audio>' +
    '<div class="def-block"><span class="trans dtrans">距离</span><div class="eg"><span class="deg">A short distance.</span></div></div></div>');
};
const hit = await request('lookup', word);
assert.equal(hit.data.result.entry.senses[0].example, 'A short distance.');
assert.equal(hit.data.definition, '距离');
assert.equal(hit.data.phonetic, 'dɪstəns');
assert.match(hit.data.audioUrl, /^https:\/\/dictionary.cambridge.org\//);
assert.equal((await request('lookup', {...word, word: 'distance'})).data.definition, '距离');
assert.equal(calls.length, 1);

const passage = {text: 'Guten Morgen', lang: 'de', targetLang: 'zh-Hans', purpose: 'selection'};
const google = (query, output) => url => {
  assert.equal(url.hostname, 'translate.googleapis.com');
  assert.equal(url.searchParams.get('q'), query);
  return Response.json([[[output]], null, 'de']);
};
respond = google(passage.text, '早上好');
const [regular, duplicate] = await Promise.all([request('lookup', passage), request('lookup', passage)]);
assert.equal(regular.data.translationService, 'google-gtx');
assert.equal(duplicate.data.translation, '早上好');
assert.equal(regular.data.detectedLang, 'de');
assert.equal(calls.length, 2);
assert.equal((await launch()('lookup', passage)).data.translation, '早上好');
assert.equal(calls.length, 2);

const aiMode = {translationMode: 'ai'};
assert.match((await request('lookup', {...passage, ...aiMode})).message, /Firefox/);
assert.match((await request('ask', {...passage, url: 'https://example.org/story', question: 'What?'})).message, /Firefox/);
assert.equal(calls.length, 2);
const profile = {protocol: 'openai', baseUrl: 'https://fixture.invalid/v1', model: 'fixture-1', apiKey: 'fixture-secret'};
await storage.local.set({aiServices: {active: 'custom', profiles: {custom: profile}}});
const ai = text => Response.json({choices: [{message: {content: text}, finish_reason: 'stop'}]});
function provider(url, options) {
  assert.equal(url.href, profile.baseUrl + '/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer ' + profile.apiKey);
  assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
  return JSON.parse(options.body);
}
respond = (url, options) => {
  const body = provider(url, options);
  assert.equal(body.messages.at(-1).content, passage.text);
  assert.equal(body.model, profile.model);
  assert.equal(body.stream, false);
  return ai('清晨好');
};
await request('setPreferences', {selectionTranslationMode: 'ai'});
const translated = await request('lookup', {...passage, baseUrl: 'https://untrusted.invalid', apiKey: 'wrong', model: 'wrong'});
assert.equal(translated.data.translation, '清晨好');
assert.equal(translated.data.translationService, 'ai:custom');
assert.equal((await request('lookup', passage)).data.translation, '清晨好');
assert.equal((await request('lookup', {...passage, translationMode: 'regular'})).data.translation, '早上好');
assert.equal(calls.length, 3);
assert.ok(!JSON.stringify([translated, await request('preferences')]).includes(profile.apiKey));
allow = false;
assert.match((await request('lookup', {...passage, text: 'Without permission'})).message, /授权/);
assert.equal(calls.length, 3);
allow = true;

// The screen line and full-sentence channels have independent budgets and caches.
const part = {from: 0, to: 4, unitText: 'Run!', text: 'Run!', start: 50, dur: 700, budget: 4,
  unitIndex: 0, blockIndex: 0, platformText: '快跑'};
const timed = {purpose: 'subtitle', videoId: 'lesson', trackId: 'manual.en', revision: '1', variant: 'B', lang: 'en',
  items: [{id: 4, from: 0, to: 4, text: 'Run!', parts: [part]}]};
respond = google('Run!', '快跑！');
assert.deepEqual((await request('lookup', timed)).data.translations,
  [{id: 4, full: '快跑！', fullSource: 'google-gtx', lines: ['快跑'], lineSources: ['youtube']}]);
assert.equal(calls.length, 4);
let aiAttempts = 0;
respond = (url, options) => {
  const {messages} = provider(url, options);
  const {items} = JSON.parse(messages.at(-1).content);
  assert.equal(items[0].parts[0].start, 50);
  assert.equal(items[0].parts[0].budget, 4);
  // An invalid screen line is retried once by the desktop validator.
  return ai(JSON.stringify([{id: 4, full: '赶快跑起来！', lines: [++aiAttempts === 1 ? '超出该屏最大字数' : '快跑！']}]));
};
const timedAi = await request('lookup', {...timed, ...aiMode});
assert.equal(timedAi.data.aiRequests, 2);
assert.deepEqual(timedAi.data.translations,
  [{id: 4, full: '赶快跑起来！', fullSource: 'ai', lines: ['快跑！'], lineSources: ['ai']}]);
assert.equal((await request('lookup', {...timed, ...aiMode})).data.aiRequests, 0);
assert.equal((await request('lookup', {...timed, items: [{...timed.items[0], parts: []}]})).status, 'error');
assert.equal(calls.length, 6);

const ask = {...word, question: '这里是哪种意思？', url: 'https://example.org/story', title: 'Travel',
  history: [{role: 'user', content: '上一个问题'}, {role: 'assistant', content: '上一个回答'}]};
respond = (url, options) => {
  const {messages, stream} = provider(url, options);
  assert.equal(stream, true);
  assert.deepEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.match(messages[1].content, /上一个问题/);
  assert.equal(messages[2].content, '上一个回答');
  assert.ok(messages[3].content.includes('[p2] ' + word.text));
  assert.ok(messages[3].content.includes(ask.question));
  return new Response('data: ' + JSON.stringify({choices: [{delta: {content: '在这里指距离 [p2]。'}, finish_reason: 'stop'}]}) + '\n\ndata: [DONE]\n\n');
};
const turn = await request('ask', ask);
assert.equal(turn.data.provider, 'custom');
assert.equal(turn.data.answer, '在这里指距离 [p2]。');
assert.ok(turn.data.conversationId); assert.ok(turn.data.messageId);
const next = await request('ask', {...ask, conversationId: turn.data.conversationId});
assert.equal(next.data.conversationId, turn.data.conversationId);
assert.notEqual(next.data.messageId, turn.data.messageId);
assert.equal((await request('ask', {...ask, history: [{role: 'system', content: 'x'}]})).status, 'error');
assert.equal(calls.length, 8);

// A real Retry-After response stops the next queued request across surface and language.
respond = () => new Response('', {status: 429, headers: {'Retry-After': '60'}});
const blocked = await request('lookup', {...timed, revision: '2', items: [{...timed.items[0], parts: [{...part, platformText: ''}]}]});
assert.equal(blocked.status, 'error');
assert.deepEqual(blocked.data.deferred, [4]);
assert.ok(blocked.data.retryAt > Date.now());
const alsoBlocked = await request('lookup', {...passage, text: 'nouvelle phrase', lang: 'fr', translationMode: 'regular'});
assert.equal(alsoBlocked.data.error, 'restricted');
assert.equal(calls.length, 9);
await storage.local.set({aiLookupFallback: true});
const foreign = {word: 'Morgen', lang: 'de', text: passage.text};
assert.equal((await request('lookup', {...foreign, intent: 'preview'})).data.error, 'restricted');
assert.equal(calls.length, 9);
respond = (url, options) => {
  const {messages} = provider(url, options);
  assert.ok(messages.at(-1).content.includes(passage.text));
  return ai('释义：早晨\n语境：早上问好。');
};
assert.equal((await request('lookup', foreign)).data.result.kind, 'ai-definition');
assert.equal(calls.length, 10);

// An ancestor's page language or a script heuristic is insufficient evidence to skip translation.
storage.session = storageArea();
const nextSession = launch();
for (const [sample, detected, rendered] of [
  [{text: 'Read the whole paragraph.\nSecond line.', lang: 'zh-CN', languageEvidence: 'element'}, 'en', '阅读整段。\n第二行。'],
  [{text: 'La belle journée.', lang: 'en', languageEvidence: 'heuristic'}, 'fr', '美好的一天。'],
]) {
  respond = url => {
    assert.equal(url.searchParams.get('sl'), 'auto');
    assert.equal(url.searchParams.get('q'), sample.text);
    return Response.json([[[rendered]], null, detected]);
  };
  const result = await nextSession('lookup', {...passage, ...sample, translationMode: 'regular'});
  assert.equal(result.data.translation, rendered);
  assert.equal(result.data.detectedLang, detected);
}
respond = (url, options) => {
  assert.match(provider(url, options).messages[0].content, /自动识别/);
  return ai('译文');
};
assert.equal((await nextSession('lookup', {...passage, text: 'An aside', lang: 'zh', languageEvidence: 'element',
  translationMode: 'ai'})).data.translation, '译文');
console.log('PASS Firefox local preferences, dictionary, cached free/AI translation, timed subtitle lines, explicit contextual AI chat, provider isolation and rate limiting.');
