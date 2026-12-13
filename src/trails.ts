import { courseAt } from './course'
import { stations, terrainHeight, terrainPose } from './terrain'
import * as T from 'three'
import { type Piece, type Plan, type Pose, CONE_HEIGHT, DRIVE_SPEED, fk } from './motion'
type Frame = {
  q: Pose
  cargo: number[]
  roll: number
  yaw: number
  held: boolean
  cargoYaw: number
}
const V = T.Vector3
const palette = [0x66e5ff, 0x72ffb9, 0xe8ff76, 0xffbc72, 0xff5558].map((v) => new T.Color(v))
export function speedColor(speed: number, result = new T.Color()) {
  const u = T.MathUtils.clamp(speed / DRIVE_SPEED, 0, 1) * (palette.length - 1)
  const i = Math.min(Math.floor(u), palette.length - 2)
  return result.lerpColors(palette[i], palette[i + 1], u - i)
}

const spacing = 0.032
const samplePeriod = 0.012
const halfWidth = 0.16
const dissolve = 0.28
const correctionTime = 0.32
const capacity = 4000
const columns = 5
const capRows = 4
const vertices = (capacity + 2 * capRows) * columns
const kernel = Array.from({ length: 11 }, (_, i) => Math.exp(-0.5 * (i / 4) ** 2))
type DrivePoint = { x: number; z: number; speed: number }
type Sample = DrivePoint & { manual: boolean }
type Bookmark = { rows: number; remainder: number; tip?: Sample }

function samePoint(p: DrivePoint, x: number, z: number, speed: number) {
  return p.x === x && p.z === z && p.speed === speed
}

function upload(attribute: T.BufferAttribute, start: number, end: number) {
  // A seek can update the same buffer twice before the next render.
  const pending = attribute.updateRanges[0]
  if (pending) {
    start = Math.min(start, pending.start / attribute.itemSize)
    end = Math.max(end, (pending.start + pending.count) / attribute.itemSize)
  }
  attribute.clearUpdateRanges()
  attribute.addUpdateRange(start * attribute.itemSize, (end - start) * attribute.itemSize)
  attribute.needsUpdate = true
}

// The cap rows extend out from each endpoint. Their second UV coordinate
// runs from zero to one radius, so the shader rounds only the exposed ends.
function ribbonMaterial() {
  return new T.ShaderMaterial({
    transparent: true,
    side: T.DoubleSide,
    depthWrite: false,
    forceSinglePass: true,
    toneMapped: false,
    vertexColors: true,
    uniforms: {
      front: { value: 0 },
      driven: { value: 0 },
      glow: { value: 0 },
      fade: { value: 1 },
      radius: { value: halfWidth },
    },
    vertexShader: `
      attribute float arcLength;
      varying float along;
      varying vec3 fill;
      varying vec2 offset;
      void main() {
        fill = color;
        along = arcLength;
        offset = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float front, driven, glow, fade, radius;
      varying float along;
      varying vec3 fill;
      varying vec2 offset;
      void main() {
        // Clip to a moving semicircle using the same metric as the fixed caps.
        float d = length(vec2(offset.x, max(abs(offset.y), (along - front) / radius)));
        float aa = clamp(fwidth(d), 0.001, 0.25);
        float light = glow * (1.0 - smoothstep(0.0, 0.82, front - along));
        vec3 ink = mix(fill, vec3(1.0), 0.22 * light);
        // A retraced lane can pass under the wheels more than once. Keep
        // the full history, but give the latest pass the strongest ink.
        float alpha = mix(0.62, 0.27, smoothstep(0.45, 3.6, driven - along));
        gl_FragColor = vec4(ink, alpha * fade * (1.0 - smoothstep(1.0 - aa, 1.0, d)));
        #include <colorspace_fragment>
      }
    `,
  })
}

