/**
 * The 3D office on Home: a cutaway floor where the manager's team sits in one room and each partner team in another.
 * Threads run from the team's room to every team it helped (green: help given; terracotta: praise that never reached
 * the manager). Hovering a room lifts it; a Ping sends a ripple across the floor. Drawing only: the numbers and names
 * come from the caller, from the same team data the rest of Home uses.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export type OfficeRoom = {
  id: string
  name: string
  kind: 'home' | 'partner' | 'facility'
  color: string
  /** Partner rooms: help given and praise that did not reach the manager (thread thickness). */
  help?: number
  hidden?: number
}

export type OfficeEngine = {
  resize: (w: number, h: number) => void
  /** The room under a point in the canvas (css pixels), or null. */
  pick: (x: number, y: number) => string | null
  setHover: (id: string | null) => void
  /** People on the manager's team to light up at their desks, each with a thread to the room they helped. */
  setHelpers: (helpers: { name: string; roomId: string }[]) => void
  /** Rooms to mark with a pulse (Discovery findings). */
  setFound: (roomIds: string[]) => void
  ping: () => void
  /** Screen position (css px) of a point above a room, for cards and labels. */
  anchor: (id: string, edge?: 'top' | 'center') => { x: number; y: number } | null
  dispose: () => void
}

type Slot = { b: [number, number, number, number]; f: 'desks' | 'hall' | 'meeting' | 'office' }
// The floor plan: slot 6 is the manager's team; 0-5 partner teams; 7-10 shared rooms.
const SLOTS: Slot[] = [
  { b: [-22, -12, -15, -6], f: 'desks' },
  { b: [-12, -2, -15, -6], f: 'desks' },
  { b: [2, 12, -15, -6], f: 'desks' },
  { b: [12, 22, -15, -6], f: 'desks' },
  { b: [-22, -13, -6, 3], f: 'desks' },
  { b: [13, 22, -6, 5], f: 'hall' },
  { b: [-22, -9, 3, 15], f: 'desks' },
  { b: [-9, -3, 8, 15], f: 'meeting' },
  { b: [6, 11, 8, 15], f: 'office' },
  { b: [11, 16.5, 8, 15], f: 'office' },
  { b: [16.5, 22, 8, 15], f: 'office' },
]
export const PARTNER_SLOTS = 6
export const ROOM_SLOTS = SLOTS.length

const sm = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

