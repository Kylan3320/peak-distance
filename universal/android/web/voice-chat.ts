import './voice.css';
import type { ChatMessageRecord } from '@/shared/chat';
import type { VaultChatRecord } from '@/shared/vault';
import { voiceSession, type Transcript, type VoiceProvider } from './voice';

export type VoiceMode = 'live' | 'dictation';
type Transport = Parameters<typeof voiceSession>[2];

// A question and the answer from the same spoken turn share an ID, just like a typed exchange.
export function spokenMessages(lines: Transcript[], provider: VoiceProvider): ChatMessageRecord[] {
  if (!lines.some(line => line.role === 'user' && line.text.trim())) return [];
  const grouped: Transcript[] = [];
  for (const line of lines) {
    const text = line.text.trim(), previous = grouped.at(-1);
    if (!text) continue;
    if (previous?.role === line.role) previous.text += '\n' + text;
    else grouped.push({role:line.role,text});
  }
  let turn = '';
  return grouped.map(line => {
    if (!turn || line.role === 'user') turn = crypto.randomUUID();
    return { id: crypto.randomUUID(), turnId: turn, at: Date.now(), role: line.role, text: line.text.trim(),
      agent: { provider, mode: 'live', voice: true }, ...(line.role === 'assistant' && { state: 'done' as const }) };
  });
}

export function withSpokenMessages(record: VaultChatRecord, messages: ChatMessageRecord[]) {
  const time = messages.at(-1)!.at;
  const label = messages.find(m => m.role === 'user')?.text || messages[0]!.text;
  return { ...record, id: record.id || crypto.randomUUID(),
    title: record.id ? record.title : Array.from(label).slice(0, 40).join(''),
    messages: [...record.messages, ...messages], updatedAt: Math.max(time, record.updatedAt) };
}

const mic = '<path d="M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6"/>';
const svg = (paths: string) => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';

export function createVoicePanel(provider: VoiceProvider, mode: VoiceMode, prompt: string, call: Transport,
  finished: (lines: Transcript[], dictated: string, error?: string) => void) {
  let status = '正在打开麦克风', muted = false, dictated = '';
  let host: HTMLElement | undefined, lines: Transcript[] = [];
  const session = voiceSession(provider, prompt, call, {
    status(value) { status = value; updateControls(); },
    transcript(value) { lines = value; updateLines(); },
    dictation(value) { dictated = value.trim(); },
    closed(items, error) { host = undefined; finished(items, dictated, error); },
  });

  function updateControls() {
    if (!host) return;
    const statusLine = host.querySelector<HTMLElement>('.pd-voice-status span');
    const micButton = host.querySelector<HTMLButtonElement>('[data-voice-control=mute]');
    const end = host.querySelector<HTMLButtonElement>('[data-voice-control=end]');
    if (!statusLine || !micButton || !end) return;
    statusLine.textContent = muted && status !== '正在转写' ? '麦克风已静音' : status;
    statusLine.parentElement!.dataset.speaking = String(!muted && (status === '正在聆听' || status === '正在回答'));
    const micLabel = muted ? '打开麦克风' : '静音';
    micButton.setAttribute('aria-label', micLabel);
    micButton.title = micLabel;
    micButton.setAttribute('aria-pressed', String(muted));
    micButton.disabled = status === '正在转写';
    micButton.innerHTML = svg(mic + (muted ? '<path d="m3 3 18 18"/>' : ''));
    const finish = mode === 'dictation' && status === '正在录音';
    const endLabel = finish ? '完成录音并转写' : mode === 'dictation' ? '取消录音转写' : '结束语音';
    end.setAttribute('aria-label', endLabel);
    end.title = endLabel;
    end.innerHTML = svg(finish ? '<path d="m4 12 5 5 11-11"/>' : '<path d="m6 6 12 12M6 18 18 6"/>');
  }
  function updateLines() {
    if (!host) return;
    const log = host.querySelector<HTMLElement>('.pdc-log');
    const output = host.querySelector<HTMLElement>('.pd-voice-lines');
    if (!log || !output) return;
    const pinned = log.scrollHeight - log.clientHeight - log.scrollTop < 48;
    if (lines.length) { log.classList.remove('pdc-empty'); log.querySelector('.pd-voice-orb')?.remove(); }
    for (const [i, line] of lines.entries()) {
      let row = output.children[i];
      if (!row) {
        row = document.createElement('article');
        row.append(document.createElement('p'));
        output.append(row);
      }
      row.className = line.role === 'user' ? 'pdc-user' : 'pdc-answer';
      const p = row.firstChild!;
      if (p.textContent !== line.text) p.textContent = line.text;
    }
    while (output.children.length > lines.length) output.lastChild!.remove();
    if (pinned) log.scrollTop = log.scrollHeight;
  }
  function paint(root: HTMLElement) {
    host = root;
    const form = root.querySelector<HTMLFormElement>('form.pdc-composer')!;
    const log = root.querySelector<HTMLElement>('.pdc-log')!;
    if (log.classList.contains('pdc-empty')) {
      log.replaceChildren();
      const orb = document.createElement('div'); orb.className = 'pd-voice-orb'; orb.setAttribute('aria-hidden','true');
      log.append(orb);
    }
    const output = document.createElement('div'); output.className = 'pd-voice-lines'; log.append(output);
    form.className = 'pdc-composer pd-voice-dock';
    form.innerHTML = '<div role="status" class="pd-voice-status"><i aria-hidden="true"><b></b><b></b><b></b><b></b><b></b></i><span></span></div>' +
      '<div class="pd-voice-buttons"><button type="button" data-voice-control="mute"></button><button type="button" data-voice-control="end"></button></div>';
    form.querySelector<HTMLButtonElement>('[data-voice-control=mute]')!.onclick = () => {
      muted = !muted; session.setMuted(muted); updateControls();
    };
    form.querySelector<HTMLButtonElement>('[data-voice-control=end]')!.onclick = () => {
      if (mode === 'dictation' && status === '正在录音') void session.finishRecording();
      else session.close();
    };
    updateControls(); updateLines();
  }
  return { start: session.start, close: session.close, paint };
}