export class DriveRibbon {
  private samples: Sample[] = []
  private tip?: Sample
  private remainder = 0
  private trimmed = 0
  private historyRows = 0
  private origin = 0
  private length = 0
  private dirtyFrom?: number
  private readonly arcLength = new T.BufferAttribute(new Float32Array(vertices), 1).setUsage(
    T.DynamicDrawUsage,
  )
  private readonly positions = new T.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  private readonly colors = new T.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  private readonly center = new Float64Array(capacity * 2)
  private readonly color = new T.Color()
  readonly mesh: T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  private readonly uv = new T.BufferAttribute(new Float32Array(vertices * 2), 2).setUsage(
    T.DynamicDrawUsage,
  )
  private readonly onDeck: number[] = []
  private tilts = [0, 0]
  constructor(parent: T.Scene) {
    const geometry = new T.BufferGeometry()
    const indices = []
    for (let i = columns; i < vertices; i++) {
      if (i % columns === 0) continue
      indices.push(i - columns - 1, i - columns, i - 1, i - 1, i - columns, i)
    }
    geometry.setIndex(indices)
    geometry.setAttribute('arcLength', this.arcLength)
    geometry.setAttribute('uv', this.uv)
    geometry.setAttribute('position', this.positions)
    geometry.setAttribute('color', this.colors)
    this.mesh = new T.Mesh(geometry, ribbonMaterial())
    this.mesh.renderOrder = -3
    this.mesh.frustumCulled = false
    parent.add(this.mesh)
    this.reset()
  }
  reset() {
    this.samples.length = this.onDeck.length = this.remainder = 0
    this.trimmed = 0
    this.historyRows = this.origin = this.length = 0
    this.tip = undefined
    this.mesh.geometry.setDrawRange(0, 0)
    this.dirtyFrom = undefined
  }
  // Sample by distance, not time. Idling adds no geometry, and changing the
  // frame rate or playback speed doesn't move samples along the path.
  point(x: number, z: number, speed: number, manual = true) {
    const prev = this.tip
    if (prev) {
      const dx = x - prev.x,
        dz = z - prev.z,
        length = Math.hypot(dx, dz)
      if (length < 1e-8 && speed === prev.speed) return
      let distance = spacing - this.remainder
      while (length > 0 && distance <= length + 1e-10) {
        const u = Math.min(1, distance / length)
        this.samples.push({
          x: prev.x + u * dx,
          z: prev.z + u * dz,
          speed: prev.speed + u * (speed - prev.speed),
          manual,
        })
        if (this.samples.length === capacity) {
          this.samples.splice(0, capacity / 4)
          this.trimmed += capacity / 4
          this.dirtyFrom = 0
          this.historyRows = Math.max(0, this.historyRows - capacity / 4)
        }
        distance += spacing
      }
      this.remainder = Math.max(0, length + spacing - distance)
    } else this.samples.push({ x, z, speed, manual })
    this.tip = { x, z, speed, manual }
    this.dirtyFrom ??= 0
  }
  // Keep the fractional step at the splice, even when a long Live history
  // has rolled out of the buffer since this point was recorded.
  bookmark(mark: Bookmark = { rows: 0, remainder: 0 }) {
    mark.rows = this.trimmed + this.samples.length
    mark.remainder = this.remainder
    mark.tip = this.tip
    return mark
  }
  rewind(mark: Bookmark) {
    this.samples.length = Math.max(0, mark.rows - this.trimmed)
    this.remainder = mark.remainder
    this.tip = mark.tip
    // A changed neighbor can affect a tangent and the manual smoothing
    // kernel. Earlier rows can stay in the GPU buffer.
    const first = Math.max(0, this.samples.length - kernel.length - 1)
    this.dirtyFrom = Math.min(this.dirtyFrom ?? first, first)
  }
  // Samples are immutable, so a preview can extend the driver's history
  // without modifying it during a seek or a canceled move.
  continueFrom(history: DriveRibbon, start?: Pose) {
    // A redirect can start far from the last manual frame.
    const tip = history.tip
    if (start && tip && Math.hypot(tip.x - start[3], tip.z - start[4]) > 0.1) {
      this.reset()
      return
    }
    this.samples = history.samples.slice()
    this.trimmed = 0
    this.tip = history.tip
    this.remainder = history.remainder
    this.historyRows = Math.max(0, this.samples.length - 1 + Math.round(this.remainder / spacing))
    this.dirtyFrom = 0
  }
  get includesHistory() {
    return this.historyRows > 0
  }
  get hasPath() {
    return this.samples.length > 1 || this.remainder >= 0.001
  }
  show(visible: boolean, tilts = [0, 0], elapsed = Infinity, fade = 1, progress?: Bookmark) {
    this.mesh.visible = visible
    if (!visible) return
    this.updateGeometry(tilts)
    // Reveal only the new distance. Simulation seconds make a seek identical
    // to playing through the same frame, including the highlight's decay.
    const span = this.length - this.origin
    const duration = Math.min(1.26, 0.45 + 0.064 * span)
    const u = T.MathUtils.clamp(elapsed / duration, 0, 1)
    const { front, driven, glow, fade: opacity } = this.mesh.material.uniforms
    // Use the distance along this visit, even when two visits coincide.
    const row = progress && progress.rows - this.trimmed - 1
    driven.value =
      progress && row !== undefined && row >= 0
        ? Math.min(this.length, this.arcLength.getX((capRows + row) * columns) + progress.remainder)
        : 0
    front.value = Math.max(driven.value, this.origin + span * (u * 0.48 + u * u * (2.04 - 1.52 * u)))
    glow.value =
      T.MathUtils.smoothstep(front.value - this.origin, 0, 0.35) *
      (1 - T.MathUtils.smoothstep(elapsed, duration, duration + 0.2))
    opacity.value = fade * (this.includesHistory ? 1 : T.MathUtils.smoothstep(elapsed, 0, 0.07))
  }
  private updateGeometry(tilts: number[]) {
    const tilted = tilts.some((v, i) => v !== this.tilts[i])
    this.tilts = tilts
    const first = this.dirtyFrom
    const start = first ? (first + capRows) * columns : 0
    if (first === 0) this.onDeck.length = 0
    else if (first !== undefined)
      while (this.onDeck.length && this.onDeck.at(-1)! >= start) this.onDeck.pop()
    // A rocking deck can move under the unchanged part of the strip.
    let positionStart = start
    if (tilted && this.onDeck.length) {
      positionStart = this.onDeck[0]
      for (const i of this.onDeck) {
        const x = this.positions.getX(i),
          z = this.positions.getZ(i)
        this.positions.setY(i, terrainHeight(x, z, tilts) + 0.013)
      }
      if (first === undefined) upload(this.positions, positionStart, this.onDeck.at(-1)! + 1)
    }
    if (first === undefined) return
    this.dirtyFrom = undefined
    this.length = this.origin = 0
    const points = this.samples
    const n = points.length
    if (!this.tip || !this.hasPath) {
      this.mesh.geometry.setDrawRange(0, 0)
      return
    }
    // Replace the fractional last span with one full-length span to avoid
    // tiny triangles as the current position crosses a sample boundary.
    const last = n > 1 && this.remainder < spacing / 2 ? n - 1 : n
    this.mesh.geometry.setDrawRange(0, (last + 2 * capRows) * (columns - 1) * 6)
    const pos = this.center
    // A symmetric Gaussian filter rounds hand-driven corners. Only smooth
    // the displayed coordinates, leaving speeds and both endpoints fixed.
    // Fade the filter out across the handoff to an already smooth planned
    // curve so that its centerline stays on the analytical trajectory.
    for (let i = first; i <= last; i++) {
      const p = i === last ? this.tip : points[i]
      let x = p.x,
        z = p.z,
        sum = 1,
        strength = p.manual ? 1 : 0
      const radius = Math.min(kernel.length - 1, i, last - i)
      for (let j = 1; j <= radius; j++) {
        const a = points[i - j],
          b = i + j === last ? this.tip : points[i + j],
          w = kernel[j]
        x += w * (a.x + b.x)
        z += w * (a.z + b.z)
        sum += 2 * w
        if (a.manual || b.manual) strength = Math.max(strength, w)
      }
      pos[i * 2] = p.x + strength * (x / sum - p.x)
      pos[i * 2 + 1] = p.z + strength * (z / sum - p.z)
    }
    let vertex = start
    let nx = 0,
      nz = 1
    for (let i = 0; i <= last; i++) {
      if (i > 0) {
        this.length += Math.hypot(pos[2 * i] - pos[2 * i - 2], pos[2 * i + 1] - pos[2 * i - 1])
        if (i <= this.historyRows) this.origin = this.length
      }
      const a = 2 * Math.max(0, i - 1),
        b = 2 * Math.min(last, i + 1)
      const dx = pos[b] - pos[a],
        dz = pos[b + 1] - pos[a + 1],
        len = Math.hypot(dx, dz)
      if (len > 1e-7) {
        // At a reversal keep the same side of the strip on the same edge.
        const sign = dx * nz - dz * nx < 0 ? -1 : 1
        nx = (-sign * dz) / len
        nz = (sign * dx) / len
      }
      if (i < first) continue
      speedColor((i === last ? this.tip : points[i]).speed, this.color)
      for (let j = i === 0 ? -capRows : 0; j <= (i === last ? capRows : 0); j++) {
        const along = j / capRows
        const x = pos[2 * i] + (along * halfWidth * dx) / (len || 1)
        const z = pos[2 * i + 1] + (along * halfWidth * dz) / (len || 1)
        for (let k = 0; k < columns; k++) {
          const across = (2 * k) / (columns - 1) - 1
          // Use the same float positions as later deck-only updates.
          const px = Math.fround(x + across * halfWidth * nx),
            pz = Math.fround(z + across * halfWidth * nz)
          this.positions.setXYZ(vertex, px, terrainHeight(px, pz, tilts) + 0.013, pz)
          if (stations.some((s) => Math.abs(s.x - px) < 1.1 && Math.abs(s.z - pz) < s.halfWidth))
            this.onDeck.push(vertex)
          this.uv.setXY(vertex, across, along)
          this.arcLength.setX(vertex, this.length + along * halfWidth)
          this.colors.setXYZ(vertex, this.color.r, this.color.g, this.color.b)
          vertex++
        }
      }
    }
    upload(this.positions, positionStart, vertex)
    for (const attr of [this.colors, this.uv, this.arcLength]) upload(attr, start, vertex)
  }
}

