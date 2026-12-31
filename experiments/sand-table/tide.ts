import { CELL, COLUMNS, HALF_DEPTH, HALF_WIDTH, ROWS } from "./sand.ts";
import type { SandBed } from "./sand.ts";

const COUNT = COLUMNS * ROWS;
const SEA_LEVEL = 0.355;
const MAX_WAVES = 4;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
interface Surge { x: number; z: number; age: number; width: number }

/** Shallow-water approximation: moving crests, then flood only low cells connected to the sea. */
export class Tide {
  readonly level = new Float32Array(COUNT);
  readonly depth = new Float32Array(COUNT);
  readonly foam = new Float32Array(COUNT);
  private readonly queue = new Uint16Array(COUNT);
  private readonly waves: Surge[] = [];
  time = 0;

  get active(): boolean { return this.waves.length > 0; }

  reset(): void {
    this.time = 0;
    this.waves.length = 0;
    this.foam.fill(0);
  }

  raise(x = 0, z = -HALF_DEPTH, broad = false): void {
    if (this.waves.length === MAX_WAVES) this.waves.shift();
    this.waves.push({ x, z: Math.min(z, -1.2), age: 0, width: broad ? 5.7 : 1.32 });
  }

  step(bed: SandBed, dt: number, still = false): void {
    if (!still) this.time += dt;
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const wave = this.waves[i];
      wave.age += dt;
      if (wave.age > 4.4) this.waves.splice(i, 1);
    }

    const t = this.time;
    const swell = SEA_LEVEL + 0.021 * Math.sin(t * 1.07) + 0.009 * Math.sin(t * 0.41);
    for (let col = 0; col < COLUMNS; col++) {
      const x = col * CELL - HALF_WIDTH;
      const bend = 0.27 * Math.sin(x * 1.3 + t * 0.66) + 0.12 * Math.cos(x * 2.3 - t * 0.52);
      for (let row = 0; row < ROWS; row++) {
        const i = row * COLUMNS + col;
        const z = row * CELL - HALF_DEPTH;
        const phase = 2.65 * (z + bend) - t * 2.18;
        const swellHeight = 0.031 * Math.sin(phase) + 0.012 * Math.sin(phase * 1.88 + x * 0.87 + t * 0.33)
          + 0.008 * Math.sin(z * 8.6 - x * 1.7 - t * 3.4);
        // The wave carries a lower sheet of water behind its crest so it can run up the beach.
        let lift = 0;
        let breaking = 0;
        for (const wave of this.waves) {
          const side = (x - wave.x) / (wave.width + wave.age * 0.45);
          const behind = wave.z + wave.age * 2.55 - z - side * side * 0.65 + bend * 0.48;
          if (behind < -0.74 || Math.abs(side) > 2.6) continue;
          const crest = Math.exp(-behind * behind * 5.8);
          const reach = clamp((behind + 0.40) * 2.4);
          const power = Math.exp(-side * side * 0.72) * clamp((4.15 - wave.age) * 0.65);
          lift += (0.28 * reach + crest * 0.16) * power;
          breaking += crest * power;
        }
        this.level[i] = swell + swellHeight + Math.min(0.52, lift);
        this.foam[i] = Math.max(this.foam[i] - dt * 1.65, clamp(breaking + 0.28 * clamp((swellHeight - 0.028) * 80)));
      }
    }

    // A closed pit inland stays dry; digging through the ridge opens a channel.
    const { level, depth, queue } = this;
    depth.fill(0);
    let end = 0;
    const flood = (i: number) => {
      if (depth[i] !== 0) return;
      const d = level[i] - bed.heights[i];
      if (d <= 0.003) return;
      depth[i] = d;
      queue[end++] = i;
    };
    for (let i = 0; i < COLUMNS; i++) flood(i);
    for (let head = 0; head < end; head++) {
      const i = queue[head];
      if (i >= COLUMNS) flood(i - COLUMNS);
      if (i < COUNT - COLUMNS) flood(i + COLUMNS);
      if (i % COLUMNS > 0) flood(i - 1);
      if (i % COLUMNS < COLUMNS - 1) flood(i + 1);
    }

    const uptake = 1 - Math.exp(-dt * 7.4);
    for (let i = 0; i < COUNT; i++) {
      const wet = bed.wetness[i];
      if (depth[i] > 0) {
        bed.wetness[i] = wet + (1 - wet) * uptake;
        if (depth[i] < 0.042) this.foam[i] = Math.max(this.foam[i], (0.042 - depth[i]) * 19);
      } else {
        this.foam[i] = 0;
        bed.wetness[i] = Math.max(0, wet - dt * 0.033);
      }
    }
  }
}
