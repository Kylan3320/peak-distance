import { icon, esc } from '../../android/web/icons';
import { uiIcon } from '@/shared/uiControls';
import { permissions, providers, download, picture } from './agent-fixtures';

import { defaults, glyph, updateModel } from './agent-controls';
const key = 'peak-distance-agent-demo-v1';
export function readDemo() {
  const raw = localStorage.getItem(key);
  const state = raw
    ? JSON.parse(raw)
    : {
        current: 'OpenAI',
        models: { ...defaults },
        configured: ['OpenAI', 'DeepSeek'],
        access: Object.fromEntries(permissions.map(([id, , value]) => [id, value])),
        threads: [],
        active: '',
        seeded: false,
      };
  for (const name of providers)
    if (!state.models[name] || state.models[name] === '默认对话模型') state.models[name] = defaults[name];
  state.efforts ??= { OpenAI: 'low' };
  state.fast ??= {};
  return state;
}
export function saveDemo(state) {
  localStorage.setItem(key, JSON.stringify(state));
}
function section(title, symbol, html) {
  const row = document.createElement('details');
  row.name = 'settings-disclosure';
  row.innerHTML =
    '<summary class="settings-row">' +
    glyph(symbol) +
    '<span>' +
    title +
    '</span>' +
    icon('chevron') +
    '</summary><div class="settings-detail inset-detail">' +
    html +
    '</div>';
  return row;
}
function mountFirefoxPairing(settings) {
  const disclosure = settings.querySelector('.firefox-setting');
  const panel = disclosure.querySelector('.settings-detail');
  const status = disclosure.querySelector('#receiver-status');
  const guide = panel.querySelector('#pair-guide');
  const copy = panel.querySelector('[data-receiver=copy]');
  const open = panel.querySelector('[data-receiver=open]');
  const receive = panel.querySelector('#toggle-receiver');
  const revoke = panel.querySelector('[data-receiver=revoke]');

  disclosure.closest('section').classList.add('agent-pairing');
  panel.classList.add('pair-panel');
  panel.innerHTML = `<div class="pair-daily"><div class="pair-receiving"><label for="toggle-receiver">接收收藏</label></div>
    <button type="button" class="pair-manage-link">管理配对${icon('chevron')}</button></div>
    <button type="button" class="pair-back" aria-label="返回连接设置">${icon('back')}返回</button>
    <p class="pair-instruction">将配对码粘贴到 Firefox 的 Peak Distance 扩展。</p>
    <p class="pair-copied" role="status">已复制，到 Firefox 扩展中粘贴即可。</p>
    <div class="pair-code"></div><div class="pair-danger"><span>${uiIcon('disconnect')}</span>
    <button type="button" class="pair-cancel">取消</button></div>`;
  const manage = panel.querySelector('.pair-manage-link');
  const back = panel.querySelector('.pair-back');
  const cancel = panel.querySelector('.pair-cancel');
  receive.setAttribute('role', 'switch');
  receive.setAttribute('aria-label', '接收收藏');
  panel.querySelector('.pair-receiving').append(receive);
  copy.insertAdjacentHTML('afterbegin', uiIcon('copy'));
  open.innerHTML = '打开 Firefox' + uiIcon('external');
  panel.querySelector('.pair-code').append(copy, open);
  panel.querySelector('.pair-danger span').append(revoke);
  panel.insertBefore(guide, panel.querySelector('.pair-code'));
  guide.textContent = '';

  let paired = false,
    managing = false;
  function reflect() {
    const confirming = revoke.textContent === '确认撤销配对';
    const copied = guide.textContent.startsWith('配对码已复制');
    panel.dataset.view = copied ? 'copied' : managing && paired ? 'manage' : paired ? 'daily' : 'join';
    panel.toggleAttribute('data-confirming', confirming);
    panel.toggleAttribute('data-copied', copied);
    cancel.disabled = revoke.disabled;
    receive.setAttribute('aria-checked', status.dataset.running === 'true' ? 'true' : 'false');
  }
  function receiverChanged() {
    // The host commits running and paired state together when it refreshes this status.
    paired = !receive.disabled;
    if (!paired) managing = false;
    reflect();
  }
  new MutationObserver(receiverChanged).observe(status, {
    childList: true,
    attributes: true,
    attributeFilter: ['data-running'],
  });
  const feedback = new MutationObserver(reflect);
  feedback.observe(guide, { childList: true });
  feedback.observe(revoke, { childList: true, attributes: true, attributeFilter: ['disabled'] });
  receiverChanged();

  function cancelRevoke() {
    if (revoke.textContent !== '确认撤销配对' || revoke.disabled) return;
    revoke.textContent = '撤销配对';
    guide.textContent = '';
    reflect();
  }
  function returnHome() {
    cancelRevoke();
    managing = false;
    guide.textContent = '';
    reflect();
  }
  manage.onclick = () => {
    managing = true;
    guide.textContent = '';
    reflect();
    back.focus({ preventScroll: true });
  };
  back.onclick = () => {
    returnHome();
    manage.focus({ preventScroll: true });
  };
  cancel.onclick = () => {
    cancelRevoke();
    revoke.focus({ preventScroll: true });
  };
  disclosure.addEventListener('toggle', () => {
    if (!disclosure.open) returnHome();
  });
  settings.addEventListener('close', returnHome);
  settings.addEventListener(
    'cancel',
    (event) => {
      if (!disclosure.open || (!managing && panel.dataset.view !== 'copied')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (revoke.textContent === '确认撤销配对') cancel.click();
      else back.click();
    },
    true,
  );
}
export function mountAgentSettings(state, context, changed) {
  mountFirefoxPairing(document.querySelector('#settings'));
  const vault = document.querySelector('.vault-setting');
  vault.hidden = true;
  const group = vault.closest('section');
  group.classList.add('agent-services');
  const service = group.querySelector('[data-film=service]');
  service.querySelector('span').textContent = 'AI 服务';
  service.insertAdjacentHTML('afterbegin', glyph('key'));
  const access = section(
    'AI 访问权限',
    'shield',
    permissions
      .map(
        ([id, label]) =>
          '<label class="agent-permission">' +
          label +
          '<input type="checkbox" role="switch" name="' +
          id +
          '"></label>',
      )
      .join(''),
  );
  vault.before(access);
  for (const input of access.querySelectorAll('input')) {
    input.checked = state.access[input.name];
    input.onchange = () => {
      state.access[input.name] = input.checked;
      saveDemo(state);
    };
  }
  const panel = section(
    '数据与备份',
    'box',
    ['学习数据', '使用数据']
      .map(
        (
          name,
          i,
        ) => `<div class="agent-backup"><div><strong>${name}</strong><p>${i ? '对话、附件与偏好' : '词句、笔记与学习进度'}</p></div><div class="agent-backup-actions">
      <button type="button" data-export="${i}" aria-label="导出${name}" title="导出${name}">${icon('export')}</button><button type="button" data-import="${i}" aria-label="恢复${name}" title="恢复${name}">${icon('restore')}</button></div></div>`,
      )
      .join('') + '<p role="status"></p>',
  );
  vault.before(panel);
  const status = panel.querySelector('[role=status]');
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.json';
  file.hidden = true;
  panel.append(file);
  const portable = () => ({
    provider: state.current,
    models: state.models,
    efforts: state.efforts,
    fast: state.fast,
    language: document.documentElement.lang,
    theme: document.documentElement.dataset.pdTheme || 'simple',
  });
  panel.onclick = async (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    try {
      if (button.dataset.export === '0') status.textContent = await context.library.exportLibrary();
      if (button.dataset.import === '0') status.textContent = await context.library.restoreLibrary();
      if (button.dataset.export === '1') {
        const images = {};
        for (const message of state.threads.flatMap((t) => t.messages)) {
          if (message.kind !== 'image') continue;
          const filename = message.alternate ? 'crater-light.png' : 'crater.png';
          if (!images[filename])
            images[filename] = (await picture(message.alternate)).toDataURL('image/png');
        }
        download(
          '使用数据.json',
          JSON.stringify(
            { format: 'agent-preview-usage-1', preferences: portable(), threads: state.threads, images },
            null,
            2,
          ),
        );
        status.textContent = '已生成使用数据文件。';
      }
      if (button.dataset.import === '1') {
        if (state.threads.some((t) => t.messages.length))
          throw Error('恢复需要空的对话记录，现有对话已保留。');
        file.click();
      }
    } catch (error) {
      status.textContent = error.message;
    }
  };
  file.onchange = async () => {
    try {
      const selected = file.files[0];
      if (!selected) return;
      const data = JSON.parse(await selected.text());
      if (
        data.format !== 'agent-preview-usage-1' ||
        !providers.includes(data.preferences?.provider) ||
        !Array.isArray(data.threads) ||
        !data.threads.every(
          (t) =>
            typeof t?.id === 'string' &&
            Array.isArray(t.messages) &&
            t.messages.every(
              (m) => m && typeof m.text === 'string' && ['user', 'assistant'].includes(m.role),
            ),
        )
      )
        throw Error('请选择有效的使用数据备份。');
      const restored = { models: {}, efforts: {}, fast: {} };
      for (const name of providers) {
        const model = data.preferences.models?.[name];
        if (['off', 'low', 'high', 'max'].includes(data.preferences.efforts?.[name]))
          restored.efforts[name] = data.preferences.efforts[name];
        if (data.preferences.fast?.[name] === true) restored.fast[name] = true;
        updateModel(restored, name, model && model !== '默认对话模型' ? String(model) : defaults[name]);
      }
      Object.assign(state, restored, {
        threads: data.threads,
        active: data.threads.at(-1)?.id || '',
        current: data.preferences.provider,
      });
      if (['simple', 'classic'].includes(data.preferences.theme))
        document.querySelector('[data-appearance="' + data.preferences.theme + '"]')?.click();
      saveDemo(state);
      changed();
      access.open = true;
      const note = document.createElement('p');
      note.setAttribute('role', 'status');
      note.textContent = '使用数据已恢复，请核对这台设备的 AI 访问权限。';
      access.querySelector('[role=status]')?.remove();
      access.querySelector('.settings-detail').prepend(note);
      status.textContent = '使用数据已恢复。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      file.value = '';
    }
  };
  return () => {
    context.openSettings();
    access.open = true;
  };
}
export function connection(container, state, { target, once, onSave, onCancel }) {
  let editing = target,
    selecting = false;
  function list() {
    editing = null;
    container.innerHTML =
      '<div class="agent-connections">' +
      providers
        .map((name) => {
          const active = state.current === name,
            ready = state.configured.includes(name);
          return `<div class="agent-provider"><button type="button" data-select="${name}" aria-pressed="${active}" aria-label="使用 ${name}"><span class="agent-radio">${active ? glyph('check') : ''}</span><span>${name}</span></button>
        <button type="button" data-edit="${name}" aria-label="配置 ${name}">${ready ? glyph('settings') : '配置'}</button></div>`;
        })
        .join('') +
      '</div>';
  }
  function form(name) {
    editing = name;
    const connected = state.configured.includes(name);
    container.innerHTML = `<form class="agent-connection" autocomplete="off"><header><button type="button" data-return aria-label="返回服务列表">${icon('back')}</button><strong>${esc(name)}</strong></header>
      <label>API Key<input type="password" autocomplete="new-password" placeholder="${connected ? '已配置' : '输入密钥'}" ${connected ? '' : 'required'}></label>
      <label>模型<input name="model" value="${esc(state.models[name])}" autocomplete="off" maxlength="200" required></label>
      <p role="alert" hidden></p><button class="agent-save" type="submit">保存</button></form>`;
    container.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      try {
        updateModel(state, name, e.currentTarget.elements.model.value);
      } catch (error) {
        const hint = container.querySelector('[role=alert]');
        hint.hidden = false;
        hint.textContent = error.message;
        return;
      }
      if (!state.configured.includes(name)) state.configured.push(name);
      if (selecting && !once) state.current = name;
      saveDemo(state);
      onSave(name);
      if (!once) list();
    };
  }
  container.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-return')) {
      if (once) onCancel();
      else list();
      return;
    }
    if (b.dataset.edit) {
      selecting = false;
      form(b.dataset.edit);
      return;
    }
    if (b.dataset.select) {
      if (!state.configured.includes(b.dataset.select)) {
        selecting = true;
        form(b.dataset.select);
        return;
      }
      state.current = b.dataset.select;
      saveDemo(state);
      onSave(state.current);
      list();
    }
  };
  if (editing) form(editing);
  else list();
}
