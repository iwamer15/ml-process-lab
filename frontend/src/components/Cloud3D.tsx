/**
 * ボクセル点群の 3D 表示（three.js）。
 * 同じ CameraSync を渡した表示どうしはカメラが連動する（処理前・処理後を同じ角度で見比べる）。
 * mesh（STL の三角形）を渡すと、点群に半透明の面として重ねる（CSV と STL の位置合わせの確認用）。
 */
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export type ColorMode = 'seq' | 'div' | 'cat'

export class CameraSync {
  private subs = new Set<(p: THREE.Vector3, t: THREE.Vector3) => void>()
  pos: THREE.Vector3 | null = null
  target: THREE.Vector3 | null = null
  busy = false
  subscribe(f: (p: THREE.Vector3, t: THREE.Vector3) => void) { this.subs.add(f); return () => { this.subs.delete(f) } }
  publish(from: unknown, p: THREE.Vector3, t: THREE.Vector3) {
    if (this.busy) return
    this.pos = p.clone(); this.target = t.clone()
    this.busy = true
    this.subs.forEach((f) => { if (f !== from) f(p, t) })
    this.busy = false
  }
}

// 連続値: Turbo（多項式近似）
export function turbo(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t))
  const c = (v: number) => Math.min(1, Math.max(0, v))
  return [
    c(0.13572138 + x * (4.6153926 + x * (-42.66032258 + x * (132.13108234 + x * (-152.94239396 + x * 59.28637943))))),
    c(0.09140261 + x * (2.19418839 + x * (4.84296658 + x * (-14.18503333 + x * (4.27729857 + x * 2.82956604))))),
    c(0.1066733 + x * (12.64194608 + x * (-60.58204836 + x * (110.36276771 + x * (-89.90310912 + x * 27.34824973))))),
  ]
}
export const TURBO_CSS = 'linear-gradient(to right,' + Array.from({ length: 11 }, (_, i) => `rgb(${turbo(i / 10).map((v) => Math.round(v * 255)).join(',')})`).join(',') + ')'
export const DIV_CSS = 'linear-gradient(to right, rgb(42,120,214), rgb(214,216,220), rgb(227,73,72))'
const CAT = [[0.165, 0.47, 0.84], [0.92, 0.41, 0.2], [0.11, 0.69, 0.48], [0.93, 0.63, 0], [0.91, 0.48, 0.64]]

export interface CloudStats { n: number; vmin: number; vmax: number; a99: number; lo: number[]; hi: number[]; pitch: number }

export function cloudStats(raw: Float32Array): CloudStats {
  const n = raw.length / 4
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  let vmin = Infinity, vmax = -Infinity
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) { const v = raw[i * 4 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v }
    const v = raw[i * 4 + 3]; if (v < vmin) vmin = v; if (v > vmax) vmax = v
  }
  const step = Math.max(1, Math.floor(n / 20000)), abs: number[] = []
  for (let i = 0; i < n; i += step) abs.push(Math.abs(raw[i * 4 + 3]))
  abs.sort((a, b) => a - b)
  const xs = new Set<number>()
  for (let i = 0; i < Math.min(n, 20000); i++) xs.add(Math.round(raw[i * 4] * 1e4) / 1e4)
  const sx = [...xs].sort((a, b) => a - b)
  let pitch = Infinity
  for (let i = 1; i < sx.length; i++) { const d = sx[i] - sx[i - 1]; if (d > 1e-6 && d < pitch) pitch = d }
  return { n, vmin, vmax, a99: abs[Math.floor(abs.length * 0.99)] || 1, lo, hi, pitch: Number.isFinite(pitch) ? pitch : 1 }
}

interface Props {
  raw: Float32Array | null
  mode: ColorMode
  /** 色の範囲（seq: [下限, 上限] の値、div: ±a） */
  range: [number, number]
  clipZ: number          // 0〜1（上から削る断面）
  sync?: CameraSync
  pointScale?: number
  /** STL の三角形の頂点 [x, y, z] × 3 × 三角形数（点群と同じ座標系）。無ければ表示しない */
  mesh?: Float32Array | null
  /** STL の面の不透明度（0 で非表示） */
  meshOpacity?: number
}

