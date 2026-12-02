window.createCinemaModelMenu = function ({ app, service, icon, esc, notify }) {
  const names = { '': '默认', off: '关闭', low: '低', high: '高', max: '最高' };
  const panel = document.createElement('section');
  panel.id = 'cinema-model-menu';
  panel.setAttribute('aria-label', '模型与推理强度');
  panel.hidden = true;
  let trigger, watcher;
  const bolt =
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m14 2-10 12h7l-1 8 10-13h-7z"/></svg>';
  function modelText(p) {
    const label = p.models.find(([id]) => id === p.model)[1];
    return (
      '<span>' +
      esc(label) +
      '</span>' +
      (p.effort ? '<small>· ' + names[p.effort] + '</small>' : '') +
      icon('chevron')
    );
  }
  function buttons() {
    const p = service.summary();
    return `<button type="button" class="compose-model" data-conv="model" aria-label="调整模型与推理强度" aria-expanded="false" aria-controls="cinema-model-menu">${modelText(p)}</button>
      <button type="button" class="compose-fast" data-conv="fast" aria-label="Fast 速度" title="Fast 按更高费率计费" aria-pressed="${p.fast}" ${p.supportsFast ? '' : 'hidden'}>${bolt}</button>`;
  }
  function close(restore = false) {
    if (!trigger) return;
    const previous = trigger;
    trigger = null;
    watcher?.destroy();
    previous.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    panel.remove();
    if (restore && previous.isConnected) previous.focus({ preventScroll: true });
  }
  function populate() {
    const p = service.summary();
    panel.innerHTML = `<div class="model-list" role="group" aria-label="模型">${p.models
      .map(
        ([id, label]) =>
          `<button type="button" data-model-id="${esc(id)}" aria-pressed="${id === p.model}"><span>${esc(label)}</span>${id === p.model ? icon('done') : ''}</button>`,
      )
      .join('')}
      <details class="custom-choice"><summary>自定义模型</summary><div><input aria-label="模型 ID" placeholder="模型 ID" autocomplete="off" spellcheck="false" maxlength="200"><button type="button" data-custom-model aria-label="应用模型">${icon('done')}</button></div></details></div>
      ${
        p.levels.length
          ? `<div class="effort-group" role="group" aria-label="推理强度"><span>推理强度</span><div>${[
              '',
              ...p.levels,
            ]
              .map(
                (id) =>
                  `<button type="button" aria-pressed="${p.effort === id}" data-effort="${id}">${names[id]}</button>`,
              )
              .join('')}</div></div>`
          : ''
      }
      <span class="model-error" role="alert"></span>`;
    const list = panel.querySelector('.model-list');
    const choice = list.querySelector('[aria-pressed=true]');
    list.scrollTop = Math.max(
      0,
      choice.offsetTop - list.offsetTop - (list.clientHeight - choice.offsetHeight) / 2,
    );
  }
  function fit() {
    if (!trigger) return;
    const form = trigger.closest('form'),
      bounds = form.getBoundingClientRect();
    const scale = bounds.width / form.offsetWidth || 1;
    const top = Math.max(
      form.parentElement.getBoundingClientRect().top,
      window.visualViewport?.offsetTop || 0,
    );
    panel.style.maxHeight = Math.max(64, (bounds.top - top) / scale - 8) + 'px';
  }
  function toggle(button, keyboard) {
    if (trigger === button) {
      close();
      return;
    }
    close();
    trigger = button;
    button.closest('form').append(panel);
    button.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    fit();
    populate();
    if (keyboard) panel.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
    if (window.CloseWatcher) {
      watcher = new CloseWatcher();
      watcher.onclose = () => close();
    }
  }
  async function change(change, root) {
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    try {
      await service.updateModel(change);
      const p = service.summary();
      root.querySelector('.compose-model').innerHTML = modelText(p);
      const fast = root.querySelector('.compose-fast');
      fast.hidden = !p.supportsFast;
      fast.setAttribute('aria-pressed', String(p.fast));
      if (trigger && root.contains(trigger)) {
        populate();
        if (focused) {
          const group = Object.hasOwn(change, 'effort') ? '.effort-group' : '.model-list';
          panel.querySelector(group + ' [aria-pressed=true]')?.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      if (trigger) panel.querySelector('.model-error').textContent = error.message;
      else notify('保存模型设置失败，请重试');
    }
  }
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const root = trigger.closest('.cinema-composer');
    if (b.hasAttribute('data-effort')) void change({ effort: b.dataset.effort }, root);
    else void change({ model: b.dataset.modelId ?? panel.querySelector('input').value }, root);
  });
  panel.addEventListener('keydown', (e) => {
    if (e.target.matches('input') && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      panel.querySelector('[data-custom-model]').click();
    }
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (trigger && !panel.contains(e.target) && !trigger.contains(e.target)) close();
    },
    true,
  );
  // A tap on a choice should leave an active text editor and its mobile keyboard in place.
  app.addEventListener('mousedown', (e) => {
    if (
      e.target.closest('.compose-model,.compose-fast,#cinema-model-menu button') &&
      document.activeElement?.matches('.cinema-composer textarea')
    )
      e.preventDefault();
  });
  document.addEventListener('focusin', (e) => {
    if (trigger && !trigger.closest('form')?.contains(e.target)) close();
  });
  document.addEventListener(
    'keydown',
    (e) => {
      if (trigger && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(panel.contains(document.activeElement));
      }
    },
    true,
  );
  window.visualViewport?.addEventListener('resize', fit);
  return { buttons, toggle, close, fast: (root) => change({ toggleFast: true }, root) };
};
