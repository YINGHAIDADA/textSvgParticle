import type { SvgAsset } from "./svg";

const MASK_SCALE = 1.5;
const MAX_SAMPLES = 24_000;
export const VERTEX_FLOATS = 12;

export type Figure =
  | { kind: "text"; element: HTMLElement; text: string }
  | { kind: "svg"; element: HTMLImageElement; asset: SvgAsset };

export interface ParticleCloud {
  data: Float32Array;
  count: number;
  figureCount: number;
  perspective: number;
}

function randomFrom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function font(element: HTMLElement) {
  const { fontSize, fontWeight, fontFamily } = getComputedStyle(element);
  return `${fontWeight} ${fontSize} ${fontFamily}`;
}

export function fitFigure(figure: Figure, width: number, height: number) {
  if (figure.kind === "svg") {
    const w = Math.min(width * .68, 640, height * .64 * figure.asset.ratio);
    figure.element.style.width = `${w}px`;
    figure.element.style.height = `${w / figure.asset.ratio}px`;
    return;
  }
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  const size = Math.min(196, height * .43, width * .32);
  figure.element.style.fontSize = `${size}px`;
  ctx.font = font(figure.element);
  const measured = ctx.measureText(figure.text).width;
  if (measured > width * .74) figure.element.style.fontSize = `${size * width * .74 / measured}px`;
}

function makeMask(figure: Figure) {
  const { width, height } = figure.element.getBoundingClientRect();
  const pad = Math.ceil(height * .15);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil((width + 2 * pad) * MASK_SCALE));
  canvas.height = Math.max(1, Math.ceil((height + 2 * pad) * MASK_SCALE));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Cannot create the figure mask.");
  ctx.scale(MASK_SCALE, MASK_SCALE);
  ctx.translate(pad, pad);
  if (figure.kind === "svg") {
    ctx.drawImage(figure.asset.image, 0, 0, width, height);
  } else {
    ctx.font = font(figure.element);
    ctx.direction = getComputedStyle(figure.element).direction === "rtl" ? "rtl" : "ltr";
    ctx.textAlign = "left";
    ctx.fillStyle = "#fff";
    const metric = ctx.measureText(figure.text);
    const ascent = metric.fontBoundingBoxAscent ?? metric.actualBoundingBoxAscent;
    const descent = metric.fontBoundingBoxDescent ?? metric.actualBoundingBoxDescent;
    ctx.fillText(figure.text, 0, (height + ascent - descent) / 2);
  }
  return { width, height, pad, pixels: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}

export function buildCloud(
  figure: Figure | null, stageWidth: number, stageHeight: number, seed: number,
): ParticleCloud {
  const random = randomFrom(seed);
  const movement = randomFrom(seed ^ 0x79c842de);
  const mask = figure ? makeMask(figure) : null;
  const solid: number[] = [];
  const outline: number[] = [];
  if (mask) {
    const { data, width, height } = mask.pixels;
    const isSolid = (i: number) => data[4 * i + 3] > 127;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!isSolid(i)) continue;
        solid.push(i);
        if (x < 2 || x >= width - 2 || y < 2 || y >= height - 2 ||
          !isSolid(i - 2) || !isSolid(i + 2) || !isSolid(i - 2 * width) || !isSolid(i + 2 * width)) {
          outline.push(i);
        }
      }
    }
  }
  const fillBudget = .62 * solid.length / (MASK_SCALE * MASK_SCALE);
  const edgeBudget = 2.3 * outline.length / 3;
  const shrink = Math.min(1, MAX_SAMPLES / (fillBudget + edgeBudget));
  const fill = Math.round(fillBudget * shrink);
  const figureCount = fill + Math.round(edgeBudget * shrink);
  const stars = Math.round(140 + stageWidth * stageHeight / 2600);
  const data = new Float32Array((figureCount + stars) * VERTEX_FLOATS);
  const scatter = Math.max(stageWidth, stageHeight);
  let offset = 0;
  if (mask) {
    for (let i = 0; i < figureCount; i++) {
      const onEdge = i >= fill;
      const candidates = onEdge ? outline : solid;
      // Uniform sampling with replacement from opaque pixels is equivalent to rejection sampling.
      const pixel = candidates[Math.floor(random() * candidates.length)];
      const x = (pixel % mask.pixels.width + random()) / MASK_SCALE - mask.pad - mask.width / 2;
      const y = (Math.floor(pixel / mask.pixels.width) + random()) / MASK_SCALE - mask.pad - mask.height / 2;
      const depth = random() - .5;
      const free = random() < .08;
      const angle = random() * Math.PI * 2;
      const radius = scatter * (.12 + .59 * Math.sqrt(random()));
      data.set([
        x, y, depth * mask.height * .2, free ? 2 : 1,
        Math.cos(angle) * radius, Math.sin(angle) * radius,
        .56 + Math.pow(random(), 3) * .93 + (onEdge ? .12 : 0),
        (onEdge ? 1.05 : .46) * (.36 + random() * .54 + .10 * depth),
        random(), random(), movement(), movement(),
      ], offset);
      offset += VERTEX_FLOATS;
    }
  }
  // Use a separate stream so changing the input leaves the background stars in place.
  const sky = randomFrom(seed ^ 0x34e7d901);
  for (let i = 0; i < stars; i++) {
    data.set([
      0, 0, 0, 0,
      (sky() - .5) * stageWidth, (sky() - .5) * stageHeight,
      .35 + Math.pow(sky(), 3) * 1.1, .10 + sky() * .29,
      sky(), sky(), 0, 0,
    ], offset);
    offset += VERTEX_FLOATS;
  }
  return {
    data, count: figureCount + stars, figureCount,
    perspective: 3.4 * Math.max(mask?.width ?? 0, mask?.height ?? 0, 1),
  };
}