export function Cloud3D({ raw, mode, range, clipZ, sync, pointScale = 1, mesh = null, meshOpacity = 0.25 }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const ctx = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls
    points: THREE.Points; surface: THREE.Mesh; plane: THREE.Plane; render: () => void; center: THREE.Vector3; radius: number
  } | null>(null)

  // 初期化
  useEffect(() => {
    const el = host.current!
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.localClippingEnabled = true
    renderer.setClearColor(0x0f172a)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1e6)
    camera.up.set(0, 0, 1)
    const controls = new OrbitControls(camera, renderer.domElement)
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6)
    const mat = new THREE.PointsMaterial({ size: 1, vertexColors: true, sizeAttenuation: true, clippingPlanes: [plane] })
    const points = new THREE.Points(new THREE.BufferGeometry(), mat)
    scene.add(points)
    // STL の面（半透明）。面の向きが分かるよう光を当てる（点群は光の影響を受けない）
    const surface = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({
      color: 0xdfe6ee, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: [plane],
    }))
    surface.visible = false
    scene.add(surface)
    scene.add(new THREE.AmbientLight(0xffffff, 0.6))
    const sun = new THREE.DirectionalLight(0xffffff, 0.9)
    sun.position.set(1, -1, 2)
    scene.add(sun)
    const render = () => renderer.render(scene, camera)
    const c = { renderer, scene, camera, controls, points, surface, plane, render, center: new THREE.Vector3(), radius: 100 }
    ctx.current = c
    const onChange = () => { render(); sync?.publish(onRemote, camera.position, controls.target) }
    const onRemote = (p: THREE.Vector3, t: THREE.Vector3) => { camera.position.copy(p); controls.target.copy(t); controls.update(); render() }
    controls.addEventListener('change', onChange)
    const unsub = sync?.subscribe(onRemote)
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); render()
    })
    ro.observe(el)
    return () => { ro.disconnect(); unsub?.(); controls.dispose(); renderer.dispose(); el.removeChild(renderer.domElement); ctx.current = null }
  }, [sync])

  // データ
  useEffect(() => {
    const c = ctx.current
    if (!c) return
    const g = new THREE.BufferGeometry()
    if (raw && raw.length) {
      const st = cloudStats(raw)
      const n = st.n
      const pos = new Float32Array(n * 3)
      const cen = st.lo.map((v, k) => (v + st.hi[k]) / 2)
      c.center.set(cen[0], cen[1], cen[2])   // STL も同じ量だけずらして重ねる
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = raw[i * 4 + k] - cen[k]
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
      const radius = Math.max(10, Math.hypot(st.hi[0] - st.lo[0], st.hi[1] - st.lo[1], st.hi[2] - st.lo[2]) / 2)
      const first = c.radius === 100 && !sync?.pos
      c.radius = radius
      ;(c.points.material as THREE.PointsMaterial).size = st.pitch * 1.15 * pointScale
      ;(c.points.userData as { zlo: number; zhi: number }).zlo = st.lo[2] - cen[2]
      ;(c.points.userData as { zlo: number; zhi: number }).zhi = st.hi[2] - cen[2]
      if (first) {
        c.camera.position.set(radius * 1.6, -radius * 2.0, radius * 1.3)
        c.controls.target.set(0, 0, 0)
        c.controls.update()
      } else if (sync?.pos && sync.target) {
        c.camera.position.copy(sync.pos); c.controls.target.copy(sync.target); c.controls.update()
      }
    }
    c.points.geometry.dispose()
    c.points.geometry = g
    c.render()
  }, [raw, sync, pointScale])

  // STL の面（点群と同じ中心にずらして重ねる）
  useEffect(() => {
    const c = ctx.current
    if (!c) return
    const g = new THREE.BufferGeometry()
    if (mesh && mesh.length && raw) {
      const pos = new Float32Array(mesh.length)
      for (let i = 0; i < mesh.length; i += 3) {
        pos[i] = mesh[i] - c.center.x; pos[i + 1] = mesh[i + 1] - c.center.y; pos[i + 2] = mesh[i + 2] - c.center.z
      }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      g.computeVertexNormals()
    }
    c.surface.geometry.dispose()
    c.surface.geometry = g
    c.surface.visible = !!(mesh && mesh.length) && meshOpacity > 0
    ;(c.surface.material as THREE.MeshLambertMaterial).opacity = meshOpacity
    c.render()
  }, [mesh, raw, meshOpacity])

  // 色と断面
  useEffect(() => {
    const c = ctx.current
    if (!c || !raw) return
    const col = c.points.geometry.getAttribute('color') as THREE.BufferAttribute | undefined
    if (!col) return
    const arr = col.array as Float32Array
    const n = raw.length / 4
    for (let i = 0; i < n; i++) {
      const v = raw[i * 4 + 3]
      let rgb: number[]
      if (mode === 'div') {
        const t = Math.max(-1, Math.min(1, v / (range[1] || 1)))
        const [a, b, w] = t < 0 ? [[0.84, 0.85, 0.86], [0.165, 0.47, 0.84], -t] : [[0.84, 0.85, 0.86], [0.89, 0.29, 0.28], t]
        rgb = [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w]
      } else if (mode === 'cat') rgb = CAT[Math.round(v) % CAT.length] ?? CAT[0]
      else rgb = turbo((v - range[0]) / (range[1] - range[0] || 1))
      arr[i * 3] = rgb[0]; arr[i * 3 + 1] = rgb[1]; arr[i * 3 + 2] = rgb[2]
    }
    col.needsUpdate = true
    const ud = c.points.userData as { zlo: number; zhi: number }
    c.plane.constant = ud.zlo + (ud.zhi - ud.zlo + 1e-6) * clipZ + 1e-3
    c.render()
  }, [raw, mode, range, clipZ])

  return <div ref={host} style={{ position: 'absolute', inset: 0 }} />
}