export function objectCenter(f: Frame, p: Piece) {
  const [x, y, z] = f.cargo
  if (f.held) {
    const g = terrainPose(f.q[3], f.q[4], f.yaw)
    if (g.height > 0) {
      const along = (x - f.q[3]) * Math.cos(f.yaw) + (z - f.q[4]) * Math.sin(f.yaw)
      const offset = p === 'cone' ? CONE_HEIGHT * 0.5 : 0
      const v = new V(
        along - offset * Math.sin(f.roll),
        y + (p === 'cube' ? 0.121 : offset * Math.cos(f.roll)),
        0,
      )
      return v
        .applyEuler(new T.Euler(g.roll, -f.yaw, g.pitch, 'YZX'))
        .add(new V(f.q[3], g.height, f.q[4]))
    }
  }
  if (p === 'cube') return new V(x, y + 0.121, z)
  const d = CONE_HEIGHT * 0.5
  const a = f.cargoYaw
  return new V(
    x - d * Math.sin(f.roll) * Math.cos(a),
    y + d * Math.cos(f.roll),
    z - d * Math.sin(f.roll) * Math.sin(a),
  )
}

function handCenter(f: Frame, p: Piece) {
  const { mx, my } = fk(f.q, p)
  const g = terrainPose(f.q[3], f.q[4], f.yaw)
  return new V(mx - f.q[3], my, 0)
    .applyEuler(new T.Euler(g.roll, -f.yaw, g.pitch, 'YZX'))
    .add(new V(f.q[3], g.height, f.q[4]))
}

