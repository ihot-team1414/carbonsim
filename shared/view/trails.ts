import * as T from 'three'
import type { RoutePoint } from '../sim'
export type { RoutePoint } from '../sim'

const V = T.Vector3
const palette = [0x66e5ff, 0x72ffb9, 0xe8ff76, 0xffbc72, 0xff5558].map((v) => new T.Color(v))
export function speedColor(speed: number, result = new T.Color(), limit: number) {
  const u = T.MathUtils.clamp(speed / limit, 0, 1) * (palette.length - 1)
  const i = Math.min(Math.floor(u), palette.length - 2)
  return result.lerpColors(palette[i], palette[i + 1], u - i)
}

export const spacing = 0.032
const halfWidth = 0.16
const capacity = 4000
const columns = 5
const capRows = 4
const vertices = (capacity + 2 * capRows) * columns
const kernel = Array.from({ length: 11 }, (_, i) => Math.exp(-0.5 * (i / 4) ** 2))
export type DrivePoint = { x: number; z: number; speed: number }
type Sample = DrivePoint & { manual: boolean; span?: number }
export type Bookmark = { rows: number; remainder: number; tip?: Sample }
export type Projection = { t: number; index: number; progress: Bookmark; short: boolean }

export function samePoint(p: DrivePoint, x: number, z: number, speed: number) {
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
      forecast: { value: 0 },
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
      uniform float front, driven, forecast, glow, fade, radius;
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
        // A local steering trial is reliable at the wheels, less so with
        // every decision still to come. Never fade a measured segment.
        if (forecast > 0.0) alpha *= 1.0 - smoothstep(0.0, forecast, along - driven);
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
  private observed = false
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
  constructor(
    parent: T.Scene,
    private limit: number,
    private terrainHeight: (x: number, z: number, t: number[]) => number = () => 0,
    private stations: readonly { x: number; z: number; halfWidth: number }[] = [],
  ) {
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
        this.append({
          x: prev.x + u * dx,
          z: prev.z + u * dz,
          speed: prev.speed + u * (speed - prev.speed),
          manual,
        })
        distance += spacing
      }
      this.remainder = Math.max(0, length + spacing - distance)
    } else this.samples.push({ x, z, speed, manual })
    this.tip = { x, z, speed, manual }
    this.dirtyFrom ??= 0
  }
  private append(p: Sample) {
    this.samples.push(p)
    if (this.samples.length < capacity) return
    this.samples.splice(0, capacity / 4)
    this.trimmed += capacity / 4
    this.dirtyFrom = 0
    this.historyRows = Math.max(0, this.historyRows - capacity / 4)
  }
  // End the measured strip at the exact wheel position, even when a
  // reversal falls between two 32 mm rows. Rewinding to the last recorded
  // knot restores the original sampling phase on the next frame.
  anchor() {
    if (this.tip && this.remainder > 1e-8) {
      this.append({ ...this.tip, span: this.remainder })
      this.remainder = 0
    }
    return this.bookmark()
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
  continueFrom(history: DriveRibbon, start?: readonly number[]) {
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
  // Replace the entire forward plan on every decision or seek. Timed
  // waypoints carry the planner's speed. For a reactive target, estimate
  // the acceleration and stopping profile along the issued segment.
  plan(
    start: DrivePoint,
    waypoints: readonly RoutePoint[],
    acceleration: number,
    requestedSpeed = this.limit,
  ) {
    this.reset()
    let { x, z, speed } = start
    this.point(x, z, speed, false)
    for (const p of waypoints) {
      const dx = p.x - x,
        dz = p.z - z
      const distance = Math.hypot(dx, dz)
      if (distance < 1e-7) continue
      if (p.plannedSpeed !== undefined) {
        speed = p.plannedSpeed
        this.point(p.x, p.z, speed, false)
      } else {
        const count = Math.max(2, Math.ceil(distance / 0.1))
        const cap = Math.min(this.limit, requestedSpeed)
        for (let i = 1; i <= count; i++) {
          const u = i / count
          const change = 2 * acceleration * distance * u
          const cruise = Math.min(cap, Math.sqrt(speed * speed + change))
          const brake = Math.sqrt(2 * acceleration * distance * (1 - u))
          const reachable = Math.sqrt(Math.max(0, speed * speed - change))
          this.point(x + dx * u, z + dz * u, Math.max(reachable, Math.min(cruise, brake)), false)
        }
        speed = this.tip!.speed
      }
      x = p.x
      z = p.z
    }
    this.show(this.hasPath)
  }
  get includesHistory() {
    return this.historyRows > 0
  }
  get hasPath() {
    return this.samples.length > 1 || this.remainder >= 0.001
  }
  show(visible: boolean, tilts = [0, 0], elapsed = Infinity, fade = 1, projection?: Projection) {
    this.mesh.visible = visible
    if (!visible) return
    const progress = projection?.progress
    const row = progress && progress.rows - this.trimmed - 1
    this.updateGeometry(tilts, row)
    // Reveal only the new distance. Simulation seconds make a seek identical
    // to playing through the same frame, including the highlight's decay.
    const span = this.length - this.origin
    const duration = Math.min(1.26, 0.45 + 0.064 * span)
    const u = T.MathUtils.clamp(elapsed / duration, 0, 1)
    const { front, driven, forecast, glow, fade: opacity } = this.mesh.material.uniforms
    // Use the distance along this visit, even when two visits coincide.
    driven.value =
      row !== undefined && row >= 0
        ? Math.min(this.length, this.arcLength.getX((capRows + row) * columns))
        : 0
    const ahead = this.length - driven.value
    forecast.value = projection?.short && ahead > 1e-5 ? ahead : 0
    front.value = Math.max(
      driven.value,
      this.origin + span * (u * 0.48 + u * u * (2.04 - 1.52 * u)),
    )
    glow.value =
      T.MathUtils.smoothstep(front.value - this.origin, 0, 0.35) *
      (1 - T.MathUtils.smoothstep(elapsed, duration, duration + 0.2))
    opacity.value = fade * (this.includesHistory ? 1 : T.MathUtils.smoothstep(elapsed, 0, 0.07))
  }
  private updateGeometry(tilts: number[], cursor?: number) {
    const tilted = tilts.some((v, i) => v !== this.tilts[i])
    this.tilts = tilts
    const observed = cursor !== undefined
    const first = this.observed === observed ? this.dirtyFrom : 0
    this.observed = observed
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
        this.positions.setY(i, this.terrainHeight(x, z, tilts) + 0.013)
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
    // A slow forecast shorter than half a row must not replace the wheel
    // position with its tip.
    const keepCursor = cursor === n - 1 && this.remainder > 1e-8
    const last = n > 1 && !keepCursor && this.remainder < spacing / 2 ? n - 1 : n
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
      const radius = Math.min(kernel.length - 1, i, Math.max(0, (cursor ?? last) - i))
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
        // A reversal inside a sample can shorten the chord even as the
        // wheels keep travelling. Use the measured distance to the cursor.
        this.length +=
          cursor !== undefined && i <= cursor && i > this.historyRows
            ? (points[i].span ?? spacing)
            : Math.hypot(pos[2 * i] - pos[2 * i - 2], pos[2 * i + 1] - pos[2 * i - 1])
        if (i <= this.historyRows) this.origin = this.length
      }
      const a = 2 * Math.max(0, i - 1),
        b = 2 * (i > 0 && i === cursor ? i : Math.min(last, i + 1))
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
      speedColor((i === last ? this.tip : points[i]).speed, this.color, this.limit)
      for (let j = i === 0 ? -capRows : 0; j <= (i === last ? capRows : 0); j++) {
        const along = j / capRows
        const x = pos[2 * i] + (along * halfWidth * dx) / (len || 1)
        const z = pos[2 * i + 1] + (along * halfWidth * dz) / (len || 1)
        for (let k = 0; k < columns; k++) {
          const across = (2 * k) / (columns - 1) - 1
          // Use the same float positions as later deck-only updates.
          const px = Math.fround(x + across * halfWidth * nx),
            pz = Math.fround(z + across * halfWidth * nz)
          this.positions.setXYZ(vertex, px, this.terrainHeight(px, pz, tilts) + 0.013, pz)
          if (
            this.stations.some((s) => Math.abs(s.x - px) < 1.1 && Math.abs(s.z - pz) < s.halfWidth)
          )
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

export const lifetime = 1.55
export type Knot = { t: number; point: T.Vector3; cargo: boolean }
const sides = 8
const circle = Array.from({ length: sides }, (_, i) => [
  Math.cos((i * 2 * Math.PI) / sides),
  Math.sin((i * 2 * Math.PI) / sides),
])
export const maxRings = 512

// Build only the visible time slice. Adjacent spans share a ring, so even
// tight wrist turns have no overlapping translucent cylinders or open seams.
export class Trail {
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

  constructor(
    parent: T.Scene,
    private limit: number,
  ) {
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
      else speedColor(length / (b.t - a.t), color, this.limit)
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
