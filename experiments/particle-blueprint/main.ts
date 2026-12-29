import "./style.css";
import { Starfield } from "./renderer";
import { DEFAULT_SVG, loadSvg, MAX_SVG_BYTES } from "./svg";
import type { SvgAsset } from "./svg";
import { setupTuner } from "./tuner";

function get<T extends HTMLElement>(id: string) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing preview element: ${id}`);
  return node as T;
}

const stage = get("stage");
const status = get("status");
const hint = get("stage-hint");
const text = get<HTMLInputElement>("text-input");
const svg = get<HTMLTextAreaElement>("svg-input");
const svgFile = get<HTMLInputElement>("svg-file");
const textSource = get("figure-text");
const defaultText = text.defaultValue;
const imageSource = get<HTMLImageElement>("figure-image");
const replay = get<HTMLButtonElement>("replay");
const applySvg = get<HTMLButtonElement>("apply-svg");
const message = get("svg-message");
const interactiveHint = hint.innerHTML;

let activeMode: "text" | "svg" = "text";
let asset: SvgAsset | undefined;
let revision = 0;
let textUpdate = 0;
let composing = false;
let hasFigure = true;
svg.value = DEFAULT_SVG;

const stars = new Starfield(stage, get<HTMLCanvasElement>("particles"), mode => {
  const live = mode === "particles";
  replay.disabled = !live;
  status.toggleAttribute("data-live", live);
  switch (mode) {
    case "particles":
      status.textContent = "动态预览";
      hint.innerHTML = interactiveHint;
      break;
    case "reduced":
      status.textContent = "静态预览";
      hint.textContent = "已遵循系统的减少动态效果设置";
      break;
    case "empty":
      status.textContent = "仅显示星空";
      hint.textContent = hasFigure ? "图形没有可采样的不透明区域" :
        activeMode === "text" ? "输入文字即可生成粒子" : "粘贴或上传 SVG 即可生成粒子";
      break;
    case "static":
      status.textContent = "静态预览";
      hint.textContent = "当前环境未启用动态渲染";
      break;
    default: {
      const exhaustive: never = mode;
      throw new Error(`Unexpected preview state: ${exhaustive}`);
    }
  }
});

setupTuner(get<HTMLDetailsElement>("tuner"), feel => stars.setFeel(feel));

function showFigure() {
  textSource.hidden = activeMode !== "text";
  imageSource.hidden = activeMode !== "svg" || !asset;
  if (activeMode === "text") {
    const value = text.value.trim();
    textSource.textContent = value;
    if (value === defaultText) textSource.lang = "en";
    else textSource.removeAttribute("lang");
    hasFigure = Boolean(value);
    stars.setFigure(value ? { kind: "text", element: textSource, text: value } : null);
  } else {
    hasFigure = Boolean(asset);
    stars.setFigure(asset ? { kind: "svg", element: imageSource, asset } : null);
  }
}

function svgError(value = "") {
  message.textContent = value;
  message.hidden = !value;
  if (value) svg.setAttribute("aria-invalid", "true");
  else svg.removeAttribute("aria-invalid");
}

async function applySvgSource(value: string, version: number) {
  try {
    const next = await loadSvg(value);
    if (version !== revision) {
      URL.revokeObjectURL(next.url);
      return;
    }
    imageSource.src = next.url;
    imageSource.alt = next.label;
    if (asset) URL.revokeObjectURL(asset.url);
    asset = next;
    svgError();
    if (activeMode === "svg") showFigure();
  } catch (error) {
    if (version === revision) svgError(error instanceof Error ? error.message : "无法生成 SVG 预览。");
  }
}

for (const choice of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) {
  choice.addEventListener("change", () => {
    if (!choice.checked) return;
    activeMode = choice.value === "svg" ? "svg" : "text";
    get("text-panel").hidden = activeMode !== "text";
    get("svg-panel").hidden = activeMode !== "svg";
    clearTimeout(textUpdate);
    showFigure();
  });
}

function scheduleText() {
  clearTimeout(textUpdate);
  if (!composing) {
    textUpdate = window.setTimeout(() => {
      if (activeMode === "text") showFigure();
    }, 140);
  }
}

text.addEventListener("compositionstart", () => {
  composing = true;
  clearTimeout(textUpdate);
});
text.addEventListener("compositionend", () => {
  composing = false;
  scheduleText();
});
text.addEventListener("input", scheduleText);
replay.addEventListener("click", () => stars.replay());
applySvg.addEventListener("click", () => void applySvgSource(svg.value, ++revision));
get("upload-svg").addEventListener("click", () => svgFile.click());
svgFile.addEventListener("change", async () => {
  const file = svgFile.files?.[0];
  if (!file) return;
  svgFile.value = "";
  const version = ++revision;
  if (file.size > MAX_SVG_BYTES) {
    svgError("SVG 文件超过 256 KB。");
    return;
  }
  try {
    const value = await file.text();
    if (version !== revision) return;
    svg.value = value;
    await applySvgSource(value, version);
  } catch {
    if (version === revision) svgError("无法读取 SVG 文件。");
  }
});

showFigure();
void applySvgSource(DEFAULT_SVG, ++revision);
