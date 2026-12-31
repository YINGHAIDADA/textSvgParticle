import type { SandView } from "./view";

interface Contact { x: number; y: number }

/**
 * Defer a one-finger tap until release or a deliberate drag. Starting a pinch
 * over the bucket must not pick it up, spill sand, or stamp a mold.
 */
export function setupNavigation(canvas: HTMLCanvasElement, view: SandView, controls: {
  rotate: HTMLButtonElement;
  reset: HTMLButtonElement;
  closer: HTMLButtonElement;
  farther: HTMLButtonElement;
}, actions: {
  suspend(): void;
  refresh(): void;
  start(event: PointerEvent, tap: boolean): void;
}) {
  const touches = new Map<number, Contact>();
  let pending: PointerEvent | undefined;
  let multi = false;
  let drag: (Contact & { id: number }) | undefined;
  const point = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
  const rotating = () => controls.rotate.getAttribute("aria-pressed") === "true";
  const capture = (event: PointerEvent) => {
    if (canvas.hasPointerCapture(event.pointerId)) return;
    canvas.setPointerCapture(event.pointerId);
  };
  const pair = () => {
    const [a, b] = touches.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(8, Math.hypot(b.x - a.x, b.y - a.y)) };
  };
  const reset = () => {
    touches.clear();
    drag = pending = undefined;
    multi = false;
    delete canvas.dataset.orbiting;
  };
  const toggle = (enabled: boolean) => {
    actions.suspend();
    controls.rotate.setAttribute("aria-pressed", String(enabled));
    canvas.toggleAttribute("data-rotate", enabled);
  };

  controls.rotate.addEventListener("click", () => toggle(!rotating()));
  controls.reset.addEventListener("click", () => {
    toggle(false);
    view.resetCamera();
    actions.refresh();
  });
  const zoom = (factor: number) => {
    view.zoomBy(factor);
    actions.refresh();
  };
  controls.closer.addEventListener("click", () => zoom(1.22));
  controls.farther.addEventListener("click", () => zoom(1 / 1.22));
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    zoom(Math.exp(-Math.max(-0.35, Math.min(0.35, pixels * 0.0016))));
  }, { passive: false });

  canvas.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch") {
      touches.set(event.pointerId, point(event));
      capture(event);
      if (touches.size > 1) {
        pending = drag = undefined;
        multi = true;
        actions.suspend();
        return;
      }
      if (!rotating()) {
        pending = event;
        return;
      }
    }
    if (event.button === 1 || (event.button === 0 && !event.ctrlKey && (rotating() || event.altKey))) {
      event.preventDefault();
      actions.suspend();
      drag = { ...point(event), id: event.pointerId };
      canvas.dataset.orbiting = "";
      capture(event);
    } else {
      actions.start(event, false);
    }
  });

  canvas.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" && multi) {
      event.stopImmediatePropagation();
      if (touches.size < 2 || !touches.has(event.pointerId)) return;
      const before = pair();
      touches.set(event.pointerId, point(event));
      const after = pair();
      view.orbit(after.x - before.x, after.y - before.y);
      zoom(after.spread / before.spread);
      return;
    }
    if (touches.has(event.pointerId)) touches.set(event.pointerId, point(event));
    if (drag?.id === event.pointerId) {
      event.stopImmediatePropagation();
      view.orbit(event.clientX - drag.x, event.clientY - drag.y);
      drag = { ...point(event), id: event.pointerId };
      actions.refresh();
    } else if (pending?.pointerId === event.pointerId) {
      if (Math.hypot(event.clientX - pending.clientX, event.clientY - pending.clientY) < 7) {
        event.stopImmediatePropagation();
        return;
      }
      const first = pending;
      pending = undefined;
      actions.start(first, false);
    } else if (rotating()) {
      event.stopImmediatePropagation();
    }
  }, true);

  const release = (event: PointerEvent) => {
    touches.delete(event.pointerId);
    if (!touches.size) multi = false;
    if (drag?.id === event.pointerId) {
      drag = undefined;
      delete canvas.dataset.orbiting;
    }
    if (pending?.pointerId === event.pointerId) {
      pending = undefined;
      if (event.type === "pointerup") actions.start(event, true);
    }
  };
  canvas.addEventListener("pointerup", release, true);
  canvas.addEventListener("pointercancel", release, true);
  canvas.addEventListener("lostpointercapture", release, true);
  canvas.addEventListener("webglcontextlost", reset);
  canvas.addEventListener("keydown", event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "+" || event.key === "=") zoom(1.22);
    else if (event.key === "-") zoom(1 / 1.22);
    else if (event.key === "0") controls.reset.click();
    else if (event.key === "Escape" && rotating()) toggle(false);
    else if (rotating() && event.key.startsWith("Arrow")) {
      view.orbit(event.key === "ArrowLeft" ? -14 : event.key === "ArrowRight" ? 14 : 0,
        event.key === "ArrowDown" ? 12 : event.key === "ArrowUp" ? -12 : 0);
      actions.refresh();
    } else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