export function createOffice(canvas: HTMLCanvasElement, rooms: OfficeRoom[], opts: { reducedMotion?: boolean } = {}): OfficeEngine {
  let seed = 9
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const scene = new THREE.Scene()
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 0.93
  const camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.5, 600)
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envRoom = new RoomEnvironment()
  const envMap = pmrem.fromScene(envRoom, 0.04).texture
  scene.environment = envMap
  scene.environmentIntensity = 0.45
  envRoom.dispose()
  pmrem.dispose()
  const hemi = new THREE.HemisphereLight(0xfffdf6, 0xc9bfa2, 1.15)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight(0xffecd0, 2.4)
  sun.position.set(-24, 48, 30)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 32, bottom: -32, near: 10, far: 140 })
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.02
  scene.add(sun)

  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(o: T) => (disposables.push(o), o)
  const softTex = () => {
    const c = document.createElement('canvas')
    c.width = c.height = 128
    const x = c.getContext('2d')!
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.3, 'rgba(255,255,255,.4)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    x.fillStyle = g
    x.fillRect(0, 0, 128, 128)
    return track(new THREE.CanvasTexture(c))
  }
  const SOFT = softTex()
  const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, rx: number, ry: number) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    draw(c.getContext('2d')!, w, h)
    const t = track(new THREE.CanvasTexture(c))
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(rx, ry)
    t.colorSpace = THREE.SRGBColorSpace
    t.anisotropy = 8
    return t
  }
  const woodTex = (rx: number, ry: number) =>
    canvasTex(512, 512, (g, w) => {
      for (let i = 0; i < 16; i++) {
        const y = i * 32
        const base = 150 + ((i * 37) % 30) - 15
        g.fillStyle = `rgb(${base + 50},${base + 30},${base - 6})`
        g.fillRect(0, y, w, 32)
        g.fillStyle = 'rgba(60,35,15,.35)'
        g.fillRect(0, y, w, 1.5)
        const cut = (i * 173) % 512
        g.fillRect(cut, y, 1.5, 32)
        g.fillRect((cut + 256) % 512, y, 1.5, 32)
        for (let k = 0; k < 40; k++) {
          g.fillStyle = `rgba(80,45,20,${0.05 + rnd() * 0.05})`
          g.fillRect(rnd() * w, y + 2 + rnd() * 28, 30 + rnd() * 90, 1)
        }
      }
    }, rx, ry)
  const stoneTex = (rx: number, ry: number) =>
    canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = '#E4DFD2'
      g.fillRect(0, 0, w, h)
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          const s = 232 + ((i * 7 + j * 13) % 8)
          g.fillStyle = `rgb(${s},${s - 3},${s - 12})`
          g.fillRect(i * 64 + 1, j * 64 + 1, 62, 62)
        }
      g.strokeStyle = 'rgba(150,140,125,.5)'
      g.lineWidth = 1.5
      for (let i = 0; i <= 4; i++) {
        g.beginPath(); g.moveTo(i * 64, 0); g.lineTo(i * 64, h); g.stroke()
        g.beginPath(); g.moveTo(0, i * 64); g.lineTo(w, i * 64); g.stroke()
      }
    }, rx, ry)
  const carpetTex = (rx: number, ry: number) =>
    canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = '#A9B391'
      g.fillRect(0, 0, w, h)
      for (let i = 0; i < 1600; i++) {
        const v = 150 + rnd() * 50
        g.fillStyle = `rgba(${v},${v + 8},${v - 20},.4)`
        g.fillRect(rnd() * w, rnd() * h, 1.5, 1.5)
      }
    }, rx, ry)

  /* ---------- rooms ---------- */
  type R = OfficeRoom & { b: [number, number, number, number]; f: Slot['f']; cx: number; cz: number; w: number; d: number; n: number; floor?: THREE.Mesh; rug?: THREE.Mesh; tint?: THREE.Mesh; line?: THREE.Line; hglow?: THREE.Sprite; pulse?: THREE.Mesh; hk: number; found: boolean }
  const R: R[] = rooms.slice(0, SLOTS.length).map((r, i) => {
    const s = SLOTS[i]
    return { ...r, b: s.b, f: s.f, cx: (s.b[0] + s.b[1]) / 2, cz: (s.b[2] + s.b[3]) / 2, w: s.b[1] - s.b[0], d: s.b[3] - s.b[2], n: i + 1, hk: 0, found: false }
  })
  const HOMER = R.find((r) => r.kind === 'home') ?? R[0]

  /* static geometry, merged per colour and per room for speed */
  type Bucket = { color: string; basic?: boolean; rough?: number; room: number; geos: THREE.BufferGeometry[] }
  const buckets: Record<string, Bucket> = {}
  let CUR = 0
  const allMeshes: { mesh: THREE.Mesh; room: number }[] = []
  const roomMeshes: Record<number, THREE.Mesh[]> = {}
  const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), tmpV = new THREE.Vector3()
  function S(geo: THREE.BufferGeometry, color: string, x: number, y: number, z: number, ry = 0, o: { basic?: boolean; rough?: number } = {}) {
    tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromEuler(tmpE.set(0, ry, 0)), one)
    let g = geo.clone()
    g.applyMatrix4(tmpM)
    if (g.index) g = g.toNonIndexed()
    const key = `${color}|${o.basic ? 'b' : ''}|${o.rough ?? ''}|${CUR}`
    ;(buckets[key] ??= { color, basic: o.basic, rough: o.rough, room: CUR, geos: [] }).geos.push(g)
  }
  function flush() {
    for (const b of Object.values(buckets)) {
      const merged = mergeGeometries(b.geos, false)
      b.geos.forEach((g) => g.dispose())
      if (!merged) continue
      track(merged)
      const mat = track(b.basic ? new THREE.MeshBasicMaterial({ color: b.color }) : new THREE.MeshStandardMaterial({ color: b.color, roughness: b.rough ?? 0.75, metalness: 0.05 }))
      const mesh = new THREE.Mesh(merged, mat)
      mesh.castShadow = !b.basic
      mesh.receiveShadow = true
      scene.add(mesh)
      allMeshes.push({ mesh, room: b.room })
      if (b.room) (roomMeshes[b.room] ??= []).push(mesh)
    }
  }
  const box = (w: number, h: number, d: number) => track(new THREE.BoxGeometry(w, h, d))
  const cyl = (rt: number, rb: number, h: number, s = 12) => track(new THREE.CylinderGeometry(rt, rb, h, s))
  const sph = (r: number, s = 10) => track(new THREE.SphereGeometry(r, s, Math.max(6, (s * 0.7) | 0)))
  const hairGeo = track(new THREE.SphereGeometry(0.148, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55))
  const std = (o: THREE.MeshStandardMaterialParameters) => track(new THREE.MeshStandardMaterial(o))
  const basic = (o: THREE.MeshBasicMaterialParameters) => track(new THREE.MeshBasicMaterial(o))
  const plane = (w: number, h: number) => track(new THREE.PlaneGeometry(w, h))

  S(box(45.2, 0.32, 31.2), '#E2DAC6', 0, -0.16, 0)
  S(box(46.4, 1.2, 32.4), '#CFC5AE', 0, -0.9, 0)
  {
    const f = new THREE.Mesh(plane(44, 30), std({ map: stoneTex(22, 15), roughness: 0.85 }))
    f.rotation.x = -Math.PI / 2
    f.position.y = 0.002
    f.receiveShadow = true
    scene.add(f)
  }
  // a soft shadow on the page under the building, so it sits on the cream rather than floating
  {
    const c = document.createElement('canvas')
    c.width = 512; c.height = 384
    const g = c.getContext('2d')!
    g.filter = 'blur(28px)'
    g.fillStyle = 'rgba(70,78,45,0.55)'
    g.beginPath(); g.roundRect(70, 60, 372, 264, 40); g.fill()
    const tex = track(new THREE.CanvasTexture(c))
    const shade = new THREE.Mesh(plane(62, 46), basic({ map: tex, transparent: true, depthWrite: false }))
    shade.rotation.x = -Math.PI / 2
    shade.position.set(1.2, -1.52, 1.6)
    shade.renderOrder = -1
    scene.add(shade)
  }
  const pickables: THREE.Mesh[] = []
  for (const r of R) {
    const wood = r.kind !== 'facility' || r.f === 'office'
    const f = new THREE.Mesh(plane(r.w - 0.2, r.d - 0.2), std({ map: wood ? woodTex(r.w / 4, r.d / 4) : carpetTex(r.w / 2, r.d / 2), roughness: 0.8 }))
    f.rotation.x = -Math.PI / 2
    f.position.set(r.cx, 0.01, r.cz)
    f.receiveShadow = true
    f.userData.room = r.id
    scene.add(f)
    r.floor = f
    pickables.push(f)
    const rug = new THREE.Mesh(plane(r.w * 0.62, r.d * 0.5), std({ color: new THREE.Color(r.color).lerp(new THREE.Color('#FFFFFF'), 0.42), roughness: 1 }))
    rug.rotation.x = -Math.PI / 2
    rug.position.set(r.cx + r.w * 0.06, 0.02, r.cz + r.d * 0.05)
    rug.receiveShadow = true
    scene.add(rug)
    r.rug = rug
  }

  // outer walls with entrances at the back and front
  const OH = 2.8, OT = 0.4, IH = 2.4
  const outer = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0)
    S(box(len, OH, OT), '#EDE6D6', (x0 + x1) / 2, OH / 2, (z0 + z1) / 2, a)
    S(box(len, 0.14, OT + 0.06), '#6E7A4C', (x0 + x1) / 2, OH + 0.07, (z0 + z1) / 2, a)
    S(box(len, 0.22, OT + 0.02), '#D9CFB8', (x0 + x1) / 2, 0.11, (z0 + z1) / 2, a)
  }
  outer(-22.2, -15, -2, -15); outer(2, -15, 22.2, -15); outer(-22, -15, -22, 15); outer(22, -15, 22, 15); outer(-22.2, 15, 0, 15); outer(3, 15, 22.2, 15)
  const inRoom = (x: number, z: number, skip: R) => R.find((r) => r !== skip && x > r.b[0] && x < r.b[1] && z > r.b[2] && z < r.b[3])
  const glassGeos: THREE.BufferGeometry[] = []
  const solid = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0)
    S(box(len, IH, 0.16), '#F4F1E7', (x0 + x1) / 2, IH / 2, (z0 + z1) / 2, a)
    S(box(len, 0.05, 0.2), '#B8BDC7', (x0 + x1) / 2, IH + 0.02, (z0 + z1) / 2, a)
  }
  const glass = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2
    const g = new THREE.BoxGeometry(len, IH - 0.1, 0.05)
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(cx, IH / 2, cz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, a, 0)), one))
    glassGeos.push(g.toNonIndexed())
    g.dispose()
    S(box(len, 0.07, 0.1), '#2E3239', cx, IH, cz, a)
    S(box(len, 0.1, 0.1), '#2E3239', cx, 0.05, cz, a)
    const n = Math.max(1, Math.round(len / 1.6))
    for (let i = 0; i <= n; i++) S(box(0.07, IH, 0.08), '#2E3239', lerp(x0, x1, i / n), IH / 2, lerp(z0, z1, i / n), a)
  }
  const done = new Set<string>()
  for (const r of R) {
    const [x0, x1, z0, z1] = r.b
    const edges: [number, number, number, number, number, number][] = [[x0, z0, x1, z0, 0, -1], [x1, z0, x1, z1, 1, 0], [x1, z1, x0, z1, 0, 1], [x0, z1, x0, z0, -1, 0]]
    for (const [ax, az, bx, bz, nx, nz] of edges) {
      const mx = (ax + bx) / 2 + nx * 0.5, mz = (az + bz) / 2 + nz * 0.5
      if (Math.abs(mx) > 22 || Math.abs(mz) > 15) continue
      const other = inRoom(mx, mz, r)
      if (other) {
        const key = [Math.min(r.n, other.n), Math.max(r.n, other.n), Math.round(ax * 10), Math.round(az * 10)].join()
        if (!done.has(key)) { done.add(key); solid(ax, az, bx, bz) }
        continue
      }
      const len = Math.hypot(bx - ax, bz - az), gap = 1.5 / len, k0 = 0.5 - gap / 2, k1 = 0.5 + gap / 2
      glass(ax, az, lerp(ax, bx, k0), lerp(az, bz, k0))
      glass(lerp(ax, bx, k1), lerp(az, bz, k1), bx, bz)
    }
  }

  /* ---------- furniture and people ---------- */
  const shirts = ['#7D8C52', '#C9B99A', '#5F6855', '#B5653E', '#8FA3B8', '#EDE8DC', '#4A5242', '#C58E45', '#A97C8E', '#6A84AA', '#9AAB78', '#D9C9A8']
  const skins = ['#E9C3A0', '#C9926A', '#8D5A3B', '#F2D3B6', '#B07850']
  const hairs = ['#2A1D14', '#4A3020', '#111318', '#7A5A3A', '#B8A080']
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0]
  const seatsBy: Record<number, { x: number; z: number }[]> = {}
  function seated(x: number, z: number, ry: number, shirt: string) {
    const c = Math.cos(ry), s = Math.sin(ry)
    const P = (lx: number, y: number, lz: number): [number, number, number] => [x + lx * c + lz * s, y, z - lx * s + lz * c]
    const sk = pick(skins), hr = pick(hairs), pants = pick(['#2A2E38', '#3B4A6B', '#5A4A3A', '#22262E'])
    S(box(0.4, 0.12, 0.42), pants, ...P(0, 0.5, 0.12), ry)
    S(box(0.32, 0.45, 0.1), pants, ...P(0, 0.24, 0.33), ry)
    S(cyl(0.19, 0.22, 0.55, 10), shirt, ...P(0, 0.85, -0.02), ry)
    S(sph(0.12, 8), shirt, ...P(-0.19, 1.07, -0.02), ry)
    S(sph(0.12, 8), shirt, ...P(0.19, 1.07, -0.02), ry)
    S(sph(0.14), sk, ...P(0, 1.3, -0.02), ry)
    S(sph(0.06, 6), sk, ...P(-0.2, 0.84, -0.4), ry)
    S(sph(0.06, 6), sk, ...P(0.2, 0.84, -0.4), ry)
    S(hairGeo, hr, ...P(0, 1.32, 0), ry)
    S(box(0.09, 0.09, 0.38), shirt, ...P(-0.24, 0.85, -0.2), ry)
    S(box(0.09, 0.09, 0.38), shirt, ...P(0.24, 0.85, -0.2), ry)
  }
  function plant(x: number, z: number, sz = 1, pot = '#E9E4DC') {
    S(cyl(0.28 * sz, 0.22 * sz, 0.5 * sz), pot, x, 0.25 * sz, z)
    const leaves: [number, number, number, number][] = [[0, 0.85, 0, 0.42], [0.2, 1.1, 0.08, 0.32], [-0.18, 1.08, -0.08, 0.34], [0.05, 1.42, -0.04, 0.28], [-0.08, 1.3, 0.18, 0.24], [0.14, 0.95, -0.2, 0.26]]
    leaves.forEach(([a, b, c, r], i) => S(sph(r * sz, 9), ['#7FA352', '#5E8A3C', '#9CBF6A', '#6E9447', '#88AD5C', '#557F36'][i], x + a * sz, b * sz, z + c * sz))
  }
  function desk(x: number, z: number, ry: number, occupied: boolean, acc: string, room: number) {
    const c = Math.cos(ry), s = Math.sin(ry)
    const P = (lx: number, y: number, lz: number): [number, number, number] => [x + lx * c + lz * s, y, z - lx * s + lz * c]
    S(box(1.5, 0.06, 0.75), '#E9E5DD', ...P(0, 0.74, 0), ry, { rough: 0.6 })
    S(box(0.06, 0.72, 0.68), '#3A3E46', ...P(-0.7, 0.37, 0), ry)
    S(box(0.06, 0.72, 0.68), '#3A3E46', ...P(0.7, 0.37, 0), ry)
    S(box(0.62, 0.38, 0.04), '#1E2128', ...P(0, 1.06, -0.24), ry)
    S(box(0.56, 0.32, 0.01), '#BFE0FF', ...P(0, 1.06, -0.215), ry, { basic: true })
    S(box(0.06, 0.2, 0.06), '#1E2128', ...P(0, 0.85, -0.26), ry)
    S(box(0.45, 0.02, 0.15), '#2A2E38', ...P(0, 0.78, 0.08), ry)
    S(box(0.5, 0.1, 0.48), acc, ...P(0, 0.46, 0.6), ry)
    S(box(0.5, 0.5, 0.08), acc, ...P(0, 0.75, 0.84), ry)
    S(cyl(0.04, 0.04, 0.4, 6), '#55596A', ...P(0, 0.24, 0.6), ry)
    const rr = rnd()
    if (rr < 0.45) S(cyl(0.05, 0.045, 0.12, 8), pick(['#FFFFFF', '#C76F82', '#6A84AA', '#C58E45']), ...P(0.5, 0.83, 0.05), ry)
    if (rr > 0.6) S(box(0.3, 0.015, 0.22), '#FFFFFF', ...P(-0.45, 0.78, 0.05), ry, { basic: true })
    if (occupied) {
      const sx = x + 0.55 * s, sz = z + 0.55 * c
      seated(sx, sz, ry, pick(shirts))
      ;(seatsBy[room] ??= []).push({ x: sx, z: sz })
    }
  }
  function shelf(x: number, z: number, ry: number, w = 2.4) {
    S(box(w, 1.9, 0.42), '#5A4532', x, 0.95, z, ry)
    const cols = ['#C94F3C', '#3D6A9A', '#E3B24A', '#4E8C6A', '#8B6FB0', '#DCD6CC']
    const c = Math.cos(ry), s = Math.sin(ry)
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < Math.floor(w / 0.28); i++) {
        if (rnd() < 0.25) continue
        const lx = -w / 2 + 0.18 + i * 0.28
        S(box(0.2, 0.3, 0.3), pick(cols), x + lx * c + 0.08 * s, 0.3 + row * 0.44, z - lx * s + 0.08 * c, ry)
      }
  }
  function meetingTable(x: number, z: number, w = 3.6) {
    S(box(w, 0.07, 1.3), '#E9E5DD', x, 0.74, z, 0, { rough: 0.5 })
    S(box(w - 0.4, 0.7, 0.2), '#3A3E46', x, 0.36, z)
    const n = Math.floor(w / 0.9)
    for (let i = 0; i < n; i++) {
      const lx = -w / 2 + 0.45 + (i * (w - 0.9)) / (n - 1)
      for (const [sd, oz] of [[1, 0.95], [-1, -0.95]]) {
        S(box(0.5, 0.08, 0.48), '#9AAB78', x + lx, 0.46, z + oz)
        S(box(0.5, 0.45, 0.07), '#9AAB78', x + lx, 0.72, z + oz + sd * 0.24)
        if (rnd() < 0.55) seated(x + lx, z + oz, sd > 0 ? 0 : Math.PI, pick(shirts))
      }
    }
  }
  for (const r of R) {
    CUR = r.n
    const [x0, x1, z0, z1] = r.b, pad = 1.4
    if (r.f === 'desks') {
      const cols = Math.max(1, Math.floor((r.w - 2 * pad) / 2.0)), pairs = Math.max(1, Math.floor((r.d - 2 * pad) / 2.9))
      for (let pr = 0; pr < pairs; pr++)
        for (let c = 0; c < cols; c++) {
          const x = x0 + pad + 0.8 + c * ((r.w - 2 * pad - 1.6) / Math.max(1, cols - 1 || 1))
          const zc = z0 + pad + 1.2 + pr * ((r.d - 2 * pad - 2.0) / Math.max(1, pairs - 1 || 1))
          desk(x, zc - 0.42, Math.PI, rnd() < (r.kind === 'home' ? 0.9 : 0.78), r.color, r.n)
          desk(x, zc + 0.42, 0, rnd() < (r.kind === 'home' ? 0.9 : 0.78), r.color, r.n)
        }
      shelf(x0 + 1.4, z0 + 0.35, 0, 2.2)
      S(box(Math.min(3, r.w * 0.3), 1.0, 0.06), r.color, x1 - 2.6, 1.5, z0 + 0.22)
      plant(x1 - 0.7, z0 + 0.7, 0.9)
      plant(x0 + 0.7, z1 - 0.7, 0.8)
      S(box(1.6, 0.42, 0.8), r.color, x1 - 1.3, 0.21, z1 - 0.8)
    } else if (r.f === 'hall') {
      for (let row = 0; row < 4; row++)
        for (let c = 0; c < 5; c++) {
          const x = x0 + 1.6 + c * 1.45, z = z0 + 2.4 + row * 1.7
          S(box(0.5, 0.08, 0.48), r.color, x, 0.46, z)
          S(box(0.5, 0.5, 0.07), r.color, x, 0.75, z + 0.24)
          if (rnd() < 0.6) seated(x, z, 0, pick(shirts))
        }
      S(box(0.12, 1.5, 3.4), '#F4F4F2', x1 - 0.4, 1.3, z0 + 5.5)
      plant(x0 + 0.7, z1 - 0.7, 0.9)
    } else if (r.f === 'meeting') {
      meetingTable(r.cx, r.cz + 0.2, 3.4)
      S(box(2.6, 1.4, 0.06), '#F4F4F2', r.cx, 1.5, z1 - 0.35)
      plant(x0 + 0.7, z0 + 0.7, 0.8)
    } else {
      desk(r.cx, r.cz - 0.6, Math.PI, true, r.color, r.n)
      S(box(1.2, 0.07, 0.8), '#E9E5DD', r.cx - 0.6, 0.45, r.cz + 1.9)
      S(box(0.6, 0.45, 0.6), r.color, r.cx + 1.2, 0.23, r.cz + 1.9)
      shelf(r.cx, z1 - 0.35, Math.PI, 1.8)
      plant(x0 + 0.7, z0 + 0.7, 0.7)
    }
  }
  CUR = 0
  // the lounge in the middle: rug, planter, curved sofas
  const LC = new THREE.Vector3(0.5, 0, -1)
  {
    const rug = new THREE.Mesh(track(new THREE.CircleGeometry(5.0, 64)), std({ color: 0xebddc4, roughness: 1 }))
    rug.rotation.x = -Math.PI / 2
    rug.position.set(LC.x, 0.015, LC.z)
    rug.receiveShadow = true
    scene.add(rug)
    S(cyl(1.5, 1.6, 0.6, 32), '#BDB6AA', LC.x, 0.3, LC.z)
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; plant(LC.x + Math.cos(a) * 0.8, LC.z + Math.sin(a) * 0.8, 0.9, '#BDB6AA') }
    plant(LC.x, LC.z, 1.4, '#BDB6AA')
    for (let q = 0; q < 4; q++) {
      const a0 = (q * Math.PI) / 2 + 0.22, a1 = ((q + 1) * Math.PI) / 2 - 0.22
      const seat = new THREE.Shape(); seat.absarc(0, 0, 4.1, a0, a1, false); seat.absarc(0, 0, 3.3, a1, a0, true)
      const sg = track(new THREE.ExtrudeGeometry(seat, { depth: 0.45, bevelEnabled: false, curveSegments: 24 })); sg.rotateX(Math.PI / 2); sg.translate(0, 0.45, 0)
      S(sg, ['#9AAB78', '#D9C9A8', '#C9876A', '#8FA3B8'][q], LC.x, 0, LC.z)
      const back = new THREE.Shape(); back.absarc(0, 0, 4.3, a0, a1, false); back.absarc(0, 0, 4.05, a1, a0, true)
      const bg = track(new THREE.ExtrudeGeometry(back, { depth: 0.95, bevelEnabled: false, curveSegments: 24 })); bg.rotateX(Math.PI / 2); bg.translate(0, 0.95, 0)
      S(bg, ['#7D8C52', '#BFAE8A', '#A96B52', '#6F849B'][q], LC.x, 0, LC.z)
      const am = (a0 + a1) / 2
      seated(LC.x + Math.cos(am) * 3.65, LC.z - Math.sin(am) * 3.65, Math.PI / 2 + am, shirts[q * 2])
    }
  }
  {
    const sh = new THREE.Shape(); sh.absarc(0, 0, 2.4, Math.PI * 0.08, Math.PI * 0.92, false); sh.absarc(0, 0, 1.75, Math.PI * 0.92, Math.PI * 0.08, true)
    const rg = track(new THREE.ExtrudeGeometry(sh, { depth: 1.05, bevelEnabled: false, curveSegments: 24 })); rg.rotateX(Math.PI / 2); rg.translate(0, 1.05, 0)
    S(rg, '#C9A77C', 1.5, 0, 11.8)
    seated(1.5, 10.9, 0, '#2F3440')
  }
  S(box(2.6, 1.0, 0.8), '#E9E5DD', 9.6, 0.5, 5.6)
  S(box(0.5, 0.6, 0.45), '#1E2128', 9.0, 1.3, 5.6)
  ;[[7.6, -4], [7.6, -1.5], [7.6, 1], [-6.5, 4.5], [-6.5, -3], [12.2, 6.8], [-2.2, 13.8], [5.2, 13.8], [-1.0, -13.8], [1.0, -13.8]].forEach(([x, z]) => plant(x, z, 1.1, '#3A3E46'))
  flush()
  const glassMesh = new THREE.Mesh(track(mergeGeometries(glassGeos)!), std({ color: 0xcfe0c4, transparent: true, opacity: 0.24, roughness: 0.05, metalness: 0.3, depthWrite: false }))
  glassGeos.forEach((g) => g.dispose())
  scene.add(glassMesh)

  // the plan drawn on a cream sheet, which the model grows out of
  const BP = (() => {
    const pts: THREE.Vector3[] = []
    const seg = (x0: number, z0: number, x1: number, z1: number) => pts.push(new THREE.Vector3(x0, 0.08, z0), new THREE.Vector3(x1, 0.08, z1))
    const rect = (x0: number, x1: number, z0: number, z1: number) => { seg(x0, z0, x1, z0); seg(x1, z0, x1, z1); seg(x1, z1, x0, z1); seg(x0, z1, x0, z0) }
    rect(-22, 22, -15, 15); rect(-21.6, 21.6, -14.6, 14.6)
    R.forEach((r) => rect(r.b[0] + 0.15, r.b[1] - 0.15, r.b[2] + 0.15, r.b[3] - 0.15))
    for (let i = 0; i < 64; i++) {
      const a0 = (i / 64) * Math.PI * 2, a1 = ((i + 1) / 64) * Math.PI * 2
      ;[4.2, 3.2, 1.6].forEach((rr) => seg(LC.x + Math.cos(a0) * rr, LC.z + Math.sin(a0) * rr, LC.x + Math.cos(a1) * rr, LC.z + Math.sin(a1) * rr))
    }
    R.forEach((r) => { if (r.f === 'desks') for (let x = r.b[0] + 2; x < r.b[1] - 1.5; x += 2) seg(x, r.b[2] + 1.6, x, r.b[3] - 1.6) })
    const l = new THREE.LineSegments(track(new THREE.BufferGeometry().setFromPoints(pts)), track(new THREE.LineBasicMaterial({ color: 0x63703c, transparent: true, opacity: 0.9 })))
    l.renderOrder = 5
    scene.add(l)
    const sheet = new THREE.Mesh(plane(46, 32), basic({ color: 0xf7f8f3, transparent: true, opacity: 1, depthWrite: false }))
    sheet.rotation.x = -Math.PI / 2
    sheet.position.y = 0.05
    sheet.renderOrder = 4
    scene.add(sheet)
    return { l, sheet, n: pts.length }
  })()

  // people walking the corridors, some with a coffee
  const walkMat = (c: string) => std({ color: c, roughness: 0.8 })
  const legGeo = box(0.13, 0.75, 0.15), torsoGeo = box(0.42, 0.62, 0.24), headGeo = sph(0.14), cupGeo = cyl(0.06, 0.05, 0.14, 8), armGeo = box(0.1, 0.1, 0.32)
  function walker(shirt: string) {
    const g = new THREE.Group()
    const legL = new THREE.Mesh(legGeo, walkMat('#2A2E38')), legR = new THREE.Mesh(legGeo, legL.material)
    legL.position.set(-0.1, 0.38, 0); legR.position.set(0.1, 0.38, 0)
    const torso = new THREE.Mesh(torsoGeo, walkMat(shirt)); torso.position.y = 1.08
    const head = new THREE.Mesh(headGeo, walkMat(pick(skins))); head.position.y = 1.55
    const hair = new THREE.Mesh(hairGeo, walkMat(pick(hairs))); hair.position.y = 1.57
    const parts: THREE.Object3D[] = [legL, legR, torso, head, hair]
    if (rnd() < 0.6) {
      const cup = new THREE.Mesh(cupGeo, walkMat('#FFFFFF')); cup.position.set(0.27, 1.05, 0.15)
      const arm = new THREE.Mesh(armGeo, torso.material); arm.position.set(0.25, 1.05, 0.02)
      parts.push(cup, arm)
    }
    parts.forEach((o) => { o.castShadow = true; g.add(o) })
    scene.add(g)
    return { g, legL, legR }
  }
  const routes: [number, number][][] = [
    [[-3, 13.5], [-2.5, 6], [-6.5, 2], [-7.5, -4], [-6.5, 2], [-2.5, 6], [-3, 13.5]],
    [[9.6, 6.6], [6, 4.5], [4.5, 3.5], [6, 4.5], [9.6, 6.6]],
    [[0, -13.5], [0, -6.5], [-5, -5], [-9, -5], [-5, -5], [0, -6.5], [0, -13.5]],
    [[11, -4.5], [8.5, -5], [5, -5.2], [2.5, -4.8], [5, -5.2], [8.5, -5], [11, -4.5]],
    [[-6, 5.5], [-4, 4.5], [-1, 6.5], [3, 7], [-1, 6.5], [-4, 4.5], [-6, 5.5]],
    [[10.5, 2.5], [10.5, -3], [9.5, -5.2], [10.5, -3], [10.5, 2.5]],
    [[4.5, 13.5], [4.5, 8.5], [8, 6.5], [4.5, 8.5], [4.5, 13.5]],
  ]
  const walkers = routes.map((r, i) => ({ ...walker(shirts[(i * 3 + 1) % shirts.length]), r, speed: 1.0 + rnd() * 0.35, off: rnd() * 30, len: r.slice(1).reduce((L, p, k) => L + Math.hypot(p[0] - r[k][0], p[1] - r[k][1]), 0) }))
  function walkAt(w: (typeof walkers)[number], T: number) {
    let s = (T * w.speed + w.off) % (w.len + 3)
    if (s > w.len) return { x: w.r[w.r.length - 1][0], z: w.r[w.r.length - 1][1], dir: 0, moving: false }
    for (let i = 1; i < w.r.length; i++) {
      const a = w.r[i - 1], b = w.r[i], seg = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (s <= seg) { const k = s / seg; return { x: lerp(a[0], b[0], k), z: lerp(a[1], b[1], k), dir: Math.atan2(b[0] - a[0], b[1] - a[1]), moving: true } }
      s -= seg
    }
    return { x: w.r[0][0], z: w.r[0][1], dir: 0, moving: false }
  }

  /* ---------- highlights, threads, ripple ---------- */
  const roomLine = (r: R, color: string) => {
    const [x0, x1, z0, z1] = r.b
    const pts = [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]].map(([x, z]) => new THREE.Vector3(x + (x === x0 ? 0.25 : -0.25), 0.07, z + (z === z0 ? 0.25 : -0.25)))
    const l = new THREE.Line(track(new THREE.BufferGeometry().setFromPoints(pts)), track(new THREE.LineBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0 })))
    scene.add(l)
    return l
  }
  const tintPlane = (r: R, color: string) => {
    const m = new THREE.Mesh(plane(r.w - 0.4, r.d - 0.4), basic({ color: new THREE.Color(color), transparent: true, opacity: 0, depthWrite: false }))
    m.rotation.x = -Math.PI / 2
    m.position.set(r.cx, 0.03, r.cz)
    scene.add(m)
    return m
  }
  const homeLine = roomLine(HOMER, '#515C30'), homeTint = tintPlane(HOMER, '#9AAB78')
  for (const r of R) {
    if (r.kind !== 'partner') continue
    r.line = roomLine(r, r.color)
    r.tint = tintPlane(r, r.color)
    r.hglow = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: SOFT, color: new THREE.Color(r.color), transparent: true, opacity: 0, depthWrite: false })))
    r.hglow.scale.set(Math.max(r.w, r.d) * 1.6, Math.max(r.w, r.d) * 1.6, 1)
    r.hglow.position.set(r.cx, 0.2, r.cz)
    scene.add(r.hglow)
    const pulse = new THREE.Mesh(track(new THREE.RingGeometry(0.9, 1, 64)), basic({ color: 0xa8741c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }))
    pulse.rotation.x = -Math.PI / 2
    pulse.position.set(r.cx, 0.1, r.cz)
    scene.add(pulse)
    r.pulse = pulse
  }
  const lifted = (r: R) => [...(roomMeshes[r.n] ?? []), r.floor, r.rug, r.tint, r.line].filter(Boolean) as THREE.Object3D[]
  for (const r of R) for (const o of lifted(r)) o.userData.y0 = o.position.y

  type Thread = { curve: THREE.QuadraticBezierCurve3; core: THREE.Mesh; halo: THREE.Mesh; beads: THREE.Sprite[]; c1: number; c2: number }
  function mkThread(a: THREE.Vector3, b: THREE.Vector3, color: string, lift: number, side: number, r: number): Thread {
    const mid = a.clone().add(b).multiplyScalar(0.5)
    mid.y = lift
    const dir = b.clone().sub(a)
    mid.add(new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(side))
    const curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone())
    const g1 = track(new THREE.TubeGeometry(curve, 110, r, 6, false)), g2 = track(new THREE.TubeGeometry(curve, 110, r * 2.4, 8, false))
    g1.setDrawRange(0, 0); g2.setDrawRange(0, 0)
    const c = new THREE.Color(color)
    const core = new THREE.Mesh(g1, basic({ color: c, transparent: true, opacity: 0 }))
    const halo = new THREE.Mesh(g2, basic({ color: c, transparent: true, opacity: 0, depthWrite: false }))
    core.renderOrder = 3; halo.renderOrder = 2
    scene.add(core, halo)
    const beads = [0, 1].map(() => {
      const s = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: SOFT, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false })))
      s.scale.setScalar(0.62); s.renderOrder = 4
      scene.add(s)
      return s
    })
    return { curve, core, halo, beads, c1: g1.index!.count, c2: g2.index!.count }
  }
  function showThread(t: Thread, k: number, a: number, T: number, ph: number) {
    t.core.geometry.setDrawRange(0, Math.floor((t.c1 * k) / 6) * 6)
    t.halo.geometry.setDrawRange(0, Math.floor((t.c2 * k) / 6) * 6)
    ;(t.core.material as THREE.MeshBasicMaterial).opacity = a
    ;(t.halo.material as THREE.MeshBasicMaterial).opacity = 0.16 * a
    t.beads.forEach((s, j) => {
      const u = (T * 0.3 + j / 2 + ph) % 1
      t.curve.getPoint(u, s.position)
      ;(s.material as THREE.SpriteMaterial).opacity = k >= 1 ? a * Math.sin(u * Math.PI) : 0
    })
  }
  const HOME = new THREE.Vector3(HOMER.cx, 2.6, HOMER.cz)
  const partners = R.filter((r) => r.kind === 'partner')
  const maxHelp = Math.max(1, ...partners.map((r) => r.help ?? 0))
  const threads = partners.map((r) => {
    const end = new THREE.Vector3(r.cx, 2.6, r.cz)
    const dist = end.distanceTo(HOME)
    const help = r.help ?? 0, hidden = r.hidden ?? 0
    return {
      r,
      help: help > 0 ? mkThread(HOME, end, '#3F7A2E', 7 + dist * 0.18, 1.0, 0.022 + (0.034 * help) / maxHelp) : null,
      hidden: hidden > 0 ? mkThread(HOME, end, '#D0603C', 10 + dist * 0.26, -1.0, 0.022 + (0.034 * hidden) / maxHelp) : null,
    }
  })
  const ring = new THREE.Mesh(track(new THREE.RingGeometry(0.975, 1, 200)), basic({ color: 0x63703c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }))
  ring.rotation.x = -Math.PI / 2
  ring.position.set(HOMER.cx, 0.12, HOMER.cz)
  const ring2 = new THREE.Mesh(ring.geometry, basic({ color: 0x63703c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }))
  ring2.rotation.x = -Math.PI / 2
  ring2.position.copy(ring.position)
  scene.add(ring, ring2)

  // helpers: glowing desks in the team's room with a thread to the team they helped
  const homeSeats = seatsBy[HOMER.n] ?? [{ x: HOMER.cx, z: HOMER.cz }]
  let helpers: { name: string; roomId: string; th: Thread; glow: THREE.Sprite; seat: { x: number; z: number }; t0: number }[] = []
  const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)
  function clearHelpers() {
    for (const h of helpers) {
      scene.remove(h.th.core, h.th.halo, ...h.th.beads, h.glow)
    }
    helpers = []
  }

  /* ---------- state and loop ---------- */
  let W = 1, H = 1, hoverId: string | null = null, pingAt = -99, raf = 0, disposed = false
  const t0 = performance.now()
  const motion = !opts.reducedMotion
  const clock = () => (performance.now() - t0) / 1000
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3()
  function frame() {
    if (disposed) return
    raf = requestAnimationFrame(frame)
    const T = clock()
    const r = motion ? T : 99 // build-in time
    // camera: from above the plan, down into the angled view, then a slow drift
    const k0 = ease(sm(r, 1.4, 3.6))
    // Fit the floor between the side panels (on wide screens they sit on top of the canvas).
    const avail = W >= 1280 ? Math.max(320, W - 660) : W
    const dist = Math.min(1.5, Math.max(W / H < 1.5 ? 0.98 : 0.86, 790 / avail, 500 / H))
    camPos.set(1, lerp(84, 60 * dist, k0), lerp(7.5, 49 * dist, k0))
    camLook.set(1, 0, lerp(1.2, 0.2, k0))
    if (motion) camPos.x += Math.sin(T * 0.12) * 2.2 * sm(r, 3, 5)
    camera.position.copy(camPos)
    camera.lookAt(camLook)
    // plan draws in, then walls rise and rooms fill
    BP.l.geometry.setDrawRange(0, Math.floor((BP.n * ease(sm(r, 0.0, 1.2))) / 2) * 2)
    ;(BP.l.material as THREE.LineBasicMaterial).opacity = 0.9 * (1 - sm(r, 2.2, 3.0))
    ;(BP.sheet.material as THREE.MeshBasicMaterial).opacity = 1 - sm(r, 1.1, 2.1)
    const gW = Math.max(0.001, ease(sm(r, 1.2, 2.1)))
    for (const { mesh, room } of allMeshes) mesh.scale.y = room ? Math.max(0.001, ease(sm(r, 1.7 + (room % 6) * 0.1, 2.6 + (room % 6) * 0.1))) : gW
    glassMesh.scale.y = gW
    for (const w of walkers) {
      const s = walkAt(w, T)
      w.g.position.set(s.x, s.moving ? Math.abs(Math.sin(T * 8 + w.off)) * 0.05 : 0, s.z)
      w.g.rotation.y = s.dir
      const sw = s.moving ? Math.sin(T * 8 + w.off) * 0.5 : 0
      w.legL.rotation.x = sw
      w.legR.rotation.x = -sw
      w.g.scale.setScalar(Math.max(0.001, ease(sm(r, 2.4, 3.0))))
    }
    ;(homeLine.material as THREE.LineBasicMaterial).opacity = sm(r, 2.4, 3.0)
    ;(homeTint.material as THREE.MeshBasicMaterial).opacity = 0.16 * sm(r, 2.4, 3.0)
    // hover: the room lifts and glows; the rest steps back
    let anyHover = 0
    for (const rm of R) {
      const target = hoverId === rm.id && rm.kind === 'partner' ? 1 : 0
      rm.hk += (target - rm.hk) * 0.14
      anyHover = Math.max(anyHover, rm.hk)
      const lift = 1.2 * ease(Math.min(1, rm.hk))
      for (const o of lifted(rm)) o.position.y = o.userData.y0 + lift
      if (rm.line) (rm.line.material as THREE.LineBasicMaterial).opacity = rm.hk
      if (rm.tint) (rm.tint.material as THREE.MeshBasicMaterial).opacity = 0.22 * rm.hk
      if (rm.hglow) (rm.hglow.material as THREE.SpriteMaterial).opacity = 0.35 * rm.hk
      if (rm.pulse) {
        const p = (T * 0.6) % 1
        rm.pulse.scale.setScalar(1 + p * Math.max(rm.w, rm.d) * 0.45)
        ;(rm.pulse.material as THREE.MeshBasicMaterial).opacity = rm.found ? 0.7 * (1 - p) : 0
      }
    }
    // threads draw in once the room is built; dimmed when another room is hovered
    threads.forEach((th, i) => {
      const k = ease(sm(r, 3.2 + i * 0.2, 4.8 + i * 0.2))
      const a = 1 - 0.8 * anyHover * (1 - th.r.hk)
      if (th.help) showThread(th.help, k, a, T, i * 0.13)
      if (th.hidden) showThread(th.hidden, ease(sm(r, 4.0 + i * 0.2, 5.6 + i * 0.2)), a, T, i * 0.13 + 0.3)
    })
    for (const h of helpers) {
      const k = ease(sm(T, h.t0, h.t0 + 1.0))
      showThread(h.th, k, 1, T, (hash(h.name) % 10) / 10)
      ;(h.glow.material as THREE.SpriteMaterial).opacity = 0.9 * sm(T, h.t0, h.t0 + 0.4)
    }
    // ping: soft ripples across the floor
    const pr = sm(T, pingAt, pingAt + 3) * 52
    ring.scale.setScalar(Math.max(0.01, pr))
    ;(ring.material as THREE.MeshBasicMaterial).opacity = T > pingAt && T < pingAt + 3 ? 0.7 * (1 - pr / 52) : 0
    const pr2 = sm(T, pingAt + 0.3, pingAt + 3.3) * 52
    ring2.scale.setScalar(Math.max(0.01, pr2))
    ;(ring2.material as THREE.MeshBasicMaterial).opacity = T > pingAt + 0.3 && T < pingAt + 3.3 ? 0.4 * (1 - pr2 / 52) : 0
    renderer.render(scene, camera)
  }
  raf = requestAnimationFrame(frame)

  const project = (v: THREE.Vector3) => {
    const p = v.clone().project(camera)
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H }
  }
  return {
    resize(w, h) {
      W = Math.max(1, w); H = Math.max(1, h)
      renderer.setSize(W, H, false)
      camera.aspect = W / H
      camera.fov = W / H < 1.2 ? 42 : 30
      camera.updateProjectionMatrix()
    },
    pick(x, y) {
      ndc.set((x / W) * 2 - 1, -(y / H) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects(pickables, false)[0]
      return (hit?.object.userData.room as string) ?? null
    },
    setHover(id) { hoverId = id },
    setHelpers(list) {
      clearHelpers()
      const T = clock()
      const used = new Set<number>()
      helpers = list.flatMap((h, j) => {
        const room = R.find((r) => r.id === h.roomId)
        if (!room) return []
        let idx = hash(h.name) % homeSeats.length
        while (used.has(idx) && used.size < homeSeats.length) idx = (idx + 1) % homeSeats.length
        used.add(idx)
        const seat = homeSeats[idx]
        const a = new THREE.Vector3(seat.x, 1.75, seat.z), end = new THREE.Vector3(room.cx, 2.2 + 1.2, room.cz)
        const th = mkThread(a, end, '#' + new THREE.Color(room.color).multiplyScalar(0.82).getHexString(), 5 + a.distanceTo(end) * 0.22, (j - (list.length - 1) / 2) * 2.2, 0.03)
        const glow = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: SOFT, color: new THREE.Color(room.color), transparent: true, opacity: 0, depthWrite: false })))
        glow.scale.setScalar(2.6)
        glow.position.set(seat.x, 1.2, seat.z)
        scene.add(glow)
        return [{ name: h.name, roomId: h.roomId, th, glow, seat, t0: T + j * 0.2 }]
      })
    },
    setFound(ids) { for (const r of R) r.found = ids.includes(r.id) },
    ping() { pingAt = clock() },
    anchor(id, edge = 'center') {
      if (id.startsWith('helper:')) {
        const h = helpers.find((x) => `helper:${x.name}` === id)
        return h ? project(new THREE.Vector3(h.seat.x, 1.9, h.seat.z)) : null
      }
      const r = R.find((x) => x.id === id)
      if (!r) return null
      const lift = 1.2 * ease(Math.min(1, r.hk))
      return project(new THREE.Vector3(r.cx, 2.7 + lift, edge === 'top' ? r.b[2] + 0.5 : r.cz))
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      clearHelpers()
      disposables.forEach((d) => d.dispose())
      envMap.dispose()
      renderer.dispose()
    },
  }
}
