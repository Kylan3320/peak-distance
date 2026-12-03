/** Resize the draft in place so focusing the keyboard never replaces the textarea. */
export function layoutComposer(form: HTMLElement, input: HTMLTextAreaElement, open: boolean, hint: string) {
  const shell = input.closest<HTMLElement>('.pdc-shell')!;
  const resizing = form.classList.contains('expanded') !== open;
  const before = resizing ? shell.getBoundingClientRect().height : 0;
  form.classList.toggle('expanded', open);
  for (const control of shell.querySelectorAll<HTMLElement>('[data-action=models],[data-action=fast]')) control.hidden = !open;
  input.placeholder = document.activeElement === input ? '' : hint;
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
  if (!resizing || !before || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const animation of shell.getAnimations()) if (animation.id === 'composer-size') animation.cancel();
  const after = shell.getBoundingClientRect().height;
  if (after !== before) shell.animate(
    [{height: before + 'px', overflow: 'clip'}, {height: after + 'px', overflow: 'clip'}],
    {id: 'composer-size', duration: 165, easing: 'cubic-bezier(.2,.72,.28,1)'},
  );
}
