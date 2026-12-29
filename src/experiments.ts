interface Experiment {
  slug: string;
  title: string;
  description: string;
  tags: readonly string[];
}

export const experiments: readonly Experiment[] = [
  {
    slug: "particle-blueprint",
    title: "粒子蓝图",
    description: "把文字或 SVG 变成星尘。移动指针拨散粒子，单击或轻触激起扩散波纹。",
    tags: ["WebGL", "Canvas 2D", "文字 / SVG"],
  },
];

export function experimentPath(slug: string): string {
  return `experiments/${slug}/`;
}
