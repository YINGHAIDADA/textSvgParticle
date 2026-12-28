export const feelGroups = [
  {
    label: "鼠标扫过",
    controls: [
      { key: "trailForce", label: "整体带动", min: 0, max: 45, step: 1, unit: " px", initial: 5 },
      { key: "scatterDistance", label: "散开距离", min: 0, max: 120, step: 1, unit: " px", initial: 40 },
      { key: "scatterShare", label: "散开比例", min: 0, max: 100, step: 1, unit: "%", initial: 38 },
      { key: "trailReach", label: "扫过范围", min: 12, max: 100, step: 1, unit: " px", initial: 28 },
      { key: "returnTime", label: "归位时间", min: .25, max: 2.4, step: .05, unit: " s", initial: .85 },
      { key: "pointerFollow", label: "指针跟随", min: 8, max: 60, step: 1, unit: " /s", initial: 32 },
    ],
  },
  {
    label: "悬停与按压",
    controls: [
      { key: "hoverForce", label: "悬停推力", min: 0, max: 36, step: 1, unit: " px", initial: 4 },
      { key: "hoverReach", label: "悬停范围", min: 12, max: 130, step: 1, unit: " px", initial: 38 },
      { key: "rippleForce", label: "波纹力度", min: 0, max: 200, step: 1, unit: "%", initial: 65 },
      { key: "rippleSpeed", label: "波纹速度", min: .4, max: 4, step: .1, unit: " /s", initial: 1.8 },
    ],
  },
  {
    label: "待机与入场",
    controls: [
      { key: "idleDrift", label: "待机漂浮", min: 0, max: 220, step: 5, unit: "%", initial: 100 },
      { key: "gatherTime", label: "聚拢时长", min: .4, max: 3.2, step: .05, unit: " s", initial: 1.45 },
    ],
  },
] as const;

const controls = feelGroups.flatMap(group => [...group.controls]);
type FeelKey = (typeof controls)[number]["key"];
export type Feel = Record<FeelKey, number>;

export const defaultFeel = Object.fromEntries(controls.map(({ key, initial }) => [key, initial])) as Feel;
export const feelPresets = {
  default: defaultFeel,
  soft: { ...defaultFeel, trailForce: 2, scatterDistance: 24, scatterShare: 24, trailReach: 23, hoverForce: 2, rippleForce: 45 },
  dust: { ...defaultFeel, scatterDistance: 76, scatterShare: 63, trailReach: 35, returnTime: 1.25, idleDrift: 130 },
} satisfies Record<string, Feel>;

export function normalizeFeel(input: unknown): Feel {
  const result = { ...defaultFeel };
  if (!input || typeof input !== "object") return result;
  const values = input as Record<string, unknown>;
  for (const { key, min, max, step } of controls) {
    const value = values[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const rounded = min + Math.round((value - min) / step) * step;
    result[key] = Math.min(max, Math.max(min, Number(rounded.toFixed(2))));
  }
  return result;
}

export function sameFeel(a: Feel, b: Feel) {
  return controls.every(({ key }) => a[key] === b[key]);
}
