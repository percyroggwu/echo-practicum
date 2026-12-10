/**
 * The 3D venue map for the Team Dinner & Event Planner: the streets around the office as a tilted map (north up),
 * colourful low buildings, and each restaurant as a toy shop at its real address. Hover lifts a shop, the chosen one
 * glows and gets a walking route along real streets. Drawing only: which places show and which is chosen come from
 * the caller (VenueMap3D.tsx); places and walk times come from venues.ts.
 *
 * Streets are drawn from approximate centre lines of the DC grid around Foggy Bottom (numbered and lettered streets,
 * Pennsylvania, New Hampshire and Connecticut Avenues, Washington Circle). Blocks are filled with simplified
 * buildings, not real footprints. 1 unit = 10 m, x east, z south, the office at the origin.
 */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Venue } from "./actionTypes";
import { Kit, buildInside, buildShop, kindFor, toyPerson, type FoodKind } from "./venueToys";

type LatLon = { lat: number; lon: number };
export type VenueMapEngine = {
  resize: (w: number, h: number) => void;
  pick: (x: number, y: number) => string | null;
  setHover: (id: string | null) => void;
  setShown: (ids: string[]) => void;
  setSelected: (id: string | null) => void;
  anchor: (id: string) => { x: number; y: number } | null;
  landmarks: () => { key: string; label: string; x: number; y: number; behind: boolean }[];
  /** Streets the route follows to a place, e.g. "East on I St, then north on 20th St". */
  routeText: (id: string) => string;
  /** Pan so a place is in view (null: back to the overview). */
  focus: (id: string | null) => void;
  /** Room on the right covered by the side panel, in px: the map centres in what is left. */
  setInset: (px: number) => void;
  zoomBy: (factor: number) => void;
  /** Zoom keeping the spot under (x, y) in place, like a street map. */
  zoomAt: (factor: number, x: number, y: number) => void;
  /** Drag the map by a screen distance in px. */
  panBy: (dx: number, dy: number) => void;
  /** Turn the map around its centre. */
  rotateBy: (radians: number) => void;
  resetView: () => void;
  setFlat: (flat: boolean) => void;
  onFrame: (cb: (() => void) | null) => void;
  dispose: () => void;
};

const NUM: [string, number][] = [
  ["25th St", -77.0539], ["24th St", -77.0519], ["23rd St", -77.0503], ["22nd St", -77.0487], ["21st St", -77.0468],
  ["20th St", -77.0452], ["19th St", -77.0436], ["18th St", -77.0418], ["17th St", -77.0398], ["16th St", -77.0365],
];
const LET: [string, number][] = [
  ["N St", 38.9065], ["M St", 38.9052], ["L St", 38.9038], ["K St", 38.9024], ["I St", 38.9012], ["H St", 38.8996],
  ["G St", 38.8983], ["F St", 38.8969], ["E St", 38.8955],
];
const AVES = [
  { n: "Pennsylvania Ave", a: [38.9024, -77.0503], b: [38.899, -77.0398], w: 2.8 },
  { n: "New Hampshire Ave", a: [38.8963, -77.0556], b: [38.9096, -77.0434], w: 2.6 },
  { n: "Connecticut Ave", a: [38.8995, -77.037], b: [38.9096, -77.0434], w: 2.6 },
];
const BLD = ["#F6D3C2", "#D6EACB", "#DAD3F1", "#CFE2F3", "#F7E3AE", "#F3CCD6", "#CDEBE6", "#EFE6D6"];
const SHOP_SCALE = 1.75;

function makeRenderer(canvas: HTMLCanvasElement) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  r.setClearColor(0x000000, 0);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.toneMapping = THREE.NeutralToneMapping;
  r.toneMappingExposure = 0.9;
  return r;
}
function environment(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  const pm = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pm.fromScene(room, 0.04).texture;
  room.dispose();
  pm.dispose();
  scene.environment = env;
  scene.environmentIntensity = 0.35;
  scene.add(new THREE.HemisphereLight("#FFF8EC", "#B8AC8C", 0.95));
  return env;
}

