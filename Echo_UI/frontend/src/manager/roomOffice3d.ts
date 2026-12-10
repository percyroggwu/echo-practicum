/**
 * The 3D office for the room finder: each floor is an island, each meeting room a toy diorama on it.
 * Hovering a room lifts it; the chosen room stays lifted on a warm glow; booked or filtered-out rooms fade.
 * Drawing only: which rooms exist, are free or are chosen comes from the caller (OfficeSpaceFinder).
 * A second, small renderer (createRoomPeek) shows one room close up in the hover card.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { TOY_ROOMS, box, cyl, plant, person, P } from './roomToys'

export type ToyKey = keyof typeof TOY_ROOMS
export type RoomLook = 'free' | 'busy' | 'off' | 'selected'
export type OfficeRoomInput = { id: string; floor: string; toy: ToyKey }

export type RoomOfficeEngine = {
  resize: (w: number, h: number) => void
  pick: (x: number, y: number) => string | null
  setHover: (id: string | null) => void
  setLooks: (looks: Record<string, RoomLook>) => void
  /** Screen position (css px) above a room (top) or at its middle. */
  anchor: (id: string, edge?: 'top' | 'mid') => { x: number; y: number } | null
  /** Screen position of each floor's name tag (front corner of its island). */
  floorAnchors: () => { floor: string; x: number; y: number }[]
  /** Called after every drawn frame, to keep labels pinned to the rooms. */
  onFrame: (cb: (() => void) | null) => void
  dispose: () => void
}

/** Which toy fits a room: by its letter (Room A … F), else by its kind. */
export function toyFor(room: { id: string; name: string; type?: string }): ToyKey {
  const letter = (room.name.match(/\b([A-F])$/)?.[1] ?? room.id.match(/-([a-f])$/i)?.[1] ?? '').toUpperCase()
  if (letter in TOY_ROOMS) return letter as ToyKey
  const t = (room.type ?? '').toLowerCase()
  return t.includes('train') ? 'D' : t.includes('focus') ? 'E' : t.includes('conf') ? 'B' : 'A'
}

function makeRenderer(canvas: HTMLCanvasElement) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  r.setClearColor(0x000000, 0)
  r.outputColorSpace = THREE.SRGBColorSpace
  r.shadowMap.enabled = true
  r.shadowMap.type = THREE.PCFSoftShadowMap
  r.toneMapping = THREE.NeutralToneMapping
  r.toneMappingExposure = 0.86
  return r
}
function lightScene(renderer: THREE.WebGLRenderer, scene: THREE.Scene, sunAt: [number, number, number], reach: number, map: number) {
  const pm = new THREE.PMREMGenerator(renderer)
  const envRoom = new RoomEnvironment()
  const env = pm.fromScene(envRoom, 0.04).texture
  envRoom.dispose(); pm.dispose()
  scene.environment = env
  scene.environmentIntensity = 0.35
  scene.add(new THREE.HemisphereLight('#FFF8EC', '#B8AC8C', 0.95))
  const sun = new THREE.DirectionalLight('#FFEBD0', 2.6)
  sun.position.set(...sunAt)
  sun.castShadow = true
  sun.shadow.mapSize.set(map, map)
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 4 })
  sun.shadow.normalBias = 0.03
  scene.add(sun)
  return env
}
function disposeScene(scene: THREE.Scene) {
  scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (m.isMesh) {
      m.geometry.dispose()
      ;(Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose())
    }
  })
}
const FADE = new THREE.Color('#D9D2C2')

