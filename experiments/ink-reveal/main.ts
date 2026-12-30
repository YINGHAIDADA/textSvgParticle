import { discoveries } from "./discoveries";
import { begin, clamp, finish, follow, hold, methods } from "./gestures";
import type { Method, Point, PulseKind, Stroke } from "./gestures";
import { InkRenderer } from "./renderer";
import type { Pulse, Stamp } from "./renderer";
import { MAX_PULSES, MAX_STAMPS } from "./shaders";

function get<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing ink desk element: ${id}`);
  return element as T;
}

const canvas = get<HTMLCanvasElement>("wash");
const art = get<HTMLImageElement>("art");
const paper = get("paper");
const hint = get("paper-hint");
const cursor = get("water-cursor");
const status = get("status");
const tools = get<HTMLFieldSetElement>("tools");
const palette = get<HTMLFieldSetElement>("methods");
const methodHint = get("method-hint");
const journal = get("journal");
const findings = get<HTMLUListElement>("findings");
const findingNote = get("finding-note");
const seal = get("complete-seal");
const demoButton = get<HTMLButtonElement>("demo");
const demoLabel = get("demo-label");
const freshButton = get<HTMLButtonElement>("fresh");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");

const controls = (["water", "flow", "ink"] as const).map(name => {
  const control = get<HTMLInputElement>(name);
  const value = get<HTMLOutputElement>(`${name}-value`);
  control.addEventListener("input", () => { value.value = control.value; });
  return control;
});
const [water, flow, ink] = controls;
const washInput = palette.querySelector<HTMLInputElement>('input[value="wash"]')!;
const swirlInput = palette.querySelector<HTMLInputElement>('input[value="swirl"]')!;

const initialPoint = { x: 0.22, y: 0.55 };
const pending: Stamp[] = [];
const pulses: Pulse[] = [];
const found = new Set<number>();
let method: Method = "wash";

let renderer: InkRenderer | undefined;
let frame = 0;
let lastFrame = 0;
let dryTime = 0;
let probeTime = 0;
let hasWater = false;
let pointer: { id: number; stroke: Stroke } | undefined;
let demo: { elapsed: number; stroke: Stroke } | undefined;
let keyboardPoint = initialPoint;

const entries = discoveries.map(({ clue }, i) => {
  const entry = document.createElement("li");
  const mark = document.createElement("span");
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = ["壹", "贰", "叁"][i];
  const text = document.createElement("span");
  text.textContent = clue;
  entry.append(mark, text);
  findings.append(entry);
  return { entry, text };
});

function selectMethod(next: Method) {
  endDemo();
  method = next;
  paper.style.setProperty("--target", `${methods[next].target}px`);
  paper.dataset.method = next;
  methodHint.textContent = methods[next].hint;
}

for (const input of palette.querySelectorAll<HTMLInputElement>("input[name=method]")) {
  input.addEventListener("change", () => {
    if (!input.checked || !Object.hasOwn(methods, input.value)) return;
    selectMethod(input.value as Method);
  });
}

function updateMotionPreference() {
  swirlInput.disabled = reduce.matches;
  if (swirlInput.parentElement) swirlInput.parentElement.title = reduce.matches ? "减少动态效果时停用拨流" : "";
  if (reduce.matches && method === "swirl") {
    washInput.checked = true;
    selectMethod("wash");
  }
}
reduce.addEventListener("change", updateMotionPreference);
const checkedMethod = palette.querySelector<HTMLInputElement>("input[name=method]:checked");
if (checkedMethod && Object.hasOwn(methods, checkedMethod.value)) selectMethod(checkedMethod.value as Method);
updateMotionPreference();

function setStatus(value: string) {
  if (status.textContent !== value) status.textContent = value;
}

function aim(point?: Point) {
  cursor.hidden = !point;
  if (point) {
    cursor.style.left = `${100 * point.x}%`;
    cursor.style.top = `${100 * point.y}%`;
  }
}

function queueFrame() {
  if (!frame) {
    lastFrame = 0;
    frame = requestAnimationFrame(paint);
  }
}

function stamp(drop: Stamp) {
  if (drop.amount === 0 && !hasWater) {
    setStatus("纸面已干，先落雨或泼染");
    return;
  }
  const volume = water.valueAsNumber / 100;
  pending.push({
    ...drop,
    amount: drop.amount * (0.47 + 0.99 * volume),
    radius: drop.radius * (0.76 + 0.55 * volume),
  });
  if (pending.length > MAX_STAMPS * 3) pending.shift();
  if (drop.amount > 0) {
    hint.hidden = true;
    hasWater = true;
  }
  setStatus(demo ? "正替你润开一笔" : drop.amount > 0 ? "湿痕正在洇开" : "水流沿着湿痕卷开");
  queueFrame();
}

function pulse(point: Point, strength: number, kind: PulseKind) {
  if (reduce.matches || !hasWater) return;
  pulses.push({ ...point, strength, kind, age: 0 });
  if (pulses.length > MAX_PULSES) pulses.shift();
}

const gesture = { stamp, pulse };

function demoPoint(t: number): Point {
  // Follow the dark fish from tail to forehead; the other two subjects stay hidden.
  const a = 1 - t;
  return {
    x: a ** 3 * 0.19 + 3 * a * a * t * 0.38 + 3 * a * t * t * 0.59 + t ** 3 * 0.735,
    y: a ** 3 * 0.55 + 3 * a * a * t * 0.88 + 3 * a * t * t * 0.71 + t ** 3 * 0.30,
  };
}

function updateDiscoveries(current: InkRenderer) {
  if (found.size === discoveries.length) return;
  let latest = -1;
  current.readDiscoveries().forEach((value, i) => {
    if (value < 0.275 || found.has(i)) return;
    found.add(i);
    entries[i].entry.dataset.found = "";
    entries[i].text.textContent = discoveries[i].title;
    latest = i;
  });
  if (latest < 0) return;
  seal.hidden = found.size !== discoveries.length;
  findingNote.textContent = seal.hidden ? discoveries[latest].outcome : "三处画眼都已寻到，盖印成卷。";
}

function resetDiscoveries() {
  found.clear();
  for (const [i, { entry, text }] of entries.entries()) {
    delete entry.dataset.found;
    text.textContent = discoveries[i].clue;
  }
  seal.hidden = true;
  findingNote.textContent = "纸下藏着三处画眼。";
}

function endDemo() {
  if (!demo) return;
  demo = undefined;
  demoButton.removeAttribute("aria-disabled");
  demoLabel.textContent = "播放演示";
  aim(paper.matches(":focus-visible") ? keyboardPoint : undefined);
}

function paint(now: number) {
  if (!renderer) {
    frame = 0;
    return;
  }
  const dt = lastFrame ? Math.min(0.045, Math.max(0.001, (now - lastFrame) / 1000)) : 1 / 60;
  // Use simulation time for the demo and drying so background tabs don't swallow gestures.
  lastFrame = now;
  for (let i = pulses.length - 1; i >= 0; i--) {
    pulses[i].age += dt;
    if (pulses[i].age >= 1.15 || reduce.matches) pulses.splice(i, 1);
  }
  if (demo) {
    demo.elapsed += dt;
    const t = clamp(demo.elapsed / 1.30);
    const point = demoPoint(t);
    aim(point);
    follow(gesture, demo.stroke, point, demo.stroke.time + dt * 1000);
    if (t >= 1) {
      pulse(point, 0.8, 1);
      endDemo();
      setStatus("湿痕正在洇开");
    }
  }
  if (pointer) hold(gesture, pointer.stroke, now);
  dryTime = demo || pointer || pending.length ? 0 : dryTime + dt;
  const dry = dryTime > (reduce.matches ? 1.15 : 4.70);
  const batch = pending.length <= MAX_STAMPS ? pending : Array.from({ length: MAX_STAMPS }, (_, i) =>
    pending[Math.floor(i * (pending.length - 1) / (MAX_STAMPS - 1))]);
  renderer.advance(dt, batch, pulses, reduce.matches ? 0 : (0.20 + flow.valueAsNumber / 100 * 1.4),
    (reduce.matches ? 1.7 : 1) * (0.43 + ink.valueAsNumber / 100 * 1.87), dry);
  pending.length = 0;
  probeTime += dt;
  if ((dry || (!pointer && !demo && probeTime > 0.48))) {
    updateDiscoveries(renderer);
    probeTime = 0;
  }
  if (dry) {
    frame = 0;
    hasWater = false;
    setStatus(hint.hidden ? "水迹已干，墨留在纸上" : "新纸，待落水");
  } else {
    frame = requestAnimationFrame(paint);
  }
}

function pointAt(event: PointerEvent): Point {
  const bounds = paper.getBoundingClientRect();
  return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
}

paper.addEventListener("pointerdown", event => {
  if (!renderer || pointer || event.button !== 0 || !event.isPrimary) return;
  endDemo();
  const point = pointAt(event);
  const now = performance.now();
  pointer = { id: event.pointerId, stroke: begin(gesture, point, now, method) };
  paper.setPointerCapture(event.pointerId);
  if (event.pointerType === "mouse") aim(point);
});

paper.addEventListener("pointermove", event => {
  if (!renderer || demo || !event.isPrimary) return;
  const point = pointAt(event);
  if (event.pointerType === "mouse") aim(point);
  if (pointer?.id !== event.pointerId) return;
  follow(gesture, pointer.stroke, point, performance.now());
});

function release(event: PointerEvent) {
  if (pointer?.id !== event.pointerId) return;
  if (event.type === "pointerup") {
    const now = performance.now();
    follow(gesture, pointer.stroke, pointAt(event), now);
    finish(gesture, pointer.stroke, now);
  }
  pointer = undefined;
  if (event.type !== "pointerup" || event.pointerType !== "mouse" || !paper.matches(":hover")) aim();
}
paper.addEventListener("pointerup", release);
paper.addEventListener("pointercancel", release);
paper.addEventListener("lostpointercapture", release);
paper.addEventListener("pointerleave", () => { if (!demo && !pointer) aim(); });

paper.addEventListener("focus", () => { if (paper.matches(":focus-visible")) aim(keyboardPoint); });
paper.addEventListener("blur", () => { if (!demo) aim(); });
paper.addEventListener("keydown", event => {
  if (!renderer || event.altKey || event.ctrlKey || event.metaKey) return;
  const offsets: Record<string, Point> = {
    ArrowUp: { x: 0, y: -0.05 }, ArrowDown: { x: 0, y: 0.05 },
    ArrowLeft: { x: -0.037, y: 0 }, ArrowRight: { x: 0.037, y: 0 },
  };
  if (Object.hasOwn(offsets, event.key)) {
    event.preventDefault();
    endDemo();
    const { x, y } = offsets[event.key];
    keyboardPoint = { x: clamp(keyboardPoint.x + x), y: clamp(keyboardPoint.y + y) };
    aim(keyboardPoint);
  } else if (event.key === " " || event.code === "Space" || event.key === "Enter") {
    event.preventDefault();
    if (event.repeat) return;
    endDemo();
    aim(keyboardPoint);
    begin(gesture, keyboardPoint, performance.now(), method);
  }
});

demoButton.addEventListener("click", () => {
  if (!renderer || demo || pointer) return;
  if (reduce.matches) {
    for (let i = 0; i <= 16; i++) stamp({
      ...demoPoint(i / 16), amount: 0.60, radius: 0.048, vx: 0, vy: 0, curl: 0, spread: 0, rough: 0.45,
    });
    return;
  }
  const point = demoPoint(0);
  demo = { elapsed: 0, stroke: begin(gesture, point, performance.now(), "wash") };
  demoButton.setAttribute("aria-disabled", "true");
  demoLabel.textContent = "正在演示";
  aim(point);
  setStatus("正替你润开一笔");
});

function stop() {
  endDemo();
  cancelAnimationFrame(frame);
  frame = 0;
  pending.length = 0;
  pulses.length = 0;
  if (pointer && paper.hasPointerCapture(pointer.id)) paper.releasePointerCapture(pointer.id);
  pointer = undefined;
  dryTime = 0;
  probeTime = 0;
  hasWater = false;
  aim();
}

freshButton.addEventListener("click", () => {
  stop();
  renderer?.clear();
  resetDiscoveries();
  keyboardPoint = initialPoint;
  hint.hidden = false;
  setStatus("新纸，待落水");
});

function showStill(message: string) {
  stop();
  renderer = undefined;
  paper.dataset.render = "static";
  paper.removeAttribute("tabindex");
  tools.disabled = true;
  palette.disabled = true;
  journal.hidden = true;
  seal.hidden = true;
  setStatus(message);
}

function start() {
  try {
    renderer = new InkRenderer(canvas, art);
    paper.dataset.render = "live";
    paper.tabIndex = 0;
    tools.disabled = false;
    palette.disabled = false;
    journal.hidden = false;
    resetDiscoveries();
    hint.hidden = false;
    setStatus("新纸，待落水");
    renderer.resize();
  } catch (error) {
    console.warn("Ink reveal unavailable:", error);
    showStill("当前环境无法流动显影，先展阅原画");
  }
}

const resize = new ResizeObserver(() => renderer?.resize());
resize.observe(paper);
canvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  showStill("水场暂时断开，先展阅原画");
});
canvas.addEventListener("webglcontextrestored", start);
void art.decode().then(start, () => showStill("原画未能加载，可刷新后重试"));
