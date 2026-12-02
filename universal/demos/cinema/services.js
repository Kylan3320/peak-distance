/* The protocol adapter is built from the same presets/request builders as the extension. */
window.createCinemaServices = function ({ app, icon, esc, enterLayer, leaveLayer }) {
  const {
    AI_PRESETS,
    defaultAiProfile,
    normalizeAiBaseUrl,
    validateAiProfile,
    buildAiRequest,
    parseAiResponse,
  } = PeakCinemaProtocol;
  const storeKey = 'peak-distance:cinema-provider:v1';
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storeKey) || '{}') || {};
  } catch {}
  let active = Object.hasOwn(AI_PRESETS, saved.active) ? saved.active : 'deepseek';
  const configs = new Map();
  for (const id of Object.keys(AI_PRESETS)) {
    const base = defaultAiProfile(id),
      prior = saved.profiles?.[id];
    configs.set(id, {
      ...base,
      ...(prior && { protocol: prior.protocol, baseUrl: prior.baseUrl, model: prior.model }),
      apiKey: '',
      provider: id,
    });
  }
  const dialog = document.createElement('dialog');
  dialog.id = 'cinema-service';
  dialog.setAttribute('aria-label', 'AI 服务');
  app.append(dialog);
  let returnToCaller = null,
    onExample = null,
    formId = active,
    exampleRequested = false;
  const current = () => configs.get(active);
  function profileForm(id) {
    formId = id;
    const profile = configs.get(id);
    const options = Object.entries(AI_PRESETS)
      .map(
        ([key, val]) =>
          `<option value="${key}" ${key === id ? 'selected' : ''}>${esc(val.label)}</option>`,
      )
      .join('');
    dialog.innerHTML = `<div class="sheet-grip"></div><header class="dialog-heading"><h2>AI 服务</h2><button type="button" class="icon-btn" data-service="close" aria-label="关闭 AI 服务">${icon('close')}</button></header>
    <form id="cinema-profile" autocomplete="off"><label>服务商<select id="cinema-provider">${options}</select></label>
    <label>API Key（仅此标签页）<input id="cinema-key" type="password" spellcheck="false" autocapitalize="none" autocomplete="off" placeholder="${profile.apiKey ? '已配置，留空保留' : '输入服务商 API Key'}"></label>
    <details ${id === 'custom' ? 'open' : ''}><summary>接口与模型</summary><label>接口格式<select id="cinema-protocol">${[
      ['openai', 'OpenAI 兼容'],
      ['anthropic', 'Anthropic Messages'],
      ['gemini', 'Gemini'],
    ]
      .map(
        ([v, n]) =>
          '<option value="' +
          v +
          '" ' +
          (profile.protocol === v ? 'selected' : '') +
          '>' +
          n +
          '</option>',
      )
      .join('')}</select></label>
    <label>API 地址<input type="url" id="cinema-base" value="${esc(profile.baseUrl)}" placeholder="https://…" spellcheck="false"></label>
    <label>模型<input id="cinema-model" value="${esc(profile.model)}" spellcheck="false"></label></details>
    <p class="profile-error" role="alert"></p><button class="action-button" type="submit">保存配置</button>
    ${onExample ? '<button class="sample-answer" type="button" data-service="example">先看样例回答</button>' : ''}
    </form>`;
  }
  function show(onReturn, example) {
    returnToCaller = onReturn;
    onExample = example;
    exampleRequested = false;
    profileForm(active);
    dialog.showModal();
    enterLayer('service', () => {
      const after = returnToCaller,
        run = exampleRequested ? onExample : null;
      dialog.close();
      dialog.replaceChildren();
      returnToCaller = null;
      onExample = null;
      after?.();
      run?.();
    });
  }
  function close(example = false) {
    exampleRequested = example;
    leaveLayer('service');
  }
  dialog.addEventListener('change', (e) => {
    if (e.target.id === 'cinema-provider') profileForm(e.target.value);
  });
  let editedDestination = false;
  dialog.addEventListener('input', (e) => {
    if (['cinema-base', 'cinema-protocol'].includes(e.target.id)) {
      editedDestination = true;
      const input = dialog.querySelector('#cinema-key');
      input.value = '';
      input.placeholder = '为此接口输入 API Key';
    }
    if (e.target.id === 'cinema-provider') editedDestination = false;
  });
  dialog.addEventListener('close', () => {
    editedDestination = false;
  });
  dialog.addEventListener('click', (e) => {
    const action = e.target.closest('[data-service]')?.dataset.service;
    if (action === 'close' || action === 'example') close(action === 'example');
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  dialog.addEventListener('submit', (e) => {
    e.preventDefault();
    const old = configs.get(formId),
      get = (id) => dialog.querySelector('#cinema-' + id).value.trim();
    let baseUrl = get('base');
    try {
      baseUrl = normalizeAiBaseUrl(baseUrl);
    } catch {
      dialog.querySelector('.profile-error').textContent = '请填写有效的 HTTPS API 地址。';
      return;
    }
    const protocol = get('protocol');
    const sameDestination = !editedDestination && old.baseUrl === baseUrl && old.protocol === protocol;
    const profile = {
      provider: formId,
      model: get('model'),
      protocol,
      baseUrl,
      apiKey: get('key') || (sameDestination ? old.apiKey : ''),
    };
    const error = validateAiProfile(profile);
    if (error) {
      dialog.querySelector('.profile-error').textContent = error;
      return;
    }
    configs.set(formId, profile);
    active = formId;
    const profiles = Object.fromEntries(
      [...configs].map(([id, p]) => [id, { protocol: p.protocol, baseUrl: p.baseUrl, model: p.model }]),
    );
    try {
      localStorage.setItem(storeKey, JSON.stringify({ active, profiles }));
    } catch {}
    close();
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
  return { show, ask, ready: () => !!current().apiKey, label: () => AI_PRESETS[active].label };
};
