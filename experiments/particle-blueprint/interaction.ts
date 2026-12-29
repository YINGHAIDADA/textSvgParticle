import { MAX_RIPPLES, MAX_TRAIL } from "./shaders";

type Point = { x: number; y: number };
type Segment = { start: Point; end: Point; started: number; ended: number };
const PRESS_LIFETIME = 3.8;

export class Interaction {
  readonly path = new Float32Array(MAX_TRAIL * 4);
  readonly when = new Float32Array(MAX_TRAIL * 2);
  readonly taps = new Float32Array(MAX_RIPPLES * 3);
  readonly cursor = new Float32Array(4);
  private target: Point = { x: 0, y: 0 };
  private active = false;
  private segments: Segment[] = [];
  private current?: Segment;
  private presses: { point: Point; at: number }[] = [];
  weight = 0;

  constructor() {
    this.clear();
  }

  clear() {
    this.active = false;
    this.target = { x: 0, y: 0 };
    this.current = undefined;
    this.segments = [];
    this.presses = [];
    this.path.fill(0);
    this.when.fill(-1);
    this.taps.fill(-1);
    this.cursor.fill(0);
    this.weight = 0;
  }

  move(point: Point) {
    if (!this.active && this.weight < .05) {
      this.cursor[0] = point.x;
      this.cursor[1] = point.y;
    }
    this.target = point;
    this.active = true;
  }

  leave() {
    this.active = false;
    this.current = undefined;
  }

  press(point: Point, time: number) {
    this.presses.unshift({ point, at: time });
    this.presses.length = Math.min(this.presses.length, MAX_RIPPLES);
  }

  advance(time: number, dt: number, width: number, height: number, follow: number, returnTime: number) {
    const from = { x: this.cursor[0], y: this.cursor[1] };
    const smoothing = 1 - Math.exp(-follow * dt);
    this.cursor[0] += (this.target.x - from.x) * smoothing;
    this.cursor[1] += (this.target.y - from.y) * smoothing;
    this.weight += (Number(this.active) - this.weight) * (1 - Math.exp(-6 * dt));
    const tilt = 1 - Math.exp(-2.6 * dt);
    this.cursor[2] += ((this.active ? 2 * this.target.x / width : 0) - this.cursor[2]) * tilt;
    this.cursor[3] += ((this.active ? 2 * this.target.y / height : 0) - this.cursor[3]) * tilt;
    const to = { x: this.cursor[0], y: this.cursor[1] };
    if (this.active && Math.hypot(to.x - from.x, to.y - from.y) >= .2) {
      if (!this.current || time - this.current.started > .09) {
        this.current = { start: from, end: to, started: time - dt, ended: time };
        this.segments.unshift(this.current);
        this.segments.length = Math.min(this.segments.length, MAX_TRAIL);
      } else {
        this.current.end = to;
        this.current.ended = time;
      }
    } else {
      this.current = undefined;
    }
    const trailLifetime = .08 + 1.27 * returnTime;
    this.segments = this.segments.filter(segment => time - segment.ended < trailLifetime);
    this.presses = this.presses.filter(press => time - press.at < PRESS_LIFETIME);
    this.when.fill(-1);
    this.taps.fill(-1);
    this.segments.forEach(({ start, end, started, ended }, index) => {
      this.path.set([start.x, start.y, end.x, end.y], 4 * index);
      this.when.set([time - started, Math.max(0, time - ended)], 2 * index);
    });
    this.presses.forEach(({ point, at }, index) => {
      this.taps.set([point.x, point.y, Math.max(0, time - at)], 3 * index);
    });
  }
}
