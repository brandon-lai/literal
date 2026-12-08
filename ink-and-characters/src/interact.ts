/** Pointer, wheel and keyboard input for the painting, reported in CSS pixels. */

export interface Handlers {
  pan(dx: number, dy: number): void;
  /** Multiply the zoom by `factor` about a point; `animate` for discrete steps. */
  zoom(factor: number, x: number, y: number, animate: boolean): void;
  /** Two fingers: `scale` since the pinch began, about their midpoint; `begin` starts one. */
  pinch(scale: number, x: number, y: number, begin: boolean): void;
  hover(x: number, y: number): void;
  leave(): void;
  tap(x: number, y: number, kind: string): void;
  key(e: KeyboardEvent): boolean;
  /** Any input at all, so the loop can wake. */
  touched(): void;
}

const TAP_SLOP = 8;
const TAP_MS = 450;

interface Ptr {
  x: number;
  y: number;
  sx: number;
  sy: number;
  t0: number;
  type: string;
}

export function attach(el: HTMLElement, h: Handlers): void {
  const ptrs = new Map<number, Ptr>();
  let dragging = false;
  let pinchDist = 0;
  let multi = false;

  const local = (e: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pinchState = () => {
    const [a, b] = [...ptrs.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const beginPinch = () => {
    const s = pinchState();
    pinchDist = s.d;
    h.pinch(1, s.m.x, s.m.y, true);
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    h.touched();
    const p = local(e);
    ptrs.set(e.pointerId, { ...p, sx: p.x, sy: p.y, t0: e.timeStamp, type: e.pointerType });
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may already be gone; capture is a nicety.
    }
    if (ptrs.size === 2) {
      multi = true;
      beginPinch();
    }
  });

  el.addEventListener('pointermove', (e) => {
    const p = local(e);
    const ptr = ptrs.get(e.pointerId);
    if (!ptr) {
      if (e.pointerType === 'mouse' && e.buttons === 0) h.hover(p.x, p.y);
      return;
    }
    h.touched();
    const dx = p.x - ptr.x;
    const dy = p.y - ptr.y;
    ptr.x = p.x;
    ptr.y = p.y;
    if (ptrs.size >= 2) {
      const s = pinchState();
      h.pinch(pinchDist > 0 && s.d > 0 ? s.d / pinchDist : 1, s.m.x, s.m.y, false);
      return;
    }
    if (!dragging && Math.hypot(p.x - ptr.sx, p.y - ptr.sy) > TAP_SLOP) {
      dragging = true;
      el.classList.add('is-dragging');
      // Count the movement that crossed the threshold, so the grab doesn't lag the finger.
      h.pan(p.x - ptr.sx - dx, p.y - ptr.sy - dy);
    }
    if (dragging) h.pan(dx, dy);
  });

  const end = (e: PointerEvent, cancelled: boolean) => {
    const ptr = ptrs.get(e.pointerId);
    if (!ptr) return;
    ptrs.delete(e.pointerId);
    if (!cancelled && !dragging && !multi && e.timeStamp - ptr.t0 < TAP_MS) h.tap(ptr.x, ptr.y, ptr.type);
    if (ptrs.size === 2) beginPinch();
    if (ptrs.size === 1) {
      // One finger left after a pinch: keep panning from where it is.
      const s = [...ptrs.values()][0];
      s.sx = s.x;
      s.sy = s.y;
      pinchDist = 0;
    }
    if (ptrs.size === 0) {
      dragging = false;
      multi = false;
      el.classList.remove('is-dragging');
    }
  };
  el.addEventListener('pointerup', (e) => end(e, false));
  el.addEventListener('pointercancel', (e) => end(e, true));
  el.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && !ptrs.has(e.pointerId)) h.leave();
  });

  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      h.touched();
      const p = local(e);
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;
      else if (e.deltaMode === 2) dy *= el.clientHeight;
      // Trackpad pinches arrive as ctrl+wheel with small deltas; give them more reach.
      const k = e.ctrlKey ? 0.01 : 0.0022;
      h.zoom(Math.exp(-dy * k), p.x, p.y, false);
    },
    { passive: false },
  );

  el.addEventListener('dblclick', (e) => {
    const p = local(e);
    h.zoom(e.shiftKey ? 0.5 : 2, p.x, p.y, true);
  });

  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (h.key(e)) {
      e.preventDefault();
      h.touched();
    }
  });
}
