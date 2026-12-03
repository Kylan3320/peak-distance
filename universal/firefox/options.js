const find = id => document.getElementById(id);
let busy = false, paired = null, refreshAfterAction = false;
let refreshTimer;

function confirmation(open) {
  find('pair-rest').inert = open || paired === null;
  find('pair-confirm').inert = !open;
  find('disconnect').setAttribute('aria-expanded',String(open));
  find('pair-state').textContent = open ? '解除后将暂停同步' : paired === null ? '' : paired ? '已配对' : '未配对';
  find('pair-state').classList.toggle('connected',paired === true && !open);
}

function showForm(open) {
  find('connect').setAttribute('aria-expanded', String(open));
  find('pair-form').hidden = !open;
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
      find('result').textContent = reply.message;
      return;
    }
    const { pending, failed } = reply.data;
    paired = reply.data.paired;
    find('disconnect').hidden = !paired;
    find('connect').hidden = paired;
    if (wasPaired !== paired) {
      showForm(false);
      confirmation(false);
    }
    find('outbox').hidden = !pending && !failed.length;
    find('count').textContent = [pending && pending + ' 条记录待同步', failed.length && failed.length + ' 条未能保存'].filter(Boolean).join(' · ');
    find('failures').replaceChildren(...failed.map(row => {
      const li = document.createElement('li'), remove = document.createElement('button');
      li.append(row.text + ' · ' + row.message + ' ');
      remove.textContent = '移除此条';
      remove.onclick = () => update('discard', row.id);
      li.append(remove);
      return li;
    }));
    if (type !== 'info') find('result').textContent = type === 'sync' && pending ? '请确认 APK 已开启接收。' : '';
  } catch {
    find('result').textContent = '无法连接扩展后台，请重新打开设置。';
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
find('connect').onclick = () => showForm(find('pair-form').hidden);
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
find('library').addEventListener('keydown', e => {
  if (e.key !== 'Escape' || busy) return;
  if (!find('pair-confirm').inert) find('cancel-disconnect').click();
  else if (!find('pair-form').hidden) {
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
