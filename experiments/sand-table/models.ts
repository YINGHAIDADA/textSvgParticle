import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, DoubleSide, Group, LatheGeometry, Mesh, MeshStandardMaterial,
  SphereGeometry, TorusGeometry, Vector2,
} from "three";
import type { Material } from "three";
import { HALF_DEPTH, HALF_WIDTH, MOLDS } from "./sand";
import type { Mold } from "./sand";

export type Tool = "stick" | "shovel" | "mold" | "smash";
export const BUCKET_HEIGHT = 0.94;

const teal = new MeshStandardMaterial({ color: "#2b6b68", roughness: 0.66 });
const tealDark = new MeshStandardMaterial({ color: "#173d3d", roughness: 0.72 });
const wood = new MeshStandardMaterial({ color: "#bd8b59", roughness: 0.83 });
const metal = new MeshStandardMaterial({ color: "#937053", roughness: 0.42, metalness: 0.4 });
const coral = new MeshStandardMaterial({ color: "#c7614c", roughness: 0.45 });
const handle = new MeshStandardMaterial({ color: "#efd4a2", roughness: 0.71 });
const rubber = new MeshStandardMaterial({ color: "#265456", roughness: 0.57 });
const pale = new MeshStandardMaterial({ color: "#d8ad74", roughness: 0.92 });
const bucketWall = coral.clone();
bucketWall.side = DoubleSide;
const fortWall = teal.clone();
fortWall.side = DoubleSide;

