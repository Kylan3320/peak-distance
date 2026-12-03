/** Animate the icon or label, keeping the control's hit area and layout stable. */
export function controlFeedback(mark: Element | null, kind: 'tap' | 'retry' | 'bolt' | 'remove' = 'tap') {
  if (!mark?.isConnected || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const animation of mark.getAnimations())
    if (animation.id === 'control-feedback') animation.cancel();
  const tilt = { tap: 0, retry: -100, bolt: -15, remove: -12 }[kind];
  const resting = getComputedStyle(mark).transform;
  const base = resting === 'none' ? '' : resting + ' ';
  return mark.animate([
    { transform: base + `scale(.82) rotate(${tilt}deg)`, easing: 'cubic-bezier(.16,.85,.28,1)' },
    { transform: base + `scale(1.10) rotate(${-tilt * .06}deg)`, offset: .58, easing: 'cubic-bezier(.25,.65,.35,1)' },
    { transform: resting },
  ], { id: 'control-feedback', duration: kind === 'retry' ? 280 : 225 });
}