export function createRoomOffice(canvas: HTMLCanvasElement, rooms: OfficeRoomInput[], opts: { reducedMotion?: boolean } = {}): RoomOfficeEngine {
  const renderer = makeRenderer(canvas)
  const scene = new THREE.Scene()
  const env = lightScene(renderer, scene, [14, 26, 18], 32, 2048)

  // Lay out: one island per floor (in the order the floors first appear), rooms side by side along the back,
  // a corridor with plants, benches and people in front.
  const floors = [...new Set(rooms.map((r) => r.floor))]
  type Placed = { id: string; g: THREE.Group; ring: THREE.Mesh; mats: { m: THREE.MeshStandardMaterial; c: THREE.Color }[]; lift: number; look: RoomLook; fade: number; y0: number; top: number; mid: THREE.Vector3 }
  const placed: Placed[] = []
  const pickables: THREE.Object3D[] = []
  const walkers: { o: THREE.Group; x0: number; x1: number; ph: number; sp: number }[] = []
  const floorPts: { floor: string; v: THREE.Vector3 }[] = []
  const fitBoxes: THREE.Box3[] = []
  const GAP = 0.9, CORRIDOR = 4.4, PAD = 1.1
  let zCursor = 0
  floors.forEach((floor, fi) => {
    const list = rooms.filter((r) => r.floor === floor)
    const built = list.map((r) => {
      const g = TOY_ROOMS[r.toy]()
      const bb = new THREE.Box3().setFromObject(g)
      return { r, g, bb, w: bb.max.x - bb.min.x, d: bb.max.z - bb.min.z }
    })
    const rowW = built.reduce((s, b) => s + b.w, 0) + GAP * Math.max(0, built.length - 1)
    const depth = Math.max(...built.map((b) => b.d))
    const depthTop = Math.max(...built.map((b) => b.bb.max.y))
    const islandW = rowW + PAD * 2, islandD = depth + CORRIDOR + PAD
    const cz = zCursor + islandD / 2
    const island = new THREE.Group()
    island.position.set(0, 0, cz)
    scene.add(island)
    box(island, islandW + 1.2, 0.9, islandD + 1.2, '#C9B48E', 0, -1.35, 0, 0.35)
    box(island, islandW, 0.4, islandD, '#EDE6D6', 0, -0.85, 0, 0.2)
    const backZ = -islandD / 2 + PAD * 0.6
    let x = -rowW / 2
    for (const b of built) {
      const px = x - b.bb.min.x, pz = cz + backZ - b.bb.min.z + (depth - b.d) / 2
      b.g.position.set(px, -0.05, pz)
      scene.add(b.g)
      x += b.w + GAP
      const mats: Placed['mats'] = []
      b.g.traverse((o) => {
        const m = o as THREE.Mesh
        if (m.isMesh) {
          m.userData.room = b.r.id
          pickables.push(m)
          const mm = m.material as THREE.MeshStandardMaterial
          mats.push({ m: mm, c: mm.color.clone() })
        }
      })
      const wb = new THREE.Box3().setFromObject(b.g)
      const c = wb.getCenter(new THREE.Vector3()), s = wb.getSize(new THREE.Vector3())
      const ring = box(scene, s.x + 0.6, 0.12, s.z + 0.6, '#F0D9A2', c.x, -0.48, c.z, 0.25)
      const rm = ring.material as THREE.MeshStandardMaterial
      rm.emissive = new THREE.Color('#F0D9A2'); rm.emissiveIntensity = 0.9; rm.transparent = true; rm.opacity = 0
      ring.castShadow = false
      placed.push({ id: b.r.id, g: b.g, ring, mats, lift: 0, look: 'free', fade: 0, y0: -0.05, top: wb.max.y + 0.6, mid: new THREE.Vector3(c.x, 0.6, c.z) })
    }
    // corridor life
    const frontZ = islandD / 2 - CORRIDOR / 2 - 0.2
    const n = Math.max(2, Math.round(islandW / 7))
    for (let i = 0; i <= n; i++) plant(island, -islandW / 2 + 0.9 + (i * (islandW - 1.8)) / n, frontZ + (i % 2 ? 1.0 : -0.6), 0.95)
    ;[-0.28, 0.28].forEach((f) => {
      box(island, 2.2, 0.45, 0.7, '#E8B25E', islandW * f, -0.45, frontZ + 1.2, 0.2)
      box(island, 2.2, 0.6, 0.25, '#DDA24A', islandW * f, -0.2, frontZ + 1.48, 0.12)
    })
    if (fi === floors.length - 1) {
      box(island, 1.8, 1.0, 0.9, '#C99A63', islandW / 2 - 1.8, -0.45, frontZ - 0.2, 0.12)
      cyl(island, 0.18, 0.18, 0.3, '#5F6855', islandW / 2 - 2.0, 0.55, frontZ - 0.2)
    }
    const shirts = [P.rose, P.blue, P.honey, P.teal, P.lav, P.sage]
    for (let k = 0; k < 3; k++) {
      const o = new THREE.Group()
      o.position.set(0, -0.45, frontZ + (k - 1) * 0.5)
      island.add(o)
      person(o, 0, 0, shirts[(fi * 3 + k) % 6], 0, false)
      walkers.push({ o, x0: -islandW / 2 + 2, x1: islandW / 2 - 2, ph: (k * 0.37 + fi * 0.21) % 1, sp: 0.035 + k * 0.01 })
    }
    floorPts.push({ floor, v: new THREE.Vector3(islandW / 2 + 0.6, -0.9, cz) })
    fitBoxes.push(new THREE.Box3(new THREE.Vector3(-islandW / 2 - 0.6, -1.35, cz - islandD / 2 - 0.6), new THREE.Vector3(islandW / 2 + 0.6, depthTop + 1.6, cz + islandD / 2 + 0.6)))
    zCursor += islandD + 2.2
  })
  // centre the whole office on the origin
  const shift = -zCursor / 2 + 1.1
  scene.children.forEach((o) => { if (!(o instanceof THREE.Light)) o.position.z += shift })
  placed.forEach((p) => p.mid.z += shift)
  floorPts.forEach((f) => f.v.z += shift)
  fitBoxes.forEach((b) => b.translate(new THREE.Vector3(0, 0, shift)))
  const all = new THREE.Box3()
  scene.children.forEach((o) => { if (!(o instanceof THREE.Light)) all.expandByObject(o) })

  // orthographic, isometric-ish view fitted to the office (room is left above for the pins)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
  const dir = new THREE.Vector3(1, 0.95, 1).normalize()
  const look = all.getCenter(new THREE.Vector3())
  camera.position.copy(look).addScaledVector(dir, 80)
  camera.lookAt(look)
  camera.updateMatrixWorld()
  const corners: THREE.Vector3[] = []
  for (const b of fitBoxes) for (const xx of [b.min.x, b.max.x]) for (const yy of [b.min.y, b.max.y]) for (const zz of [b.min.z, b.max.z]) corners.push(new THREE.Vector3(xx, yy, zz))
  const inv = camera.matrixWorldInverse
  const vs = corners.map((c) => c.clone().applyMatrix4(inv))
  const bx = [Math.min(...vs.map((v) => v.x)), Math.max(...vs.map((v) => v.x))]
  const by = [Math.min(...vs.map((v) => v.y)), Math.max(...vs.map((v) => v.y))]

  let W = 1, H = 1, hoverId: string | null = null, raf = 0, disposed = false, frameCb: (() => void) | null = null
  const motion = !opts.reducedMotion
  const t0 = performance.now()
  let last = t0
  function fit() {
    const cx = (bx[0] + bx[1]) / 2, cy = (by[0] + by[1]) / 2
    let hw = ((bx[1] - bx[0]) / 2) * 1.03, hh = ((by[1] - by[0]) / 2) * 1.05
    const aspect = W / H
    if (hw / hh > aspect) hh = hw / aspect
    else hw = hh * aspect
    camera.left = cx - hw; camera.right = cx + hw; camera.top = cy + hh; camera.bottom = cy - hh
    camera.updateProjectionMatrix()
  }
  function frame(now: number) {
    if (disposed) return
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    const T = (now - t0) / 1000
    const k = 1 - Math.exp(-dt * 10)
    for (const p of placed) {
      const target = p.look === 'selected' || hoverId === p.id ? 1 : 0
      p.lift += (target - p.lift) * (motion ? k : 1)
      const bob = motion && hoverId === p.id && p.look !== 'selected' ? Math.sin(T * 3) * 0.05 * p.lift : 0
      p.g.position.y = p.y0 + p.lift * 0.75 + bob
      p.g.scale.setScalar(1 + p.lift * 0.04)
      ;(p.ring.material as THREE.MeshStandardMaterial).opacity = p.look === 'selected' ? 1 : p.lift * 0.75
    }
    for (const w of walkers) {
      const u = motion ? (w.ph + T * w.sp) % 1 : w.ph
      const fwd = u < 0.5
      const s = fwd ? u * 2 : 2 - u * 2
      w.o.position.x = w.x0 + (w.x1 - w.x0) * s
      w.o.position.y = -0.45 + (motion ? Math.abs(Math.sin(T * 7 + w.ph * 9)) * 0.04 : 0)
      w.o.rotation.y = fwd ? Math.PI / 2 : -Math.PI / 2
    }
    renderer.render(scene, camera)
    frameCb?.()
  }
  raf = requestAnimationFrame(frame)

  const project = (v: THREE.Vector3) => {
    const p = v.clone().project(camera)
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H }
  }
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2()
  return {
    resize(w, h) {
      W = Math.max(1, w); H = Math.max(1, h)
      renderer.setSize(W, H, false)
      fit()
    },
    pick(x, y) {
      ndc.set((x / W) * 2 - 1, -(y / H) * 2 + 1)
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects(pickables, false)[0]
      return (hit?.object.userData.room as string) ?? null
    },
    setHover(id) { hoverId = id },
    setLooks(looks) {
      for (const p of placed) {
        p.look = looks[p.id] ?? 'free'
        const fade = p.look === 'off' ? 0.6 : p.look === 'busy' ? 0.38 : 0
        if (fade !== p.fade) {
          p.fade = fade
          for (const { m, c } of p.mats) m.color.copy(c).lerp(FADE, fade)
        }
      }
    },
    anchor(id, edge = 'top') {
      const p = placed.find((x) => x.id === id)
      if (!p) return null
      const lift = p.lift * 0.75
      return project(edge === 'top' ? new THREE.Vector3(p.mid.x, p.top + lift, p.mid.z) : new THREE.Vector3(p.mid.x, p.mid.y + lift, p.mid.z))
    },
    floorAnchors() { return floorPts.map((f) => ({ floor: f.floor, ...project(f.v) })) },
    onFrame(cb) { frameCb = cb },
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      disposeScene(scene)
      env.dispose()
      renderer.dispose()
    },
  }
}

