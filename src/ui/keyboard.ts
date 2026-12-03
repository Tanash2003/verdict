// iOS standalone keeps the layout viewport full height when the keyboard opens and only
// shrinks window.visualViewport. Mirror the visible area into CSS vars so sheets sit above
// the keyboard (--vvh, --vv-top) and pages get room to scroll their inputs clear (--kb).
export function installKeyboardViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const update = () => {
    const h = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const kb = Math.max(0, window.innerHeight - h - top);
    const open = kb > 80;
    // iOS can leave visualViewport's height/offset stale after the keyboard closes, which pushed
    // sheets (and the comment box) below the screen. Only follow it while the keyboard is open;
    // otherwise the CSS fallbacks (100dvh, top 0) pin sheets to the real screen.
    if (open) {
      root.style.setProperty('--vvh', `${h}px`);
      root.style.setProperty('--vv-top', `${top}px`);
      root.style.setProperty('--kb', `${kb}px`);
    } else {
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--vv-top');
      root.style.setProperty('--kb', '0px');
    }
    root.classList.toggle('kb-open', open);
  };
  update();
  // iOS doesn't always fire a resize when the keyboard goes away; re-check after any input loses focus.
  document.addEventListener('focusout', () => { setTimeout(update, 300); });
  vv?.addEventListener('resize', update);
  vv?.addEventListener('scroll', update);
  window.addEventListener('resize', update);

  // Once the keyboard has animated in, keep the focused input and its primary button visible.
  // Wrap an input and its button in [data-kb-group] to keep them together.
  document.addEventListener('focusin', e => {
    const t = e.target as HTMLElement | null;
    if (!t?.matches('input:not([type=checkbox]), textarea')) return;
    setTimeout(() => {
      (t.closest('[data-kb-group]') ?? t).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 350);
  });
}
