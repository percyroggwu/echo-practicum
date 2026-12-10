/**
 * Toy restaurants for the 3D venue map: a little shop with a striped awning and its food on the roof, and a cut-away
 * inside with a table set for the team. Drawing only: names, addresses and walk times come from venues.ts.
 * Materials and shapes are shared through a Kit, so forty shops stay light to draw.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export type FoodKind = "pizza" | "sushi" | "cafe" | "burger" | "wine" | "noodles" | "bowl" | "empanada";

/** Which toy fits a cuisine. Unknown kinds ("Restaurant") get the burger shop. */
export function kindFor(cuisine: string): FoodKind {
  const c = cuisine.toLowerCase();
  if (c.includes("pizza")) return "pizza";
  if (c.includes("japanese") || c.includes("sushi")) return "sushi";
  if (c.includes("french") || c.includes("bistro") || c.includes("café") || c.includes("cafe")) return "cafe";
  if (c.includes("italian") || c.includes("spanish")) return "wine";
  if (c.includes("thai") || c.includes("chinese")) return "noodles";
  if (c.includes("indian") || c.includes("hawaiian") || c.includes("lebanese")) return "bowl";
  if (c.includes("bolivian") || c.includes("latin") || c.includes("peruvian") || c.includes("portuguese")) return "empanada";
  return "burger";
}

/** A small picture word for the cuisine, for pins and the list. */
export function iconFor(cuisine: string): string {
  const c = cuisine.toLowerCase();
  const pairs: [string, string][] = [
    ["pizza", "🍕"], ["japanese", "🍣"], ["french", "🥐"], ["bistro", "☕"], ["italian", "🍝"], ["spanish", "🥘"],
    ["thai", "🍜"], ["chinese", "🥡"], ["indian", "🍛"], ["hawaiian", "🥗"], ["lebanese", "🧆"], ["bolivian", "🥟"],
    ["latin", "🌮"], ["peruvian", "🐟"], ["chicken", "🍗"], ["steak", "🥩"], ["american", "🍔"],
  ];
  return pairs.find(([k]) => c.includes(k))?.[1] ?? "🍽️";
}

/** The food tiles of the venue step: each groups the cuisines in venues.ts. */
export const FOOD_GROUPS: { key: string; icon: string; match: (cuisine: string) => boolean }[] = [
  { key: "Pizza", icon: "🍕", match: (c) => /pizza/i.test(c) },
  { key: "Japanese", icon: "🍣", match: (c) => /japanese/i.test(c) },
  { key: "American", icon: "🍔", match: (c) => /american|steak|^restaurant$/i.test(c) && !/latin/i.test(c) },
  { key: "Indian", icon: "🍛", match: (c) => /indian/i.test(c) },
  { key: "Asian", icon: "🍜", match: (c) => /thai|chinese|hawaiian/i.test(c) },
  { key: "Latin", icon: "🥟", match: (c) => /bolivian|latin|peruvian/i.test(c) },
  { key: "Italian & Spanish", icon: "🍷", match: (c) => /italian|spanish/i.test(c) },
  { key: "French & more", icon: "🥐", match: (c) => /french|bistro|lebanese|portuguese/i.test(c) },
];

export const KIND_LOOK: Record<FoodKind, { body: string; stripe: string; wall: string }> = {
  pizza: { body: "#F2B8A8", stripe: "#D95B4A", wall: "#F6D2C4" },
  sushi: { body: "#B9D3E6", stripe: "#3E6E9E", wall: "#D4E3EE" },
  cafe: { body: "#F3D9A6", stripe: "#63703C", wall: "#F3E2BF" },
  burger: { body: "#C9DDA8", stripe: "#4F7D3A", wall: "#DCE8C6" },
  wine: { body: "#D9C2E6", stripe: "#7A4E9C", wall: "#E6D6EE" },
  noodles: { body: "#F5C4C9", stripe: "#C7475C", wall: "#F7D6D9" },
  bowl: { body: "#F6CF8E", stripe: "#C8892B", wall: "#F8DDB0" },
  empanada: { body: "#F2C98F", stripe: "#E08A2E", wall: "#F6D7AE" },
};
const CREAM = "#FFF6E8";
const SHIRTS = ["#E58FA3", "#7FA2D6", "#E8B25E", "#A796E0", "#69C1CC", "#9CC06A"];

