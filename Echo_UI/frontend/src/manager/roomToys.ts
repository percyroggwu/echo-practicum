/**
 * Toy dioramas of the meeting rooms, for the 3D room finder: little rounded rooms with furniture, plants and people.
 * Drawing only: which room is free, its size and equipment come from the room data in mockActionData.
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

const mat = (c: string, r = 0.75) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0 })
export const P = { rose: '#E58FA3', blue: '#7FA2D6', honey: '#E8B25E', lav: '#A796E0', teal: '#69C1CC', sage: '#9CC06A' }
const CH = [P.rose, P.blue, P.honey, P.lav, P.teal, P.sage]

export function box(g: THREE.Object3D, w: number, h: number, d: number, c: string, x: number, y: number, z: number, r = 0.08, seg = 4) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2)), mat(c))
  m.position.set(x, y + h / 2, z); m.castShadow = m.receiveShadow = true; g.add(m); return m
}
export function cyl(g: THREE.Object3D, rt: number, rb: number, h: number, c: string, x: number, y: number, z: number, seg = 32) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(c))
  m.position.set(x, y + h / 2, z); m.castShadow = m.receiveShadow = true; g.add(m); return m
}
function ball(g: THREE.Object3D, r: number, c: string, x: number, y: number, z: number, rough = 0.8) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), mat(c, rough))
  m.position.set(x, y, z); m.castShadow = true; g.add(m); return m
}
function chair(g: THREE.Object3D, x: number, z: number, c: string, rot = 0) {
  const s = new THREE.Group(); s.position.set(x, 0, z); s.rotation.y = rot; g.add(s)
  box(s, 0.62, 0.18, 0.6, c, 0, 0.34, 0, 0.09)
  box(s, 0.62, 0.62, 0.16, c, 0, 0.5, -0.27, 0.08)
  cyl(s, 0.05, 0.05, 0.34, '#8C7B64', 0, 0, 0)
  cyl(s, 0.22, 0.22, 0.04, '#8C7B64', 0, 0, 0)
}
function stool(g: THREE.Object3D, x: number, z: number, c: string) { cyl(g, 0.24, 0.22, 0.16, c, x, 0.42, z); cyl(g, 0.05, 0.05, 0.42, '#8C7B64', x, 0, z) }
export function plant(g: THREE.Object3D, x: number, z: number, s = 1) {
  const p = new THREE.Group(); p.position.set(x, 0, z); p.scale.setScalar(s); g.add(p)
  cyl(p, 0.3, 0.24, 0.42, '#D98E6A', 0, 0, 0)
  ;[[0, 0.75, 0, 0.36, '#7FB25A'], [0.18, 0.95, 0.08, 0.26, '#95C66E'], [-0.16, 0.92, -0.08, 0.25, '#6AA24D'], [0.02, 1.18, 0, 0.22, '#A9D47F']]
    .forEach(([a, b, c2, r, col]) => ball(p, r as number, col as string, a as number, b as number, c2 as number))
}
export function person(g: THREE.Object3D, x: number, z: number, shirt: string, rot = 0, sit = true) {
  const p = new THREE.Group(); p.position.set(x, sit ? 0.42 : 0, z); p.rotation.y = rot; g.add(p)
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, sit ? 0.28 : 0.5, 8, 16), mat(shirt))
  body.position.y = sit ? 0.42 : 0.7; body.castShadow = true; p.add(body)
  ball(p, 0.2, '#F2CDAE', 0, sit ? 0.92 : 1.32, 0, 0.6)
  ball(p, 0.21, '#5A4636', 0, sit ? 0.98 : 1.38, -0.04, 0.9).scale.set(1, 0.7, 1)
}
function laptop(g: THREE.Object3D, x: number, y: number, z: number, rot = 0) {
  const l = new THREE.Group(); l.position.set(x, y, z); l.rotation.y = rot; g.add(l)
  box(l, 0.5, 0.03, 0.34, '#DDE2EA', 0, 0, 0, 0.015)
  const sc = box(l, 0.5, 0.32, 0.03, '#C9D1DC', 0, 0.02, -0.16, 0.015); sc.rotation.x = -0.25
}
function mug(g: THREE.Object3D, x: number, y: number, z: number, c: string) { cyl(g, 0.08, 0.07, 0.16, c, x, y, z) }

// The room shell: a thick rounded floor slab, two cut-away walls with a window, and a rug.
type ShellOpts = { window?: boolean; windowX?: number; windowZ?: number; rugX?: number; rugZ?: number; rugW?: number; rugD?: number }
function shell(g: THREE.Object3D, w: number, d: number, floorC: string, wallC: string, rugC: string | null, opts: ShellOpts = {}) {
  box(g, w + 0.5, 0.5, d + 0.5, '#C9B48E', 0, -0.5, 0, 0.18)
  box(g, w, 0.12, d, floorC, 0, -0.08, 0, 0.05)
  for (let i = -w / 2 + 0.5; i < w / 2; i += 1) box(g, 0.025, 0.006, d - 0.1, '#D9B98A', i, 0.04, 0, 0)
  box(g, w + 0.3, 2.6, 0.28, wallC, 0, 0, -d / 2 - 0.1, 0.1)
  box(g, 0.28, 2.6, d + 0.3, wallC, -w / 2 - 0.1, 0, 0, 0.1)
  box(g, w + 0.32, 0.22, 0.3, '#D9CDB5', 0, 0, -d / 2 - 0.1, 0.06)
  box(g, 0.3, 0.22, d + 0.32, '#D9CDB5', -w / 2 - 0.1, 0, 0, 0.06)
  if (opts.window !== false) {
    const wx = opts.windowX ?? -w / 2 + 0.02
    const win = box(g, 0.08, 1.2, 1.8, '#BFE3F2', wx, 1.0, opts.windowZ ?? 0.6, 0.05); (win.material as THREE.MeshStandardMaterial).roughness = 0.2
    box(g, 0.1, 0.08, 1.9, '#FFFFFF', wx, 1.6, opts.windowZ ?? 0.6, 0.03)
  }
  if (rugC) { const r = cyl(g, 1, 1, 0.04, rugC, opts.rugX ?? 0.2, 0, opts.rugZ ?? 0.3, 48); r.scale.set(opts.rugW ?? 2.4, 1, opts.rugD ?? 1.8); r.receiveShadow = true; r.castShadow = false }
}

/** One toy diorama per room style. Each returns a group centred near the origin, floor at y = 0. */
export const TOY_ROOMS: Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', () => THREE.Group> = {
  A() { // Collaboration: round table, 4 chairs, sofa, whiteboard, plants
    const g = new THREE.Group(); const w = 7, d = 5.6
    shell(g, w, d, '#F2DDB8', '#FBF3E4', '#CFE5B3', { rugW: 2.3, rugD: 2.1, rugX: 0.3, rugZ: 0.4 })
    box(g, 2.4, 1.2, 0.06, '#FFFFFF', 0.8, 0.9, -d / 2 + 0.06, 0.04)
    ;([['#E58FA3', 0.1], ['#7FA2D6', -0.15], ['#9CC06A', 0.3]] as [string, number][]).forEach(([c, dx], i) => box(g, 1.1 - i * 0.2, 0.06, 0.03, c, 0.6 + dx, 1.25 + i * 0.25, -d / 2 + 0.1, 0.02))
    cyl(g, 1.0, 1.0, 0.1, '#E0B781', 0.3, 0.72, 0.4, 48); cyl(g, 0.1, 0.16, 0.72, '#B48A5A', 0.3, 0, 0.4)
    ;[[0.3, -0.75, 0], [1.45, 0.4, -Math.PI / 2], [0.3, 1.55, Math.PI], [-0.85, 0.4, Math.PI / 2]].forEach(([x, z, r], i) => chair(g, x, z, CH[i], r))
    person(g, 0.3, -0.7, P.lav, 0); person(g, 1.4, 0.4, P.teal, -Math.PI / 2)
    laptop(g, 0.0, 0.82, 0.3, 0.5); mug(g, 0.6, 0.82, 0.6, '#E8B25E'); mug(g, 0.2, 0.82, 0.8, '#7FA2D6')
    box(g, 0.9, 0.42, 2.0, '#8FB0DA', 2.9, 0, 1.2, 0.18); box(g, 0.3, 0.62, 2.0, '#7C9CC8', 3.2, 0.3, 1.2, 0.14)
    ball(g, 0.18, '#F5D9A0', 2.85, 0.6, 0.6); ball(g, 0.18, '#F3B6C3', 2.85, 0.6, 1.7)
    plant(g, -2.9, -2.1, 1.1); plant(g, 3.0, -2.1, 0.9); plant(g, -2.9, 2.2, 0.8)
    return g
  },
  B() { // Conference: long table, 8 chairs, wall screen
    const g = new THREE.Group(); const w = 7.4, d = 5.6
    shell(g, w, d, '#EFD8B4', '#F8F1E6', '#C9D8EE', { rugW: 3.2, rugD: 1.9, rugX: 0.3, rugZ: 0.4 })
    box(g, 2.6, 1.3, 0.1, '#2F3A1C', 0.3, 0.9, -d / 2 + 0.08, 0.06); box(g, 2.4, 1.1, 0.02, '#8FC3DD', 0.3, 1.0, -d / 2 + 0.14, 0.02)
    box(g, 4.4, 0.14, 1.6, '#D3A36D', 0.3, 0.72, 0.45, 0.07); ;[[-1.7, -0.1], [2.3, -0.1], [-1.7, 1.0], [2.3, 1.0]].forEach(([x, z]) => box(g, 0.12, 0.72, 0.12, '#A57B4F', x, 0, z, 0.04))
    ;[-1.3, -0.1, 1.1, 2.0].forEach((x, i) => { chair(g, x, -0.65, CH[i], 0); chair(g, x, 1.55, CH[(i + 2) % 6], Math.PI) })
    person(g, -1.3, -0.6, P.blue, 0); person(g, 1.1, 1.5, P.rose, Math.PI); person(g, 2.0, -0.6, P.sage, 0)
    laptop(g, -1.3, 0.86, -0.05); laptop(g, 1.1, 0.86, 0.95, Math.PI); mug(g, -0.1, 0.86, 0.2, '#E8B25E'); mug(g, 2.0, 0.86, 0.1, '#A796E0')
    plant(g, -3.2, -2.1, 1); plant(g, 3.3, -2.1, 1); plant(g, 3.3, 2.2, 0.8)
    return g
  },
  C() { // Strategy: big oval table, 12 chairs, display, sticky-note wall
    const g = new THREE.Group(); const w = 7.6, d = 6
    shell(g, w, d, '#F0DAB0', '#FBF3E4', '#DCD2F1', { rugW: 3.4, rugD: 2.3, rugX: 0.3, rugZ: 0.4, windowZ: 1.4 })
    box(g, 2.0, 1.1, 0.1, '#2F3A1C', 1.6, 1.0, -d / 2 + 0.08, 0.06); box(g, 1.8, 0.9, 0.02, '#9AD0C2', 1.6, 1.1, -d / 2 + 0.14, 0.02)
    const cols = ['#F6D86B', '#F3A9BA', '#9EDBD0', '#C9B8F2']
    for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) box(g, 0.3, 0.3, 0.03, cols[(r + k) % 4], -1.9 + k * 0.42, 0.9 + r * 0.4, -d / 2 + 0.1, 0.02)
    const t = cyl(g, 1, 1, 0.14, '#C99A63', 0.3, 0.72, 0.5, 64); t.scale.set(2.2, 1, 1.15); cyl(g, 0.3, 0.45, 0.72, '#A57B4F', 0.3, 0, 0.5)
    const n = 12; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; chair(g, 0.3 + Math.cos(a) * 2.75, 0.5 + Math.sin(a) * 1.55, CH[i % 6], Math.atan2(-Math.cos(a), -Math.sin(a))) }
    person(g, 0.3, 0.5 - 1.5, P.honey, 0)
    person(g, 0.3 + 2.7, 0.5, P.lav, -Math.PI / 2)
    box(g, 1.0, 0.03, 0.6, '#FFFFFF', 0.3, 0.86, 0.5, 0.02); mug(g, -1.0, 0.86, 0.6, '#E58FA3'); mug(g, 1.5, 0.86, 0.3, '#69C1CC')
    plant(g, 3.4, 2.4, 1); plant(g, 3.4, -2.3, 0.9)
    return g
  },
  D() { // Training: rows of desks, projector screen
    const g = new THREE.Group(); const w = 9, d = 6.2
    shell(g, w, d, '#F3E0BE', '#FBF3E4', null, { windowZ: 1.2 })
    box(g, 3.2, 1.6, 0.06, '#FFFFFF', 0.6, 0.8, -d / 2 + 0.08, 0.03); box(g, 3.0, 0.08, 0.1, '#8C8C8C', 0.6, 2.42, -d / 2 + 0.1, 0.03)
    box(g, 1.4, 0.8, 0.6, '#C99A63', 0.6, 0, -d / 2 + 0.9, 0.08)
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) {
      const x = -2.4 + k * 2.6, z = -0.3 + r * 1.35
      box(g, 1.9, 0.1, 0.55, '#E6C48F', x, 0.72, z, 0.05); box(g, 0.08, 0.72, 0.4, '#B48A5A', x - 0.85, 0, z, 0.03); box(g, 0.08, 0.72, 0.4, '#B48A5A', x + 0.85, 0, z, 0.03)
      chair(g, x - 0.45, z + 0.6, CH[(r + k) % 6], Math.PI); chair(g, x + 0.45, z + 0.6, CH[(r + k + 3) % 6], Math.PI)
      if ((r + k) % 2 === 0) person(g, x - 0.45, z + 0.62, CH[(r + k + 1) % 6], Math.PI)
      laptop(g, x + 0.45, 0.82, z, Math.PI)
    }
    person(g, -0.6, -d / 2 + 1.1, '#2F3A1C', 0, false)
    plant(g, -4.1, -2.6, 1); plant(g, 4.1, -2.6, 1)
    return g
  },
  E() { // Focus: one desk, lamp, armchair, bookshelf, plant
    const g = new THREE.Group(); const w = 4.6, d = 5
    shell(g, w, d, '#EBD2AA', '#F8EFE2', '#F6CDB6', { rugW: 1.5, rugD: 1.4, rugX: 0.3, rugZ: 1.0, windowZ: -0.4 })
    box(g, 2.2, 0.12, 0.9, '#C99A63', 0.4, 0.72, -1.6, 0.05); box(g, 0.1, 0.72, 0.8, '#A57B4F', -0.6, 0, -1.6, 0.03); box(g, 0.1, 0.72, 0.8, '#A57B4F', 1.4, 0, -1.6, 0.03)
    laptop(g, 0.3, 0.84, -1.7); mug(g, 1.0, 0.84, -1.5, '#E58FA3')
    cyl(g, 0.15, 0.18, 0.06, '#3C4724', 1.25, 0.84, -1.85); cyl(g, 0.02, 0.02, 0.5, '#3C4724', 1.25, 0.84, -1.85); cyl(g, 0.12, 0.24, 0.22, '#F6D86B', 1.25, 1.3, -1.85)
    const bulb = new THREE.PointLight('#FFE3A3', 3, 3); bulb.position.set(1.25, 1.25, -1.6); g.add(bulb)
    chair(g, 0.4, -0.9, P.blue, Math.PI); person(g, 0.4, -0.95, P.sage, Math.PI)
    box(g, 1.3, 0.5, 1.2, '#E8B25E', 0.4, 0, 1.1, 0.25); box(g, 1.3, 0.8, 0.35, '#E0A24A', 0.4, 0.3, 1.6, 0.18); box(g, 0.3, 0.7, 1.2, '#E0A24A', -0.25, 0.2, 1.1, 0.14); box(g, 0.3, 0.7, 1.2, '#E0A24A', 1.05, 0.2, 1.1, 0.14)
    box(g, 0.5, 2.0, 1.5, '#C99A63', -w / 2 + 0.35, 0, 1.4, 0.06)
    ;[0.45, 1.05, 1.65].forEach((y, r) => ['#A796E0', '#E58FA3', '#69C1CC', '#9CC06A'].forEach((c, k) => box(g, 0.3, 0.42, 0.18, c, -w / 2 + 0.55, y, 0.85 + k * 0.32 + r * 0.04, 0.03)))
    plant(g, 1.8, 2.0, 1.1); plant(g, 1.9, -0.6, 0.8)
    return g
  },
  F() { // Workshop: two craft tables, stools, sticky-note wall
    const g = new THREE.Group(); const w = 7.2, d = 5.6
    shell(g, w, d, '#F0DBB4', '#FBF3E4', '#CFE5C9', { rugW: 3.0, rugD: 2.0, rugX: 0.3, rugZ: 0.5, windowZ: 1.3 })
    const cols = ['#F6D86B', '#F3A9BA', '#9EDBD0', '#C9B8F2', '#FFC48A']
    for (let r = 0; r < 3; r++) for (let k = 0; k < 9; k++) box(g, 0.32, 0.32, 0.03, cols[(r * 2 + k) % 5], -2.6 + k * 0.6, 0.8 + r * 0.45, -d / 2 + 0.1, 0.02)
    ;([[-1.0, '#E9C99A'], [1.7, '#BFD89C']] as [number, string][]).forEach(([x, c], t) => {
      box(g, 2.0, 0.12, 1.4, c, x, 0.72, 0.5, 0.06); ;[[-0.85, -0.55], [0.85, -0.55], [-0.85, 0.55], [0.85, 0.55]].forEach(([a, b]) => box(g, 0.1, 0.72, 0.1, '#A57B4F', x + a, 0, 0.5 + b, 0.03))
      ;[[-0.6, -0.4], [0.6, -0.4], [-0.6, 1.4], [0.6, 1.4]].forEach(([a, b], k) => stool(g, x + a, b, CH[(k + t * 2) % 6]))
      box(g, 0.6, 0.04, 0.45, '#FFFFFF', x - 0.3, 0.84, 0.45, 0.02); cyl(g, 0.12, 0.12, 0.2, CH[t + 2], x + 0.5, 0.84, 0.6)
      ball(g, 0.1, '#E58FA3', x + 0.2, 0.92, 0.9)
    })
    person(g, -1.6, -0.4, P.rose, 0); person(g, 2.3, 1.4, P.blue, Math.PI); person(g, 0.3, 2.0, P.honey, Math.PI, false)
    plant(g, 3.1, -2.1, 1); plant(g, -3.1, 2.2, 0.85)
    return g
  },
}