const lifetime = 1.55
type Knot = { t: number; point: T.Vector3; cargo: boolean }
type Waypoint = DrivePoint & {
  track: DriveRibbon
  mark: Bookmark
  knot: Knot
  change?: { from: number; before: DrivePoint; after: DrivePoint }
}

function pieceKnot(plan: Plan, t: number, s: Frame): Knot {
  // Never bridge the gap from the empty rollers to a waiting piece,
  // or from the settled piece back to the retracting arm.
  const cargo = s.held || (t >= plan.feedStart && t <= plan.settled)
  const point = cargo ? objectCenter(s, plan.c.piece) : handCenter(s, plan.c.piece)
  return { t, point, cargo }
}

const sides = 8
const circle = Array.from({ length: sides }, (_, i) => [
  Math.cos((i * 2 * Math.PI) / sides),
  Math.sin((i * 2 * Math.PI) / sides),
])
const maxRings = 512

// Build only the visible time slice. Adjacent spans share a ring, so even
// tight wrist turns have no overlapping translucent cylinders or open seams.
class Trail {
  readonly mesh: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  private positions = new T.BufferAttribute(new Float32Array(maxRings * sides * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  private colors = new T.BufferAttribute(new Float32Array(maxRings * sides * 4), 4).setUsage(
    T.DynamicDrawUsage,
  )
  private indices = new T.BufferAttribute(new Uint16Array(maxRings * sides * 6), 1).setUsage(
    T.DynamicDrawUsage,
  )
  private tangent = new V()
  private normal = new V()
  private binormal = new V()
  private color = new T.Color()

  constructor(parent: T.Scene) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', this.positions)
    geometry.setAttribute('color', this.colors)
    geometry.setIndex(this.indices)
    geometry.setDrawRange(0, 0)
    this.mesh = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    )
    this.mesh.frustumCulled = false
    parent.add(this.mesh)
  }

