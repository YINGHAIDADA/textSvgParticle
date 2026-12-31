export const CELL = 0.08;
export const COLUMNS = 151;
export const ROWS = 111;
export const HALF_WIDTH = (COLUMNS - 1) * CELL / 2;
export const HALF_DEPTH = (ROWS - 1) * CELL / 2;
export const SHOVEL_CAPACITY = 32;
const COUNT = COLUMNS * ROWS;
const NOMINAL_DEPTH = 0.43;

export interface Point { x: number; z: number }
export type Mold = "tower" | "fort";

export const MOLDS = {
  tower: { label: "潮汐塔", radius: 0.70, capacity: 150 },
  fort: { label: "四角堡", radius: 0.67, capacity: 150 },
} satisfies Record<Mold, { label: string; radius: number; capacity: number }>;

type Visit = (index: number, x: number, z: number, r: number) => void;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const INITIAL_VOLUME = NOMINAL_DEPTH * COUNT;

function shape(mold: Mold, x: number, z: number): number {
  const ax = Math.abs(x), az = Math.abs(z);
  switch (mold) {
    case "tower": {
      const r = Math.hypot(x, z);
      if (r >= 1) return 0;
      const angle = Math.atan2(z, x);
      const crenel = Math.cos(7 * angle) > 0.05 && r > 0.55 && r < 0.83;
      return r > 0.84 ? (1 - r) / 0.16 * 0.68 : 0.78 + (crenel ? 0.25 : 0);
    }
    case "fort": {
      const edge = Math.max(ax, az);
      if (edge >= 1) return 0;
      const corner = Math.min(ax, az) > 0.48 && edge < 0.88;
      const parapet = edge > 0.59 && edge < 0.86;
      return (0.40 + (parapet ? 0.37 : 0) + (corner ? 0.38 : 0)) * Math.min(1, (1 - edge) * 7);
    }
    default: {
      const exhaustive: never = mold;
      throw new Error(`Unknown sand mold: ${exhaustive}`);
    }
  }
}

export class SandBed {
  readonly heights = new Float32Array(COUNT);
  // Fraction of the remaining pore space filled by seawater, independent of the dry-bed slider.
  readonly wetness = new Float32Array(COUNT);
  private readonly bonded = new Float32Array(COUNT);
  private readonly delta = new Float32Array(COUNT);
  private readonly wetDelta = new Float32Array(COUNT);
  private readonly mobile = new Float32Array(COUNT);
  private load = 0;
  private loadWet = 0;
  private chargeWet = 0;
  charge = 0;
  moisture = 0.76;

  constructor() {
    this.reset(true);
  }

  reset(starter = false): void {
    this.load = 0;
    this.charge = 0;
    this.loadWet = this.chargeWet = 0;
    this.bonded.fill(0);
    this.wetness.fill(0);
    let total = 0;
    for (let j = 0; j < ROWS; j++) {
      const z = j * CELL - HALF_DEPTH;
      for (let i = 0; i < COLUMNS; i++) {
        const x = i * CELL - HALF_WIDTH;
        const dune = Math.exp(-((x + 3.5) ** 2 * 0.26 + (z - 0.45) ** 2 * 0.49));
        const bar = Math.exp(-((x - 3.4) ** 2 * 0.16 + (z - 0.28) ** 2 * 0.48));
        const beach = clamp((-z + 0.18 * Math.sin(x * 1.4) + 0.26 * Math.cos(x * 0.9)) / HALF_DEPTH, 0, 1);
        const ripples = 0.028 * Math.sin(z * 4.2 + x * 1.15 + 0.65 * Math.cos(x * 1.7)) *
          (0.54 + 0.46 * Math.sin(z * 0.49 + 3));
        const grain = 0.007 * Math.sin(i * 68.3 + j * 18.2) + 0.004 * Math.cos(i * 13.2 - j * 7.3);
        const h = NOMINAL_DEPTH - beach * 0.38 + grain + (starter ? 0.17 * dune + 0.10 * bar + ripples : 0);
        this.heights[j * COLUMNS + i] = h;
        total += h;
      }
    }
    const reserve = starter ? MOLDS.tower.capacity : 0;
    const balance = (total + reserve - INITIAL_VOLUME) / COUNT;
    for (let i = 0; i < COUNT; i++) this.heights[i] -= balance;
    if (starter) {
      this.charge = reserve;
      this.cast({ x: 2.45, z: -0.75 }, "tower");
    }
  }

