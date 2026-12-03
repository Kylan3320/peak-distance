const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const easing = 'cubic-bezier(.2,.75,.25,1)';

function move(subject: Element | null, frames: Keyframe[], duration = 190) {
  return subject && !reducedMotion.matches ? subject.animate(frames, { duration, easing }) : null;
}

/** Capture positions before the composer is redrawn. Both the full chat and the
 * quoted-question surface use this same render path. */
export function captureModelMenu(root: HTMLElement) {
  const oldMenu = root.querySelector<HTMLElement>('.pdc-model-menu:not(.menuEcho)');
  const selectedModel = '[data-model][aria-pressed=true]';
  const selectedEffort = '[data-effort][aria-pressed=true]';
  const oldModelY = oldMenu?.querySelector<HTMLElement>(selectedModel)?.offsetTop;
  const oldEffortX = oldMenu?.querySelector<HTMLElement>(selectedEffort)?.offsetLeft;
  const scroll = oldMenu?.querySelector('.pdc-model-list')?.scrollTop ?? 0;
  const custom = oldMenu?.querySelector('details');
  const draft = custom?.open ? custom.querySelector('input')?.value : undefined;
  const fast = '[data-action=fast]';
  const oldFast = root.querySelector(fast)?.getAttribute('aria-pressed');
  const focused = document.activeElement as HTMLElement | null;
  const restore = oldMenu?.contains(focused) ? (
    focused?.matches('[data-model]') ? selectedModel :
    focused?.matches('[data-effort]') ? selectedEffort :
    focused?.matches('input') ? '.pdc-model-menu input' : ''
  ) : focused?.matches(fast) ? fast : '';
  return () => {
    const nextFast = root.querySelector<HTMLElement>(fast);
    if (nextFast && oldFast !== null && oldFast !== undefined && nextFast.getAttribute('aria-pressed') !== oldFast)
      move(nextFast.querySelector('svg'), [{transform:'scale(.78) rotate(-9deg)'},{transform:'scale(1.1)'},{transform:'none'}],205);
    const menu = root.querySelector<HTMLElement>('.pdc-model-menu');
    if (menu) {
      const list = menu.querySelector<HTMLElement>('.pdc-model-list')!;
      if (draft !== undefined) {
        list.querySelector('details')!.open = true;
        list.querySelector('input')!.value = draft;
      }
      const model = list.querySelector<HTMLElement>(selectedModel);
      const effort = menu.querySelector<HTMLElement>(selectedEffort);
      list.scrollTop = oldMenu ? scroll : model ? Math.max(0, model.offsetTop + model.offsetHeight - list.clientHeight) : 0;
      if (!oldMenu) {
        move(menu, [{opacity:0,transform:'translateY(7px) scale(.975)'},{opacity:1,transform:'none'}]);
      } else {
        if (model && oldModelY !== undefined && model.offsetTop !== oldModelY)
          move(model.querySelector('.selectionInk'), [{transform:`translateY(${oldModelY-model.offsetTop}px)`},{transform:'none'}],220);
        if (effort && oldEffortX !== undefined && effort.offsetLeft !== oldEffortX)
          move(effort.querySelector('.selectionInk'), [{transform:`translateX(${oldEffortX-effort.offsetLeft}px)`},{transform:'none'}],220);
      }
    } else if (oldMenu && !reducedMotion.matches && root.getClientRects().length) {
      oldMenu.inert = true;
      oldMenu.setAttribute('aria-hidden', 'true');
      oldMenu.classList.add('menuEcho');
      root.querySelector('.pdc-composer')!.prepend(oldMenu);
      const animation = move(oldMenu,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(5px) scale(.985)'}],115);
      animation?.finished.then(() => oldMenu.remove(), () => oldMenu.remove());
    }
    if (restore) root.querySelector<HTMLElement>(!menu && oldMenu ? '[data-action=models]' : restore)?.focus({preventScroll:true});
  };
}

export function enableHistorySwipe(drawer: HTMLDialogElement, restoreFocus: () => void) {
  drawer.tabIndex = -1;
  drawer.autofocus = true;
  let start: {id: number; x: number; y: number} | null = null, dragged = false;
  function settle(close = false) {
    start = null;
    drawer.classList.remove('dragging');
    if (close) drawer.close();
    drawer.style.removeProperty('--drag-x');
    drawer.style.removeProperty('--shade');
  }
  drawer.addEventListener('pointerdown', e => {
    dragged = false;
    start = null;
    if (!e.isPrimary || e.button !== 0 || e.clientX > drawer.getBoundingClientRect().right || (e.target as Element).closest('input')) return;
    start = {id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  drawer.addEventListener('pointermove', e => {
    if (start?.id !== e.pointerId || !start) return;
    const dx = Math.min(0,e.clientX - start.x), dy = Math.abs(e.clientY - start.y);
    if (!dragged && dy > 10 && dy > -dx) { start = null; return; }
    if (!dragged && -dx < 10) return;
    if (!dragged) { dragged = true; drawer.setPointerCapture(e.pointerId); drawer.classList.add('dragging'); }
    drawer.style.setProperty('--drag-x', dx + 'px');
    drawer.style.setProperty('--shade', String(Math.max(0, 1 + dx / drawer.clientWidth)));
  });
  drawer.addEventListener('pointerup', e => {
    if (start && start.id === e.pointerId) settle(dragged && start.x-e.clientX > drawer.clientWidth*.23);
  });
  drawer.addEventListener('pointercancel', () => settle());
  drawer.addEventListener('close', () => { settle(); if (document.activeElement === document.body) restoreFocus(); });
  drawer.addEventListener('click', e => {
    if (dragged) { e.preventDefault(); e.stopImmediatePropagation(); dragged = false; }
  }, true);
}
