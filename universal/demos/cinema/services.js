/* Only the host's storage and permissions differ from the extension settings panel. */
window.createCinemaServices = function ({ app, icon, enterLayer, leaveLayer }) {
  const {
    AI_PRESETS,
    readAiServices,
    defaultAiProfile,
    aiSettingsMarkup,
    mountAiSettings,
    storedSettings,
    panelSettings,
    useModelPanel,
    previewProfile,
    toggleFast,
    supportsAiFast,
    localize,
    buildAiRequest,
    parseAiResponse,
  } = PeakCinemaProtocol;
  const dialog = document.createElement('dialog');
  dialog.id = 'cinema-service';
  dialog.setAttribute('aria-label', 'AI 服务');
  dialog.innerHTML = `<div class="sheet-grip"></div><header class="service-bar"><h2></h2><button type="button" class="icon-btn" data-service="close"></button></header><div class="plugin-ai-settings"></div>`;
  app.append(dialog);
  const root = dialog.querySelector('.plugin-ai-settings').attachShadow({ mode: 'open' });
  root.innerHTML =
    '<link rel="stylesheet" href="../../shared/theme.css"><style>#ai-settings > summary,#ai-view {display:none!important} #ai-settings {margin:0} .ai-card {border:0; background:transparent; padding:4px 2px 10px}</style>' +
    aiSettingsMarkup;
  localize(root);
  const controls = mountAiSettings(root.querySelector('#ai-settings'));
  const header = dialog.querySelector('h2'),
    exit = dialog.querySelector('[data-service=close]');
  const pluginBack = root.querySelector('#ai-view'),
    picker = root.querySelector('#ai-model-picker');
  const fields = root.querySelector('#ai-fields');
  let quick = false;
  function current() {
    const { active, profiles } = readAiServices(storedSettings());
    return { ...(profiles[active] || defaultAiProfile(active)), provider: active };
  }
  function summary() {
    const live = current(),
      profile = live.apiKey ? live : previewProfile();
    return {
      model: profile.model,
      effort: profile.reasoningEffort,
      fast: profile.serviceTier === 'fast',
      supportsFast: supportsAiFast(profile),
    };
  }
  function drawHeader() {
    const back = quick && !picker.hidden;
    header.textContent = quick ? (back ? '选择模型' : '模型与推理') : 'AI 服务';
    dialog.setAttribute('aria-label', header.textContent);
    exit.innerHTML = icon(back ? 'back' : 'close');
    exit.setAttribute('aria-label', back ? '返回模型设置' : '关闭' + header.textContent);
  }
  function show(onReturn, mode = 'connection') {
    quick = mode === 'model';
    useModelPanel(quick);
    root.host.dataset.pdTheme = document.documentElement.dataset.pdTheme || '';
    dialog.showModal();
    const settings = panelSettings();
    controls.load(settings);
    controls.show(true);
    if (!quick && fields.hidden) pluginBack.click();
    if (settings.readError) controls.report('设置读取失败，请重新打开设置重试');
    drawHeader();
    const observer = new MutationObserver(() => {
      if (!quick && fields.hidden && current().apiKey) leaveLayer('service');
      else drawHeader();
    });
    for (const panel of [picker, fields])
      observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    enterLayer('service', () => {
      observer.disconnect();
      dialog.close();
      if (!picker.hidden || !fields.hidden) pluginBack.click();
      useModelPanel(false);
      onReturn?.();
    });
  }
  function back() {
    if (quick && !picker.hidden) pluginBack.click();
    else leaveLayer('service');
  }
  exit.onclick = back;
  dialog.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !root.querySelector('select:open')) {
        e.preventDefault();
        e.stopPropagation();
        back();
      }
    },
    true,
  );
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    back();
  });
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
    ask,
    ready: () => !!current().apiKey,
    label: () => AI_PRESETS[current().provider].label,
    summary,
    toggleFast,
  };
};
