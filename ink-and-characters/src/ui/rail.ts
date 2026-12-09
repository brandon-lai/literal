/**
 * The control rail: one tab stop, with arrow keys, Home and End moving between tools
 * (roving tabindex), and tooltips that wait once on hover and then open at once along it.
 */
export function rail(el: HTMLElement): void {
  const tools = [...el.querySelectorAll<HTMLButtonElement>('.tool')];
  let current = 0;
  const focusAt = (i: number, move: boolean) => {
    current = (i + tools.length) % tools.length;
    tools.forEach((t, k) => (t.tabIndex = k === current ? 0 : -1));
    if (move) tools[current].focus();
  };
  focusAt(0, false);

  el.addEventListener('focusin', (e) => {
    const i = tools.indexOf(e.target as HTMLButtonElement);
    if (i >= 0 && i !== current) focusAt(i, false);
  });
  el.addEventListener('keydown', (e) => {
    const keys: Record<string, number> = {
      ArrowRight: current + 1,
      ArrowDown: current + 1,
      ArrowLeft: current - 1,
      ArrowUp: current - 1,
      Home: 0,
      End: tools.length - 1,
    };
    if (!(e.key in keys)) return;
    e.preventDefault();
    focusAt(keys[e.key], true);
  });

  let warm = 0;
  el.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(warm);
    const token = getComputedStyle(el).getPropertyValue('--tip-delay').trim();
    const delay = parseFloat(token) * (token.endsWith('ms') ? 1 : token.endsWith('s') ? 1000 : NaN) || 600;
    warm = window.setTimeout(() => (el.dataset.tips = 'warm'), delay);
  });
  el.addEventListener('pointerleave', () => {
    clearTimeout(warm);
    delete el.dataset.tips;
  });
  // A click answers the tooltip's question; hide it until the pointer comes back.
  el.addEventListener('pointerdown', () => {
    clearTimeout(warm);
    delete el.dataset.tips;
  });
}
