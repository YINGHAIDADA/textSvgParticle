import { defaultFeel } from "./feel";
import type { Feel } from "./feel";
import { Interaction } from "./interaction";
import { buildCloud, fitFigure, VERTEX_FLOATS } from "./sampling";
import type { Figure, ParticleCloud } from "./sampling";
import { fragmentShader, vertexShader } from "./shaders";

type RenderMode = "particles" | "reduced" | "empty" | "static";
type Uniform = "page" | "clock" | "cursor" | "trailFeel" | "motionFeel" | "eventFeel" | "path" | "when" | "taps";
type Pipeline = {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  buffer: WebGLBuffer;
  uniforms: Record<Uniform, WebGLUniformLocation>;
  pointLimit: number;
};

function shader(gl: WebGLRenderingContext, kind: number, source: string) {
  const compiled = gl.createShader(kind);
  if (!compiled) throw new Error("Cannot allocate the WebGL shader.");
  gl.shaderSource(compiled, source);
  gl.compileShader(compiled);
  if (!gl.getShaderParameter(compiled, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(compiled);
    gl.deleteShader(compiled);
    throw new Error(message || "Cannot compile the WebGL shader.");
  }
  return compiled;
}

function createPipeline(canvas: HTMLCanvasElement): Pipeline {
  const gl = canvas.getContext("webgl", {
    powerPreference: "low-power", alpha: false, antialias: false, depth: false, stencil: false,
  });
  if (!gl) throw new Error("WebGL is not available.");
  const program = gl.createProgram();
  if (!program) throw new Error("Cannot allocate the WebGL program.");
  const vertex = shader(gl, gl.VERTEX_SHADER, vertexShader);
  try {
    const fragment = shader(gl, gl.FRAGMENT_SHADER, fragmentShader);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(fragment);
  } finally {
    gl.deleteShader(vertex);
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || "Cannot link the WebGL program.");
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  if (!buffer) throw new Error("Cannot allocate the particle buffer.");
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [name, size, offset] of [["a_home", 4, 0], ["a_from", 4, 4], ["a_own", 4, 8]] as const) {
    const location = gl.getAttribLocation(program, name);
    if (location < 0) throw new Error(`Missing WebGL attribute: ${name}`);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, VERTEX_FLOATS * 4, offset * 4);
  }
  const locate = (name: string) => {
    const location = gl.getUniformLocation(program, `u_${name}`);
    if (location === null) throw new Error(`Missing WebGL uniform: ${name}`);
    return location;
  };
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(.036, .107, .212, 1);
  const pointLimit = (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1];
  return {
    gl, program, buffer, pointLimit,
    uniforms: {
      page: locate("page"), clock: locate("clock"), cursor: locate("cursor"),
      trailFeel: locate("trailFeel"), motionFeel: locate("motionFeel"), eventFeel: locate("eventFeel"),
      path: locate("path[0]"), when: locate("when[0]"), taps: locate("taps[0]"),
    },
  };
}

export class Starfield {
  private readonly interaction = new Interaction();
  private readonly reduce = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly forced = matchMedia("(forced-colors: active)");
  private readonly seed = Math.floor(Math.random() * 0x7fffffff);
  private readonly origin = performance.now() / 1000;
  private figure: Figure | null = null;
  private pipeline?: Pipeline;
  private cloud?: ParticleCloud;
  private feel: Feel = defaultFeel;
  private requested = 0;
  private gatherStart = 0;
  private gatherTime = defaultFeel.gatherTime;
  private previous = 0;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private failed = false;
  private contextLost = false;
  private dprQuery?: MediaQueryList;
  private mode: RenderMode = "static";

