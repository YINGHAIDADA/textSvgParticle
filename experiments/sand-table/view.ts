import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, DynamicDrawUsage, Group, HemisphereLight,
  Mesh, MeshStandardMaterial, OrthographicCamera, PCFShadowMap, PlaneGeometry, Points, PointsMaterial, Raycaster,
  RingGeometry, Scene, ShadowMaterial, Vector2, Vector3, WebGLRenderer, MeshBasicMaterial, DoubleSide,
} from "three";
import { BUCKET_HEIGHT, makeBucket, makeShovelLoad, makeTool, makeTray } from "./models";
import type { Tool } from "./models";
import { COLUMNS, HALF_DEPTH, HALF_WIDTH, MOLDS, ROWS, SHOVEL_CAPACITY } from "./sand";
import type { Mold, Point, SandBed } from "./sand";
import { makeSea, ShoreEdges } from "./sea";
import type { Tide } from "./tide";

const EMPTY = new Float32Array(0);
const MAX_GRAINS = 360;
const BASE_Y = 0.006;

export interface Aim { point: Point; tool?: Tool; radius: number; ready: boolean; target?: Point }
export interface Turn { point: Point; mold: Mold; progress: number; ground: number; fraction: number }
export type Parked = Partial<Record<Tool, Point>>;
interface Grain {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  floor?: number;
}

function sandMaterial() {
  const material = new MeshStandardMaterial({ color: "#e5bd7f", roughness: 0.97 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      attribute float wetness;
      varying vec3 vSandPosition;
      varying float vWet;
    `).replace("#include <begin_vertex>", "#include <begin_vertex>\nvSandPosition = position;\n vWet = wetness;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 vSandPosition;
      varying float vWet;
      float sandHash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float sandNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(sandHash(i), sandHash(i + vec2(1.0, 0.0)), f.x),
          mix(sandHash(i + vec2(0.0, 1.0)), sandHash(i + 1.0), f.x), f.y);
      }
    `).replace("#include <color_fragment>", `#include <color_fragment>
      vec2 plane = vSandPosition.xz;
      vec2 gritUv = plane * 92.0 + vSandPosition.y * vec2(22.0, 31.0);
      float grit = sandHash(floor(gritUv));
      float fine = 1.0 - smoothstep(0.52, 1.35, length(fwidth(gritUv)));
      float fleck = sandHash(floor(plane * 38.0));
      float cloud = sandNoise(plane * vec2(1.1, 1.8)) * 0.15;
      float fiber = sandNoise(plane * vec2(12.0, 21.0)) * 0.075;
      float speck = 0.82 + cloud + fiber + (grit - 0.5) * 0.25 * fine + (fleck - 0.5) * 0.097;
      float damp = smoothstep(0.02, 0.43, vSandPosition.y);
      diffuseColor.rgb *= speck * mix(vec3(0.67, 0.56, 0.44), vec3(1.05, 0.99, 0.92), damp);
      float wet = smoothstep(.04,.91,vWet * (.86 + .33 * fleck));
      float grainClump = sandNoise(plane * 16.) * .24 + .83;
      diffuseColor.rgb *= mix(vec3(1.), vec3(.58,.47,.39) * grainClump, wet);
    `).replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(.97, .47, wet);");
  };
  return material;
}

