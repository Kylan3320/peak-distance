/* Only the host's storage and permissions differ from the extension settings panel. */
window.createCinemaServices = function ({ app, icon, enterLayer, leaveLayer }) {
  const {
    AI_PRESETS,
    readAiServices,
    defaultAiProfile,
    aiSettingsMarkup,
    mountAiSettings,
    storedSettings,
    modelControls,
    updateModel,
    localize,
    buildAiRequest,
    parseAiResponse,
  } = PeakCinemaProtocol;
  const dialog = document.createElement('dialog');
  dialog.id = 'cinema-service';
  dialog.setAttribute('aria-label', 'AI 服务');
  dialog.innerHTML = `<div class="sheet-grip"></div><header class="service-bar"><h2></h2><button type="button" class="icon-btn" data-service="close"></button></header><div class="plugin-ai-settings"></div>`;
  app.append(dialog);
  const editor = dialog.querySelector('.plugin-ai-settings');
  const root = editor.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<link rel="stylesheet" href="../../shared/theme.css"><link rel="stylesheet" href="cinema/connection.css">' +
    aiSettingsMarkup;
  localize(root);
  const byId = (id) => root.getElementById(id);
  const fields = byId('ai-fields'),
    key = byId('key'),
    pluginBack = byId('ai-view');
  fields.append(byId('save'));
  key.autocapitalize = 'none';
  const controls = mountAiSettings(byId('ai-settings'));
  dialog.querySelector('h2').textContent = 'AI 服务';
  const exit = dialog.querySelector('[data-service=close]');
  exit.innerHTML = icon('close');
  exit.setAttribute('aria-label', '关闭 AI 服务');
  function current() {
    const { active, profiles } = readAiServices(storedSettings());
    return { ...(profiles[active] || defaultAiProfile(active)), provider: active };
  }
  function updateKeyHint() {
    const profile = readAiServices(storedSettings()).profiles[byId('ai-provider').value];
    const same =
      profile?.apiKey &&
      profile.protocol === byId('ai-protocol').value &&
      profile.baseUrl === byId('ai-url').value.trim().replace(/\/+$/, '');
    key.placeholder = same ? '已保存，输入新密钥可替换' : '粘贴 API Key';
  }
  root.addEventListener('change', updateKeyHint);
  byId('ai-url').addEventListener('input', updateKeyHint);
  const trigger = app.querySelector('#settings [data-film="service"]');
  const inline = app.querySelector('#settings-connection');
  function refresh() {
    editor.dataset.pdTheme = document.documentElement.dataset.pdTheme || '';
    const active = current();
    trigger.querySelector('.service-state').textContent = active.apiKey
      ? AI_PRESETS[active.provider].label
      : '未配置';
  }
  let observer, exitEditor;
  function beginEdit(container, onSave, onExit) {
    container.append(editor);
    refresh();
    const settings = storedSettings();
    controls.load(settings);
    controls.show(true);
    if (fields.hidden) pluginBack.click();
    if (settings.readError) controls.report('设置读取失败，请重新打开设置重试');
    updateKeyHint();
    exitEditor = onExit;
    observer = new MutationObserver(() => {
      if (fields.hidden && current().apiKey) onSave();
      else updateKeyHint();
    });
    observer.observe(fields, { attributes: true, attributeFilter: ['hidden'] });
    observer.observe(byId('clear'), { attributes: true, attributeFilter: ['hidden'] });
  }
  function endEdit() {
    observer?.disconnect();
    exitEditor = null;
    if (!fields.hidden) pluginBack.click();
    key.value = '';
    dialog.append(editor);
  }
  function collapseInline() {
    trigger.setAttribute('aria-expanded', 'false');
    inline.hidden = true;
    refresh();
  }
  function finishInline() {
    if (editor.parentElement === inline) endEdit();
    collapseInline();
  }
  function toggleInline(onExit) {
    if (!inline.hidden) {
      collapseInline();
      return;
    }
    inline.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    if (editor.parentElement !== inline)
      beginEdit(
        inline,
        () => {
          finishInline();
          trigger.focus({ preventScroll: true });
        },
        onExit,
      );
    trigger.focus({ preventScroll: true });
  }
  function close() {
    leaveLayer('service');
  }
  function show(onReturn) {
    dialog.showModal();
    beginEdit(dialog, close, close);
    enterLayer('service', () => {
      endEdit();
      dialog.close();
      onReturn?.();
    });
  }
  exit.onclick = close;
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  editor.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !root.querySelector('select:open')) {
        e.preventDefault();
        e.stopPropagation();
        exitEditor?.();
      }
    },
    true,
  );
  async function ask(messages, signal) {
    const config = { ...current() };
    if (!config.apiKey) throw new Error('请先配置 API Key');
    const request = buildAiRequest(config, messages, false, 1024);
    let response;
    try {
      response = await fetch(request.url, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error('无法连接服务。请检查网络、API 地址或服务商的浏览器访问设置。');
    }
    if (!response.ok) {
      if ([401, 403].includes(response.status))
        throw new Error('服务商未授权此请求，请检查 API Key 或模型权限。');
      if (response.status === 429) throw new Error('服务商额度或频率受限，请稍后重试。');
      throw new Error('服务商请求失败（' + response.status + '），请检查模型或重试。');
    }
    const reply = parseAiResponse(config.protocol, await response.json()).content;
    if (!reply) throw new Error('服务商未返回可显示的回答。');
    return reply;
  }
  return {
    show,
    toggleInline,
    finishInline,
    refresh,
    ask,
    ready: () => !!current().apiKey,
    label: () => AI_PRESETS[current().provider].label,
    summary: modelControls,
    updateModel,
  };
};
