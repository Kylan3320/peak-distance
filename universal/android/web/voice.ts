type Call = (method: string, payload: Record<string, unknown>) => Promise<any>;
export type VoiceProvider = 'openai' | 'gemini' | 'deepseek';
export interface Transcript {
  role: 'user' | 'assistant';
  text: string;
}
interface VoiceEvents {
  status(text: string): void;
  transcript(lines: Transcript[]): void;
  closed(lines: Transcript[], error?: string): void;
  dictation(text: string): void;
}
const enc = (bytes: Uint8Array) => {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 16384)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  return btoa(chunks.join(''));
};
const dec = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

function wave(parts: ArrayBuffer[], size: number) {
  const out = new Uint8Array(44 + size),
    v = new DataView(out.buffer),
    tag = (at: number, s: string) => out.set(new TextEncoder().encode(s), at);
  tag(0, 'RIFF');
  v.setUint32(4, 36 + size, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, size, true);
  let offset = 44;
  for (const p of parts) {
    out.set(new Uint8Array(p), offset);
    offset += p.byteLength;
  }
  return out;
}

/** A foreground voice session. Native code retains all long-lived credentials. */
export function voiceSession(provider: VoiceProvider, context: string, call: Call, events: VoiceEvents) {
  const id = crypto.randomUUID();
  let live = true,
    finishing = false,
    muted = false,
    stream: MediaStream | undefined,
    rtc: RTCPeerConnection | undefined,
    channel: RTCDataChannel | undefined,
    ws: WebSocket | undefined,
    audio: HTMLAudioElement | undefined,
    sound: AudioContext | undefined,
    worklet: AudioWorkletNode | undefined,
    queuedAt = 0,
    bytes = 0;
  let setupTimer: ReturnType<typeof setTimeout> | undefined;
  const parts: ArrayBuffer[] = [],
    playing = new Set<AudioBufferSourceNode>();
  const turns = new Map<string, Transcript>();
  let currentInput = '',
    currentOutput = '',
    pair = 0, interrupted = false;
  const instructions =
    '你是多语言学习助手。按用户所用的语言自然对话，允许用户打断。' +
    (context ? '以下是本次练习材料：\n' + context : '');
  const lines = () => [...turns.values()].filter((x) => x.text.trim()).map((x) => ({ ...x }));
  function text(key: string, role: Transcript['role'], value: string, complete = false) {
    const line = turns.get(key) || { role, text: '' };
    line.text = complete ? value : line.text + value;
    turns.set(key, line);
    events.transcript(lines());
  }
  function interrupt() {
    for (const source of playing) {
      try {
        source.stop();
      } catch {}
    }
    playing.clear();
    queuedAt = 0;
    if (channel?.readyState === 'open') channel.send(JSON.stringify({ type: 'response.cancel' }));
  }
  function releaseMic() {
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    worklet?.disconnect();
    worklet?.port.close();
  }
  function close(error?: string) {
    if (!live) return;
    live = false;
    clearTimeout(setupTimer);
    releaseMic();
    interrupt();
    channel?.close();
    rtc?.close();
    ws?.close();
    if (audio) {
      audio.pause();
      audio.srcObject = null;
    }
    if (sound) void sound.close().catch(() => {});
    void call('voice.cancel', { id }).catch(() => {});
    parts.length = 0;
    events.closed(lines(), error);
  }
  function statusReady() {
    clearTimeout(setupTimer);
    events.status('正在聆听');
  }
  function setMuted(value: boolean) {
    if (!live || finishing || value === muted) return;
    muted = value;
    stream?.getAudioTracks().forEach(track => { track.enabled = !value; });
    if (value && worklet && ws?.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
  }
  function playPcm(data: string, mime: string) {
    if (!sound || !data) return;
    const raw = dec(data),
      length = Math.floor(raw.length / 2);
    if (!length) return;
    const rate = Number(/rate=(\d+)/i.exec(mime)?.[1] || 24000);
    const buffer = sound.createBuffer(1, length, rate),
      samples = buffer.getChannelData(0),
      view = new DataView(raw.buffer);
    for (let i = 0; i < length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    const source = sound.createBufferSource();
    source.buffer = buffer;
    source.connect(sound.destination);
    source.onended = () => {
      playing.delete(source);
      source.disconnect();
    };
    playing.add(source);
    queuedAt = Math.max(sound.currentTime + 0.015, queuedAt);
    source.start(queuedAt);
    queuedAt += buffer.duration;
  }
  async function capture(handler: (part: ArrayBuffer) => void) {
    sound = new AudioContext({ sampleRate: 16000 });
    await sound.resume();
    if (!live) return;
    await sound.audioWorklet.addModule('pcm-capture.js');
    if (!live) return;
    worklet = new AudioWorkletNode(sound, 'peak-pcm-capture');
    worklet.port.onmessage = (e) => {
      if (live && !finishing && !muted) handler(e.data);
    };
    sound.createMediaStreamSource(stream!).connect(worklet);
    const silent = sound.createGain();
    silent.gain.value = 0;
    worklet.connect(silent).connect(sound.destination);
  }
  async function start() {
    try {
      events.status('正在打开麦克风');
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      if (!live) {
        mic.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = mic;
      const track = mic.getAudioTracks()[0];
      if (!track) throw Error('没有可用的麦克风');
      track.enabled = !muted;
      track.onended = () => close('麦克风已断开');
      if (provider === 'deepseek') {
        await capture((part) => {
          if (bytes + part.byteLength > 8 * 1024 * 1024 - 44) {
            close('录音超过服务商上限，请分段录入');
            return;
          }
          parts.push(part);
          bytes += part.byteLength;
        });
        if (live) events.status('正在录音');
        return;
      }
      events.status('正在连接语音服务');
      setupTimer = setTimeout(() => close('语音连接超时，请重试'), 35000);
      if (provider === 'openai') {
        rtc = new RTCPeerConnection();
        audio = document.createElement('audio');
        audio.autoplay = true;
        rtc.ontrack = (e) => {
          if (audio) {
            audio.srcObject = e.streams[0] || new MediaStream([e.track]);
            void audio.play().catch(() => close('无法播放通话音频'));
          }
        };
        rtc.onconnectionstatechange = () => {
          if (rtc?.connectionState === 'failed') close('语音连接中断');
        };
        rtc.addTrack(track, mic);
        channel = rtc.createDataChannel('oai-events');
        channel.onopen = statusReady;
        channel.onclose = () => close();
        channel.onerror = () => close('语音通道中断');
        channel.onmessage = (e) => {
          if (!live) return;
          try {
            const v = JSON.parse(e.data);
            if (v.type === 'input_audio_buffer.speech_started') {
              text(v.item_id, 'user', '');
              events.status('正在聆听');
            }
            if (v.type === 'conversation.item.input_audio_transcription.delta')
              text(v.item_id, 'user', v.delta);
            if (v.type === 'conversation.item.input_audio_transcription.completed')
              text(v.item_id, 'user', v.transcript, true);
            if (v.type === 'response.output_audio_transcript.delta') {
              text(v.item_id, 'assistant', v.delta);
              events.status('正在回答');
            }
            if (v.type === 'response.output_audio_transcript.done')
              text(v.item_id, 'assistant', v.transcript, true);
            if (v.type === 'response.done') events.status('正在聆听');
            if (v.type === 'error' && !String(v.error?.code).includes('cancel'))
              close('语音服务返回错误：' + String(v.error?.code || '请重试'));
          } catch {
            close('无法解析语音服务响应');
          }
        };
        const offer = await rtc.createOffer();
        await rtc.setLocalDescription(offer);
        if (!live) return;
        const result = await call('voice.offer', { id, provider, sdp: offer.sdp, instructions });
        if (live) await rtc.setRemoteDescription({ type: 'answer', sdp: result.sdp });
      } else {
        const { token } = await call('voice.geminiToken', { id, provider });
        if (!live) return;
        ws = new WebSocket(
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=' +
            encodeURIComponent(token),
        );
        ws.binaryType = 'arraybuffer';
        ws.onopen = () =>
          ws?.send(
            JSON.stringify({
              setup: {
                model: 'models/gemini-4-live',
                generationConfig: { responseModalities: ['AUDIO'] },
                systemInstruction: { parts: [{ text: instructions }] },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
              },
            }),
          );
        ws.onclose = (e) => close(e.wasClean ? undefined : '语音连接已断开（' + e.code + '）');
        ws.onerror = () => close('Google 实时语音连接失败');
        ws.onmessage = async (e) => {
          if (!live) return;
          try {
            const v = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data));
            if (v.setupComplete) {
              await capture((part) => {
                if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 256000)
                  ws.send(
                    JSON.stringify({
                      realtimeInput: {
                        audio: { mimeType: 'audio/pcm;rate=16000', data: enc(new Uint8Array(part)) },
                      },
                    }),
                  );
              });
              if (live) statusReady();
              return;
            }
            const c = v.serverContent;
            if (!c) return;
            if (c.interrupted) {
              interrupt();
              if (!interrupted) pair++;
              interrupted = true;
              currentInput = '';
              currentOutput = '';
              events.status('正在聆听');
            }
            if (c.inputTranscription?.text) {
              currentInput += c.inputTranscription.text;
              text('in' + pair, 'user', currentInput, true);
            }
            if (c.outputTranscription?.text) {
              // Reserve the question's position if Google delivers its transcript after the answer.
              if (!turns.has('in' + pair)) turns.set('in' + pair, { role: 'user', text: '' });
              currentOutput += c.outputTranscription.text;
              text('out' + pair, 'assistant', currentOutput, true);
            }
            for (const item of c.modelTurn?.parts || [])
              if (item.inlineData?.data) {
                events.status('正在回答');
                playPcm(item.inlineData.data, item.inlineData.mimeType || '');
              }
            if (c.turnComplete) {
              if (!interrupted) { pair++; currentInput = ''; currentOutput = ''; }
              interrupted = false;
              events.status('正在聆听');
            }
          } catch {
            close('无法读取实时语音');
          }
        };
      }
    } catch (error) {
      if (live) close(error instanceof DOMException && error.name==='NotAllowedError'?'麦克风权限未开启，可在系统设置中允许后重试。':error instanceof Error ? error.message : '语音连接失败');
    }
  }
  async function finishRecording() {
    if (!live || finishing) return;
    finishing = true;
    releaseMic();
    events.status('正在转写');
    try {
      if (!bytes) throw Error('没有录到声音');
      const value = await call('voice.transcribe', { id, provider, audio: enc(wave(parts, bytes)) });
      if (live) {
        events.dictation(String(value));
        close();
      }
    } catch (error) {
      close(error instanceof Error ? error.message : '录音转写失败');
    }
  }
  return { start, close, setMuted, finishRecording };
}
export async function readDeepSeekAnswer(text: string, call: Call, signal: AbortSignal) {
  const id = crypto.randomUUID();
  const cancel = () => {
    void call('voice.cancel', { id }).catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  let audio: HTMLAudioElement | undefined,
    url = '';
  try {
    const result = await call('voice.read', { id, provider: 'deepseek', text });
    if (signal.aborted) return;
    url = URL.createObjectURL(new Blob([dec(result)], { type: 'audio/wav' }));
    audio = new Audio(url);
    await new Promise<void>((resolve, reject) => {
      const end = () => resolve();
      signal.addEventListener('abort', end, { once: true });
      audio!.onended = end;
      audio!.onerror = () => reject(Error('无法播放朗读音频'));
      audio!.play().catch(reject);
    });
  } finally {
    signal.removeEventListener('abort', cancel);
    audio?.pause();
    if (url) URL.revokeObjectURL(url);
  }
}
