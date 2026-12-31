import type { Tool } from "./models";
import { setupNavigation } from "./navigation";
import { HALF_DEPTH, HALF_WIDTH, MOLDS, SandBed } from "./sand";
import type { Mold, Point } from "./sand";
import { Tide } from "./tide";
import { SandView } from "./view";
import type { Aim, Parked, Turn } from "./view";

function get<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing sand table control: ${id}`);
  return element as T;
}

const canvas = get<HTMLCanvasElement>("sand");
const stage = get("stage");
const welcome = get("welcome");
const fallback = get("fallback");
const status = get("status");
const tools = get<HTMLFieldSetElement>("tools");
const bucket = get<HTMLFieldSetElement>("bucket");
const settings = get<HTMLFieldSetElement>("settings");
const toolHint = get("tool-hint");
const charge = get<HTMLMeterElement>("charge");
const chargeCount = get<HTMLOutputElement>("charge-count");
const shovelCount = get<HTMLOutputElement>("shovel-count");
const readyCast = get<HTMLButtonElement>("ready-cast");
const putDown = get<HTMLButtonElement>("put-down");
const putDownLabel = get("put-down-label");
const damp = get<HTMLInputElement>("damp");
const dampLabel = get<HTMLOutputElement>("damp-label");
const seaTools = get<HTMLFieldSetElement>("sea-tools");
const surge = get<HTMLButtonElement>("surge");
const rotate = get<HTMLButtonElement>("rotate");
const tideSwitch = get<HTMLInputElement>("swell");
const shoreNote = get("shore-note");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

const defaults = {
  stick: { name: "木棍", radius: 0.245, rest: 0.49, step: 0.13, hint: "拖动开沟，轻点海面从落点掀浪。" },
  shovel: { name: "小铲", radius: 0.66, rest: 0.46, step: 0, hint: "点一下铲起沙子，再点桶口装沙，或点沙面倒回去。" },
  mold: { name: "桶模", radius: 0.70, rest: 0.88, step: 0, hint: "在沙面的空地轻点一次，翻桶、压下，再提起。" },
  smash: { name: "木槌", radius: 0.79, rest: 0.52, step: 0.36, hint: "往沙堡上敲一下，或拖着扫过，把成型的沙打散。" },
} satisfies Record<Tool, { name: string; radius: number; rest: number; step: number; hint: string }>;

const homes = {
  stick: { x: -3.2, z: -0.58 },
  shovel: { x: -4.8, z: 2.58 },
  mold: { x: 4.46, z: 0.46 },
  smash: { x: 4.34, z: 2.52 },
} satisfies Record<Tool, Point>;

const bed = new SandBed();
const tide = new Tide();
tideSwitch.checked = !reduced.matches;
tide.step(bed, 0.4, true);
const fixedStep = 1 / 60;
const initialPoint = { x: 0, z: 0 };
const idleDirection = { x: 1, z: 0 };
const checkedTool = tools.querySelector<HTMLInputElement>("input:checked")?.value;
const checkedMold = bucket.querySelector<HTMLInputElement>("input:checked")?.value;
let tool: Tool | undefined = checkedTool && Object.hasOwn(defaults, checkedTool) ? checkedTool as Tool : "stick";
let mold: Mold = checkedMold && Object.hasOwn(MOLDS, checkedMold) ? checkedMold as Mold : "tower";
let spots = { ...homes };
let parked: Parked = { ...spots };
delete parked[tool];
let view: SandView | undefined;
let live = false;
let hover: Point | undefined;
let target: Tool | undefined;
let placing = false;
let keyboardPoint = initialPoint;
let stroke: { id: number; last: Point | undefined } | undefined;
let cast: { data: Turn; committed: boolean; elapsed: number } | undefined;
let dirty = true;
let frame = 0;
let clock = 0;
let accumulator = 0;
let settling = 0;
let waterTime = 0;
let dryCheck = 0;
let seaDirty = true;
let inputDirty = true;
let flying = false;

function raiseWave(point?: Point) {
  if (!live) return;
  tide.raise(point?.x, point?.z, !point);
  welcome.hidden = true;
  seaDirty = true;
  describe(point ? "浪从落点向岸边涌去" : "大浪上滩，退潮后可铲起湿沙");
  wake();
}

function describe(text: string) {
  if (status.textContent !== text) status.textContent = text;
}

function updateTools() {
  const percent = Math.min(100, Math.floor(100 * bed.charge / MOLDS[mold].capacity + 0.0001));
  charge.value = percent;
  chargeCount.value = `${percent}%`;
  shovelCount.value = bed.shovelLoad > 0 ? (bed.shovelWetness > 0.35 ? "铲上有湿沙" : "铲上有沙") : "铲上无沙";
  tools.disabled = bucket.disabled = !live || Boolean(cast);
  readyCast.disabled = !live || Boolean(cast) || bed.charge < 1;
  putDown.disabled = !live || Boolean(cast) || !tool;
  putDown.setAttribute("aria-pressed", String(placing));
  putDownLabel.textContent = placing ? "取消放置" : "放下手中工具";
  toolHint.textContent = placing ? "点沙面空位，把手中的工具放在那里。"
    : !tool ? "手上没有工具。点沙盘里的工具拿起。"
    : tool === "mold" && bed.charge < 1 ? "空桶不能成型。右键放下，拿小铲往桶里装沙。"
    : tool === "shovel" && bed.shovelLoad > 0 ? "铲上有沙。点桶口装沙，或点沙面倒回。"
    : defaults[tool].hint;
}

function wake() {
  inputDirty = true;
  if (live && !frame) {
    clock = 0;
    accumulator = 0;
    frame = requestAnimationFrame(paint);
  }
}

function change() {
  dirty = true;
  settling = 130;
  wake();
}

function doCast(point: Point) {
  if (bed.charge < 1) {
    describe("空桶不能成型，先试试小铲");
    return;
  }
  if (!bed.canCast(point, mold)) {
    describe("离边框和现有沙堡远一点，找一块空地");
    return;
  }
  if (reduced.matches) {
    bed.cast(point, mold);
    change();
    describe(`${MOLDS[mold].label}成型，可以用木槌敲散`);
  } else {
    cast = {
      data: { point, mold, progress: 0, ground: bed.sample(point), fraction: bed.charge / MOLDS[mold].capacity },
      committed: false, elapsed: 0,
    };
    describe("翻桶，压沙，准备起模");
    wake();
  }
  updateTools();
}

function use(point: Point, direction: Point, first: boolean) {
  if (!view || cast || !tool) return;
  welcome.hidden = true;
  const { radius } = defaults[tool];
  const floor = bed.sample(point);
  let grains = 0;
  let force = 1;
  switch (tool) {
    case "stick":
      if (bed.groove(point, radius, direction) > 0) {
        grains = first ? 7 : 4;
        force = 0.54;
        describe("木棍推起两道沙脊");
        change();
      }
      break;
    case "shovel":
      if (!first) break;
      if (bed.shovelLoad > 0) {
        if (bed.unloadShovel(point) <= 0) break;
        if (!reduced.matches) view.pour(point, floor, 38, 0.26);
        describe("铲上的沙已倒回沙面");
        updateTools();
        change();
      } else if (bed.scoop(point, radius) > 0) {
        grains = 16;
        force = 1.13;
        describe(bed.shovelWetness > 0.35 ? "铲起了湿沙，点沙面倒出或装桶成型" : "沙在铲上，还没有装进桶");
        updateTools();
        change();
      } else {
        describe("这里已经挖空了，换个位置铲");
      }
      break;
    case "smash":
      if (bed.smash(point, radius) > 0) {
        grains = first ? 85 : 46;
        force = 4.6;
        describe("散开的沙正在沿坡滑落");
        change();
      }
      break;
    case "mold":
      if (first) doCast(point);
      break;
    default: {
      const exhaustive: never = tool;
      throw new Error(`Unknown sand tool: ${exhaustive}`);
    }
  }
  if (grains && !reduced.matches) view.spray(point, floor, direction, grains, force);
}

function paint(now: number) {
  frame = 0;
  if (!view || !live) return;
  const dt = clock ? Math.min(0.06, Math.max(0, (now - clock) / 1000)) : fixedStep;
  clock = now;
  const animateWater = tideSwitch.checked || tide.active;
  waterTime += dt;
  const stepWater = animateWater && waterTime >= 1 / 30 - 0.001;
  if (!animateWater) waterTime = 0;
  if (!stepWater && !inputDirty && !dirty && !seaDirty && !settling && !flying && !cast) {
    if (animateWater) frame = requestAnimationFrame(paint);
    return;
  }
  inputDirty = false;
  accumulator += dt;
  while (settling > 0 && accumulator >= fixedStep) {
    const flux = bed.relax();
    if (flux > 0.002) dirty = true;
    settling = flux < 0.008 ? 0 : settling - 1;
    accumulator -= fixedStep;
  }
  if (!settling) accumulator = 0;
  if (cast) {
    cast.elapsed += dt;
    cast.data.progress = Math.min(1, cast.elapsed / 0.92);
    if (cast.data.progress >= 0.68 && !cast.committed) {
      cast.committed = bed.cast(cast.data.point, cast.data.mold);
      if (cast.committed) {
        if (!reduced.matches) view.spray(cast.data.point, cast.data.ground + 0.20, { x: 0, z: 0 }, 42, 1.4);
        settling = 130;
        dirty = true;
      }
    }
    if (cast.data.progress >= 1) {
      const { committed, data } = cast;
      cast = undefined;
      describe(committed ? `${MOLDS[data.mold].label}成型，可以用木槌敲散` : "沙面已改变，换一块空地再试");
      updateTools();
    }
  }
  if (stepWater) {
    tide.step(bed, waterTime, !tideSwitch.checked);
    dryCheck += waterTime;
    waterTime = 0;
    seaDirty = true;
    // Recheck previously sticky slopes as the exposed sand dries.
    if (dryCheck > 0.50) {
      dryCheck = 0;
      settling = Math.max(settling, 1);
    }
  } else if (dirty) {
    tide.step(bed, animateWater ? 0 : dt, true);
  }
  const action = !placing && target ? targetAction(target) : "ignore";
  const spot = target && action !== "ignore" ? parked[target] : undefined;
  const cursor = spot ? "target" : tool ? "held" : "free";
  if (stage.dataset.cursor !== cursor) stage.dataset.cursor = cursor;
  if (hover) {
    const wet = bed.sample(hover, bed.wetness);
    const depth = bed.sample(hover, tide.depth);
    const note = depth > 0.012 ? "浅海 · 木棍点水掀浪" :
      wet > 0.58 ? "湿沙 · 易结块" : wet > 0.10 ? "潮痕 · 正在变干" : "未浸水的沙面";
    if (shoreNote.textContent !== note) shoreNote.textContent = note;
  } else if (shoreNote.textContent !== "海浪会润湿低处的沙") shoreNote.textContent = "海浪会润湿低处的沙";
  let aim: Aim | undefined;
  if (spot && target) {
    aim = { point: hover ?? spot, target: spot, tool: action === "pour" ? tool : undefined,
      radius: defaults[target].rest, ready: action === "take" || bed.freeSpace(mold) > 0 };
  } else if (hover) {
    aim = { point: hover, tool, radius: placing && tool ? defaults[tool].rest
      : tool === "mold" ? MOLDS[mold].radius : tool ? defaults[tool].radius : 0.20,
      ready: placing && tool ? isClear(hover, tool) : tool !== "mold" || bed.canCast(hover, mold) };
  }
  flying = view.draw(bed, dt, dirty, aim, cast?.data, mold, parked, seaDirty);
  dirty = false;
  seaDirty = false;
  if (settling || cast || flying || tideSwitch.checked || tide.active) frame = requestAnimationFrame(paint);
}

function endStroke() {
  const id = stroke?.id;
  stroke = undefined;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function recheckTools() {
  for (const input of tools.querySelectorAll<HTMLInputElement>("input[name=tool]")) input.checked = input.value === tool;
  updateTools();
}

function isClear(point: Point, name: Tool): boolean {
  return (Object.entries(parked) as [Tool, Point][]).every(([other, p]) => other === name ||
    Math.hypot(point.x - p.x, point.z - p.z) >= defaults[name].rest + defaults[other].rest);
}

function parkNearHome(name: Tool): Point {
  if (isClear(spots[name], name)) return spots[name];
  if (isClear(homes[name], name)) return homes[name];
  for (let z = -3; z <= 3; z++) {
    for (let x = -4; x <= 4; x++) {
      const point = { x, z };
      if (isClear(point, name)) return point;
    }
  }
  return homes[name];
}

function chooseTool(value: Tool) {
  if (rotate.getAttribute("aria-pressed") === "true") rotate.click();
  if (!live || cast || tool === value) return;
  endStroke();
  delete parked[value];
  if (tool) parked[tool] = spots[tool] = parkNearHome(tool);
  tool = value;
  placing = false;
  target = undefined;
  recheckTools();
  describe(`拿起${defaults[value].name}，右键可以放下`);
  wake();
}

function dropTool(point: Point) {
  if (!tool || cast || !live) return;
  const name = tool;
  const margin = defaults[name].rest;
  const spot = {
    x: Math.max(-HALF_WIDTH + margin, Math.min(HALF_WIDTH - margin, point.x)),
    z: Math.max(-HALF_DEPTH + margin, Math.min(HALF_DEPTH - margin, point.z)),
  };
  if (!isClear(spot, name)) {
    describe("这里有别的工具，换一块空位放下");
    return;
  }
  endStroke();
  parked[name] = spots[name] = spot;
  tool = undefined;
  placing = false;
  hover = spot;
  target = name;
  recheckTools();
  describe(`${defaults[name].name}已放在沙盘上，点击可拿起`);
  wake();
}

function targetAction(name: Tool): "pour" | "take" | "ignore" {
  if (tool === "shovel" && bed.shovelLoad > 0) return name === "mold" ? "pour" : "ignore";
  return "take";
}

function bucketPour(point: Point) {
  const amount = bed.fillBucket(mold);
  if (amount <= 0) {
    describe("桶已满，余沙还在铲上");
    return;
  }
  if (!reduced.matches) view?.pour(point, bed.sample(point) + 0.18 + bed.charge / MOLDS[mold].capacity * 0.66, 46, 0.29);
  describe(bed.shovelLoad > 0 ? "桶已满，余沙还在铲上" : "铲上的沙已倒进桶里");
  updateTools();
  wake();
}

function clickTarget(name: Tool): boolean {
  const action = targetAction(name);
  if (action === "ignore") return false;
  const point = parked[name];
  if (!point) return false;
  if (action === "pour") bucketPour(point);
  else chooseTool(name);
  return true;
}

function keyboardTarget(point: Point): Tool | undefined {
  let best: Tool | undefined;
  let distance = Infinity;
  for (const [name, spot] of Object.entries(parked) as [Tool, Point][]) {
    const offset = Math.hypot(point.x - spot.x, point.z - spot.z);
    if (offset > defaults[name].rest || offset >= distance) continue;
    distance = offset;
    best = name;
  }
  return best;
}

function walkStroke(point: Point | undefined) {
  if (!stroke || (tool !== "stick" && tool !== "smash")) return;
  if (!point) {
    stroke.last = undefined;
    return;
  }
  if (!stroke.last) {
    stroke.last = point;
    use(point, idleDirection, true);
    return;
  }
  const dx = point.x - stroke.last.x, dz = point.z - stroke.last.z;
  const length = Math.hypot(dx, dz);
  const step = defaults[tool].step;
  if (length < step) return;
  const direction = { x: dx / length, z: dz / length };
  const count = Math.min(45, Math.floor(length / step));
  const distance = length > 45 * step ? length / count : step;
  let { x, z } = stroke.last;
  for (let i = 0; i < count; i++) {
    x += direction.x * distance;
    z += direction.z * distance;
    use({ x, z }, direction, false);
  }
  stroke.last = { x, z };
}

function startPointer(event: PointerEvent, tap: boolean) {
  if (!live || !view || cast || !event.isPrimary) return;
  if (event.button !== 0 && event.button !== 2) return;
  const point = view.pick(event.clientX, event.clientY, bed);
  if (event.button === 2 || (event.ctrlKey && event.pointerType === "mouse")) {
    if (tool) dropTool(point ?? hover ?? spots[tool]);
    return;
  }
  if (stroke) return;
  if (placing) {
    if (point) dropTool(point);
    return;
  }
  target = view.pickTool(event.clientX, event.clientY, parked, mold, bed);
  if (event.pointerType === "mouse") hover = point;
  if (target && clickTarget(target)) {
    welcome.hidden = true;
    wake();
    return;
  }
  if (!tool || tool === "stick") {
    const water = view.pick(event.clientX, event.clientY, bed, true);
    if (water) {
      raiseWave(water);
      return;
    }
  }
  if (!point || !tool) { wake(); return; }
  if (!tap && (tool === "stick" || tool === "smash")) {
    stroke = { id: event.pointerId, last: point };
    canvas.setPointerCapture(event.pointerId);
  }
  use(point, idleDirection, true);
  wake();
}

canvas.addEventListener("contextmenu", event => { if (live) event.preventDefault(); });

canvas.addEventListener("pointermove", event => {
  if (!live || !view || !event.isPrimary) return;
  const point = view.pick(event.clientX, event.clientY, bed);
  if (event.pointerType === "mouse" || stroke?.id === event.pointerId) {
    hover = point;
    target = stroke ? undefined : view.pickTool(event.clientX, event.clientY, parked, mold, bed);
  }
  if (stroke?.id === event.pointerId) walkStroke(point);
  wake();
});

canvas.addEventListener("pointerup", event => {
  if (stroke?.id !== event.pointerId) return;
  walkStroke(view?.pick(event.clientX, event.clientY, bed));
  endStroke();
  if (event.pointerType !== "mouse") clearAim();
  wake();
});

function clearAim() {
  hover = undefined;
  target = undefined;
  shoreNote.textContent = "海浪会润湿低处的沙";
  wake();
}

function cancelInput(event: PointerEvent) {
  if (stroke?.id === event.pointerId) endStroke();
  clearAim();
}
canvas.addEventListener("pointercancel", cancelInput);
canvas.addEventListener("lostpointercapture", event => {
  if (stroke?.id === event.pointerId) cancelInput(event);
});
canvas.addEventListener("pointerleave", () => { if (!stroke) clearAim(); });
canvas.addEventListener("focus", () => {
  if (!canvas.matches(":focus-visible")) return;
  hover = keyboardPoint;
  target = keyboardTarget(keyboardPoint);
  wake();
});
canvas.addEventListener("blur", () => { if (!stroke) clearAim(); });
canvas.addEventListener("keydown", event => {
  if (!live || cast || event.metaKey || event.ctrlKey || event.altKey) return;
  const keys: Record<string, Point> = {
    ArrowUp: { x: 0, z: -0.26 }, ArrowDown: { x: 0, z: 0.26 },
    ArrowLeft: { x: -0.26, z: 0 }, ArrowRight: { x: 0.26, z: 0 },
  };
  const moved = Object.hasOwn(keys, event.key) ? keys[event.key] : undefined;
  if (moved) {
    event.preventDefault();
    keyboardPoint = {
      x: Math.max(-HALF_WIDTH, Math.min(HALF_WIDTH, keyboardPoint.x + moved.x)),
      z: Math.max(-HALF_DEPTH, Math.min(HALF_DEPTH, keyboardPoint.z + moved.z)),
    };
    hover = keyboardPoint;
    target = keyboardTarget(keyboardPoint);
    if (!placing && event.shiftKey && (tool === "stick" || tool === "smash")) {
      use(keyboardPoint, { x: moved.x / 0.26, z: moved.z / 0.26 }, false);
    }
  } else if (event.key === " " || event.code === "Space" || event.key === "Enter") {
    event.preventDefault();
    if (event.repeat && tool !== "stick" && tool !== "smash") return;
    hover = keyboardPoint;
    target = keyboardTarget(keyboardPoint);
    if (placing) dropTool(keyboardPoint);
    else if (!target || !clickTarget(target)) use(keyboardPoint, idleDirection, true);
  } else if (event.code === "KeyW") {
    event.preventDefault();
    if (!event.repeat) raiseWave(keyboardPoint);
  } else if (event.code === "KeyQ" || event.key === "ContextMenu") {
    event.preventDefault();
    if (tool) dropTool(keyboardPoint);
  } else if (event.key === "Escape" && placing) {
    event.preventDefault();
    placing = false;
    updateTools();
  }
  wake();
});

for (const input of tools.querySelectorAll<HTMLInputElement>("input[name=tool]")) {
  input.addEventListener("change", () => {
    if (input.checked && Object.hasOwn(defaults, input.value)) chooseTool(input.value as Tool);
  });
}
for (const input of bucket.querySelectorAll<HTMLInputElement>("input[name=mold]")) {
  input.addEventListener("change", () => {
    if (!input.checked || !Object.hasOwn(MOLDS, input.value)) return;
    mold = input.value as Mold;
    updateTools();
    wake();
  });
}
readyCast.addEventListener("click", () => {
  placing = false;
  chooseTool("mold");
  updateTools();
  wake();
  canvas.focus({ preventScroll: true });
  describe("在空白沙面轻点，或用方向键选位置后按空格");
});
putDown.addEventListener("click", () => {
  if (!tool || cast) return;
  if (rotate.getAttribute("aria-pressed") === "true") rotate.click();
  endStroke();
  placing = !placing;
  updateTools();
  wake();
});

surge.addEventListener("click", () => raiseWave());
tideSwitch.addEventListener("change", () => {
  describe(tideSwitch.checked ? "自然海浪已开启" : "自然海浪暂停，仍可手动掀浪");
  wake();
});
reduced.addEventListener("change", () => {
  tideSwitch.checked = !reduced.matches;
  wake();
});

function setMoisture() {
  bed.moisture = damp.valueAsNumber / 100;
  dampLabel.value = bed.moisture > 0.63 ? "湿沙" : bed.moisture > 0.32 ? "微湿" : "干沙";
}
damp.addEventListener("input", () => {
  setMoisture();
  change();
});
setMoisture();

get("reset").addEventListener("click", () => {
  endStroke();
  cast = undefined;
  bed.reset();
  tide.reset();
  tide.step(bed, 0.4, true);
  seaDirty = true;
  waterTime = dryCheck = 0;
  if (rotate.getAttribute("aria-pressed") === "true") rotate.click();
  view?.clear();
  placing = false;
  clearAim();
  keyboardPoint = initialPoint;
  spots = { ...homes };
  parked = { ...spots };
  delete parked.stick;
  tool = "stick";
  recheckTools();
  welcome.hidden = false;
  change();
  describe("海滩已重铺，桶也清空了");
});

function setLive(active: boolean, message = "") {
  live = active;
  stage.dataset.render = active ? "live" : "static";
  fallback.hidden = active;
  fallback.textContent = message;
  if (active) canvas.tabIndex = 0;
  else canvas.removeAttribute("tabindex");
  settings.disabled = !active;
  seaTools.disabled = !active;
  updateTools();
}

try {
  view = new SandView(canvas, tide);
  setLive(true);
  describe("用木棍轻点海面，或按 W 掀浪");
  change();
} catch (error) {
  console.warn("Sand table unavailable:", error);
  setLive(false, "当前环境无法启动三维沙盘");
  describe("三维预览不可用");
}

if (view) {
  setupNavigation(canvas, view, {
    rotate, reset: get<HTMLButtonElement>("home-view"),
    closer: get<HTMLButtonElement>("closer"), farther: get<HTMLButtonElement>("farther"),
  }, {
    suspend: () => {
      // A pinch keeps the first touch captured until both fingers are released.
      stroke = undefined;
      placing = false;
      updateTools();
      clearAim();
    },
    refresh: clearAim,
    start: startPointer,
  });
  const resizeObserver = new ResizeObserver(() => {
    if (!live) return;
    view?.resize();
    wake();
  });
  resizeObserver.observe(stage);
  canvas.addEventListener("webglcontextlost", event => {
    event.preventDefault();
    cancelAnimationFrame(frame);
    frame = 0;
    endStroke();
    cast = undefined;
    placing = false;
    setLive(false, "三维画面暂时中断，沙盘状态仍保留");
    describe("等待图形恢复");
  });
  canvas.addEventListener("webglcontextrestored", () => {
    setLive(true);
    if (view) view.resize();
    describe("沙盘已恢复");
    change();
  });
}
