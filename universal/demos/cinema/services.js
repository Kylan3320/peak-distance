/* Only the host's storage and permissions differ from the extension settings panel. */
window.createCinemaServices = function ({ app, icon, enterLayer, leaveLayer }) {
  const {
    AI_PRESETS,
    readAiServices,
    defaultAiProfile,
    aiSettingsMarkup,
    mountAiSettings,
    storedSettings,
    localize,
    buildAiRequest,
    parseAiResponse,
  } = PeakCinemaProtocol;
  const dialog = document.createElement('dialog');
  dialog.id = 'cinema-service';
  dialog.setAttribute('aria-label', 'AI 服务');
  dialog.innerHTML = `<div class="sheet-grip"></div><div class="service-bar"><button type="button" class="icon-btn" data-service="close" aria-label="关闭 AI 服务">${icon('close')}</button></div>
    <div class="plugin-ai-settings"></div><button type="button" class="sample-answer" data-service="example" hidden>先看样例回答</button>`;
  app.append(dialog);
  const root = dialog.querySelector('.plugin-ai-settings').attachShadow({ mode: 'open' });
  root.innerHTML = '<link rel="stylesheet" href="../../shared/theme.css">' + aiSettingsMarkup;
  localize(root);
  const controls = mountAiSettings(root.querySelector('#ai-settings'));
  const sampleButton = dialog.querySelector('[data-service=example]');
  function current() {
    const { active, profiles } = readAiServices(storedSettings());
    return { ...(profiles[active] || defaultAiProfile(active)), provider: active };
  }
  function show(onReturn, onExample) {
    sampleButton.hidden = !onExample || !!current().apiKey;
    root.host.dataset.pdTheme = document.documentElement.dataset.pdTheme || '';
    let sampleRequested = false;
    sampleButton.onclick = () => {
      sampleRequested = true;
      leaveLayer('service');
    };
    dialog.showModal();
    const saved = new MutationObserver(() => {
      sampleButton.hidden = !onExample || !!current().apiKey;
    });
    saved.observe(root.querySelector('#ai-view'), { attributes: true, attributeFilter: ['data-saved'] });
    const settings = storedSettings();
    controls.load(settings);
    controls.show(true);
    if (settings.readError) controls.report('设置读取失败，请重新打开设置重试');
    enterLayer('service', () => {
      saved.disconnect();
      dialog.close();
      // Discard the connection form's unsaved draft when leaving the sheet.
      if (root.querySelector('#ai-quick').hidden && !root.querySelector('#ai-card').hidden)
        root.querySelector('#ai-view').click();
      onReturn?.();
      if (sampleRequested) onExample();
    });
  }
  dialog.querySelector('[data-service=close]').onclick = () => leaveLayer('service');
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    leaveLayer('service');
  });
  async function ask(messages, signal) {
    const config = { ...current() };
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
    ask,
    ready: () => !!current().apiKey,
    label: () => AI_PRESETS[current().provider].label,
    model: () => current().model,
  };
};