/** Shared materials and shapes; dispose() frees them all. */
export class Kit {
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private geos = new Map<string, THREE.BufferGeometry>();
  mat(color: string, rough = 0.75) {
    const key = `${color}|${rough}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: rough });
      this.mats.set(key, m);
    }
    return m;
  }
  geo(key: string, make: () => THREE.BufferGeometry) {
    let g = this.geos.get(key);
    if (!g) {
      g = make();
      this.geos.set(key, g);
    }
    return g;
  }
  mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, color: string, rough = 0.75) {
    const m = new THREE.Mesh(geo, this.mat(color, rough));
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  box(g: THREE.Object3D, w: number, h: number, d: number, c: string, x: number, y: number, z: number, r = 0.08) {
    const rr = Math.min(r, w / 2, h / 2, d / 2);
    const m = this.mesh(g, this.geo(`b${w}|${h}|${d}|${rr}`, () => new RoundedBoxGeometry(w, h, d, 3, rr)), c);
    m.position.set(x, y + h / 2, z);
    return m;
  }
  cyl(g: THREE.Object3D, rt: number, rb: number, h: number, c: string, x: number, y: number, z: number, seg = 24) {
    const m = this.mesh(g, this.geo(`c${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg)), c);
    m.position.set(x, y + h / 2, z);
    return m;
  }
  ball(g: THREE.Object3D, r: number, c: string, x: number, y: number, z: number) {
    const m = this.mesh(g, this.geo(`s${r}`, () => new THREE.SphereGeometry(r, 24, 16)), c, 0.8);
    m.position.set(x, y, z);
    return m;
  }
  dispose() {
    this.mats.forEach((m) => m.dispose());
    this.geos.forEach((g) => g.dispose());
    this.mats.clear();
    this.geos.clear();
  }
}

