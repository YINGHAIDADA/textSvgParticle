import { discoveries } from "./discoveries";
import { composite, inspect, MAX_PULSES, MAX_STAMPS, simulation, vertex } from "./shaders";

export interface Stamp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  amount: number;
  radius: number;
  curl: number;
  spread: number;
  rough: number;
}

export interface Pulse {
  x: number;
  y: number;
  age: number;
  strength: number;
  kind: number;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

const FIELD_WIDTH = 192;
const FIELD_HEIGHT = Math.round(FIELD_WIDTH * 520 / 800);

function shader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const compiled = gl.createShader(type);
  if (!compiled) throw new Error("Cannot allocate the ink shader");
  gl.shaderSource(compiled, source);
  gl.compileShader(compiled);
  if (!gl.getShaderParameter(compiled, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(compiled);
    gl.deleteShader(compiled);
    throw new Error(message || "Cannot compile the ink shader");
  }
  return compiled;
}

function program<const Keys extends readonly string[]>(gl: WebGL2RenderingContext, fragment: string, keys: Keys) {
  const vert = shader(gl, gl.VERTEX_SHADER, vertex);
  const frag = shader(gl, gl.FRAGMENT_SHADER, fragment);
  const handle = gl.createProgram();
  if (!handle) throw new Error("Cannot allocate the ink program");
  gl.attachShader(handle, vert);
  gl.attachShader(handle, frag);
  gl.linkProgram(handle);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(handle);
    gl.deleteProgram(handle);
    throw new Error(message || "Cannot link the ink program");
  }
  const uniform = Object.fromEntries(keys.map(key => [key, gl.getUniformLocation(handle, key)])) as
    Record<Keys[number], WebGLUniformLocation | null>;
  return { handle, uniform };
}

function texture(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
  const handle = gl.createTexture();
  if (!handle) throw new Error("Cannot allocate the ink texture");
  gl.bindTexture(gl.TEXTURE_2D, handle);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return handle;
}

function target(gl: WebGL2RenderingContext, width: number, height: number, format: number): Target {
  const state = texture(gl, gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) throw new Error("Cannot allocate the ink framebuffer");
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, state, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error("Cannot render into the water field");
  }
  return { texture: state, framebuffer };
}

const simulationUniforms = ["state", "size", "dt", "flow", "rate", "dry", "stampCount", "stamps[0]", "drops[0]", "rough[0]"] as const;
const compositeUniforms = ["state", "size", "artwork", "surface", "time", "pulseCount", "pulses[0]", "pulseKinds[0]"] as const;
const inspectUniforms = ["state", "size", "centers[0]"] as const;

