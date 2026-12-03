type ReceiverState = { running: boolean; paired: boolean; copied: boolean; connected: boolean };
const statusLabels = {receiving:'正在接收', pause:'已暂停', waiting:'等待 Firefox 连通', unpaired:'未配对', error:'无法获取接收状态'};

export function mountFirefoxSettings(row: HTMLDetailsElement, call: (method: string) => Promise<any>) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => row.querySelector<T>(selector)!;
  const button = (action: string) => get<HTMLButtonElement>(`[data-receiver="${action}"]`);
  let state: ReceiverState = {running:false, paired:false, copied:false, connected:false};
  let managing = false, confirming = false, statusFailed = false;
  const feedback = get('#pair-feedback');
  function signalStatus(signal: keyof typeof statusLabels) {
    const status = get('#receiver-status');
    if (status.dataset.signal === signal) return;
    status.dataset.signal = signal;
    status.title = statusLabels[signal];
    status.querySelector('span')!.textContent = statusLabels[signal];
  }
  function render(observed?: ReceiverState) {
    if (observed) statusFailed = false;
    const next = observed ?? state;
    if (state.connected !== next.connected || (state.paired && !next.paired)) {
      if (next.connected) managing = false;
      confirming = false;
      feedback.textContent = '';
    }
    state = {...next};
    signalStatus(statusFailed ? 'error' : state.connected ? (state.running ? 'receiving' : 'pause') : state.copied ? 'waiting' : 'unpaired');
    get('#pair-daily').hidden = managing;
    get('#pair-setup').hidden = !managing;
    const hint = get('#pair-hint');
    hint.hidden = state.connected;
    hint.textContent = state.connected ? '' : state.copied ? '配对码已复制，等待 Firefox 连接' : '首次使用，先连接 Firefox 扩展';
    button('toggle').setAttribute('aria-checked', String(state.running));
    button('back').hidden = !managing;
    get('#pair-guide').textContent = confirming ? '撤销后，原配对码将失效。'
      : state.connected ? ''
      : state.copied ? '在 Firefox 打开 Peak Distance 扩展，粘贴配对码完成连接。'
      : '先复制配对码，再到 Firefox 的 Peak Distance 扩展中粘贴。';
    button('open').hidden = state.connected || !state.copied || confirming;
    button('copy').hidden = confirming;
    button('revoke').hidden = !managing || !state.paired;
    get('.pair-actions').toggleAttribute('data-copied', state.copied && !state.connected && !confirming);
    button('cancel').hidden = !confirming;
    button('revoke').setAttribute('aria-label', confirming ? '确认撤销配对' : '撤销配对');
    button('revoke').title = confirming ? '确认撤销配对' : '撤销配对';
    get('.pair-actions').toggleAttribute('data-confirming', confirming);
  }
  async function refresh() {
    try {
      const next: ReceiverState = await call('firefox.status');
      render(next);
      return next;
    } catch (error) {
      statusFailed = true;
      signalStatus('error');
      throw error;
    }
  }
  function back() {
    if (!row.open || !managing) return false;
    if (confirming) {
      confirming = false;
      render();
      button('revoke').focus();
    } else {
      managing = false;
      feedback.textContent = '';
      render();
      button('manage').focus();
    }
    return true;
  }
  row.addEventListener('toggle', () => {
    if (!row.open) {
      managing = confirming = false;
      feedback.textContent = '';
      render();
    }
  });
  row.addEventListener('click', async e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-receiver]');
    if (!b || row.getAttribute('aria-busy') === 'true') return;
    const action = b.dataset.receiver;
    feedback.textContent = '';
    switch (action) {
      case 'manage': managing = true; render(); button('back').focus(); return;
      case 'back': confirming = false; back(); return;
      case 'cancel': back(); return;
      case 'revoke':
        if (!confirming) { confirming = true; render(); button('cancel').focus(); return; }
    }
    row.setAttribute('aria-busy','true');
    b.disabled = true;
    try {
      if (action === 'copy') {
        if (!state.connected) await call('firefox.pairing');
        await call('firefox.copy');
        feedback.textContent = '配对码已复制';
      } else if (action === 'toggle') await call(state.running ? 'firefox.stop' : 'firefox.pairing');
      else if (action === 'open') await call('firefox.start');
      else if (action === 'revoke') await call('firefox.revoke');
      await refresh();
      if (action === 'revoke') button('copy').focus();
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : String(error);
    } finally { row.removeAttribute('aria-busy'); b.disabled = false; }
  });
  return {refresh, render, back, async start(openSettings: () => void) {
    const next = await refresh();
    if (next.connected) await call('firefox.start');
    else {
      openSettings();
      row.open = true;
      managing = true;
      render();
      button(next.copied ? 'open' : 'copy').focus();
    }
  }};
}
