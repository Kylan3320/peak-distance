// The preview keeps speech on device and shares the same turn layout as typed chat.
export function voiceSession(onChange, onTurn, recorded = false) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const session = { phase: 'opening', muted: false, local: false, caption: '' };
  let closed = false, recognizer, utterance, timer, sampleCount = 0;
  function releaseMic() {
    if (!recognizer) return;
    recognizer.onresult = recognizer.onend = recognizer.onerror = recognizer.onstart = null;
    recognizer.abort();
    recognizer = null;
  }
  function stopAudio() {
    clearTimeout(timer);
    if (!utterance) return;
    utterance.onend = utterance.onerror = null;
    window.speechSynthesis.cancel();
    utterance = null;
  }
  function listen(recordNow = false) {
    if (closed) return;
    releaseMic();
    stopAudio();
    session.caption = '';
    session.phase = session.muted ? 'muted' : !session.local ? 'sample' :
      recorded && !recordNow ? 'ready' : 'opening';
    onChange();
    if (session.phase !== 'opening') return;
    const mic = recognizer = new Recognition();
    mic.processLocally = true;
    mic.lang = 'zh-CN';
    mic.continuous = true;
    mic.interimResults = true;
    mic.onstart = () => { session.phase = 'listening'; onChange(); };
    mic.onresult = (event) => {
      const result = event.results[event.resultIndex];
      if (result.isFinal && result[0].transcript.trim()) turn(result[0].transcript.trim());
      else { session.caption = result[0].transcript; onChange(); }
    };
    mic.onend = () => { releaseMic(); session.phase = 'ready'; onChange(); };
    mic.onerror = (event) => {
      if (event.error === 'not-allowed') session.issue = '麦克风未获授权';
      session.local = false;
      listen();
    };
    try { mic.start(); } catch { session.local = false; listen(); }
  }
  function turn(question) {
    if (closed || session.muted) return;
    releaseMic();
    stopAudio();
    const answer = onTurn(question);
    session.phase = 'answer';
    session.caption = '';
    onChange();
    const voice = window.speechSynthesis?.getVoices().find(v => v.localService && /^zh/i.test(v.lang));
    if (voice) {
      utterance = new SpeechSynthesisUtterance(answer);
      utterance.voice = voice;
      utterance.onend = utterance.onerror = () => listen();
      window.speechSynthesis.speak(utterance);
    } else timer = setTimeout(listen, 2400);
  }
  return Object.assign(session, {
    async start() {
      try {
        session.local = !!Recognition?.available && 'processLocally' in Recognition.prototype &&
          await Recognition.available({ langs: ['zh-CN'], processLocally: true }) === 'available';
      } catch { session.local = false; }
      listen();
    },
    sample() { turn(sampleCount++ % 2 ? '能用 crater 造个句子吗？' : 'crater 这个词怎么读？'); },
    interrupt: listen,
    record() { listen(true); },
    mute() { session.muted = !session.muted; listen(); },
    close() { closed = true; releaseMic(); stopAudio(); },
  });
}