export class InkRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly sim;
  private readonly comp;
  private readonly probe;
  private readonly discoveryTarget: Target;
  private readonly artwork: WebGLTexture;
  private read: Target;
  private write: Target;
  private readonly stampData = new Float32Array(MAX_STAMPS * 4);
  private readonly dropData = new Float32Array(MAX_STAMPS * 4);
  private readonly roughData = new Float32Array(MAX_STAMPS);
  private readonly pulseData = new Float32Array(MAX_PULSES * 4);
  private readonly pulseKinds = new Float32Array(MAX_PULSES);
  private readonly scores = new Uint8Array(discoveries.length * 4);
  private pulseCount = 0;
  private time = 0;

  constructor(private readonly canvas: HTMLCanvasElement, image: HTMLImageElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false });
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) {
      throw new Error("Floating-point WebGL 2 render targets are unavailable");
    }

    this.gl = gl;
    this.sim = program(gl, simulation, simulationUniforms);
    this.comp = program(gl, composite, compositeUniforms);
    this.probe = program(gl, inspect, inspectUniforms);
    this.read = target(gl, FIELD_WIDTH, FIELD_HEIGHT, gl.RGBA16F);
    this.write = target(gl, FIELD_WIDTH, FIELD_HEIGHT, gl.RGBA16F);
    this.discoveryTarget = target(gl, discoveries.length, 1, gl.RGBA8);
    this.artwork = texture(gl, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);

    gl.useProgram(this.sim.handle);
    gl.uniform1i(this.sim.uniform.state, 0);
    gl.uniform2f(this.sim.uniform.size, FIELD_WIDTH, FIELD_HEIGHT);
    gl.useProgram(this.comp.handle);
    gl.uniform1i(this.comp.uniform.state, 0);
    gl.uniform1i(this.comp.uniform.artwork, 1);
    gl.uniform2f(this.comp.uniform.size, FIELD_WIDTH, FIELD_HEIGHT);
    gl.useProgram(this.probe.handle);
    gl.uniform1i(this.probe.uniform.state, 0);
    gl.uniform2f(this.probe.uniform.size, FIELD_WIDTH, FIELD_HEIGHT);
    gl.uniform2fv(this.probe.uniform["centers[0]"], new Float32Array(discoveries.flatMap(({ x, y }) => [x, 1 - y])));
    this.clear();
  }

  resize(): void {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.65);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.draw();
  }

  clear(): void {
    const gl = this.gl;
    this.pulseCount = 0;
    this.time = 0;
    gl.clearColor(0, 0, 0, 0);
    for (const { framebuffer } of [this.read, this.write]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    this.draw();
  }

  advance(dt: number, stamps: readonly Stamp[], pulses: readonly Pulse[], flow: number, rate: number, dry: boolean): void {
    const gl = this.gl;
    const { handle, uniform } = this.sim;
    const count = Math.min(stamps.length, MAX_STAMPS);
    for (let i = 0; i < count; i++) {
      const { x, y, vx, vy, amount, radius, curl, spread, rough } = stamps[i];
      const offset = i * 4;
      this.stampData[offset] = x;
      this.stampData[offset + 1] = 1 - y;
      this.stampData[offset + 2] = vx;
      this.stampData[offset + 3] = -vy;
      this.dropData[offset] = amount;
      this.dropData[offset + 1] = radius;
      this.dropData[offset + 2] = curl;
      this.dropData[offset + 3] = spread;
      this.roughData[i] = rough;
    }

    gl.useProgram(handle);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.write.framebuffer);
    gl.viewport(0, 0, FIELD_WIDTH, FIELD_HEIGHT);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.read.texture);
    gl.uniform1f(uniform.dt, dt);
    gl.uniform1f(uniform.flow, flow);
    gl.uniform1f(uniform.rate, rate);
    gl.uniform1i(uniform.dry, Number(dry));
    gl.uniform1i(uniform.stampCount, count);
    if (count) {
      gl.uniform4fv(uniform["stamps[0]"], this.stampData, 0, count * 4);
      gl.uniform4fv(uniform["drops[0]"], this.dropData, 0, count * 4);
      gl.uniform1fv(uniform["rough[0]"], this.roughData, 0, count);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [this.read, this.write] = [this.write, this.read];
    this.time = (this.time + dt) % (2 * Math.PI);
    this.pulseCount = Math.min(pulses.length, MAX_PULSES);
    for (let i = 0; i < this.pulseCount; i++) {
      const { x, y, age, strength, kind } = pulses[i];
      const offset = i * 4;
      this.pulseData[offset] = x;
      this.pulseData[offset + 1] = 1 - y;
      this.pulseData[offset + 2] = age;
      this.pulseData[offset + 3] = strength;
      this.pulseKinds[i] = kind;
    }
    this.draw();
  }

  readDiscoveries(): number[] {
    const gl = this.gl;
    gl.useProgram(this.probe.handle);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.discoveryTarget.framebuffer);
    gl.viewport(0, 0, discoveries.length, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.read.texture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, discoveries.length, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.scores);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return discoveries.map((_, i) => this.scores[i * 4] / 255);
  }

  private draw(): void {
    const gl = this.gl;
    gl.useProgram(this.comp.handle);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.read.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.artwork);
    gl.uniform2f(this.comp.uniform.surface, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.comp.uniform.time, this.time);
    gl.uniform1i(this.comp.uniform.pulseCount, this.pulseCount);
    if (this.pulseCount) {
      gl.uniform4fv(this.comp.uniform["pulses[0]"], this.pulseData, 0, this.pulseCount * 4);
      gl.uniform1fv(this.comp.uniform["pulseKinds[0]"], this.pulseKinds, 0, this.pulseCount);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
