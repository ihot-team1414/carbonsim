import { stations, terrainHeight, terrainPose } from './terrain'
import * as T from 'three'
import { type Piece, type Plan, type Pose, CONE_HEIGHT, DRIVE_SPEED, fk, tipFirst } from './motion'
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
const halfWidth = 0.16
const dissolve = 0.28
const capacity = 4000
const columns = 5
const capRows = 4
const vertices = (capacity + 2 * capRows) * columns
const kernel = Array.from({ length: 11 }, (_, i) => Math.exp(-0.5 * (i / 4) ** 2))
type Sample = { x: number; z: number; speed: number; manual: boolean }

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
      uniform float front, glow, fade, radius;
      varying float along;
      varying vec3 fill;
      varying vec2 offset;
      void main() {
        // Clip to a moving semicircle using the same metric as the fixed caps.
        float d = length(vec2(offset.x, max(abs(offset.y), (along - front) / radius)));
        float aa = clamp(fwidth(d), 0.001, 0.25);
        float light = glow * (1.0 - smoothstep(0.0, 0.82, front - along));
        vec3 ink = mix(fill, vec3(1.0), 0.22 * light);
        gl_FragColor = vec4(ink, 0.62 * fade * (1.0 - smoothstep(1.0 - aa, 1.0, d)));
        #include <colorspace_fragment>
      }
    `,
  })
}

export class DriveRibbon {
  private samples: Sample[] = []
  private tip?: Sample
  private remainder = 0
  private historyRows = 0
  private origin = 0
  private length = 0
  private dirty = false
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
    this.historyRows = this.origin = this.length = 0
    this.tip = undefined
    this.mesh.geometry.setDrawRange(0, 0)
    this.dirty = false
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
          this.historyRows = Math.max(0, this.historyRows - capacity / 4)
        }
        distance += spacing
      }
      this.remainder = Math.max(0, length + spacing - distance)
    } else this.samples.push({ x, z, speed, manual })
    this.tip = { x, z, speed, manual }
    this.dirty = true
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
    this.tip = history.tip
    this.remainder = history.remainder
    this.historyRows = Math.max(0, this.samples.length - 1 + Math.round(this.remainder / spacing))
    this.dirty = true
  }
  get includesHistory() {
    return this.historyRows > 0
  }
  get hasPath() {
    return this.samples.length > 1 || this.remainder >= 0.001
  }
  show(visible: boolean, tilts = [0, 0], elapsed = Infinity, fade = 1) {
    this.mesh.visible = visible
    if (!visible) return
    this.updateGeometry(tilts)
    // Reveal only the new distance. Simulation seconds make a seek identical
    // to playing through the same frame, including the highlight's decay.
    const span = this.length - this.origin
    const duration = Math.min(1.26, 0.45 + 0.064 * span)
    const u = T.MathUtils.clamp(elapsed / duration, 0, 1)
    const { front, glow, fade: opacity } = this.mesh.material.uniforms
    front.value = this.origin + span * (u * .48 + u*u*(2.04 - 1.52*u))
    glow.value =
      T.MathUtils.smoothstep(front.value - this.origin, 0, 0.35) *
      (1 - T.MathUtils.smoothstep(elapsed, duration, duration + 0.2))
    opacity.value = fade * (this.includesHistory ? 1 : T.MathUtils.smoothstep(elapsed, 0, 0.07))
  }
  private updateGeometry(tilts: number[]) {
    const tilted = tilts.some((v, i) => v !== this.tilts[i])
    this.tilts = tilts
    if (!this.dirty) {
      // A rocking deck moves under an otherwise static planned ribbon.
      if (tilted && this.onDeck.length) {
        for (const i of this.onDeck) {
          const x = this.positions.getX(i),
            z = this.positions.getZ(i)
          this.positions.setY(i, terrainHeight(x, z, tilts) + 0.013)
        }
        this.positions.needsUpdate = true
      }
      return
    }
    this.dirty = false
    this.onDeck.length = 0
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
    for (let i = 0; i <= last; i++) {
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
    let vertex = 0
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
      speedColor((i === last ? this.tip : points[i]).speed, this.color)
      for (let j = i === 0 ? -capRows : 0; j <= (i === last ? capRows : 0); j++) {
        const along = j / capRows
        const x = pos[2 * i] + (along * halfWidth * dx) / (len || 1)
        const z = pos[2 * i + 1] + (along * halfWidth * dz) / (len || 1)
        for (let k = 0; k < columns; k++) {
          const across = (2 * k) / (columns - 1) - 1
          const px = x + across * halfWidth * nx,
            pz = z + across * halfWidth * nz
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
    for (const attr of [this.positions, this.colors, this.uv, this.arcLength]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, vertex * attr.itemSize)
      attr.needsUpdate = true
    }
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
  private head = new V()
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

  show(points: Knot[], now: number, comparison: boolean) {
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
      const a = points[i - 1],
        b = points[i]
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
      const clipped = !comparison && b.t > now
      const end = clipped
        ? this.head.lerpVectors(a.point, b.point, (now - a.t) / (b.t - a.t))
        : b.point
      this.ring(rings++, end, comparison ? 1 : Math.max(0, (now - b.t) / lifetime), comparison)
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
    for (const attr of [this.positions, this.colors, this.indices]) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, attr === this.indices ? count : rings * sides * attr.itemSize)
      attr.needsUpdate = true
    }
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
  private live: Knot[] = []
  private current?: Plan
  private comparison = false
  private planTime = 0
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
    this.comparison = comparison
    this.planned = []
    const stop = plan.phases.find((p) => p.name === 'Place')?.start ?? plan.total
    const intake = plan.phases.find((p) => p.name === 'Intake')?.start ?? 0
    const feed = intake - (plan.c.source === 'low' && !tipFirst(plan.c) ? 0.61 : 0)
    const n = Math.ceil(plan.total / 0.016)
    // Include phase boundaries so neither the chute nor the final fall
    // loses its last few millimetres to a sample straddling a handoff.
    const times = Array.from({ length: n + 1 }, (_, i) => plan.total * (i / n))
    for (const t of [feed, plan.grab, plan.deploy, stop, plan.drop, plan.settled, plan.stowed])
      if (t > 0 && t < plan.total) times.push(t)
    for (const t of new Set(times.sort((a, b) => a - b))) {
      const s = plan.sample(t)
      const track =
        (plan.req.roundTrip && t >= plan.stowed) || (split && t < plan.grab)
          ? this.returning
          : this.ground
      track.point(s.q[3], s.q[4], s.speed, false)
      if (comparison) {
        if (t >= plan.deploy && t <= stop)
          this.planned.push({ t, point: new V(s.f.mx, s.f.my + 0.067, s.f.z), cargo: false })
      } else {
        // Never bridge the gap from the empty rollers to a waiting piece,
        // or from the settled piece back to the retracting arm.
        const cargo = s.held || (t >= feed && t <= plan.settled)
        const point = cargo ? objectCenter(s, plan.c.piece) : handCenter(s, plan.c.piece)
        this.planned.push({ t, point, cargo })
      }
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
    const s = ground && planned && this.current?.sample(t)
    const tilts = s ? terrainPose(s.q[3], s.q[4], s.yaw).tilts : this.liveTilts
    const route = returning ? this.returning : this.ground
    const other = returning ? this.ground : this.returning
    const second = t >= this.handoff
    const elapsed = second ? t - this.handoff : t
    const drawing = ground && planned && animate && !this.comparison
    this.active = drawing ? route : undefined
    this.activeTime = drawing ? elapsed : Infinity
    route.show(ground && planned, tilts, this.activeTime)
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
    else if (piece && planned && !this.comparison) this.piece.show(this.planned, t, false)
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
