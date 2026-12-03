type ReceiverState = { running: boolean; paired: boolean; copied: boolean; connected: boolean };

export function mountFirefoxSettings(row: HTMLDetailsElement, call: (method: string) => Promise<any>) {
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => row.querySelector<T>(selector)!;
  const button = (action: string) => get<HTMLButtonElement>(`[data-receiver="${action}"]`);
  let state: ReceiverState = {running:false, paired:false, copied:false, connected:false};
  let managing = false, confirming = false;
  const feedback = get('#pair-feedback');
  function render(next = state) {
    if (state.connected !== next.connected) {
      managing = confirming = false;
      feedback.textContent = '';
    }
    state = next;
    const status = get('#receiver-status');
    status.dataset.running = String(state.running && state.connected);
    status.textContent = state.connected ? (state.running ? '正在接收' : '已暂停')
      : state.copied ? '等待 Firefox 连通' : '未配对';
    get('#pair-daily').hidden = !state.connected || managing;
    get('#pair-setup').hidden = state.connected && !managing;
    button('toggle').setAttribute('aria-checked', String(state.running));
    button('back').hidden = !managing;
    get('#pair-guide').textContent = confirming ? '撤销后，原配对码将失效。'
      : managing ? '需要重新设置扩展时，可复制当前配对码。'
      : state.copied ? '在 Firefox 打开 Peak Distance 扩展，粘贴配对码完成连接。'
      : '先复制配对码，再到 Firefox 的 Peak Distance 扩展中粘贴。';
    button('open').hidden = state.connected || !state.copied;
    get('#pair-revoke').hidden = !managing;
    button('cancel').hidden = !confirming;
    button('revoke').textContent = confirming ? '确认撤销配对' : '撤销配对';
  }
  async function refresh() {
    const next: ReceiverState = await call('firefox.status');
    render(next);
    return next;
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
      button(next.copied ? 'open' : 'copy').focus();
    }
  }};
}
