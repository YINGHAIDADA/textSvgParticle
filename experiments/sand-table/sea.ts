import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshStandardMaterial, PlaneGeometry, ShaderMaterial,
} from "three";
import { CELL, COLUMNS, HALF_DEPTH, HALF_WIDTH, ROWS } from "./sand";
import type { SandBed } from "./sand";
import type { Tide } from "./tide";

// Reuse the simulation's actual water surface. The shader adds only sub-cell detail and light.
export function makeSea(tide: Tide): Mesh<PlaneGeometry, ShaderMaterial> {
  const surface = new PlaneGeometry(HALF_WIDTH * 2, HALF_DEPTH * 2, COLUMNS - 1, ROWS - 1);
  surface.rotateX(-Math.PI / 2);
  for (const field of ["level", "depth", "foam"] as const) {
    surface.setAttribute(`sea_${field}`, new BufferAttribute(tide[field], 1).setUsage(DynamicDrawUsage));
  }
  const material = new ShaderMaterial({
    uniforms: { clock: { value: 0 } },
    transparent: true, depthWrite: false, side: DoubleSide, forceSinglePass: true,
    vertexShader: `
      attribute float sea_level, sea_depth, sea_foam;
      varying vec3 seaPoint;
      varying vec2 wash;
      void main() {
        seaPoint = vec3(position.x, sea_level + 0.009, position.z);
        wash = vec2(sea_depth, sea_foam);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(seaPoint, 1.);
      }
    `,
    fragmentShader: `
      varying vec3 seaPoint;
      varying vec2 wash;
      uniform float clock;
      float hash(vec2 p) {
        vec3 h = fract(p.xyx * 0.1031);
        h += dot(h, h.yzx + 33.33);
        return fract((h.x + h.y) * h.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), t = fract(p);
        t = t * t * (3.0 - 2.0 * t);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), t.x),
          mix(hash(i + vec2(0., 1.)), hash(i + 1.), t.x), t.y);
      }
      void main() {
        vec2 uv = seaPoint.xz;
        float d = wash.x;
        float small = noise(uv * vec2(6., 14.) - vec2(clock * .38, clock * 2.1));
        float drift = noise(uv * vec2(2.2, 4.8) + vec2(clock * .29, -clock * 1.3));
        float glitter = noise(uv * 34. + drift - clock * .26);
        vec3 normal = normalize(cross(dFdx(seaPoint), dFdy(seaPoint)));
        if (normal.y < 0.) normal = -normal;
        normal = normalize(normal + vec3((small-.5)*.22, .0, (drift-.5)*.32));
        vec3 eye = normalize(cameraPosition - seaPoint);
        vec3 halfVector = normalize(normalize(vec3(-.44, 1., -.69)) + eye);
        float sun = pow(max(dot(normal, halfVector), 0.), 76.);
        float fresnel = pow(1. - max(dot(eye,normal), 0.), 3.);
        float edge = smoothstep(.001, .019, d);
        if (d < .001) discard;
        vec3 tint = mix(vec3(.145,.65,.56), vec3(.009,.28,.35), smoothstep(.024,.21,d));
        tint = mix(tint, vec3(.005,.13,.23), smoothstep(.18,.48,d));
        tint += vec3(.045,.12,.13) * (small * .55 + drift * .9 - .55);
        tint += vec3(.38,.69,.73) * fresnel * .64;
        tint += vec3(1.,.94,.74) * sun * (.20 + .65 * glitter);
        float lace = smoothstep(.25,.80,small * .42 + glitter * .38 + drift * .35);
        float lip = 1. - smoothstep(.001,.050,d);
        float white = clamp((lip * .94 + wash.y * 1.12) * (.33 + .84 * lace), 0., 1.);
        vec3 color = mix(tint, vec3(.87,.98,.93), white);
        float opacity = mix(.46, .94, smoothstep(.0,.18,d));
        gl_FragColor = vec4(color, max(white, opacity) * mix(.53, 1., edge));
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(surface, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

// Close the vertical cuts at the rim. They become visible when looking across the beach at low tide.
export class ShoreEdges {
  private readonly outline: number[] = [];
  private readonly positions: BufferAttribute;
  private readonly colors: BufferAttribute;
  readonly mesh: Mesh;

  constructor() {
    for (let x = 0; x < COLUMNS - 1; x++) this.outline.push(x);
    for (let z = 0; z < ROWS - 1; z++) this.outline.push((z + 1) * COLUMNS - 1);
    for (let x = COLUMNS - 1; x > 0; x--) this.outline.push((ROWS - 1) * COLUMNS + x);
    for (let z = ROWS - 1; z > 0; z--) this.outline.push(z * COLUMNS);
    const size = this.outline.length * 4;
    this.positions = new BufferAttribute(new Float32Array(size * 3), 3).setUsage(DynamicDrawUsage);
    this.colors = new BufferAttribute(new Float32Array(size * 3), 3).setUsage(DynamicDrawUsage);
    const geometry = new BufferGeometry();
    const indices: number[] = [];
    for (let i = 0; i < size; i += 4) {
      for (const start of [i, i + 2]) {
        const next = (start + 4) % size;
        indices.push(start, start + 1, next, next, start + 1, next + 1);
      }
    }
    geometry.setIndex(indices);
    geometry.setAttribute("position", this.positions);
    geometry.setAttribute("color", this.colors);
    this.mesh = new Mesh(geometry, new MeshStandardMaterial({ side: DoubleSide, vertexColors: true, flatShading: true }));
    this.mesh.frustumCulled = false;
  }

  update(bed: SandBed, tide: Tide): void {
    for (let i = 0; i < this.outline.length; i++) {
      const k = this.outline[i];
      const x = k % COLUMNS * CELL - HALF_WIDTH, z = Math.floor(k / COLUMNS) * CELL - HALF_DEPTH;
      const h = bed.heights[k] + 0.006;
      const shade = 1 - 0.5 * bed.wetness[k];
      const n = i * 4;
      this.positions.setXYZ(n, x, 0, z);
      this.positions.setXYZ(n + 1, x, h, z);
      this.positions.setXYZ(n + 2, x, h, z);
      this.positions.setXYZ(n + 3, x, h + tide.depth[k], z);
      this.colors.setXYZ(n, 0.41, 0.25, 0.10);
      this.colors.setXYZ(n + 1, 0.72 * shade, 0.47 * shade, 0.22 * shade);
      this.colors.setXYZ(n + 2, 0.013, 0.22, 0.24);
      this.colors.setXYZ(n + 3, 0.12, 0.57, 0.56);
    }
    this.positions.needsUpdate = this.colors.needsUpdate = true;
  }
}