/** The food that sits on the roof (and on the counter inside). */
export function foodSign(kit: Kit, kind: FoodKind) {
  const o = new THREE.Group();
  if (kind === "pizza") {
    const sl = new THREE.Group();
    o.add(sl);
    sl.rotation.set(-1.15, Math.PI / 4, 0);
    sl.position.y = 0.75;
    kit.mesh(sl, kit.geo("pz1", () => new THREE.CylinderGeometry(1, 1, 0.16, 32, 1, false, -Math.PI / 7, (2 * Math.PI) / 7)), "#E8B25E");
    kit.mesh(sl, kit.geo("pz2", () => new THREE.CylinderGeometry(0.9, 0.9, 0.18, 32, 1, false, -Math.PI / 7.6, (2 * Math.PI) / 7.6)), "#F7D56A").position.y = 0.02;
    for (const [r, a] of [[0.55, 0.06], [0.35, -0.08], [0.72, -0.1]]) {
      kit.mesh(sl, kit.geo("pz3", () => new THREE.CylinderGeometry(0.09, 0.09, 0.2, 16)), "#C7473A").position.set(Math.sin(a) * r, 0.03, Math.cos(a) * r);
    }
  } else if (kind === "sushi") {
    for (const dx of [-0.32, 0.32]) {
      kit.cyl(o, 0.3, 0.3, 0.36, "#2F4A2A", dx, 0.1, 0);
      kit.cyl(o, 0.25, 0.25, 0.37, "#FBF8F0", dx, 0.105, 0);
      kit.cyl(o, 0.1, 0.1, 0.38, "#F08A4B", dx, 0.105, 0);
    }
  } else if (kind === "cafe") {
    kit.cyl(o, 0.55, 0.55, 0.06, "#FFFFFF", 0, 0.06, 0);
    kit.cyl(o, 0.36, 0.3, 0.55, "#FFFFFF", 0, 0.1, 0);
    kit.cyl(o, 0.33, 0.33, 0.04, "#7A4E2D", 0, 0.62, 0);
    kit.mesh(o, kit.geo("cup", () => new THREE.TorusGeometry(0.18, 0.06, 12, 24)), "#FFFFFF").position.set(0.38, 0.38, 0);
  } else if (kind === "burger") {
    kit.cyl(o, 0.48, 0.44, 0.16, "#E0A04E", 0, 0.1, 0);
    kit.cyl(o, 0.5, 0.5, 0.14, "#7A4A2A", 0, 0.26, 0);
    kit.box(o, 0.9, 0.04, 0.9, "#F6C945", 0, 0.39, 0, 0.02).rotation.y = 0.4;
    kit.cyl(o, 0.52, 0.52, 0.05, "#7FB25A", 0, 0.43, 0);
    kit.ball(o, 0.48, "#E8A85A", 0, 0.48, 0).scale.set(1, 0.62, 1);
    for (const [x, z] of [[0.15, 0.2], [-0.2, 0.05], [0.05, -0.22], [-0.05, 0.3]]) kit.ball(o, 0.035, "#FFF4DA", x, 0.75, z);
  } else if (kind === "wine") {
    kit.cyl(o, 0.17, 0.17, 0.7, "#3E5A3A", -0.18, 0.05, 0);
    kit.cyl(o, 0.07, 0.12, 0.3, "#3E5A3A", -0.18, 0.75, 0);
    kit.cyl(o, 0.18, 0.18, 0.22, "#F1E6CC", -0.18, 0.3, 0);
    kit.cyl(o, 0.14, 0.14, 0.03, "#E8F0F2", 0.3, 0.05, 0.1);
    kit.cyl(o, 0.04, 0.04, 0.32, "#E8F0F2", 0.3, 0.05, 0.1);
    const glass = kit.mesh(o, kit.geo("wg", () => new THREE.SphereGeometry(0.2, 24, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)), "#9C2F4C", 0.3);
    glass.position.set(0.3, 0.58, 0.1);
    glass.rotation.x = Math.PI;
  } else if (kind === "empanada") {
    const e = kit.mesh(o, kit.geo("emp", () => new THREE.CylinderGeometry(0.62, 0.62, 0.22, 32, 1, false, 0, Math.PI)), "#E9A84E");
    e.rotation.set(Math.PI / 2, 0, Math.PI / 4);
    e.position.y = 0.2;
    for (let i = 0; i < 6; i++) {
      const a = (i / 5) * Math.PI;
      kit.ball(e, 0.06, "#D88E36", Math.cos(a) * 0.6, 0, Math.sin(a) * 0.6);
    }
  } else {
    const noodles = kind === "noodles";
    const bowl = kit.mesh(o, kit.geo("bowl", () => new THREE.SphereGeometry(0.5, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)), noodles ? "#C7475C" : "#FFFFFF");
    bowl.position.y = 0.52;
    kit.cyl(o, 0.47, 0.47, 0.05, noodles ? "#F4D58A" : "#E28A2E", 0, 0.48, 0);
    if (noodles) {
      for (const dz of [-0.06, 0.06]) kit.cyl(o, 0.025, 0.025, 1.1, "#8C5A32", 0.1, 0.45, dz).rotation.z = -0.5;
    } else {
      kit.ball(o, 0.12, "#7FB25A", 0.15, 0.55, 0.1);
      kit.ball(o, 0.1, "#FFF4DA", -0.15, 0.55, -0.05);
    }
  }
  return o;
}

