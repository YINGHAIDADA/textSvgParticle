import type { Stamp } from "./renderer";

export interface Point { x: number; y: number }
export type Method = "rain" | "wash" | "swirl";
export type PulseKind = 1 | 2 | 3;

export interface Stroke {
  point: Point;
  outlet: Point;
  time: number;
  lastMark: number;
  settled: number;
  heading: Point;
  speed: number;
  method: Method;
}

interface GestureOutput {
  stamp(stamp: Stamp): void;
  pulse(point: Point, strength: number, kind: PulseKind): void;
}

export const methods = {
  rain: { name: "落雨", hint: "轻点起涟漪，慢慢拖出一串雨珠。", target: 20 },
  wash: { name: "泼染", hint: "按住推水，快甩松手，水花会飞出去。", target: 32 },
  swirl: { name: "拨流", hint: "趁湿沿边打圈，把已有的水卷到别处。", target: 46 },
} satisfies Record<Method, { name: string; hint: string; target: number }>;

const ratio = 0.65;
export const clamp = (n: number) => Math.max(0, Math.min(1, n));
const add = (point: Point, x: number, y: number): Point => ({ x: point.x + x, y: point.y + y / ratio });
const zero = { x: 0, y: 0 };

function emit(out: GestureOutput, point: Point, amount: number, radius: number, direction = zero,
  curl = 0, spread = 0, rough = 0): void {
  if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;
  out.stamp({ ...point, amount, radius, vx: direction.x, vy: direction.y / ratio, curl, spread, rough });
}

export function begin(out: GestureOutput, point: Point, time: number, method: Method): Stroke {
  switch (method) {
    case "rain":
      emit(out, point, 0.79, 0.030, zero, 0, 0.11, 0.37);
      out.pulse(point, 0.83, 1);
      break;
    case "wash":
      emit(out, point, 0.90, 0.046, zero, 0.12, 0.16, 0.43);
      out.pulse(point, 0.8, 2);
      break;
    case "swirl":
      emit(out, point, 0, 0.085, zero, 0.70, 0, 0);
      break;
    default: {
      const exhaustive: never = method;
      throw new Error(`Unknown ink tool: ${exhaustive}`);
    }
  }
  return { point, outlet: point, time, lastMark: time, settled: time, heading: zero, speed: 0, method };
}

export function follow(out: GestureOutput, stroke: Stroke, point: Point, now: number): void {
  const dx = point.x - stroke.point.x;
  const dy = (point.y - stroke.point.y) * ratio;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.0025) return;

  const speed = distance / Math.max(0.010, (now - stroke.time) / 1000);
  const brisk = clamp(speed / 0.86);
  const heading = { x: dx / distance, y: dy / distance };
  const turn = stroke.heading.x * heading.y - stroke.heading.y * heading.x;
  const curl = -(Math.sign(turn) || 1) * (0.12 + Math.abs(turn) * 0.36);
  const force = Math.min(1.25, speed);
  const velocity = { x: force * heading.x, y: force * heading.y };

  switch (stroke.method) {
    case "rain": {
      // Spatial spacing lets slow drags make distinct drops without flooding the whole sheet.
      const gap = Math.hypot(point.x - stroke.outlet.x, (point.y - stroke.outlet.y) * ratio);
      if (gap > 0.029) {
        const count = Math.min(8, Math.floor(gap / 0.031) || 1);
        const from = stroke.outlet;
        for (let i = 1; i <= count; i++) {
          const t = i / count;
          const drop = { x: from.x + (point.x - from.x) * t, y: from.y + (point.y - from.y) * t };
          emit(out, drop, 0.56, 0.024, zero, 0, 0.10, 0.4);
        }
        out.pulse(point, 0.47, 1);
        stroke.outlet = point;
      }
      break;
    }
    case "wash": {
      const count = Math.min(15, Math.ceil(distance / 0.016));
      for (let i = 1; i <= count; i++) {
        const t = i / count;
        emit(out, add(stroke.point, dx * t, dy * t),
          (0.29 - 0.13 * brisk) * Math.min(1, distance / (count * 0.009)),
          0.051 + brisk * 0.015, velocity, curl * (0.45 + brisk * 0.45), 0.11, 0.52);
      }
      if (brisk > 0.57 && now - stroke.lastMark > 105) {
        const wing = (Math.sin(now * 0.051) > 0 ? 1 : -1) * 0.052;
        emit(out, add(point, -heading.y * wing, heading.x * wing), 0.34, 0.013, velocity, curl, 0.06, 0.56);
        out.pulse(point, brisk * 0.53, 2);
        stroke.lastMark = now;
      }
      break;
    }
    case "swirl": {
      emit(out, point, 0, 0.099, velocity, curl * 2.45, 0, 0);
      if (now - stroke.lastMark > 140) {
        out.pulse(point, 0.5, 3);
        stroke.lastMark = now;
      }
      break;
    }
    default: {
      const exhaustive: never = stroke.method;
      throw new Error(`Unknown ink tool: ${exhaustive}`);
    }
  }
  stroke.point = point;
  stroke.time = now;
  stroke.settled = now;
  stroke.heading = heading;
  stroke.speed = speed;
}

export function hold(out: GestureOutput, stroke: Stroke, now: number): void {
  if (now - stroke.settled < (stroke.method === "rain" ? 280 : 140) || now - stroke.time < 110) return;
  stroke.settled = now;
  if (stroke.method === "swirl") {
    emit(out, stroke.point, 0, 0.090, zero, 0.64);
  } else if (stroke.method === "rain") {
    emit(out, stroke.point, 0.43, 0.029, zero, 0, 0.11, 0.39);
    out.pulse(stroke.point, 0.58, 1);
  } else {
    emit(out, stroke.point, 0.25, 0.050, zero, 0.16, 0.14, 0.45);
  }
}

export function finish(out: GestureOutput, stroke: Stroke, now: number): void {
  if (stroke.method !== "wash" || stroke.speed < 0.38 || now - stroke.time > 155) return;
  const { point, heading } = stroke;
  const energy = 0.49 + clamp(stroke.speed / 1.1) * 0.51;
  out.pulse(point, energy, 2);
  // Fan out detached droplets, tapering their size and reach along the direction of the flick.
  for (let i = 0; i < 13; i++) {
    const angle = (i / 12 - 0.5) * 2.45;
    const x = heading.x * Math.cos(angle) - heading.y * Math.sin(angle);
    const y = heading.y * Math.cos(angle) + heading.x * Math.sin(angle);
    const reach = (0.045 + ((i * 13 + 19) % 17) / 17 * 0.135) * energy;
    emit(out, add(point, x * reach, y * reach), 0.28 + (i % 3) * 0.13, 0.011 + (i % 4) * 0.003,
      { x: x * energy * 0.86, y: y * energy * 0.86 }, 0.23 * Math.sign(angle), 0.18, 0.65);
  }
}