  show(points: Knot[], now: number, comparison: boolean, cursor?: Knot) {
    const { normal, binormal, tangent, color } = this
    let rings = 0,
      count = 0
    let lo = 0,
      hi = points.length
    // Seek directly into the cached plan, including when scrubbing backwards.
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (points[mid].t < now - lifetime && !comparison) lo = mid + 1
      else hi = mid
    }
    let connected = false
    for (
      let i = Math.max(1, lo);
      i < points.length && rings + (connected ? 1 : 2) <= maxRings;
      i++
    ) {
      // The last span's tangent and color must also stop at the actual
      // cursor. Its next cached knot may already contain a collision.
      const a = points[i - 1],
        b = cursor && points[i].t > now ? cursor : points[i]
      if (!comparison && a.t >= now) break
      if (a.cargo !== b.cargo || b.t <= a.t || a.point.distanceToSquared(b.point) < 1e-12) {
        connected = false
        continue
      }
      const length = tangent.subVectors(b.point, a.point).length()
      tangent.divideScalar(length)
      if (comparison) color.setHex(0x77bcff)
      else speedColor(length / (b.t - a.t), color)
      // Parallel transport the cross section instead of flipping at vertical.
      if (!connected || Math.abs(normal.dot(tangent)) > 0.9999) {
        if (Math.abs(tangent.y) < 0.9) normal.set(0, 1, 0)
        else normal.set(1, 0, 0)
      }
      binormal.crossVectors(tangent, normal).normalize()
      normal.crossVectors(binormal, tangent)
      if (!connected)
        this.ring(rings++, a.point, comparison ? 1 : (now - a.t) / lifetime, comparison)
      this.ring(rings++, b.point, comparison ? 1 : (now - b.t) / lifetime, comparison)
      const base = (rings - 2) * sides
      for (let j = 0; j < sides; j++) {
        const u = base + j,
          v = base + ((j + 1) % sides)
        this.indices.setX(count++, u)
        this.indices.setX(count++, v)
        this.indices.setX(count++, u + sides)
        this.indices.setX(count++, v)
        this.indices.setX(count++, v + sides)
        this.indices.setX(count++, u + sides)
      }
      connected = true
    }
    this.mesh.geometry.setDrawRange(0, count)
    if (!count) return
    upload(this.positions, 0, rings * sides)
    upload(this.colors, 0, rings * sides)
    upload(this.indices, 0, count)
  }

  private ring(i: number, p: T.Vector3, age: number, comparison: boolean) {
    const fade = comparison ? 1 : 1 - T.MathUtils.smoothstep(age, 0, 1)
    const radius = comparison ? 0.0065 : 0.012 * (0.35 + 0.65 * fade)
    const { normal: n, binormal: b, color: c } = this
    for (let j = 0; j < sides; j++) {
      const [x, y] = circle[j]
      this.positions.setXYZ(
        i * sides + j,
        p.x + radius * (x * n.x + y * b.x),
        p.y + radius * (x * n.y + y * b.y),
        p.z + radius * (x * n.z + y * b.z),
      )
      this.colors.setXYZW(i * sides + j, c.r, c.g, c.b, 0.93 * fade)
    }
  }
}