/** The shop: about 2.5 units wide, front (door, window, awning) facing +z, a side window facing +x. */
export function buildShop(kit: Kit, kind: FoodKind) {
  const g = new THREE.Group();
  const { body, stripe } = KIND_LOOK[kind];
  kit.box(g, 2.5, 0.18, 2.5, "#D9CFBC", 0, 0, 0, 0.06);
  kit.box(g, 2.2, 1.7, 2.1, body, 0, 0.16, 0, 0.14);
  kit.box(g, 2.4, 0.18, 2.3, "#FFFDF6", 0, 1.82, 0, 0.07);
  kit.box(g, 0.55, 0.85, 0.06, "#4C5A3A", -0.45, 0.2, 1.06, 0.04);
  kit.box(g, 0.75, 0.6, 0.06, "#BFE0EA", 0.45, 0.62, 1.06, 0.04);
  kit.box(g, 0.06, 0.6, 0.9, "#BFE0EA", 1.11, 0.62, 0, 0.03);
  for (let i = 0; i < 6; i++) kit.box(g, 0.36, 0.06, 0.62, i % 2 ? CREAM : stripe, -0.9 + i * 0.36, 1.25, 1.27, 0.02).rotation.x = 0.42;
  for (let i = 0; i < 5; i++) kit.box(g, 0.62, 0.06, 0.34, i % 2 ? CREAM : stripe, 1.33, 1.25, -0.72 + i * 0.36, 0.02).rotation.z = -0.42;
  kit.cyl(g, 0.24, 0.2, 0.32, "#D98E6A", 1.25, 0.16, 1.2);
  kit.ball(g, 0.25, "#7FB25A", 1.25, 0.66, 1.2);
  const sign = foodSign(kit, kind);
  sign.position.set(0, 1.98, 0);
  g.add(sign);
  return { group: g, sign };
}

export function toyPerson(kit: Kit, parent: THREE.Object3D, x: number, z: number, shirt: string, rot = 0, sit = true) {
  const p = new THREE.Group();
  p.position.set(x, sit ? 0.42 : 0, z);
  p.rotation.y = rot;
  parent.add(p);
  const body = kit.mesh(p, kit.geo(sit ? "bodyS" : "bodyW", () => new THREE.CapsuleGeometry(0.2, sit ? 0.28 : 0.5, 8, 16)), shirt);
  body.position.y = sit ? 0.42 : 0.7;
  kit.ball(p, 0.2, "#F2CDAE", 0, sit ? 0.92 : 1.32, 0);
  kit.ball(p, 0.21, "#5A4636", 0, sit ? 0.98 : 1.38, -0.04).scale.set(1, 0.7, 1);
  return p;
}
function chair(kit: Kit, g: THREE.Object3D, x: number, z: number, c: string, rot: number) {
  const s = new THREE.Group();
  s.position.set(x, 0, z);
  s.rotation.y = rot;
  g.add(s);
  kit.box(s, 0.62, 0.18, 0.6, c, 0, 0.34, 0, 0.09);
  kit.box(s, 0.62, 0.62, 0.16, c, 0, 0.5, -0.27, 0.08);
  kit.cyl(s, 0.05, 0.05, 0.34, "#8C7B64", 0, 0, 0);
  kit.cyl(s, 0.22, 0.22, 0.04, "#8C7B64", 0, 0, 0);
}
function pot(kit: Kit, g: THREE.Object3D, x: number, z: number, s = 1) {
  const p = new THREE.Group();
  p.position.set(x, 0, z);
  p.scale.setScalar(s);
  g.add(p);
  kit.cyl(p, 0.3, 0.24, 0.42, "#D98E6A", 0, 0, 0);
  kit.ball(p, 0.36, "#7FB25A", 0, 0.75, 0);
  kit.ball(p, 0.26, "#95C66E", 0.18, 0.95, 0.08);
  kit.ball(p, 0.22, "#A9D47F", 0.02, 1.18, 0);
}

