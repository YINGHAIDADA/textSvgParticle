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
  {
    slug: "ink-reveal",
    title: "墨水显影",
    description: "在宣纸上落雨、泼染、拨流。循着湿痕找出双鲤与荷花，集齐三处画眼。",
    tags: ["WebGL", "水墨", "指尖交互"],
  },
  {
    slug: "sand-table",
    title: "潮汐沙盘",
    description: "用木棍拉出一道沟，铲沙装桶，再把沙堡倒扣出来。敲一槌，松散的沙会沿坡滑落。",
    tags: ["Three.js", "沙流模拟", "沙雕工具"],
  },
];

export function experimentPath(slug: string): string {
  return `experiments/${slug}/`;
}
