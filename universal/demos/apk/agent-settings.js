import { icon, esc } from '../../android/web/icons';
import { providers, download, picture } from './agent-fixtures';

import { defaults, glyph, presets, updateModel } from './agent-controls';
import { requireAccessReview } from '../../android/web/agent-settings';
import { demoStorageKey as key, permissionStorageKey } from './settings-keys';
export { example } from './settings-keys';
export function readDemo() {
  const raw = localStorage.getItem(key);
  const state = raw
    ? JSON.parse(raw)
    : {
        current: 'OpenAI',
        models: { ...defaults },
        configured: ['OpenAI', 'DeepSeek'],
        threads: [],
        active: '',
        seeded: false,
      };
  if (state.access) {
    if (localStorage.getItem(permissionStorageKey) === null) {
      const { web, library, history: chats } = state.access;
      localStorage.setItem(permissionStorageKey, JSON.stringify({ choices: { web, library, chats }, reviewed: false, pending: false }));
    }
    delete state.access;
    saveDemo(state);
  }
  for (const name of providers)
    if (!state.models[name] || state.models[name] === '默认对话模型') state.models[name] = defaults[name];
  state.efforts ??= { OpenAI: 'low' };
  state.fast ??= {};
  return state;
}
export function saveDemo(state) {
  localStorage.setItem(key, JSON.stringify(state));
}
export function mountAgentSettings(state, context, changed) {
  // Usage records belong to the fixture chat. Learning backups and access use the packaged handlers.
  const panel = document.querySelector('.vault-setting[data-kind="usage"]');
  const status = panel.querySelector('.vault-status');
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
    const button = e.target.closest('button[data-vault]');
    if (!button) return;
    e.stopPropagation();
    if (panel.getAttribute('aria-busy') === 'true') return;
    panel.setAttribute('aria-busy', 'true');
    status.hidden = false;
    try {
      if (button.dataset.vault === 'export') {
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
      if (button.dataset.vault === 'restore') {
        if (state.threads.some((t) => t.messages.length))
          throw Error('恢复需要空的对话记录，现有对话已保留。');
        file.click();
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      panel.removeAttribute('aria-busy');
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
        if (model || defaults[name]) updateModel(restored, name, model && model !== '默认对话模型' ? String(model) : defaults[name]);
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
      if (requireAccessReview()) context.openSettings({ section: 'permissions' });
      status.textContent = '使用数据已恢复。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      file.value = '';
    }
  };
  return () => context.openSettings({ section: 'permissions' });
}
export function connection(container, state, { target, once, needsKey, onSave, onCancel }) {
  let adding = false;
  const row = (name) => {
    const active = state.current === name;
    return `<button type="button" class="service-item" data-edit="${esc(name)}"><span>${esc(presets[name].label)}</span>${active ? '<small>默认</small>' : ''}${glyph('next')}</button>`;
  };
  function list() {
    const connected = providers.filter((name) => state.configured.includes(name));
    connected.sort((a, b) => Number(b === state.current) - Number(a === state.current));
    const choices = providers.filter((name) => !connected.includes(name));
    container.innerHTML = adding
      ? `<div class="service-list"><header><button type="button" data-return aria-label="返回已连接服务">${icon('back')}</button><strong>添加服务</strong></header>${choices.map(row).join('')}</div>`
      : `<div class="service-list">${connected.map(row).join('')}${choices.length ? '<button type="button" class="service-add" data-add>' + glyph('add') + '添加服务</button>' : ''}</div>`;
  }
  function form(name) {
    const custom = name === '自定义服务';
    const connected = state.configured.includes(name);
    container.innerHTML = `<form class="agent-connection" autocomplete="off"><header><button type="button" data-return aria-label="返回服务列表">${icon('back')}</button><strong>${esc(presets[name].label)}</strong></header>
      ${custom ? '<label>服务地址<input type="url" name="endpoint" required value="' + esc(state.endpoint || '') + '" placeholder="https://…"></label>' : ''}
      <label>API Key<input type="password" autocomplete="new-password" placeholder="${needsKey ? '输入新密钥' : connected ? '已配置' : '输入密钥'}" ${connected && !needsKey ? '' : 'required'}></label>
      <label>模型<input name="model" value="${esc(state.models[name])}" autocomplete="off" maxlength="200" required></label>
      <p role="alert" hidden></p><div class="service-form-actions"><button class="agent-save" type="submit">保存</button>${!once && connected && name !== state.current ? '<button type="submit" data-default>设为默认</button>' : ''}</div></form>`;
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
      if (e.submitter?.hasAttribute('data-default')) state.current = name;
      if (custom) state.endpoint = e.currentTarget.elements.endpoint.value.trim();
      adding = false;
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
      else {
        adding = false;
        list();
      }
      return;
    }
    if (b.hasAttribute('data-add')) {
      adding = true;
      list();
    } else if (b.dataset.edit) {
      form(b.dataset.edit);
      const header = container.querySelector('header button');
      header.focus({ preventScroll: true });
    }
  };
  if (target) form(target);
  else list();
}