export function createVenueMap(canvas: HTMLCanvasElement, venues: Venue[], office: LatLon, opts: { reducedMotion?: boolean } = {}): VenueMapEngine {
  const renderer = makeRenderer(canvas);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog("#F3F1EA", 170, 300);
  const env = environment(renderer, scene);
  const sun = new THREE.DirectionalLight("#FFEBD0", 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 300 });
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const kit = new Kit();
  const own: THREE.BufferGeometry[] = [], ownMats: THREE.Material[] = [], textures: THREE.Texture[] = [];
  const X = (lon: number) => (lon - office.lon) * 8666;
  const Z = (lat: number) => -(lat - office.lat) * 11100;
  const V2 = (ll: number[]) => new THREE.Vector2(X(ll[1]), Z(ll[0]));

  // ---- bounds: every place plus a margin
  const px = venues.map((v) => X(v.lon)), pz = venues.map((v) => Z(v.lat));
  const XMIN = Math.min(-40, ...px) - 22, XMAX = Math.max(40, ...px) + 22, ZMIN = Math.min(-40, ...pz) - 22, ZMAX = Math.max(40, ...pz) + 22;

  // ---- land, water, streets
  const plane = (w: number, d: number, color: string, x: number, y: number, z: number) => {
    const g = new THREE.PlaneGeometry(w, d);
    own.push(g);
    const m = new THREE.Mesh(g, kit.mat(color, 0.95));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  plane(600, 600, "#F1ECDF", 0, -0.02, 0);
  const riverX = X(-77.0586);
  if (riverX > XMIN - 30) plane(200, 600, "#B9DCEB", riverX - 100, 0.0, 0);
  const strip = (a: THREE.Vector2, b: THREE.Vector2, w: number, fill: string, edge: string, y = 0) => {
    const d = new THREE.Vector2().subVectors(b, a), len = d.length(), ang = -Math.atan2(d.y, d.x);
    const mid = new THREE.Vector2().addVectors(a, b).multiplyScalar(0.5);
    for (const [ww, col, yy] of [[w + 0.5, edge, y + 0.01], [w, fill, y + 0.03]] as [number, string, number][]) {
      const m = new THREE.Mesh(kit.geo(`strip${len.toFixed(2)}|${ww}`, () => new THREE.BoxGeometry(len, 0.04, ww)), kit.mat(col, 0.9));
      m.position.set(mid.x, yy, mid.y);
      m.rotation.y = ang;
      m.receiveShadow = true;
      scene.add(m);
    }
  };
  const xs = NUM.map(([, l]) => X(l)).filter((x) => x > XMIN - 4 && x < XMAX + 4);
  const zs = LET.map(([, l]) => Z(l)).filter((z) => z > ZMIN - 4 && z < ZMAX + 4).sort((a, b) => a - b);
  const streetEnd = (x: number) => (x < riverX + 2 ? riverX + 2 : x);
  for (const x of xs) if (x > riverX) strip(new THREE.Vector2(x, ZMIN), new THREE.Vector2(x, ZMAX), 1.9, "#FFFFFF", "#DAD4C8");
  for (const z of zs) strip(new THREE.Vector2(streetEnd(XMIN), z), new THREE.Vector2(XMAX, z), 1.9, "#FFFFFF", "#DAD4C8");
  const aves = AVES.map((a) => ({ ...a, A: V2(a.a), B: V2(a.b) }));
  for (const av of aves) {
    const d = new THREE.Vector2().subVectors(av.B, av.A);
    let a = av.A.clone().addScaledVector(d, -1.5), b = av.B.clone().addScaledVector(d, 1.5);
    if (a.x < riverX) a = av.A.clone().addScaledVector(d, (riverX + 2 - av.A.x) / d.x);
    if (b.x < riverX) b = av.A.clone().addScaledVector(d, (riverX + 2 - av.A.x) / d.x);
    strip(a, b, av.w, "#FFF1C4", "#E6D3A0", 0.02);
  }
  const circle = V2([38.9024, -77.0503]);
  const ring = (r0: number, r1: number, color: string, y: number) => {
    const g = new THREE.RingGeometry(r0, r1, 72);
    own.push(g);
    const m = new THREE.Mesh(g, kit.mat(color, 0.9));
    m.rotation.x = -Math.PI / 2;
    m.position.set(circle.x, y, circle.y);
    scene.add(m);
  };
  ring(6.0, 9.2, "#E6D3A0", 0.07);
  ring(6.25, 8.95, "#FFF1C4", 0.08);
  const disc = new THREE.Mesh((() => { const g = new THREE.CircleGeometry(6, 64); own.push(g); return g; })(), kit.mat("#A8DA86", 0.95));
  disc.rotation.x = -Math.PI / 2;
  disc.position.set(circle.x, 0.09, circle.y);
  disc.receiveShadow = true;
  scene.add(disc);
  kit.cyl(scene, 0.9, 1.1, 0.8, "#E5DECD", circle.x, 0.09, circle.y);
  kit.cyl(scene, 0.25, 0.25, 1.4, "#9C8E72", circle.x, 0.89, circle.y);
  const parks = [
    { x0: X(-77.0466), x1: X(-77.0454), z0: Z(38.8994), z1: Z(38.8985) }, // University Yard
    { x0: X(-77.0397), x1: X(-77.0388), z0: Z(38.9023), z1: Z(38.9013) }, // Farragut Square
  ];
  for (const p of parks) plane(p.x1 - p.x0, p.z1 - p.z0, "#A8DA86", (p.x0 + p.x1) / 2, 0.06, (p.z0 + p.z1) / 2);

  // ---- street names painted on the map
  const label = (text: string, x: number, z: number, ang: number, size = 1.7) => {
    const c = document.createElement("canvas");
    const k = c.getContext("2d");
    if (!k) return;
    k.font = "600 64px Inter, sans-serif";
    c.width = Math.ceil(k.measureText(text).width + 40);
    c.height = 96;
    k.font = "600 64px Inter, sans-serif";
    k.fillStyle = "#6B695F";
    k.textBaseline = "middle";
    k.fillText(text, 20, 50);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    textures.push(tex);
    const g = new THREE.PlaneGeometry((size * c.width) / c.height, size);
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    own.push(g);
    ownMats.push(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.rotation.set(-Math.PI / 2, 0, ang);
    mesh.position.set(x, 0.12, z);
    scene.add(mesh);
  };

  // ---- shops at their real addresses, nudged just off the street they face and apart from each other
  const pts = venues.map((v) => ({ v, x: X(v.lon), z: Z(v.lat) }));
  const lineSide = (p: { x: number; z: number }, a: THREE.Vector2, b: THREE.Vector2) => {
    const d = new THREE.Vector2().subVectors(b, a), n = new THREE.Vector2(-d.y, d.x).normalize();
    return { s: (p.x - a.x) * n.x + (p.z - a.y) * n.y, n };
  };
  for (let it = 0; it < 40; it++) for (const p of pts) {
    for (const x of xs) { const dx = p.x - x; if (Math.abs(dx) < 3.2) p.x = x + Math.sign(dx || 1) * 3.2; }
    for (const z of zs) { const dz = p.z - z; if (Math.abs(dz) < 3.2) p.z = z + Math.sign(dz || 1) * 3.2; }
    for (const av of aves) { const { s, n } = lineSide(p, av.A, av.B); if (Math.abs(s) < 3.7) { const k = Math.sign(s || 1) * (3.7 - Math.abs(s)); p.x += n.x * k; p.z += n.y * k; } }
    for (const q of pts) if (q !== p) { const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz); if (d < 4.6) { const k = (4.6 - d) / 2 / (d || 1); p.x += dx * k; p.z += dz * k; } }
    const r = Math.hypot(p.x, p.z); if (r < 5.6) { p.x *= 5.6 / (r || 1); p.z *= 5.6 / (r || 1); }
    if (p.x < riverX + 3) p.x = riverX + 3;
  }
  type Shop = { id: string; kind: FoodKind; g: THREE.Group; sign: THREE.Group; x: number; z: number; lift: number; shown: boolean };
  const shops = new Map<string, Shop>();
  const pickables: THREE.Object3D[] = [];
  for (const p of pts) {
    const kind = kindFor(p.v.cuisine);
    const { group, sign } = buildShop(kit, kind);
    group.position.set(p.x, 0.05, p.z);
    group.scale.setScalar(SHOP_SCALE);
    group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.userData.venue = p.v.id; pickables.push(o); } });
    scene.add(group);
    shops.set(p.v.id, { id: p.v.id, kind, g: group, sign, x: p.x, z: p.z, lift: 0, shown: true });
  }

  // ---- your office: the olive building at the origin
  kit.box(scene, 5.4, 6.5, 4.6, "#7E8B55", 0, 0.05, 0, 0.25);
  for (let fl = 0; fl < 5; fl++) for (let c = 0; c < 4; c++) {
    kit.box(scene, 0.75, 0.7, 0.05, "#E9F1D6", -1.8 + c * 1.2, 0.7 + fl * 1.15, 2.31, 0.03);
    kit.box(scene, 0.05, 0.7, 0.75, "#E9F1D6", 2.71, 0.7 + fl * 1.15, -1.5 + c * 1.0, 0.03);
  }
  kit.box(scene, 5.6, 0.24, 4.8, "#5D6B38", 0, 6.55, 0, 0.1);

  // ---- other buildings and trees, as instanced shapes (one draw call each)
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const blocked = (x: number, z: number, r: number) =>
    pts.some((p) => Math.hypot(p.x - x, p.z - z) < r + 2.9) || Math.hypot(x, z) < r + 3.8 || Math.hypot(x - circle.x, z - circle.y) < r + 9.5 ||
    aves.some((av) => Math.abs(lineSide({ x, z }, av.A, av.B).s) < r + 1.9) || x < riverX + r + 1 ||
    parks.some((p) => x > p.x0 - r && x < p.x1 + r && z > p.z0 - r && z < p.z1 + r);
  const buildings: { x: number; z: number; w: number; d: number; h: number; c: string }[] = [];
  const trees: { x: number; z: number; s: number }[] = [];
  const gx = [streetEnd(XMIN), ...xs.filter((x) => x > riverX), XMAX], gz = [ZMIN, ...zs, ZMAX];
  for (let i = 0; i < gx.length - 1; i++) for (let j = 0; j < gz.length - 1; j++) {
    const x0 = gx[i] + 1.9, x1 = gx[i + 1] - 1.9, z0 = gz[j] + 1.9, z1 = gz[j + 1] - 1.9;
    if (x1 - x0 < 4 || z1 - z0 < 4) continue;
    const nx = Math.max(1, Math.round((x1 - x0) / 5)), nz = Math.max(1, Math.round((z1 - z0) / 6));
    const lw = (x1 - x0) / nx, ld = (z1 - z0) / nz;
    for (let a = 0; a < nx; a++) for (let c = 0; c < nz; c++) {
      const cx = x0 + lw * (a + 0.5), cz = z0 + ld * (c + 0.5), w = lw - 0.7, d = ld - 0.7;
      if (blocked(cx, cz, Math.max(w, d) / 2)) {
        if (rand() < 0.35 && !blocked(cx, cz, 0.6)) trees.push({ x: cx, z: cz, s: 1 });
        continue;
      }
      buildings.push({ x: cx, z: cz, w, d, h: 1.2 + rand() * 2.6, c: BLD[Math.floor(rand() * BLD.length)] });
    }
  }
  for (const z of zs) for (let x = streetEnd(XMIN) + 4; x < XMAX; x += 9) if (!blocked(x, z + 1.6, 0.5)) trees.push({ x, z: z + 1.6, s: 0.8 });
  for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; trees.push({ x: circle.x + Math.cos(a) * 4, z: circle.y + Math.sin(a) * 4, s: 1 }); }
  for (const p of parks) for (let i = 0; i < 6; i++) trees.push({ x: p.x0 + 2 + (i % 3) * ((p.x1 - p.x0 - 4) / 2), z: p.z0 + 2 + Math.floor(i / 3) * (p.z1 - p.z0 - 4), s: 1.1 });
  const inst = (geo: THREE.BufferGeometry, count: number, set: (m: THREE.Matrix4, c: THREE.Color, i: number) => void, rough = 0.85) => {
    own.push(geo);
    const mm = new THREE.MeshStandardMaterial({ roughness: rough });
    ownMats.push(mm);
    const im = new THREE.InstancedMesh(geo, mm, Math.max(1, count));
    im.count = count;
    const m = new THREE.Matrix4(), c = new THREE.Color();
    for (let i = 0; i < count; i++) { set(m, c, i); im.setMatrixAt(i, m); im.setColorAt(i, c); }
    im.castShadow = im.receiveShadow = true;
    scene.add(im);
  };
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
  inst(new RoundedBoxGeometry(1, 1, 1, 2, 0.06), buildings.length, (m, c, i) => {
    const b = buildings[i];
    m.compose(pos.set(b.x, 0.05 + b.h / 2, b.z), q, sc.set(b.w, b.h, b.d));
    c.set(b.c);
  });
  inst(new THREE.BoxGeometry(1, 1, 1), buildings.length, (m, c, i) => {
    const b = buildings[i];
    m.compose(pos.set(b.x, 0.11 + b.h, b.z), q, sc.set(b.w - 0.5, 0.12, b.d - 0.5));
    c.set("#FFFDF7");
  });
  inst(new THREE.SphereGeometry(1, 16, 12), trees.length, (m, c, i) => {
    const t = trees[i];
    m.compose(pos.set(t.x, 1.3 * t.s, t.z), q, sc.setScalar(0.95 * t.s));
    c.set(i % 3 ? "#8CC063" : "#6FB36A");
  }, 0.8);
  inst(new THREE.CylinderGeometry(0.13, 0.16, 1, 8), trees.length, (m, c, i) => {
    const t = trees[i];
    m.compose(pos.set(t.x, 0.35 * t.s, t.z), q, sc.set(t.s, 0.7 * t.s, t.s));
    c.set("#8C6A4A");
  });

  // ---- street names, placed near the middle of what is shown
  const near = (vals: number[], target: number) => vals.reduce((b, v) => (Math.abs(v - target) < Math.abs(b - target) ? v : b), vals[0]);
  NUM.forEach(([n, lon], i) => { const x = X(lon); if (x > riverX && x > XMIN && x < XMAX) label(`${n} NW`, x, near([-30, -16, 18, 30], (i % 2 ? -1 : 1) * 22) + (i % 3) * 2, Math.PI / 2); });
  LET.forEach(([n, lat], i) => { const z = Z(lat); if (z > ZMIN && z < ZMAX) label(`${n} NW`, (i % 2 ? -1 : 1) * (24 + (i % 3) * 6), z, 0); });
  for (const av of aves) {
    const d = new THREE.Vector2().subVectors(av.B, av.A), ang = Math.atan2(-d.y, d.x);
    const at = av.n.startsWith("Penn") ? [0.62, -0.75] : [0.6];
    for (const t of at) { const p = av.A.clone().addScaledVector(d, t); if (p.x > riverX + 6) label(`${av.n} NW`, p.x, p.y, ang, 2.1); }
  }

  // ---- the chosen place: glow, dotted route along streets, three walkers
  const glowMat = new THREE.MeshStandardMaterial({ color: "#F0D9A2", emissive: "#F0D9A2", emissiveIntensity: 0.9, transparent: true, opacity: 0 });
  ownMats.push(glowMat);
  const glow = new THREE.Mesh(kit.geo("glow", () => new THREE.CylinderGeometry(3.2, 3.2, 0.1, 48)), glowMat);
  scene.add(glow);
  const dotMat = new THREE.MeshStandardMaterial({ color: "#E39B2D", emissive: "#E8A53A", emissiveIntensity: 0.55 });
  ownMats.push(dotMat);
  const dotGeo = kit.geo("dot", () => new THREE.CylinderGeometry(0.75, 0.75, 0.14, 18));
  const dots: THREE.Mesh[] = [];
  const walkers = SHIRTS3.map((c) => { const g = new THREE.Group(); toyPerson(kit, g, 0, 0, c, 0, false); g.scale.setScalar(1.3); g.visible = false; scene.add(g); return g; });
  let route: THREE.CurvePath<THREE.Vector3> | null = null, routeAt = 0;
  const streetName = (list: [string, number][], v: number, conv: (l: number) => number) => list.reduce((b, s) => (Math.abs(conv(s[1]) - v) < Math.abs(conv(b[1]) - v) ? s : b), list[0])[0];
  function planRoute(id: string) {
    const s = shops.get(id);
    if (!s) return { pts: [] as THREE.Vector3[], text: "" };
    const za = zs.reduce((b, z) => (Math.abs(z) < Math.abs(b) ? z : b), zs[0]);
    const xb = xs.filter((x) => x > riverX).reduce((b, x) => (Math.abs(x - s.x) < Math.abs(b - s.x) ? x : b), xs[0]);
    const y = 0.2;
    const p = [new THREE.Vector3(0, y, za > 0 ? 2.6 : -2.6), new THREE.Vector3(0, y, za), new THREE.Vector3(xb, y, za), new THREE.Vector3(xb, y, s.z), new THREE.Vector3(s.x, y, s.z)];
    const clean = p.filter((v, i) => i === 0 || v.distanceTo(p[i - 1]) > 0.5);
    const legs: string[] = [];
    const ew = xb - 0, ns = s.z - za;
    if (Math.abs(ew) > 3) legs.push(`${ew > 0 ? "east" : "west"} on ${streetName(LET, za, Z)}`);
    if (Math.abs(ns) > 3) legs.push(`${ns < 0 ? "north" : "south"} on ${streetName(NUM, xb, X)}`);
    const text = legs.length ? legs.map((l, i) => (i ? l : l[0].toUpperCase() + l.slice(1))).join(", then ") : "Just around the corner";
    return { pts: clean, text };
  }

  // ---- camera: tilted, north up; it eases to fit whatever places are shown
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 700);
  const target = new THREE.Vector3(), want = new THREE.Vector3();
  let dist = 140, wantDist = 140;
  const TILTED = new THREE.Vector3(-0.04, 0.75, 0.66).normalize(), FLAT = new THREE.Vector3(0, 1, 0.04).normalize();
  const TILT = TILTED.clone();
  let tiltWant = TILTED.clone(), tiltBase = TILTED.clone(), az = 0, zoomK = 1, inset = 0;
  const UP = new THREE.Vector3(0, 1, 0);
  const aimTilt = () => { tiltWant = tiltBase.clone().applyAxisAngle(UP, az); };
  const clampXZ = (v: THREE.Vector3) => { v.x = Math.min(XMAX, Math.max(XMIN, v.x)); v.z = Math.min(ZMAX, Math.max(ZMIN, v.z)); return v; };
  const base = new THREE.Vector3();
  let baseDist = 120;
  function fitTo(ids: string[]) {
    const list = ids.map((id) => shops.get(id)).filter(Boolean) as Shop[];
    const xsS = [0, ...list.map((s) => s.x)], zsS = [0, ...list.map((s) => s.z)];
    const x0 = Math.min(...xsS), x1 = Math.max(...xsS), z0 = Math.min(...zsS), z1 = Math.max(...zsS);
    base.set((x0 + x1) / 2, 0, (z0 + z1) / 2 - 3);
    want.copy(base);
    const aspect = Math.max(0.6, (W - inset) / H);
    const span = Math.max((x1 - x0 + 12) / aspect, (z1 - z0 + 12) * 0.82, 30);
    // like a street map: stay close enough to see the shops; places further out come into view on hover
    baseDist = Math.min((span / (2 * Math.tan((camera.fov * Math.PI) / 360))) * 1.0, 92 + H * 0.02);
    wantDist = baseDist * zoomK;
  }

  let W = 1, H = 1, hoverId: string | null = null, selectedId: string | null = null, raf = 0, disposed = false, frameCb: (() => void) | null = null, first = true;
  let shownIds = venues.map((v) => v.id);
  const motion = !opts.reducedMotion;
  const t0 = performance.now();
  let last = t0;
  function frame(now: number) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const T = (now - t0) / 1000;
    const k = motion ? 1 - Math.exp(-dt * 10) : 1;
    const kc = motion && !first ? 1 - Math.exp(-dt * 4) : 1;
    first = false;
    target.lerp(want, kc);
    dist += (wantDist - dist) * kc;
    TILT.lerp(tiltWant, kc).normalize();
    camera.position.copy(target).addScaledVector(TILT, dist);
    camera.lookAt(target);
    if (scene.fog instanceof THREE.Fog) { scene.fog.near = dist * 1.25; scene.fog.far = dist * 2.4; }
    sun.position.set(target.x + 40, 80, target.z + 50);
    sun.target.position.copy(target);
    for (const s of shops.values()) {
      s.g.visible = s.shown;
      const on = s.id === hoverId || s.id === selectedId ? 1 : 0;
      s.lift += (on - s.lift) * k;
      const bob = motion && s.id === hoverId && s.id !== selectedId ? Math.sin(T * 3) * 0.06 * s.lift : 0;
      s.g.position.y = 0.05 + s.lift * 1.3 + bob;
      s.g.scale.setScalar(SHOP_SCALE * (1 + s.lift * 0.14));
      if (motion) s.sign.rotation.y = T * 0.6 + s.x;
    }
    const sel = selectedId ? shops.get(selectedId) : null;
    glow.visible = !!sel;
    if (sel) {
      glow.position.set(sel.x, 0.06, sel.z);
      glowMat.opacity = Math.min(1, glowMat.opacity + dt * 3);
    } else glowMat.opacity = 0;
    if (route) {
      routeAt = Math.min(1, routeAt + dt / (motion ? 1.3 : 0.01));
      dots.forEach((d, i) => { d.visible = i / Math.max(1, dots.length - 1) <= routeAt; if (motion) d.scale.setScalar(1 + 0.2 * Math.sin(T * 5 - i * 0.6)); });
      walkers.forEach((w, i) => {
        const u = motion ? ((T * 0.18 + i * 0.07) % 1.25) : 0.5 + i * 0.05;
        w.visible = routeAt >= 1 && u <= 1;
        if (!w.visible || !route) return;
        const a = route.getPointAt(Math.min(1, u)), b = route.getPointAt(Math.min(1, u + 0.01));
        w.position.set(a.x, 0.2 + (motion ? Math.abs(Math.sin(T * 9 + i * 2)) * 0.08 : 0), a.z);
        w.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      });
    }
    renderer.render(scene, camera);
    frameCb?.();
  }
  raf = requestAnimationFrame(frame);

  const project = (v: THREE.Vector3) => { const p = v.clone().project(camera); return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H, behind: p.z > 1 }; };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const metro = new THREE.Vector3(X(-77.05025), 1, Z(38.90096));
  return {
    resize(w, h) {
      W = Math.max(1, w);
      H = Math.max(1, h);
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.setViewOffset(W, H, inset / 2, 0, W, H);
      camera.updateProjectionMatrix();
      fitTo(shownIds);
    },
    pick(x, y) {
      ndc.set((x / W) * 2 - 1, -(y / H) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(pickables, false).find((h) => shops.get(h.object.userData.venue as string)?.shown);
      return (hit?.object.userData.venue as string) ?? null;
    },
    setHover(id) { hoverId = id; },
    setShown(ids) {
      shownIds = ids;
      const set = new Set(ids);
      for (const s of shops.values()) s.shown = set.has(s.id);
      fitTo(ids);
    },
    setSelected(id) {
      if (id === selectedId) return;
      selectedId = id;
      dots.forEach((d) => scene.remove(d));
      dots.length = 0;
      route = null;
      walkers.forEach((w) => (w.visible = false));
      if (!id) return;
      const plan = planRoute(id);
      if (plan.pts.length < 2) return;
      route = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 0; i < plan.pts.length - 1; i++) route.add(new THREE.LineCurve3(plan.pts[i], plan.pts[i + 1]));
      const n = Math.max(8, Math.round(route.getLength() / 1.6));
      for (let i = 0; i < n; i++) {
        const d = new THREE.Mesh(dotGeo, dotMat);
        d.position.copy(route.getPointAt(i / (n - 1)));
        d.visible = false;
        scene.add(d);
        dots.push(d);
      }
      routeAt = 0;
    },
    anchor(id) {
      const s = shops.get(id);
      if (!s || !s.shown) return null;
      const p = project(new THREE.Vector3(s.x, 4.2 + s.lift * 2.0, s.z));
      return p.behind ? null : p;
    },
    landmarks() {
      return [
        { key: "office", label: "Your office", ...project(new THREE.Vector3(0, 7.4, 0)) },
        { key: "metro", label: "Foggy Bottom–GWU", ...project(metro) },
        { key: "circle", label: "Washington Circle", ...project(new THREE.Vector3(circle.x, 2.6, circle.y)) },
      ];
    },
    routeText(id) { return planRoute(id).text; },
    focus(id) {
      const s = id ? shops.get(id) : null;
      if (!s) { want.copy(base); return; }
      const p = new THREE.Vector3(s.x, 2, s.z).project(camera);
      if (Math.abs(p.x) < 0.8 && p.y > -0.75 && p.y < 0.7) return;
      want.set(s.x * 0.75 + base.x * 0.25, 0, s.z * 0.75 + base.z * 0.25);
    },
    setInset(px) {
      inset = Math.max(0, px);
      camera.setViewOffset(W, H, inset / 2, 0, W, H);
      camera.updateProjectionMatrix();
      fitTo(shownIds);
    },
    zoomBy(f) { zoomK = Math.min(2.4, Math.max(0.4, zoomK * f)); wantDist = baseDist * zoomK; },
    zoomAt(f, x, y) {
      const before = zoomK;
      zoomK = Math.min(2.4, Math.max(0.4, zoomK * f));
      wantDist = baseDist * zoomK;
      const real = zoomK / before;
      ndc.set((x / W) * 2 - 1, -(y / H) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = new THREE.Vector3();
      if (ray.ray.intersectPlane(groundPlane, hit)) {
        const move = hit.sub(want).multiplyScalar(1 - real);
        clampXZ(want.add(move));
      }
    },
    panBy(dx, dy) {
      // world units per pixel at the map's centre
      const per = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / H;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
      const fwd = new THREE.Vector3().crossVectors(UP, right).normalize();
      const d = right.multiplyScalar(-dx * per).add(fwd.multiplyScalar(dy * per * 1.25));
      clampXZ(want.add(d));
      clampXZ(target.add(d));
    },
    rotateBy(r) { az += r; aimTilt(); },
    resetView() { zoomK = 1; wantDist = baseDist; want.copy(base); az = 0; tiltBase = TILTED.clone(); aimTilt(); },
    setFlat(flat) { tiltBase = (flat ? FLAT : TILTED).clone(); aimTilt(); },
    onFrame(cb) { frameCb = cb; },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      kit.dispose();
      own.forEach((g) => g.dispose());
      ownMats.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
      env.dispose();
      renderer.dispose();
    },
  };
}
const SHIRTS3 = ["#E58FA3", "#7FA2D6", "#E8B25E"];