/** A small turning close-up of one room, for the hover card. */
export function createRoomPeek(canvas: HTMLCanvasElement, opts: { reducedMotion?: boolean } = {}) {
  const renderer = makeRenderer(canvas)
  const scene = new THREE.Scene()
  const env = lightScene(renderer, scene, [8, 14, 10], 10, 1024)
  const pivot = new THREE.Group()
  scene.add(pivot)
  const cache = new Map<ToyKey, THREE.Group>()
  let cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100)
  let W = 1, H = 1, raf = 0, shown: ToyKey | null = null, span = 4
  const t0 = performance.now()
  function place() {
    const aspect = W / H
    cam = new THREE.OrthographicCamera(-span * aspect, span * aspect, span, -span, 0.1, 100)
    cam.position.set(12, 10, 12)
    cam.lookAt(0, -0.3, 0)
    cam.zoom = 1.05
    cam.updateProjectionMatrix()
  }
  function frame(now: number) {
    raf = requestAnimationFrame(frame)
    const T = (now - t0) / 1000
    pivot.rotation.y = opts.reducedMotion ? -0.5 : -0.5 + Math.sin(T * 0.9) * 0.35
    renderer.render(scene, cam)
  }
  return {
    resize(w: number, h: number) { W = Math.max(1, w); H = Math.max(1, h); renderer.setSize(W, H, false); place() },
    show(toy: ToyKey | null) {
      if (toy === shown) return
      shown = toy
      pivot.clear()
      cancelAnimationFrame(raf)
      if (!toy) return
      let g = cache.get(toy)
      if (!g) {
        g = TOY_ROOMS[toy]()
        const bb = new THREE.Box3().setFromObject(g)
        g.position.sub(bb.getCenter(new THREE.Vector3()))
        g.userData.span = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) * 0.62
        cache.set(toy, g)
      }
      pivot.add(g)
      span = g.userData.span as number
      place()
      raf = requestAnimationFrame(frame)
    },
    dispose() {
      cancelAnimationFrame(raf)
      cache.forEach((g) => pivot.add(g))
      disposeScene(scene)
      env.dispose()
      renderer.dispose()
    },
  }
}
export type RoomPeek = ReturnType<typeof createRoomPeek>