export class Trails {
  private returning: DriveRibbon
  private ground: DriveRibbon
  private previous: DriveRibbon
  private active?: DriveRibbon
  private activeTime = 0
  private previousTime = 0
  private handoff = Infinity
  private piece: Trail
  private driven: DriveRibbon
  private planned: Knot[] = []
  private path: Waypoint[] = []
  private revision?: { at: number; until: number; first: number; last: number }
  private live: Knot[] = []
  private current?: Plan
  private comparison = false
  private planTime = 0
  private projected?: { t: number; index: number; progress: Bookmark }
  private liveTime = 0
  private liveTilts = [0, 0]
  private liveVisible = false
  private finished = false
  constructor(parent: T.Scene) {
    this.returning = new DriveRibbon(parent)
    this.ground = new DriveRibbon(parent)
    this.piece = new Trail(parent)
    this.driven = new DriveRibbon(parent)
    this.previous = new DriveRibbon(parent)
  }
  reset() {
    this.driven.reset()
    this.resetPiece()
  }
  resetPiece() {
    this.live = []
    this.finished = false
    this.liveVisible = false
    this.piece.mesh.geometry.setDrawRange(0, 0)
  }
  record(f: Frame & { speed: number }, p: Piece, now: number) {
    this.driven.point(f.q[3], f.q[4], f.speed)
    this.liveTilts = terrainPose(f.q[3], f.q[4], f.yaw).tilts
    if (this.finished) {
      for (const knot of this.live) knot.t += now - this.liveTime
      this.finished = false
    }
    this.liveTime = now
    if (this.live.length && now - this.live.at(-1)!.t > lifetime) this.live = []
    while (this.live.length > 1 && this.live[1].t < now - lifetime) this.live.shift()
    const point = f.held ? objectCenter(f, p) : handCenter(f, p)
    const last = this.live.at(-1)
    if (
      last &&
      last.cargo === f.held &&
      last.point.equals(point) &&
      this.live.at(-2)?.point.equals(point)
    )
      last.t = now
    else this.live.push({ point, t: now, cargo: f.held })
    if (this.live.length > maxRings) this.live.shift()
  }
  finish(plan: Plan) {
    if (this.current !== plan || this.comparison) this.plan(plan, false)
    this.restoreMeasured()
    this.ease(Infinity)
    this.driven.continueFrom(this.ground)
    this.live = this.planned.filter((k) => k.t >= plan.total - lifetime).map((k) => ({ ...k }))
    this.liveTime = plan.total
    this.finished = true
  }
  plan(plan: Plan, comparison: boolean) {
    const split = plan.req.x !== undefined && plan.req.mode === 'cycle'
    this.handoff = split ? plan.grab : plan.req.roundTrip ? plan.stowed : Infinity
    // Reuse the outgoing buffers and freeze a redirect at its last visible
    // distance. Seeking within the new plan can replay the dissolve.
    if (this.active) {
      if (this.projected) this.active.rewind(this.projected.progress)
      if (this.active === this.ground) this.ground = this.previous
      else this.returning = this.previous
      this.previous = this.active
      this.previousTime = this.activeTime
      this.active = undefined
    } else this.previous.reset()
    this.ground.reset()
    this.returning.reset()
    const start = plan.sample(0)
    if (plan.req.x !== undefined)
      (split ? this.returning : this.ground).continueFrom(this.driven, start.q)
    const redirect = plan.req.brake?.phase.name === 'Redirect'
    const previous = redirect ? this.planned : this.live
    const cutoff = redirect ? this.planTime : this.liveTime
    this.current = plan
    this.planTime = 0
    this.projected = undefined
    this.comparison = comparison
    this.planned = []
    this.path = []
    this.revision = undefined
    const stop = plan.phases.find((p) => p.name === 'Place')?.start ?? plan.total
    const feed = plan.feedStart
    // A later stop or redirect must never move an earlier sample. Sample
    // from time zero and append the exact endpoint, including short legs.
    const times = [plan.total]
    for (let i = 0; i * samplePeriod < plan.total; i++) times.push(i * samplePeriod)
    // Include phase boundaries so neither the chute nor the final fall
    // loses its last few millimetres to a sample straddling a handoff.
    for (const t of [feed, plan.grab, plan.deploy, stop, plan.drop, plan.settled, plan.stowed])
      if (t > 0 && t < plan.total) times.push(t)
    for (const t of new Set(times.sort((a, b) => a - b))) {
      const s = plan.sample(t)
      const track =
        (plan.req.roundTrip && t >= plan.stowed) || (split && t < plan.grab)
          ? this.returning
          : this.ground
      if (comparison) {
        if (t >= plan.deploy && t <= stop)
          this.planned.push({ t, point: new V(s.f.mx, s.f.my + 0.067, s.f.z), cargo: false })
      } else {
        const knot = pieceKnot(plan, t, s)
        this.planned.push(knot)
        this.path.push({
          track,
          mark: track.bookmark(),
          knot,
          x: s.q[3],
          z: s.q[4],
          speed: s.speed,
        })
      }
      track.point(s.q[3], s.q[4], s.speed, false)
    }
    if (comparison) this.piece.show(this.planned, 0, true)
    else if (plan.req.x !== undefined && previous.length) {
      // Rebase only the visible past. A redirected plan must never show the
      // cancelled future or draw a connector from an unrelated live pose.
      const prefix = previous
        .filter((k) => k.t >= cutoff - lifetime && k.t <= cutoff)
        .map((k) => ({ ...k, t: k.t - cutoff }))
      const last = prefix.at(-1)
      if (last && last.point.distanceTo(this.planned[0].point) < 0.1)
        this.planned = prefix.concat(this.planned)
    }
  }
  revise(plan: Plan, from: number) {
    if (this.current === plan) return
    if (!this.current || this.comparison) return this.plan(plan, this.comparison)
    // Another correction can arrive mid-blend. Start it at the curve on
    // screen at this instant, even if a frame was skipped.
    this.ease(from)
    this.current = plan
    this.planTime = from
    this.revision = undefined
    // A correction need not land on a cached knot. Anchor the moving end
    // here so the first corrected segment never cuts through the old tail.
    const seam = this.planned.findIndex((k) => k.t >= from)
    if (seam >= 0 && this.planned[seam].t > from)
      this.planned.splice(seam, 0, pieceKnot(plan, from, plan.sample(from)))
    for (let i = 0; i < this.path.length; i++) {
      const p = this.path[i]
      const t = p.knot.t
      if (t < from) continue
      const s = plan.sample(t)
      // The tail follows the real pose immediately on the same time grid.
      Object.assign(p.knot, pieceKnot(plan, t, s))
      const x = s.q[3],
        z = s.q[4],
        speed = s.speed
      if (samePoint(p, x, z, speed)) {
        p.change = undefined
        continue
      }
      // A replan can leave part of a previous correction unchanged. Let
      // those points finish on their original clock.
      if (!p.change || !samePoint(p.change.after, x, z, speed))
        p.change = { from, before: { x: p.x, z: p.z, speed: p.speed }, after: { x, z, speed } }
      this.revision ??= { at: from, until: from, first: i, last: i }
      this.revision.until = Math.max(this.revision.until, p.change.from + correctionTime)
      this.revision.last = i
    }
  }
  // The measured knots and their bookmarks never contain a forecast. Restore
  // only the newly driven interval, or the rest of a leg before it fades.
  private restoreMeasured(end = this.path.length) {
    if (!this.projected) return
    const { index } = this.projected
    this.projected = undefined
    const { track, mark } = this.path[index]
    if (this.path[end]?.track !== track) end = this.path.length
    if (end <= index) return
    track.rewind(mark)
    for (let i = index; i < end && this.path[i].track === track; i++) {
      const p = this.path[i]
      track.point(p.x, p.z, p.speed, false)
    }
  }
  private project(t: number, s: ReturnType<Plan['sample']>) {
    if (this.projected?.t === t) return
    const index = Math.max(0, this.path.findLastIndex((p) => p.knot.t <= t))
    this.restoreMeasured(index)
    const p = this.path[index]
    const track = p.track
    track.rewind(p.mark)
    track.point(p.x, p.z, p.speed, false)
    track.point(s.q[3], s.q[4], s.speed, false)
    this.projected = { t, index, progress: track.bookmark() }
    // Use the current command's own clock. Blending across commands draws
    // lanes the driver abandoned and makes a seek depend on frame cadence.
    const plan = this.current!
    if (t >= plan.total) return
    const course = courseAt(plan, t)
    if (!course) return
    const n = Math.ceil(course.duration / samplePeriod)
    for (let i = 1; i <= n; i++) {
      const { x, z, speed } = course.at(course.duration * (i / n))
      track.point(x, z, speed, false)
    }
  }
  private ease(time: number) {
    const r = this.revision
    if (!r) return
    const at = Math.min(time, r.until)
    if (r.at === at) return
    r.at = at
    // Interpolate at equal simulation times, then space the strip by distance.
    // A changed length or landing point needs neither a second mesh nor a fade.
    let track: DriveRibbon | undefined
    for (let i = r.first; i < this.path.length; i++) {
      const p = this.path[i]
      if (track !== p.track) {
        if (i > r.last) break
        track = p.track
        track.rewind(p.mark)
      }
      track.bookmark(p.mark)
      if (p.change) {
        const { from, before, after } = p.change
        // Finish each correction by the time the wheels reach it.
        const u = T.MathUtils.smoothstep(at, from, Math.min(from + correctionTime, p.knot.t))
        p.x = T.MathUtils.lerp(before.x, after.x, u)
        p.z = T.MathUtils.lerp(before.z, after.z, u)
        p.speed = T.MathUtils.lerp(before.speed, after.speed, u)
      }
      track.point(p.x, p.z, p.speed, false)
    }
  }
  show(
    ground: boolean,
    piece: boolean,
    planned: boolean,
    history: boolean,
    returning: boolean,
    t: number,
    animate = false,
  ) {
    if (planned) this.planTime = t
    const s = planned && (ground || piece) && this.current?.sample(t)
    if (ground && s && !this.comparison && this.current?.observedAt) this.project(t, s)
    else if (ground && planned) this.ease(animate ? t : Infinity)
    const tilts = s ? terrainPose(s.q[3], s.q[4], s.yaw).tilts : this.liveTilts
    const route = returning ? this.returning : this.ground
    const other = returning ? this.ground : this.returning
    const second = t >= this.handoff
    const elapsed = second ? t - this.handoff : t
    const drawing = ground && planned && animate && !this.comparison
    this.active = drawing ? route : undefined
    this.activeTime = drawing ? elapsed : Infinity
    route.show(ground && planned, tilts, this.activeTime, 1, this.projected?.progress)
    const fading = drawing && elapsed < dissolve
    const fade = 1 - T.MathUtils.smoothstep(elapsed, 0, dissolve)
    other.show(fading && second && other.hasPath, tilts, this.handoff, fade)
    this.previous.show(fading && !second && this.previous.hasPath, tilts, this.previousTime, fade)
    // After a redirect or pickup the live path may be disconnected from
    // the new start. Keep it separately, without bridging the gap.
    const detached = drawing && !route.includesHistory && this.driven.hasPath
    const outgoing = second ? other : this.previous
    this.driven.show(
      ground && history && (!planned || detached),
      tilts,
      Infinity,
      fading && outgoing.includesHistory ? 1 - fade : 1,
    )
    this.liveVisible = piece && history && !planned
    this.piece.mesh.visible = piece && (planned || history)
    if (this.liveVisible) this.piece.show(this.live, this.liveTime, false)
    else if (piece && s && !this.comparison)
      this.piece.show(this.planned, t, false, pieceKnot(this.current!, t, s))
  }
  tickLive(now: number) {
    if (
      !this.liveVisible ||
      !this.piece.mesh.geometry.drawRange.count ||
      now - this.liveTime < 0.004
    )
      return false
    this.piece.show(this.live, now, false)
    this.liveTime = now
    return true
  }
}