/** The small turning view inside a restaurant, for the hover card. */
export function createVenuePeek(canvas: HTMLCanvasElement, opts: { reducedMotion?: boolean } = {}) {
  const renderer = makeRenderer(canvas);
  const scene = new THREE.Scene();
  const env = environment(renderer, scene);
  const light = new THREE.DirectionalLight("#FFEBD0", 2.4);
  light.position.set(8, 14, 10);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  Object.assign(light.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9 });
  light.shadow.normalBias = 0.03;
  scene.add(light);
  const kit = new Kit();
  const pivot = new THREE.Group();
  scene.add(pivot);
  const cache = new Map<string, { group: THREE.Group; span: number }>();
  let cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100), W = 1, H = 1, raf = 0, shown = "", span = 3.4;
  const t0 = performance.now();
  const place = () => {
    const a = W / H;
    cam = new THREE.OrthographicCamera(-span * a, span * a, span, -span, 0.1, 100);
    cam.position.set(12, 10, 12);
    cam.lookAt(0, -0.4, 0);
    cam.zoom = 1.04;
    cam.updateProjectionMatrix();
  };
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    pivot.rotation.y = opts.reducedMotion ? -0.45 : -0.45 + Math.sin(((now - t0) / 1000) * 0.9) * 0.35;
    renderer.render(scene, cam);
  };
  return {
    resize(w: number, h: number) { W = Math.max(1, w); H = Math.max(1, h); renderer.setSize(W, H, false); place(); },
    show(kind: FoodKind | null, seats: number) {
      const key = kind ? `${kind}|${seats}` : "";
      if (key === shown) return;
      shown = key;
      pivot.clear();
      cancelAnimationFrame(raf);
      if (!kind) return;
      let room = cache.get(key);
      if (!room) {
        room = buildInside(kit, kind, seats);
        cache.set(key, room);
      }
      pivot.add(room.group);
      span = room.span * 0.72 + 0.6;
      place();
      raf = requestAnimationFrame(frame);
    },
    dispose() {
      cancelAnimationFrame(raf);
      kit.dispose();
      env.dispose();
      renderer.dispose();
    },
  };
}
export type VenuePeek = ReturnType<typeof createVenuePeek>;