  sample({ x, z }: Point, field = this.heights): number {
    const u = clamp((x + HALF_WIDTH) / CELL, 0, COLUMNS - 1);
    const v = clamp((z + HALF_DEPTH) / CELL, 0, ROWS - 1);
    const i = Math.floor(u), j = Math.floor(v);
    const k = Math.min(i + 1, COLUMNS - 1), l = Math.min(j + 1, ROWS - 1);
    return lerp(lerp(field[j * COLUMNS + i], field[j * COLUMNS + k], u - i),
      lerp(field[l * COLUMNS + i], field[l * COLUMNS + k], u - i), v - j);
  }

  private damp(wet: number): number {
    return lerp(this.moisture, 1, wet);
  }

  groove(point: Point, radius: number, direction: Point): number {
    let removed = 0;
    let water = 0;
    this.visit(point, radius, (i, _x, _z, r) => {
      this.bonded[i] *= 0.22 + 0.78 * r * r;
      const moved = Math.min(this.heights[i], 0.135 * (1 - r ** 1.5));
      removed += moved;
      water += moved * this.wetness[i];
      this.heights[i] -= moved;
      this.bonded[i] = Math.min(this.bonded[i], this.heights[i]);
    });
    const berm = (x: number, z: number, r: number) => {
      const shoulder = Math.abs(direction.x * z - direction.z * x) / radius;
      return Math.max(0, 1 - Math.abs(r - 0.72) * 3.8) * (0.15 + Math.min(1, shoulder) ** 2);
    };
    this.deposit(point, radius * 2.05, removed, berm, removed ? water / removed : 0);
    return removed;
  }

  get shovelLoad(): number { return this.load; }
  get shovelWetness(): number { return this.loadWet; }
  get bucketWetness(): number { return this.chargeWet; }

  scoop(point: Point, radius: number): number {
    if (this.load > 0) return 0;
    const available = (i: number, r: number) => Math.min(this.heights[i], 0.30 * (1 - r * r));
    let sum = 0;
    let water = 0;
    this.visit(point, radius, (i, _x, _z, r) => {
      const amount = available(i, r);
      sum += amount;
      water += amount * this.wetness[i];
    });
    if (sum <= 0) return 0;
    const fraction = Math.min(1, SHOVEL_CAPACITY / sum);
    this.visit(point, radius, (i, _x, _z, r) => {
      this.heights[i] -= available(i, r) * fraction;
      this.bonded[i] = Math.min(this.bonded[i], this.heights[i]) * (0.43 + 0.57 * r);
    });
    this.load = Math.min(sum, SHOVEL_CAPACITY);
    this.loadWet = water / sum;
    return this.load;
  }

  unloadShovel(point: Point): number {
    const amount = this.load;
    const wet = this.loadWet;
    // A wet shovelful falls in a few cohesive lobes rather than a loose cone.
    const pile = (x: number, z: number, r: number) =>
      Math.max(0, 1 - r) ** (1.65 - wet * 0.72) *
      (1 + wet * 0.42 * Math.sin(17 * x + 4 * z) * Math.cos(19 * z));
    if (!this.deposit(point, 0.59 - 0.12 * wet, amount, pile, wet)) return 0;
    this.load = 0;
    this.loadWet = 0;
    return amount;
  }

  fillBucket(mold: Mold): number {
    const amount = Math.min(this.load, this.freeSpace(mold));
    if (amount <= 0) return 0;
    this.chargeWet = (this.charge * this.chargeWet + amount * this.loadWet) / (this.charge + amount);
    this.charge += amount;
    this.load -= amount;
    if (this.load === 0) this.loadWet = 0;
    return amount;
  }

  freeSpace(mold: Mold): number {
    return Math.max(0, MOLDS[mold].capacity - this.charge);
  }

  canCast(point: Point, mold: Mold): boolean {
    if (this.charge < 1 || Math.abs(point.x) > HALF_WIDTH - MOLDS[mold].radius - CELL * 2 ||
        Math.abs(point.z) > HALF_DEPTH - MOLDS[mold].radius - CELL * 2) return false;
    let blocked = false;
    this.visit(point, MOLDS[mold].radius * 1.05, i => { if (this.bonded[i] > 0.19) blocked = true; }, mold === "fort");
    return !blocked;
  }

  cast(point: Point, mold: Mold): boolean {
    if (!this.canCast(point, mold)) return false;
    const { radius } = MOLDS[mold];
    this.deposit(point, radius, this.charge, (x, z) => shape(mold, x / radius, z / radius), this.chargeWet, true);
    this.charge = 0;
    this.chargeWet = 0;
    return true;
  }