/** A cut-away inside of the restaurant with one long table set for `seats` people (2 to 12). Centred on the origin. */
export function buildInside(kit: Kit, kind: FoodKind, seats: number) {
  const g = new THREE.Group();
  const { wall, stripe } = KIND_LOOK[kind];
  const n = Math.max(2, Math.min(12, Math.round(seats)));
  const perSide = Math.ceil(n / 2);
  const tableW = Math.max(1.8, perSide * 0.8 + 0.4);
  const w = Math.max(6.4, tableW + 3.2), d = 4.6;
  kit.box(g, w + 0.5, 0.5, d + 0.5, "#C9B48E", 0, -0.5, 0, 0.18);
  kit.box(g, w, 0.12, d, "#E9DCC4", 0, -0.08, 0, 0.05);
  kit.box(g, w, 2.6, 0.22, wall, 0, 0, -d / 2 + 0.11, 0.08);
  kit.box(g, 0.22, 2.6, d, wall, -w / 2 + 0.11, 0, 0, 0.08);
  const strips = 16;
  for (let i = 0; i < strips; i++) kit.box(g, w / strips, 0.22, 0.05, i % 2 ? CREAM : stripe, -w / 2 + w / (2 * strips) + (i * w) / strips, 2.25, -d / 2 + 0.24, 0.02);
  kit.box(g, 1.6, 1.0, 0.05, "#BFE0EA", w / 2 - 1.6, 0.9, -d / 2 + 0.24, 0.04);
  // counter with the food on it, and someone behind it
  kit.box(g, 0.7, 1.0, 2.2, "#B58A5A", -w / 2 + 0.75, 0, -0.6, 0.08);
  kit.box(g, 0.8, 0.08, 2.3, "#E9DCC4", -w / 2 + 0.75, 1.0, -0.6, 0.03);
  const sign = foodSign(kit, kind);
  sign.scale.setScalar(0.45);
  sign.position.set(-w / 2 + 0.75, 1.08, -0.9);
  g.add(sign);
  toyPerson(kit, g, -w / 2 + 1.45, -0.6, "#E8B25E", -Math.PI / 2, false);
  // the long table
  const tx = 0.6;
  kit.box(g, tableW, 0.1, 1.15, "#C99A63", tx, 0.72, 0.35, 0.05);
  for (const [x, z] of [[tx - tableW / 2 + 0.15, -0.1], [tx + tableW / 2 - 0.15, -0.1], [tx - tableW / 2 + 0.15, 0.8], [tx + tableW / 2 - 0.15, 0.8]]) kit.cyl(g, 0.05, 0.05, 0.72, "#8C6A4A", x, 0, z);
  for (let i = 0; i < perSide; i++) {
    const x = tx - ((perSide - 1) * 0.8) / 2 + i * 0.8;
    chair(kit, g, x, -0.55, SHIRTS[i % 6], 0);
    kit.cyl(g, 0.17, 0.15, 0.03, "#FFFFFF", x, 0.82, 0.05);
    kit.cyl(g, 0.05, 0.04, 0.16, "#DDEBF0", x + 0.2, 0.82, 0.05);
    if (i * 2 + 1 < n) {
      chair(kit, g, x, 1.25, SHIRTS[(i + 3) % 6], Math.PI);
      kit.cyl(g, 0.17, 0.15, 0.03, "#FFFFFF", x, 0.82, 0.65);
      kit.cyl(g, 0.05, 0.04, 0.16, "#DDEBF0", x + 0.2, 0.82, 0.65);
    }
  }
  kit.ball(g, 0.12, "#F2C14E", tx, 0.95, 0.35);
  for (const x of [tx - tableW / 4, tx + tableW / 4]) {
    kit.cyl(g, 0.01, 0.01, 0.6, "#5F6855", x, 2.0, 0.35);
    kit.cyl(g, 0.08, 0.28, 0.24, "#F0D9A2", x, 1.78, 0.35);
  }
  pot(kit, g, w / 2 - 0.5, -d / 2 + 0.6, 0.85);
  pot(kit, g, -w / 2 + 0.6, d / 2 - 0.6, 0.7);
  const bb = new THREE.Box3().setFromObject(g);
  g.position.sub(bb.getCenter(new THREE.Vector3()));
  return { group: g, span: Math.max(w, d) * 0.5 };
}
