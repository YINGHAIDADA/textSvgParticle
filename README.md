# 效果实验室

一个收录交互式视觉效果的实验室。首页是实验目录，每个实验都有可直接访问的独立页面。

## 本地运行

需要 Node.js 22.12+（或受 Vite 支持的更新版本）。

```sh
npm ci
npm run dev -- --port 5173
```

打开 <http://localhost:5173/> 查看实验目录。

```sh
npm run build       # TypeScript 检查 + 生产构建
npm run preview     # 预览生产构建
```

## 添加实验

1. 在 `experiments/<slug>/` 下创建 `index.html`，把实验自己的脚本、样式和素材放在同一目录。页面可参考 `experiments/particle-blueprint/`，借用 `src/lab-nav.css`，用 `../../` 链接回首页。
2. 在 `src/experiments.ts` 登记唯一的 `slug`（建议使用小写字母、数字和短横线）、标题、简介与标签。首页和 Vite 构建共用这份目录。
3. 如需封面，将 `preview.svg` 放在实验目录内；未提供时，卡片显示默认的网格背景。

实验地址为 `/experiments/<slug>/`。生产构建会输出独立的 `dist/experiments/<slug>/index.html`；部署时完整发布 `dist/`，无需配置单页应用的路径重写。资源使用相对路径，也可以将站点部署在子目录。

## 现有实验：粒子蓝图

从实验目录打开「粒子蓝图」，或直达 <http://localhost:5173/experiments/particle-blueprint/>。在「文字」模式编辑内容；在「SVG 图形」模式粘贴源码并点击「应用 SVG」，或直接上传 SVG 文件。移动指针带动粒子，单击或轻触产生扩散波纹，「重播聚拢」可重新播放入场。

「手感调节」提供 3 个预设和 12 个滑块，参数保存在当前浏览器。默认的「细腻散开」只轻微带动整体，扫过时让一部分粒子各自散开、错峰归位。「整体带动」与「散开距离／比例」可以独立调节；例如把整体带动设为 0，仍能看到星尘散开。除「聚拢时长」在下次重播时生效，其余参数即时预览。

### 实现与范围

- 使用 Canvas 2D 生成 1.5× Alpha 遮罩，分别采样填充和外缘／孔洞轮廓。文字按整行排版绘制，SVG 以隔离的浏览器图片解码；输入和处理都留在浏览器。
- 使用一批 WebGL 点绘制图形和背景星，支持延迟聚拢、深度与视差、闪烁、游离尘埃、悬停排斥、最多 28 段拖尾及 3 个按压波纹。没有逐帧重传顶点缓冲。
- 文字或 SVG 图片保留在无障碍树中。WebGL 不可用或上下文丢失时显示原图；减少动态效果模式保留静态背景星。
- SVG 支持常见路径、形状、内部引用和部分内嵌表现属性；不加载外链、脚本、嵌入图片或样式表。粒子使用 Alpha 形状，不保留原始颜色。

### 图纸字形

粒子蓝图界面采用 [霞鹜文楷 v1.530](https://github.com/lxgw/LxgwWenKai/releases/tag/v1.530) 的本地 WOFF2 子集，许可见 `public/fonts/OFL-LXGW.txt`。粒子采样仍使用系统字体。文案若加入新字，可使用 `fonttools[woff]` 和官方 Regular／Medium TTF 文件重新生成字库：

```sh
python scripts/subset-draft-font.py LXGWWenKai-Regular.ttf LXGWWenKai-Medium.ttf
```
