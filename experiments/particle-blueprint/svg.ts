export const MAX_SVG_BYTES = 256 * 1024;
const NS = "http://www.w3.org/2000/svg";
const XLINK = "http://www.w3.org/1999/xlink";
const tags = new Set(`svg g defs symbol use path rect circle ellipse line polyline polygon clipPath mask
  linearGradient radialGradient stop pattern title desc text tspan`.split(/\s+/));
const presentation = new Set(`fill fill-rule fill-opacity stroke stroke-width stroke-linecap stroke-linejoin
  stroke-dasharray stroke-dashoffset stroke-miterlimit stroke-opacity opacity clip-path clip-rule mask color
  stop-color stop-opacity font-family font-size font-style font-weight text-anchor dominant-baseline
  alignment-baseline letter-spacing visibility display vector-effect`.split(/\s+/));
const attributes = new Set(`id viewBox preserveAspectRatio width height x y dx dy x1 x2 y1 y2 cx cy r rx ry fx fy fr
  d points pathLength transform gradientTransform gradientUnits spreadMethod offset patternTransform
  patternUnits patternContentUnits clipPathUnits maskUnits maskContentUnits textLength lengthAdjust rotate`.split(/\s+/));
const localRef = /^#[\w.:-]+$/u;
const localPaint = /^url\(\s*(['"]?)#[\w.:-]+\1\s*\)$/iu;
const refTags = new Set(["use", "linearGradient", "radialGradient", "pattern"]);

export const DEFAULT_SVG = `<svg xmlns="${NS}" viewBox="0 0 320 320">
  <title>粒子图样</title>
  <path d="m96 107-57 53 57 53m128-106 57 53-57 53m-41-123-46 140" fill="none" stroke="white" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M119 60h1m72 0h1m-74 200h1m72 0h1" fill="none" stroke="white" stroke-width="19" stroke-linecap="round"/>
</svg>`;

export interface SvgAsset {
  image: HTMLImageElement;
  url: string;
  ratio: number;
  label: string;
}

function safePresentation(value: string) {
  // Disallow CSS escapes and functions other than colors and same-image references.
  return localPaint.test(value) || (
    /^[\w\s#.,%+-]+$/u.test(value) ||
    /^(?:rgba?|hsla?)\([\d.,%+\s/-]+\)$/iu.test(value)
  );
}

function copyElement(source: Element, document: XMLDocument, depth = 0): Element | null {
  const tag = source.localName;
  if (depth > 64 || !tags.has(tag) || (source.namespaceURI !== NS && source.namespaceURI !== null)) return null;
  const node = document.createElementNS(NS, tag);
  for (const attr of source.attributes) {
    const value = attr.value.trim();
    if (refTags.has(tag) && attr.localName === "href" &&
        (attr.namespaceURI === null || attr.namespaceURI === XLINK) && localRef.test(value)) {
      node.setAttribute("href", value);
    } else if (attr.namespaceURI === null && attributes.has(attr.name)) {
      node.setAttribute(attr.name, value);
    } else if (attr.namespaceURI === null && presentation.has(attr.name) && safePresentation(value)) {
      node.setAttribute(attr.name, value);
    }
  }
  // Inline presentation styles are common in vector exports; CSS rules are not imported.
  for (const declaration of (source.getAttribute("style") ?? "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (presentation.has(name) && safePresentation(value)) node.setAttribute(name, value);
  }
  for (const child of source.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const clean = copyElement(child as Element, document, depth + 1);
      if (clean) node.appendChild(clean);
    } else if ((child.nodeType === Node.TEXT_NODE || child.nodeType === Node.CDATA_SECTION_NODE) &&
      ["title", "desc", "text", "tspan"].includes(tag)) {
      node.appendChild(document.createTextNode(child.textContent ?? ""));
    }
  }
  return node;
}

function dimension(value: string | null) {
  return value && /^\+?(?:\d+(?:\.\d*)?|\.\d+)(?:px)?$/u.test(value) ? parseFloat(value) : 0;
}

export async function loadSvg(text: string): Promise<SvgAsset> {
  if (new Blob([text]).size > MAX_SVG_BYTES) throw new Error("SVG 超过 256 KB。");
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(text)) throw new Error("SVG 不能包含文档类型或实体声明。");
  const parsed = new DOMParser().parseFromString(text, "image/svg+xml");
  const source = parsed.documentElement;
  if (source.localName !== "svg" || parsed.querySelector("parsererror")) throw new Error("请输入完整、有效的 SVG。");
  if (source.querySelectorAll("*").length > 2500) throw new Error("SVG 元素过多，请简化图形后重试。");
  const output = document.implementation.createDocument(null, null);
  const root = copyElement(source, output);
  if (!root || !root.querySelector("path, rect, circle, ellipse, polygon, polyline, line, use, text")) {
    throw new Error("没有找到可预览的矢量图形。");
  }
  const box = root.getAttribute("viewBox")?.trim().split(/[\s,]+/u).map(Number);
  const viewBox = box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box : null;
  const naturalWidth = dimension(root.getAttribute("width"));
  const naturalHeight = dimension(root.getAttribute("height"));
  const width = naturalWidth || (naturalHeight && viewBox ? naturalHeight * viewBox[2] / viewBox[3] : viewBox?.[2]) || 300;
  const height = naturalHeight || (naturalWidth && viewBox ? naturalWidth * viewBox[3] / viewBox[2] : viewBox?.[3]) || 150;
  const ratio = width / height;
  if (!Number.isFinite(ratio) || ratio < 1 / 200 || ratio > 200) throw new Error("SVG 的宽高比例超出预览范围。");
  if (!viewBox) root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  // Bound the standalone image viewport without changing its aspect ratio.
  const scale = 1024 / Math.max(width, height);
  root.setAttribute("width", `${width * scale}`);
  root.setAttribute("height", `${height * scale}`);
  const title = Array.from(root.children).find(child => child.localName === "title");
  const label = title?.textContent?.trim().slice(0, 100) || "自定义 SVG 图形";
  const svg = new XMLSerializer().serializeToString(root);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return { image, url, ratio, label };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("浏览器无法读取这份 SVG。");
  }
}