  constructor(
    private readonly stage: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly onMode: (mode: RenderMode) => void,
  ) {
    new ResizeObserver(() => this.rebuild()).observe(stage);
    this.watchDpr();
    this.reduce.addEventListener("change", () => this.preferenceChanged());
    this.forced.addEventListener("change", () => this.preferenceChanged());
    document.fonts.ready.then(() => this.rebuild(true));
    canvas.addEventListener("webglcontextlost", event => {
      event.preventDefault();
      this.contextLost = true;
      this.pipeline = undefined;
      this.show("static");
      this.stop();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this.failed = false;
      this.rebuild(true);
    });
    const move = (event: PointerEvent) => {
      if (this.mode !== "particles" || !event.isPrimary) return;
      this.interaction.move(this.position(event));
    };
    stage.addEventListener("pointerenter", move);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.isPrimary || this.mode !== "particles") return;
      const point = this.position(event);
      this.interaction.move(point);
      this.interaction.press(point, this.time());
    });
    stage.addEventListener("pointerup", event => {
      if (event.pointerType === "touch") this.interaction.leave();
    });
    stage.addEventListener("pointercancel", () => this.interaction.leave());
    stage.addEventListener("pointerleave", () => this.interaction.leave());
  }

  setFigure(figure: Figure | null) {
    this.figure = figure;
    this.rebuild(true);
  }

  setFeel(feel: Feel) {
    this.feel = feel;
  }

  replay() {
    this.gatherStart = this.time();
    this.gatherTime = this.feel.gatherTime;
    this.interaction.clear();
  }

  private time() { return performance.now() / 1000 - this.origin; }

  private position(event: PointerEvent) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2,
    };
  }

  private watchDpr() {
    this.dprQuery = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener("change", () => {
      this.watchDpr();
      this.rebuild();
    }, { once: true });
  }

  private preferenceChanged() {
    this.interaction.clear();
    this.rebuild(true);
  }

  private show(mode: RenderMode) {
    this.mode = mode;
    this.stage.dataset.render = mode;
    this.onMode(mode);
  }

  private stop() {
    if (this.requested) cancelAnimationFrame(this.requested);
    this.requested = 0;
    this.previous = 0;
  }

  private rebuild(replay = false) {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    if (this.figure) fitFigure(this.figure, width, height);
    if (this.contextLost || this.failed || this.forced.matches) {
      this.show("static");
      this.stop();
      return;
    }
    try {
      const dpr = Math.min(devicePixelRatio || 1, 3, Math.sqrt(9_000_000 / (width * height)));
      const dimensionsChanged = width !== this.width || height !== this.height || dpr !== this.dpr;
      if (this.pipeline && this.cloud && !replay && !dimensionsChanged) return;
      const newPipeline = !this.pipeline;
      this.pipeline ??= createPipeline(this.canvas);
      const { gl, pointLimit, uniforms } = this.pipeline;
      this.width = width;
      this.height = height;
      this.dpr = dpr;
      if (dimensionsChanged) {
        this.canvas.width = Math.max(1, Math.floor(width * dpr));
        this.canvas.height = Math.max(1, Math.floor(height * dpr));
        this.interaction.clear();
      }
      if (dimensionsChanged || newPipeline) {
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        gl.uniform4f(uniforms.page, width, height, dpr, pointLimit);
      }
      this.cloud = buildCloud(this.reduce.matches ? null : this.figure, width, height, this.seed);
      gl.bufferData(gl.ARRAY_BUFFER, this.cloud.data, gl.STATIC_DRAW);
      if (gl.getError() !== gl.NO_ERROR) throw new Error("Cannot upload the particle buffer.");
      if (replay) this.replay();
      this.stop();
      this.render();
      this.show(this.reduce.matches ? "reduced" : this.cloud.figureCount ? "particles" : "empty");
    } catch (error) {
      if (!this.contextLost) {
        this.failed = true;
        if (this.pipeline) {
          const { gl, program, buffer } = this.pipeline;
          gl.deleteBuffer(buffer);
          gl.deleteProgram(program);
          this.pipeline = undefined;
        }
        console.info("粒子渲染已降级为静态预览。", error);
      }
      this.show("static");
      this.stop();
    }
  }

  private render = () => {
    const pipeline = this.pipeline;
    const cloud = this.cloud;
    if (!pipeline || !cloud) return;
    const { gl, uniforms } = pipeline;
    const time = this.reduce.matches ? 0 : this.time();
    const dt = this.previous ? Math.min(.12, Math.max(time - this.previous, 0)) : 0;
    this.previous = time;
    const feel = this.feel;
    this.interaction.advance(time, dt, this.width, this.height, feel.pointerFollow, feel.returnTime);
    const { cursor, path, when, taps, weight } = this.interaction;
    gl.uniform4f(uniforms.clock, time, Math.max(0, time - this.gatherStart), weight, cloud.perspective);
    gl.uniform4fv(uniforms.cursor, cursor);
    gl.uniform4f(uniforms.trailFeel, feel.trailReach, feel.trailForce, feel.scatterDistance, feel.scatterShare / 100);
    gl.uniform4f(uniforms.motionFeel, feel.returnTime, feel.hoverReach, feel.hoverForce, feel.idleDrift / 100);
    gl.uniform3f(uniforms.eventFeel, feel.rippleForce / 100, feel.rippleSpeed, this.gatherTime);
    gl.uniform4fv(uniforms.path, path);
    gl.uniform2fv(uniforms.when, when);
    gl.uniform3fv(uniforms.taps, taps);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, cloud.count);
    if (!this.reduce.matches) this.requested = requestAnimationFrame(this.render);
  };
}