export class SandView {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 75);
  private yaw = 0;
  private pitch = 0;
  private readonly sea;
  private readonly edges = new ShoreEdges();
  private readonly saturation = new BufferAttribute(new Float32Array(COLUMNS * ROWS), 1).setUsage(DynamicDrawUsage);
  private readonly ray = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly surface = new PlaneGeometry(HALF_WIDTH * 2, HALF_DEPTH * 2, COLUMNS - 1, ROWS - 1);
  private readonly cursorMaterial = new MeshBasicMaterial({
    color: "#fff1bd", side: DoubleSide, depthWrite: false, transparent: true, opacity: 0.85,
  });
  private readonly cursor = new Mesh(new RingGeometry(0.91, 1, 50), this.cursorMaterial);
  private readonly toolModels = {
    stick: makeTool("stick"), shovel: makeTool("shovel"), smash: makeTool("smash"),
  };
  private readonly buckets = { tower: makeBucket("tower"), fort: makeBucket("fort") };
  private readonly shovelLoad = makeShovelLoad();
  private readonly grainPositions = new BufferAttribute(new Float32Array(MAX_GRAINS * 3), 3).setUsage(DynamicDrawUsage);
  private readonly grainGeometry = new BufferGeometry();
  private readonly grains: Grain[] = [];
  private elapsed = 0;
  private previous: Float32Array = EMPTY;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly tide: Tide) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.scene.background = new Color("#20635e");
    const sun = new DirectionalLight("#fff1d2", 2.6);
    sun.position.set(-5.3, 10.1, 5.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -9.5, right: 9.5, top: 8.5, bottom: -8.5, near: 0.5, far: 26 });
    sun.shadow.bias = -0.00034;
    sun.shadow.normalBias = 0.023;
    this.scene.add(sun, new HemisphereLight("#fff0cf", "#426e64", 1.27), new AmbientLight("#d3e6dc", 0.16));

    const ground = new Mesh(new PlaneGeometry(140, 140), new ShadowMaterial({ opacity: 0.36, color: "#082c2a" }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.52;
    ground.receiveShadow = true;
    this.scene.add(ground, makeTray());

    this.surface.rotateX(-Math.PI / 2);
    this.surface.setAttribute("wetness", this.saturation);
    this.sea = makeSea(tide);
    this.scene.add(this.sea, this.edges.mesh);
    for (const name of ["position", "normal"]) {
      const attribute = this.surface.getAttribute(name);
      if (attribute instanceof BufferAttribute) attribute.setUsage(DynamicDrawUsage);
    }
    const sand = new Mesh(this.surface, sandMaterial());
    sand.frustumCulled = false;
    sand.castShadow = true;
    sand.receiveShadow = true;
    this.scene.add(sand);

    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.renderOrder = 2;
    this.toolModels.shovel.add(this.shovelLoad);
    this.scene.add(this.cursor, ...Object.values(this.toolModels), ...Object.values(this.buckets).map(({ group }) => group));

    this.grainGeometry.setAttribute("position", this.grainPositions);
    this.grainGeometry.setDrawRange(0, 0);
    const grains = new Points(this.grainGeometry, new PointsMaterial({ color: "#f7ca83", size: 0.043, sizeAttenuation: true }));
    grains.frustumCulled = false;
    this.scene.add(grains);
    this.resize();
  }

  resize(): void {
    const width = Math.max(1, this.canvas.clientWidth), height = Math.max(1, this.canvas.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
    this.renderer.setSize(width, height, false);
    this.alignCamera();
  }

  orbit(dx: number, dy: number): void {
    this.yaw -= dx * 0.009;
    this.pitch += dy * 0.008;
    this.alignCamera();
  }

  zoomBy(factor: number): void {
    this.camera.zoom = Math.min(3.25, Math.max(0.64, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
  }

  resetCamera(): void {
    this.yaw = this.pitch = 0;
    this.camera.zoom = 1;
    this.alignCamera();
  }

  private alignCamera(): void {
    const width = Math.max(1, this.canvas.clientWidth), height = Math.max(1, this.canvas.clientHeight);
    const mobile = width < 580;
    const base = mobile ? 0.99 : 0.71;
    this.pitch = Math.max(0.28 - base, Math.min(1.51 - base, this.pitch));
    const elevation = base + this.pitch;
    const bearing = (mobile ? 0.16 : 0.20) + this.yaw;
    const radius = 22 * Math.cos(elevation);
    this.camera.position.set(radius * Math.sin(bearing), 0.36 + 22 * Math.sin(elevation), radius * Math.cos(bearing) + 0.10);
    this.camera.lookAt(0, 0.36, 0.10);
    this.camera.updateMatrixWorld();
    let boxX = 0, boxY = 0;
    for (const x of [-HALF_WIDTH - 0.7, HALF_WIDTH + 0.7]) {
      for (const y of [-0.48, 0.92]) {
        for (const z of [-HALF_DEPTH - 0.7, HALF_DEPTH + 0.7]) {
          const p = new Vector3(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
          boxX = Math.max(boxX, Math.abs(p.x));
          boxY = Math.max(boxY, Math.abs(p.y));
        }
      }
    }
    const aspect = width / height;
    const halfY = Math.max(boxY, boxX / aspect) * (mobile ? 1.075 : 1.09);
    this.camera.top = halfY;
    this.camera.bottom = -halfY;
    this.camera.left = -halfY * aspect;
    this.camera.right = halfY * aspect;
    this.camera.updateProjectionMatrix();
  }

  private rayAt(clientX: number, clientY: number): boolean {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return false;
    this.ndc.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
    this.ray.setFromCamera(this.ndc, this.camera);
    return true;
  }

  pickTool(clientX: number, clientY: number, parked: Parked, mold: Mold, bed: SandBed): Tool | undefined {
    if (!this.rayAt(clientX, clientY)) return;
    let nearest: Tool | undefined;
    let distance = Infinity;
    for (const [tool, point] of Object.entries(parked) as [Tool, Point][]) {
      const model = this.pose(tool, point, bed, mold, true);
      model.updateWorldMatrix(true, true);
      const hit = this.ray.intersectObject(model, true).find(({ object }) => object.visible);
      if (hit && hit.distance < distance) {
        nearest = tool;
        distance = hit.distance;
      }
    }
    return nearest;
  }

  pick(clientX: number, clientY: number, bed: SandBed, water = false): Point | undefined {
    if (!this.rayAt(clientX, clientY)) return;
    const { origin, direction } = this.ray.ray;
    const getPoint = (y: number): Point => {
      const t = (y - origin.y) / direction.y;
      return { x: origin.x + direction.x * t, z: origin.z + direction.z * t };
    };
    const inside = (p: Point) => Math.abs(p.x) <= HALF_WIDTH && Math.abs(p.z) <= HALF_DEPTH;
    const height = (p: Point) => water && bed.sample(p, this.tide.depth) > 0.002
      ? bed.sample(p, this.tide.level) + 0.009 : bed.sample(p) + BASE_Y;
    for (let step = 0; step <= 45; step++) {
      const y = Math.max(0, 4.0 - step * 0.09);
      const p = getPoint(y);
      if (!inside(p) || y > height(p)) continue;
      let low = y, high = y + 0.09;
      for (let i = 0; i < 7; i++) {
        const mid = (low + high) / 2;
        const q = getPoint(mid);
        if (inside(q) && mid <= height(q)) low = mid;
        else high = mid;
      }
      const hit = getPoint(low);
      return water && bed.sample(hit, this.tide.depth) <= 0.002 ? undefined : hit;
    }
  }

  spray(point: Point, y: number, direction: Point, count: number, violence: number): void {
    for (let i = 0; i < count; i++) {
      if (this.grains.length === MAX_GRAINS) this.grains.shift();
      const angle = Math.random() * Math.PI * 2;
      const stride = 0.36 + Math.random() * violence;
      this.grains.push({
        x: point.x + (Math.random() - 0.5) * 0.37, y: y + 0.095, z: point.z + (Math.random() - 0.5) * 0.37,
        vx: Math.cos(angle) * stride + direction.x * violence * 0.33,
        vz: Math.sin(angle) * stride + direction.z * violence * 0.33,
        vy: 0.5 + Math.random() * (violence + 0.62), life: 0.55 + Math.random() * 0.5,
      });
    }
  }

  pour(point: Point, floor: number, count: number, width: number): void {
    for (let i = 0; i < count; i++) {
      if (this.grains.length === MAX_GRAINS) this.grains.shift();
      const angle = Math.random() * Math.PI * 2;
      const spread = Math.random() * width;
      this.grains.push({
        x: point.x + Math.cos(angle) * spread, y: floor + 0.41 + Math.random() * 0.50,
        z: point.z + Math.sin(angle) * spread, vx: Math.cos(angle) * spread * 0.64,
        vy: -0.15 - Math.random() * 0.36, vz: Math.sin(angle) * spread * 0.64,
        life: 0.66, floor,
      });
    }
  }

  clear(): void {
    this.grains.length = 0;
  }

  draw(bed: SandBed, dt: number, dirty: boolean, aim: Aim | undefined, turn: Turn | undefined, mold: Mold, parked: Parked, waterChanged: boolean): boolean {
    this.elapsed += dt;
    if (dirty || this.previous !== bed.heights) {
      const position = this.surface.getAttribute("position");
      for (let i = 0; i < bed.heights.length; i++) position.setY(i, bed.heights[i] + BASE_Y);
      position.needsUpdate = true;
      this.surface.computeVertexNormals();
      this.previous = bed.heights;
    }
    if (waterChanged || dirty) {
      this.edges.update(bed, this.tide);
      this.saturation.copyArray(bed.wetness);
      this.saturation.needsUpdate = true;
      for (const name of ["sea_level", "sea_depth", "sea_foam"]) {
        this.sea.geometry.getAttribute(name).needsUpdate = true;
      }
      this.sea.material.uniforms.clock.value = this.tide.time;
    }
    this.moveTools(bed, aim, turn, mold, parked);
    for (let i = this.grains.length - 1; i >= 0; i--) {
      const grain = this.grains[i];
      grain.life -= dt;
      grain.vy -= dt * 8.6;
      grain.x += grain.vx * dt;
      grain.y += grain.vy * dt;
      grain.z += grain.vz * dt;
      if (grain.life <= 0 || grain.y < (grain.floor ?? bed.sample(grain))) this.grains.splice(i, 1);
    }
    for (let i = 0; i < this.grains.length; i++) {
      const { x, y, z } = this.grains[i];
      this.grainPositions.setXYZ(i, x, y, z);
    }
    this.grainPositions.needsUpdate = true;
    this.grainGeometry.setDrawRange(0, this.grains.length);
    this.renderer.render(this.scene, this.camera);
    return this.grains.length > 0;
  }

  private moveTools(bed: SandBed, aim: Aim | undefined, turn: Turn | undefined, mold: Mold, parked: Parked): void {
    this.cursor.visible = false;
    for (const group of Object.values(this.toolModels)) group.visible = false;
    for (const { group } of Object.values(this.buckets)) group.visible = false;
    for (const [tool, point] of Object.entries(parked) as [Tool, Point][]) this.pose(tool, point, bed, mold, true);
    if (turn) {
      const { group, fill } = this.buckets[turn.mold];
      group.visible = true;
      const p = turn.progress;
      const rotation = Math.min(1, p / 0.48);
      const flip = rotation * rotation * (3 - 2 * rotation);
      const land = Math.max(0, Math.min(1, (p - 0.48) / 0.17));
      const lift = Math.max(0, (p - 0.68) / 0.32);
      group.rotation.set(Math.PI * flip, -0.12, 0.19 * Math.sin(Math.PI * flip));
      group.position.set(turn.point.x, turn.ground + 0.12 + flip * BUCKET_HEIGHT
        + 0.85 * Math.sin(Math.PI * rotation) - 0.10 * land + lift * (1.45 + lift * 0.2), turn.point.z);
      this.fillBucket(fill, turn.mold, p >= 0.68 ? 0 : turn.fraction);
      return;
    }
    if (!aim) return;
    const { point, tool, ready, radius, target = point } = aim;
    this.cursor.position.set(target.x, bed.sample(target) + bed.sample(target, this.tide.depth) + BASE_Y + 0.028, target.z);
    this.cursor.scale.setScalar(radius);
    this.cursorMaterial.color.set(ready ? "#fff0bc" : "#b64c39");
    this.cursor.visible = true;
    if (tool === "shovel" && aim.target) {
      const item = this.pose(tool, { x: target.x - 0.60, z: target.z + 0.02 }, bed, mold, false);
      item.position.y = bed.sample(target) + BUCKET_HEIGHT + 0.17;
    } else if (tool) {
      this.pose(tool, point, bed, mold, false);
    }
  }

  private pose(tool: Tool, point: Point, bed: SandBed, mold: Mold, grounded: boolean): Group {
    const floor = bed.sample(point) + BASE_Y;
    let item;
    if (tool === "mold") {
      const { group, fill } = this.buckets[mold];
      this.fillBucket(fill, mold, bed.charge / MOLDS[mold].capacity);
      if (fill.material instanceof MeshStandardMaterial) fill.material.color.set("#d8ad74").multiplyScalar(1 - bed.bucketWetness * 0.49);
      group.rotation.set(0, 0.12, grounded ? 0 : Math.sin(this.elapsed * 2) * 0.022);
      item = group;
      item.position.set(point.x, floor + (grounded ? 0.012 : 0.31), point.z);
    } else {
      item = this.toolModels[tool];
      if (grounded) {
        item.rotation.set(0, -0.22, tool === "shovel" ? -0.98 : -1.32);
        item.position.set(point.x - 0.18, floor + (tool === "smash" ? 0.24 : 0.18), point.z);
      } else {
        item.rotation.set(-0.19, -0.36, -0.38);
        item.position.set(point.x, floor + (tool === "shovel" && bed.shovelLoad > 0 ? 0.36 : 0.06), point.z);
      }
      if (tool === "shovel") {
        const amount = Math.sqrt(bed.shovelLoad / SHOVEL_CAPACITY);
        if (this.shovelLoad.material instanceof MeshStandardMaterial) {
          this.shovelLoad.material.color.set("#d8ad74").multiplyScalar(1 - bed.shovelWetness * 0.49);
        }
        this.shovelLoad.visible = amount > 0;
        this.shovelLoad.scale.set(0.20 * amount, 0.11 * amount, 0.19 * amount);
      }
    }
    item.visible = true;
    return item;
  }

  private fillBucket(fill: Mesh, mold: Mold, fraction: number): void {
    const radius = MOLDS[mold].radius * (mold === "tower" ? 1 : Math.SQRT2);
    const span = radius * (0.66 + 0.24 * fraction);
    fill.visible = fraction > 0.02;
    fill.scale.set(span, 1, span);
    fill.position.y = 0.10 + 0.77 * fraction;
  }
}