  smash(point: Point, radius: number): number {
    let removed = 0;
    let water = 0;
    this.visit(point, radius * 1.65, (i, _x, _z, r) => {
      this.bonded[i] *= Math.max(0, (r - 0.48) * 1.92);
      if (r >= 0.64) return;
      const strength = 1 - (r / 0.64) ** 2;
      const amount = this.heights[i] * 0.62 * strength;
      this.heights[i] -= amount;
      removed += amount;
      water += amount * this.wetness[i];
      this.bonded[i] = Math.min(this.bonded[i], this.heights[i]);
    });
    this.deposit(point, radius * 1.94, removed, (x, z, r) =>
      Math.max(0, 1 - Math.abs(r - 0.65) * 3.6) * (0.8 + 0.2 * Math.cos(Math.atan2(z, x) * 5)),
      removed ? water / removed : 0);
    return removed;
  }

  relax(): number {
    const slope = CELL * (0.43 + 0.34 * this.moisture);
    // At most eight neighbors exchange material in a step. Keep the sum of
    // the exchange coefficients below one to avoid a checkerboard instability.
    const drag = 0.115 - this.moisture * 0.041;
    this.delta.fill(0);
    this.wetDelta.fill(0);
    for (let i = 0; i < COUNT; i++) this.mobile[i] = Math.max(0, this.heights[i] - this.bonded[i]);
    let activity = 0;
    const flux = (a: number, b: number, limit: number) => {
      const diff = this.heights[a] - this.heights[b];
      if (Math.abs(diff) <= limit + 0.0009) return;
      const high = diff > 0 ? a : b, low = diff > 0 ? b : a;
      const wet = this.wetness[high];
      const excess = Math.abs(diff) - limit * (1 + 1.18 * wet * wet);
      if (excess < 0.0009) return;
      const moved = Math.min(this.mobile[high], excess * drag * (1 - 0.69 * wet));
      this.mobile[high] -= moved;
      this.delta[high] -= moved;
      this.delta[low] += moved;
      this.wetDelta[high] -= moved * wet;
      this.wetDelta[low] += moved * wet;
      activity += moved;
    };
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLUMNS; i++) {
        const k = j * COLUMNS + i;
        if (i + 1 < COLUMNS) flux(k, k + 1, slope);
        if (j + 1 === ROWS) continue;
        flux(k, k + COLUMNS, slope);
        if (i + 1 < COLUMNS) flux(k, k + COLUMNS + 1, slope * Math.SQRT2);
        if (i > 0) flux(k, k + COLUMNS - 1, slope * Math.SQRT2);
      }
    }
    for (let i = 0; i < COUNT; i++) {
      if (!this.delta[i] && !this.wetDelta[i]) continue;
      const height = this.heights[i];
      const next = Math.max(0, height + this.delta[i]);
      this.wetness[i] = next > 1e-6 ? clamp((height * this.wetness[i] + this.wetDelta[i]) / next, 0, 1) : 0;
      this.heights[i] = next;
    }
    return activity;
  }

  private visit(point: Point, radius: number, visit: Visit, square = false): void {
    const left = Math.max(0, Math.ceil((point.x - radius + HALF_WIDTH) / CELL));
    const right = Math.min(COLUMNS - 1, Math.floor((point.x + radius + HALF_WIDTH) / CELL));
    const top = Math.max(0, Math.ceil((point.z - radius + HALF_DEPTH) / CELL));
    const bottom = Math.min(ROWS - 1, Math.floor((point.z + radius + HALF_DEPTH) / CELL));
    for (let j = top; j <= bottom; j++) {
      const z = j * CELL - HALF_DEPTH - point.z;
      for (let i = left; i <= right; i++) {
        const x = i * CELL - HALF_WIDTH - point.x;
        const r2 = x * x + z * z;
        if (!square && r2 > radius * radius) continue;
        visit(j * COLUMNS + i, x, z, Math.sqrt(r2) / radius);
      }
    }
  }

  private deposit(point: Point, radius: number, volume: number, weight: (x: number, z: number, r: number) => number,
    wet: number, compact = false): boolean {
    if (volume <= 0) return false;
    let sum = 0;
    this.visit(point, radius, (_i, x, z, r) => { sum += weight(x, z, r); }, true);
    if (sum === 0) return false;
    this.visit(point, radius, (i, x, z, r) => {
      const added = volume * weight(x, z, r) / sum;
      if (added <= 0) return;
      const height = this.heights[i];
      if (compact && added > 0.001) {
        const bond = 0.06 + this.damp(Math.max(wet, this.wetness[i] * 0.42)) * 0.94;
        this.bonded[i] = Math.max(this.bonded[i], height + added * bond);
      }
      this.wetness[i] = (height * this.wetness[i] + added * wet) / (height + added);
      this.heights[i] = height + added;
    }, true);
    return true;
  }
}
