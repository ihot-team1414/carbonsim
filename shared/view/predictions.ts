import * as T from 'three'
import { framePeriod, horizon, latency, type Track, type Center as XZ } from '../sim'

export type ForecastField = {
  halfWidth: number
  halfLength: number
  bounds: readonly [number, number, number, number]
  decisionPeriod?: number
}
const { abs, atan2, cos, exp, hypot, max, sin, PI } = Math
const selected = new T.Color(0xffce31),
  white = new T.Color(0xf5ffff)
const team = { blue: new T.Color(0x62caff), red: new T.Color(0xff7875) }

// Swerve can spin without steering. Fit the turn of the velocity vector
// from measured lateral acceleration and integrate chassis yaw independently.
export function sweep(track: Track, now: number, cad: ForecastField) {
  const { vx, vz, omega } = track
  const [left, right, top, bottom] = cad.bounds
  const speed = hypot(vx, vz)
  const turn = T.MathUtils.clamp(
    (vx * (track.az ?? 0) - vz * (track.ax ?? 0)) / max(1, speed * speed),
    -2.4,
    2.4,
  )
  const gain = T.MathUtils.clamp(
    1 - (now - track.seen - latency - framePeriod - (cad.decisionPeriod ?? 0)) / 0.18,
    0,
    1,
  )
  if (!gain) return []
  const steps = 24
  let x = track.x,
    z = track.z
  const points = []
  const decay = (t: number) => (1 - exp(-2 * t)) / 2
  const moving = !track.stationary && speed > 0.32
  for (let i = 0; i <= steps; i++) {
    const u = i / steps,
      t = u * horizon,
      mid = t - horizon / (2 * steps)
    const heading = atan2(vz, vx) + turn * decay(t)
    const yaw = track.yaw + omega * decay(t)
    if (i && moving) {
      const d = (speed * exp(-1.6 * max(0, mid - 0.65)) * horizon) / steps
      const angle = atan2(vz, vx) + turn * decay(mid)
      x += cos(angle) * d
      z += sin(angle) * d
      if (
        x < left + cad.halfWidth ||
        z < top + cad.halfWidth ||
        x > right - cad.halfWidth ||
        z > bottom - cad.halfWidth
      )
        break
    }
    const width = cad.halfWidth * abs(cos(yaw - heading)) + cad.halfLength * abs(sin(yaw - heading))
    points.push({ x, z, yaw, heading, width, alpha: gain * (1 - u) ** 1.35 })
    if (!moving && abs(omega) < 0.45) break
  }
  return points
}

// One dynamic draw for traffic and decision rings. Only the used prefix is uploaded.
export class FieldInk {
  private mesh: T.Mesh
  private tilts: number[] = []
  private geometry = new T.BufferGeometry()
  private position = new T.BufferAttribute(new Float32Array(3 * 16384), 3).setUsage(
    T.DynamicDrawUsage,
  )
  private color = new T.BufferAttribute(new Float32Array(4 * 16384), 4).setUsage(T.DynamicDrawUsage)
  private count = 0
  constructor(
    scene: T.Scene,
    private field: ForecastField,
    private height: (x: number, z: number, tilts: number[]) => number = () => 0,
  ) {
    this.geometry.setAttribute('position', this.position)
    this.geometry.setAttribute('color', this.color)
    const mesh = (this.mesh = new T.Mesh(
      this.geometry,
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        side: T.DoubleSide,
        forceSinglePass: true,
        depthWrite: false,
        toneMapped: false,
      }),
    ))
    mesh.frustumCulled = false
    mesh.renderOrder = -2
    mesh.name = 'Traffic forecasts and decision rings'
    scene.add(mesh)
    mesh.visible = false
  }

  private vertex(p: XZ, c: T.Color, a: number) {
    this.position.setXYZ(this.count, p.x, this.height(p.x, p.z, this.tilts) + 0.027, p.z)
    this.color.setXYZW(this.count++, c.r, c.g, c.b, a)
  }
  private strip(a: XZ, b: XZ, c: XZ, d: XZ, color: T.Color, start: number, end = start) {
    if (this.count + 6 > this.position.count) return
    this.vertex(a, color, start)
    this.vertex(b, color, start)
    this.vertex(c, color, end)
    this.vertex(b, color, start)
    this.vertex(d, color, end)
    this.vertex(c, color, end)
  }
  private traffic(track: Track, time: number, color: T.Color) {
    if (track.stationary || hypot(track.vx, track.vz) <= 0.32) return
    const points = sweep(track, time, this.field)
    // Share each cross-section between adjacent faces. The fade runs
    // along the path and stays uniform across the entire bumper width.
    const edge = (p: (typeof points)[number], k: number) =>
      offset(p, p.heading + PI / 2, k * p.width)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      this.strip(
        edge(a, 1),
        edge(a, -1),
        edge(b, 1),
        edge(b, -1),
        color,
        a.alpha * 0.48,
        b.alpha * 0.48,
      )
    }
  }
  show({
    estimate,
    roster,
    marks = [],
    tilts = [],
  }: {
    estimate?: { tracks: readonly Track[]; time: number }
    roster: readonly { alliance: keyof typeof team }[]
    marks?: readonly (XZ & { kind: string; chosen: boolean })[]
    tilts?: number[]
  }) {
    this.count = 0
    this.tilts = tilts
    if (estimate)
      for (const track of estimate.tracks)
        this.traffic(track, estimate.time, team[roster[track.index].alliance])
    for (const p of marks) {
      if (p.kind === 'action') continue
      const radius = p.chosen ? 0.42 : 0.32
      const inner = radius - (p.chosen ? 0.065 : 0.039)
      for (let i = 0; i < 48; i++) {
        if (!p.chosen && i % 6 >= 4) continue
        const angle = (i * PI) / 24,
          end = ((i + 1) * PI) / 24
        this.strip(
          offset(p, angle, inner),
          offset(p, angle, radius),
          offset(p, end, inner),
          offset(p, end, radius),
          p.chosen ? selected : white,
          1,
        )
      }
    }
    this.mesh.visible = this.count > 0
    this.geometry.setDrawRange(0, this.count)
    for (const a of [this.position, this.color]) {
      a.clearUpdateRanges()
      if (this.count) {
        a.addUpdateRange(0, this.count * a.itemSize)
        a.needsUpdate = true
      }
    }
  }
}
function offset(p: XZ, angle: number, r: number) {
  return { x: p.x + r * cos(angle), z: p.z + r * sin(angle) }
}
