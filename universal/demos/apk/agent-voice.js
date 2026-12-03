// Use on-device speech in the prototype. Recorded services accept one utterance at a time.
export function voiceSession(onChange, onTurn, recorded = false) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const session = { phase: 'opening', muted: false, local: false, caption: '' };
  let closed = false, recognizer, utterance, playbackTimer, restartTimer, retried = false, sampleCount = 0;

  function releaseMic() {
    clearTimeout(restartTimer);
    if (!recognizer) return;
    const mic = recognizer;
    recognizer = undefined;
    mic.onresult = mic.onend = mic.onerror = mic.onstart = mic.onspeechstart = null;
    mic.abort();
  }
  function stopAudio() {
    clearTimeout(playbackTimer);
    if (!utterance) return;
    utterance.onend = utterance.onerror = null;
    utterance = undefined;
    window.speechSynthesis.cancel();
  }
  function idle() {
    if (closed) return;
    session.caption = '';
    session.phase = session.muted ? 'muted' : !session.local ? 'sample' : recognizer ? 'listening' : 'ready';
    onChange();
  }
  function bargeIn() {
    if (closed || session.muted || recorded || session.phase !== 'answer') return;
    stopAudio();
    idle();
  }
  function listen() {
    if (closed || session.muted || !session.local || recognizer) return;
    const mic = recognizer = new Recognition();
    mic.processLocally = true;
    mic.lang = 'zh-CN';
    mic.continuous = !recorded;
    mic.interimResults = true;
    let consumed = 0;
    const started = performance.now();
    mic.onstart = () => { if (session.phase !== 'answer') idle(); };
    mic.onspeechstart = bargeIn;
    mic.onresult = (event) => {
      if (mic !== recognizer || session.muted || closed) return;
      const final = [], partial = [];
      for (let i = Math.max(consumed, event.resultIndex); i < event.results.length; i++) {
        const result = event.results[i], text = result[0].transcript.trim();
        if (result.isFinal) consumed = i + 1;
        if (text) (result.isFinal ? final : partial).push(text);
      }
      if (final.length) {
        retried = false;
        bargeIn();
        turn(final.join(' '));
      } else if (partial.length) {
        bargeIn();
        session.caption = partial.join(' ');
        onChange();
      }
    };
    mic.onend = () => {
      if (mic !== recognizer) return;
      recognizer = undefined;
      const shortSession = performance.now() - started < 1000;
      if (!recorded && !(shortSession && retried)) {
        retried = shortSession;
        restartTimer = setTimeout(listen, 100);
      }
      if (session.phase !== 'answer') idle();
    };
    function unavailable(reason) {
      releaseMic();
      session.local = false;
      if (reason === 'not-allowed') session.issue = '麦克风未获授权';
      if (session.phase !== 'answer') idle();
    }
    mic.onerror = (event) => { if (event.error !== 'no-speech') unavailable(event.error); };
    try { mic.start(); } catch { unavailable(); }
  }
  function turn(question) {
    if (closed || session.muted) return;
    if (recorded) releaseMic();
    stopAudio();
    session.phase = 'answer';
    session.caption = '';
    const answer = onTurn(question);
    onChange();
    const voice = window.speechSynthesis?.getVoices().find(v => v.localService && /^zh/i.test(v.lang));
    if (!voice) {
      playbackTimer = setTimeout(idle, 2400);
      return;
    }
    const line = utterance = new SpeechSynthesisUtterance(answer);
    line.voice = voice;
    line.onend = line.onerror = () => {
      if (utterance !== line) return;
      utterance = undefined;
      idle();
    };
    window.speechSynthesis.speak(line);
  }
  return Object.assign(session, {
    async start() {
      try {
        session.local = !!Recognition?.available && 'processLocally' in Recognition.prototype &&
          await Recognition.available({ langs: ['zh-CN'], processLocally: true }) === 'available';
      } catch { session.local = false; }
      if (closed) return;
      if (session.local && !recorded && !session.muted) listen();
      else idle();
    },
    sample() { turn(sampleCount++ % 2 ? '能用 crater 造个句子吗？' : 'crater 这个词怎么读？'); },
    record() { retried = false; listen(); },
    mute() {
      session.muted = !session.muted;
      if (session.muted) releaseMic();
      else if (!recorded) listen();
      if (session.phase === 'answer') onChange();
      else idle();
    },
    close() { closed = true; releaseMic(); stopAudio(); },
  });
}
