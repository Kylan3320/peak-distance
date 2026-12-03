const find = (id) => document.getElementById(id);
let busy = false;
async function update(type, value) {
  if (busy) return;
  busy = true;
  const buttons = find('library').querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  try {
    const reply = await browser.runtime.sendMessage(type === 'discard' ? { type, id: value } : { type, token: value });
    if (reply.status !== 'ok') {
      find('result').textContent = reply.message;
      return;
    }
    const { paired, pending, failed } = reply.data;
    find('connected').hidden = !paired;
    find('disconnected').hidden = paired;
    find('outbox').hidden = !pending && !failed.length;
    find('count').textContent = [pending && pending + ' 条记录待同步', failed.length && failed.length + ' 条未能保存'].filter(Boolean).join(' · ');
    find('failures').replaceChildren(...failed.map(row => {
      const li = document.createElement('li'), remove = document.createElement('button');
      li.append(row.text + ' · ' + row.message + ' ');
      remove.className = 'secondary';
      remove.textContent = '移除此条';
      remove.onclick = () => update('discard', row.id);
      li.append(remove);
      return li;
    }));
    find('result').textContent = type === 'sync' && pending ? '请确认 APK 已开启接收。' : '';
    if (paired) find('token').value = '';
  } catch {
    find('result').textContent = '无法连接扩展后台，请重新打开设置。';
  } finally {
    busy = false;
    for (const button of buttons) button.disabled = false;
  }
}
function pair() {
  const input = find('token');
  if (!input.reportValidity()) return;
  const value = input.value;
  input.value = '';
  void update('pair', value);
}
find('pair').addEventListener('click', pair);
find('token').addEventListener('keydown', (e) => { if (e.key === 'Enter') pair(); });
find('disconnect').addEventListener('click', () => update('disconnect'));
find('sync').addEventListener('click', () => update('sync'));
void update('info');
