import { icon, esc } from '../../android/web/icons';
import { permissions, providers, download, picture } from './agent-fixtures';

export const defaults = { OpenAI: '默认对话模型', DeepSeek: '默认对话模型', Google: '默认对话模型' };
const key = 'peak-distance-agent-demo-v1';
export function readDemo() {
  const raw = localStorage.getItem(key);
  return raw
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
}
export function saveDemo(state) {
  localStorage.setItem(key, JSON.stringify(state));
}
function section(title, html) {
  const row = document.createElement('details');
  row.name = 'settings-disclosure';
  row.innerHTML =
    '<summary class="settings-row"><span>' +
    title +
    '</span>' +
    icon('chevron') +
    '</summary><div class="settings-detail inset-detail">' +
    html +
    '</div>';
  return row;
}
export function mountAgentSettings(state, context, changed) {
  const vault = document.querySelector('.vault-setting');
  vault.hidden = true;
  const access = section(
    'AI 访问权限',
    permissions
      .map(
        ([id, label]) =>
          '<label class="agent-permission">' + label + '<input type="checkbox" name="' + id + '"></label>',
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
    '数据导出与恢复',
    ['学习数据', '使用数据']
      .map(
        (name, i) =>
          '<div class="agent-backup"><strong>' +
          name +
          '</strong><p>' +
          (i ? '对话、附件、生成内容和普通偏好' : '收藏的词句、笔记、状态和出处') +
          '</p><div class="vault-actions"><button data-export="' +
          i +
          '">导出' +
          name +
          '</button><button data-import="' +
          i +
          '">恢复' +
          name +
          '</button></div></div>',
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
        throw Error('请选择此演示导出的使用数据。');
      const models = {};
      for (const name of providers)
        models[name] = String(data.preferences.models?.[name] || defaults[name]);
      state.threads = data.threads;
      state.active = state.threads.at(-1)?.id || '';
      state.current = data.preferences.provider;
      state.models = models;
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
export function connection(container, state, selected, onSave) {
  container.innerHTML =
    '<h3>' +
    esc(selected) +
    '</h3><p>使用演示连接，无需输入 API Key。</p><label class="agent-permission">模型 <input aria-label="模型" value="' +
    esc(state.models[selected]) +
    '"></label><button type="button" class="agent-link">保存演示配置</button>';
  container.querySelector('button').onclick = () => {
    const model = container.querySelector('input').value.trim();
    if (!model) return;
    state.models[selected] = model;
    if (!state.configured.includes(selected)) state.configured.push(selected);
    saveDemo(state);
    onSave();
  };
}