function box(w: number, h: number, d: number, material: Material, x = 0, y = 0, z = 0): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function cylinder(top: number, bottom: number, h: number, material: Material, y: number, segments = 36): Mesh {
  const mesh = new Mesh(new CylinderGeometry(top, bottom, h, segments), material);
  mesh.position.y = y;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function ring(radius: number, thickness: number, material: Material, y: number, segments = 56): Mesh {
  const mesh = new Mesh(new TorusGeometry(radius, thickness, 9, segments), material);
  mesh.position.y = y;
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = true;
  return mesh;
}

export function makeTray(): Group {
  const tray = new Group();
  const w = HALF_WIDTH * 2, d = HALF_DEPTH * 2;
  const rail = 0.47;
  tray.add(box(w + 1.15, 0.35, d + 1.15, tealDark, 0, -0.32));
  tray.add(box(w + 0.99, 0.17, d + 0.99, teal, 0, -0.105));
  tray.add(box(w + 0.07, 0.12, d + 0.07, wood, 0, -0.067));
  for (const sign of [-1, 1]) {
    const z = sign * (HALF_DEPTH + rail / 2);
    const x = sign * (HALF_WIDTH + rail / 2);
    tray.add(box(w + rail * 2, 0.35, rail, teal, 0, 0.15, z));
    tray.add(box(rail, 0.35, d, teal, x, 0.15));
    tray.add(box(w + rail * 2, 0.085, rail * 0.93, wood, 0, 0.37, z));
    tray.add(box(rail * 0.93, 0.085, d, wood, x, 0.37));
    tray.add(box(w + rail * 2, 0.035, 0.055, pale, 0, 0.4, z + sign * 0.16));
    tray.add(box(0.055, 0.035, d, pale, x + sign * 0.16, 0.4));
    for (const end of [-1, 1]) {
      const stud = cylinder(0.070, 0.074, 0.034, metal, 0.43, 16);
      stud.position.x = end * (HALF_WIDTH + rail * 0.50);
      stud.position.z = z;
      tray.add(stud);
    }
  }
  const plate = box(1.35, 0.19, 0.038, metal, 0, 0.16, HALF_DEPTH + rail + 0.017);
  tray.add(plate);
  for (let i = 0; i < 9; i++) {
    tray.add(box(0.038, i % 4 === 0 ? 0.089 : 0.05, 0.009, handle, (i - 4) * 0.121,
      0.16, HALF_DEPTH + rail + 0.04));
  }
  return tray;
}

export function makeTool(tool: Exclude<Tool, "mold">): Group {
  const group = new Group();
  switch (tool) {
    case "stick": {
      const shaft = new Mesh(new CapsuleGeometry(0.048, 0.96, 7, 12), handle);
      shaft.position.y = 0.55;
      shaft.castShadow = true;
      group.add(shaft, cylinder(0.052, 0.055, 0.08, teal, 0.89));
      break;
    }
    case "shovel": {
      group.add(cylinder(0.050, 0.065, 0.66, handle, 0.64));
      group.add(box(0.46, 0.074, 0.44, coral, 0, 0.075, 0.12));
      group.add(box(0.045, 0.12, 0.42, coral, -0.205, 0.131, 0.10));
      group.add(box(0.045, 0.12, 0.42, coral, 0.205, 0.131, 0.10));
      group.add(box(0.41, 0.12, 0.055, coral, 0, 0.14, -0.09));
      group.add(box(0.28, 0.065, 0.12, tealDark, 0, 0.99));
      break;
    }
    case "smash": {
      group.add(cylinder(0.055, 0.055, 0.68, wood, 0.51));
      const head = cylinder(0.20, 0.20, 0.58, rubber, 0.12, 22);
      head.rotation.z = Math.PI / 2;
      group.add(head);
      const brace = cylinder(0.202, 0.202, 0.055, coral, 0.12, 22);
      brace.rotation.z = Math.PI / 2;
      group.add(brace);
      break;
    }
    default: {
      const exhaustive: never = tool;
      throw new Error(`Unknown sand tool: ${exhaustive}`);
    }
  }
  group.rotation.set(-0.19, -0.36, -0.38);
  return group;
}

export function makeShovelLoad(): Mesh {
  const load = new Mesh(new SphereGeometry(1, 16, 8), pale.clone());
  load.position.set(0, 0.145, 0.12);
  load.castShadow = true;
  load.receiveShadow = true;
  return load;
}

export function makeBucket(mold: Mold): { group: Group; fill: Mesh } {
  const group = new Group();
  const { radius } = MOLDS[mold];
  const round = mold === "tower";
  const segments = round ? 48 : 4;
  const span = round ? radius : radius * Math.SQRT2;
  const bottom = span * 0.72;
  const wall = round ? bucketWall : fortWall;
  const wallShape = [new Vector2(0, 0), new Vector2(bottom, 0), new Vector2(bottom, 0.064),
    new Vector2(span, BUCKET_HEIGHT), new Vector2(span * 0.94, BUCKET_HEIGHT),
    new Vector2(bottom * 0.94, 0.065), new Vector2(0, 0.065)];
  const shell = new Mesh(new LatheGeometry(wallShape, segments), wall);
  if (!round) shell.rotation.y = Math.PI / 4;
  shell.castShadow = true;
  shell.receiveShadow = true;
  group.add(shell);
  const lip = ring(span * 0.98, 0.044, round ? coral : teal, BUCKET_HEIGHT, segments);
  if (!round) lip.rotation.set(Math.PI / 2, 0, Math.PI / 4);
  group.add(lip);
  const stripe = ring(span * 0.885, 0.018, handle, BUCKET_HEIGHT * 0.67, segments);
  if (!round) stripe.rotation.set(Math.PI / 2, 0, Math.PI / 4);
  group.add(stripe);
  const grip = new Mesh(new TorusGeometry(radius * 1.05, 0.023, 7, 35, Math.PI), metal);
  grip.position.y = BUCKET_HEIGHT * 0.68;
  grip.rotation.set(0, 0.07, Math.PI);
  group.add(grip);
  const fill = cylinder(1, 1, 0.044, pale.clone(), 0.18, segments);
  if (!round) fill.rotation.y = Math.PI / 4;
  group.add(fill);
  return { group, fill };
}
