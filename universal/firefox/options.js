const find = id => document.getElementById(id);
let busy = false, paired = null, refreshAfterAction = false;
let refreshTimer;

function confirmation(open) {
  find('pair-rest').inert = open || paired === null;
  find('pair-confirm').inert = !open;
  find('disconnect').setAttribute('aria-expanded',String(open));
  find('pair-state').textContent = open ? '解除后将暂停同步' : paired === null ? '' : paired ? '已配对' : '未配对';
}

function libraryError(text) {
  find('result').textContent = text;
  find('library-signal').toggleAttribute('data-error',true);
  find('sync-brief').textContent = '需要处理';
  find('library-signal').setAttribute('aria-label',text);
  find('library-signal').title = text;
}

function showForm(open) {
  find('connect').setAttribute('aria-expanded', String(open));
  find('pair-entry').inert = !open;
  if (open) find('token').focus();
  else find('token').value = '';
}

async function update(type, value) {
  if (busy) return;
  busy = true;
  const wasPaired = paired;
  const buttons = find('library').querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  try {
    const request = type === 'discard' ? { type, id: value } : type === 'pair' ? { type, token: value } : { type };
    const reply = await browser.runtime.sendMessage(request);
    if (reply.status !== 'ok') {
      libraryError(reply.message);
      return;
    }
    const { pending, failed } = reply.data;
    paired = reply.data.paired;
    const signal = find('library-signal'), brief = find('sync-brief');
    if (signal.hasAttribute('data-error')) find('result').textContent = '';
    signal.removeAttribute('data-error');
    signal.dataset.paired = String(paired);
    signal.title = paired ? '已配对' : '未配对';
    signal.setAttribute('aria-label',signal.title);
    brief.textContent = failed.length ? failed.length + ' 条未保存' : pending ? pending + ' 条待同步' : '';
    find('disconnect').hidden = !paired;
    find('connect').hidden = paired;
    if (wasPaired !== paired) {
      showForm(false);
      confirmation(false);
    }
    find('outbox').hidden = !pending && !failed.length;
    const pendingLabel = pending ? pending + ' 条待同步' : '';
    find('count').hidden = !pending || !!failed.length;
    find('count').textContent = pendingLabel;
    find('issue-pending').textContent = pendingLabel;
    const issues = find('queue-issues');
    issues.hidden = !failed.length;
    if (!failed.length) issues.open = false;
    find('failed-count').textContent = failed.length + ' 条未保存';
    find('failures').replaceChildren(...failed.map(row => {
      const li = document.createElement('li'), detail = document.createElement('div');
      const title = document.createElement('span'), reason = document.createElement('small');
      title.textContent = row.text;
      reason.textContent = row.message;
      detail.append(title, reason);
      const remove = document.createElement('button');
      remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除记录 ' + row.text);
      remove.onclick = () => update('discard', row.id);
      li.append(detail, remove);
      return li;
    }));
    if (type !== 'info') find('result').textContent = type === 'sync' && pending ? '请确认 APK 已开启接收。' : '';
  } catch {
    libraryError('无法连接扩展后台，请重新打开设置。');
  } finally {
    busy = false;
    for (const button of buttons) button.disabled = false;
    if (paired !== wasPaired && (type === 'pair' || type === 'disconnect')) {
      find(paired ? 'disconnect' : 'connect').focus({preventScroll:true});
    }
    if (refreshAfterAction) {
      refreshAfterAction = false;
      void update('info');
    }
  }
}
find('connect').onclick = () => showForm(find('pair-entry').inert);
find('pair-form').onsubmit = e => {
  e.preventDefault();
  void update('pair', find('token').value.trim());
};
find('disconnect').onclick = () => {
  confirmation(true);
  find('cancel-disconnect').focus({preventScroll:true});
};
find('cancel-disconnect').onclick = () => {
  confirmation(false);
  find('disconnect').focus({preventScroll:true});
};
find('confirm-disconnect').onclick = () => update('disconnect');
find('library').addEventListener('toggle', () => {
  if (find('library').open) return;
  find('queue-issues').open = false;
  showForm(false);
  confirmation(false);
});
find('library').addEventListener('keydown', e => {
  if (e.key !== 'Escape' || busy) return;
  if (!find('pair-confirm').inert) find('cancel-disconnect').click();
  else if (!find('pair-entry').inert) {
    showForm(false);
    find('connect').focus({preventScroll:true});
  }
});
find('sync').onclick = () => update('sync');
browser.storage.onChanged.addListener((changes,area) => {
  if (area !== 'local' || !Object.keys(changes).some(k => k === 'receiver-token' || k.startsWith('outbox:'))) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (busy) refreshAfterAction = true;
    else void update('info');
  },80);
});
void update('info');
