import assert from 'node:assert/strict';
import { voiceSession } from '../agent-voice.js';

let mic, playing, cancellations = 0;
class Recognition {
  get processLocally() { return true; }
  set processLocally(value) { assert.equal(value, true); }
  static async available() { return 'available'; }
  start() { mic = this; this.onstart(); }
  abort() { mic = undefined; }
}
globalThis.window = {
  SpeechRecognition: Recognition,
  speechSynthesis: {
    getVoices: () => [{ localService: true, lang: 'zh-CN' }],
    speak: (line) => { playing = line; },
    cancel: () => { cancellations++; playing = undefined; },
  },
};
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
const turns = [];
const result = text => Object.assign([{ transcript: text }], { isFinal: true });
const reply = (question) => { turns.push(question); return '回答 ' + question; };
const live = voiceSession(() => {}, reply);
await live.start();
const firstMic = mic, first = result('第一句'), second = result('第二句');
mic.onresult({ resultIndex: 0, results: [first] });
assert.equal(live.phase, 'answer');
assert.equal(mic, firstMic);
const lateEnd = playing.onend;
mic.onspeechstart();
assert.equal(cancellations, 1);
assert.equal(live.phase, 'listening');
mic.onresult({ resultIndex: 1, results: [first, second] });
mic.onresult({ resultIndex: 1, results: [first, second] });
lateEnd();
assert.deepEqual(turns, ['第一句', '第二句']);
assert.equal(playing.text, '回答 第二句');
assert.equal(live.phase, 'answer');
live.mute();
assert.equal(mic, undefined);
assert.equal(playing.text, '回答 第二句');
live.mute();
assert.ok(mic);
playing.onend();
assert.equal(live.phase, 'listening');
live.close();
assert.equal(mic, undefined);

const recorded = voiceSession(() => {}, reply, true);
await recorded.start();
assert.equal(recorded.phase, 'ready');
recorded.record();
mic.onresult({ resultIndex: 0, results: [result('录音')] });
assert.equal(mic, undefined);
playing.onend();
assert.equal(recorded.phase, 'ready');
recorded.close();
console.log('Live speech interruption, stale playback, microphone mute and recorded turns passed.');
