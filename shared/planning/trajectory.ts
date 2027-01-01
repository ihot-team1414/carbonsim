import { distanceXZ, type Box, type Point, type Obstacles } from './geometry'

export type PathOptions = {
  /** Cruising speed (m/s) and total acceleration budget (m/s²). */
  maxSpeed: number
  acceleration: number
  /** Lower speed limit at some places, m/s. */
  speedLimit?: (x: number, z: number) => number
  /** Optional drive torque limit as a function of speed in m/s. */
  forwardAcceleration?: (speed: number) => number
  /** Ceiling for the final time spline. Defaults to acceleration at each knot. */
  splineAcceleration?: number
  accelerationCheck?: 'knot' | 'interval'
  /** Legal centre region for each interior control, before obstacle projection. */
  bounds?: Readonly<Box> | ((index: number, last: number) => Readonly<Box>)
  spacing?: number
  passes?: number
  tension?: number
  /** Lateral displacement as a fraction of straight-line distance. */
  offset?: (progress: number, distance: number) => number
  /** Validate the centre hull of each final span, including the endpoints. */
  spanClear?: (x0: number, x1: number, z0: number, z1: number) => boolean
  /** Select where to measure minimum crossing speed before temporal smoothing. */
  measureSpeed?: (x: number, z: number, time: number, duration: number) => boolean
}

// Fair the whole visibility route before timing it. Only the two contact
// poses are interpolated. Other vertices specify which side of an obstacle
// to pass on, never a waypoint velocity.
function fairRoute(
  pts: readonly Point[],
  blocks: Obstacles,
  { spacing = 0.32, passes = 100, tension = 0.08, bounds, offset }: PathOptions,
) {
  const controls: Point[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i],
      n = Math.ceil(distanceXZ(a, b) / spacing)
    if (!Number.isSafeInteger(n)) throw new RangeError('Invalid path subdivision.')
    for (let j = 1; j <= n; j++)
      controls.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])
  }
  // Give each control a convex set on the chosen side of each block.
  // A diagonal separating plane lets it move outward around a corner.
  const n = controls.length - 1
  if (!n) return []
  const regions = controls.map(([x, z], i) => {
    const limits = typeof bounds === 'function' ? bounds(i, n) : bounds
    const planes: Array<[number, number, number]> = []
    for (const [x0, x1, z0, z1] of blocks) {
      const px = Math.max(x0, Math.min(x, x1)),
        pz = Math.max(z0, Math.min(z, z1))
      let dx = x - px,
        dz = z - pz
      const norm = Math.hypot(dx, dz)
      if (norm > 1e-6) {
        dx /= norm
        dz /= norm
      } else {
        const min = Math.min(x - x0, x1 - x, z - z0, z1 - z)
        if (min === x - x0) dx = -1
        else if (min === x1 - x) dx = 1
        else dz = min === z - z0 ? -1 : 1
      }
      planes.push([dx, dz, dx * px + dz * pz])
    }
    return { planes, limits }
  })
  // Pick the separating planes before applying a lateral guide, so the
  // line still favours the chosen side of each obstacle.
  if (offset) {
    const dx = controls[n][0] - controls[0][0],
      dz = controls[n][1] - controls[0][1]
    const span = Math.hypot(dx, dz)
    for (let i = 1; i < n; i++) {
      const lateral = offset(i / n, span)
      if (!Number.isFinite(lateral)) throw new RangeError('Invalid path offset.')
      controls[i][0] -= lateral * dz
      controls[i][1] += lateral * dx
    }
  }
  // Projected Gauss-Seidel on sum ||P[i-1]-2P[i]+P[i+1]||².
  // Less tension favors a wider radius over taking the shortest corner.
  for (let k = 0; k < passes && (pts.length > 2 || offset); k++) {
    for (let j = 1; j < n; j++) {
      const i = k % 2 ? j : n - j
      const a = controls[i - 1],
        b = controls[i + 1],
        p = controls[i]
      const left = i > 1 ? 1 : 0,
        right = i < n - 1 ? 1 : 0
      for (let d = 0; d < 2; d++)
        p[d] =
          ((2 + tension + 2 * left) * a[d] +
            (2 + tension + 2 * right) * b[d] -
            (left ? controls[i - 2][d] : 0) -
            (right ? controls[i + 2][d] : 0)) /
          (4 + 2 * tension + left + right)
      const { planes, limits } = regions[i]
      if (limits) {
        p[0] = Math.max(limits[0], Math.min(limits[1], p[0]))
        p[1] = Math.max(limits[2], Math.min(limits[3], p[1]))
      }
      for (const [x, z, c] of planes) {
        const miss = c - p[0] * x - p[1] * z
        if (miss > 0) {
          p[0] += miss * x
          p[1] += miss * z
        }
      }
    }
  }
  // Uniform cubic B-spline with a linear extension at both boundaries.
  const ghost = (p: Point, q: Point): Point => [2 * p[0] - q[0], 2 * p[1] - q[1]]
  controls.unshift(ghost(controls[0], controls[1]))
  controls.push(ghost(controls[n + 1], controls[n]))
  const nodes: {
    x: number
    z: number
    v: number
    d: number
    time: number
    curvature: number
    tx: number
    tz: number
  }[] = []
  for (let i = 0; i < n; i++) {
    const [[a, b], [c, d], [e, f], [g, h]] = controls.slice(i, i + 4)
    const steps = Math.max(5, Math.ceil(Math.hypot(e - c, f - d) / 0.035))
    if (!Number.isSafeInteger(steps)) throw new RangeError('Invalid curve subdivision.')
    for (let j = i ? 1 : 0; j <= steps; j++) {
      const u = j / steps,
        v = 1 - u
      const x =
        c + ((a - c) * v ** 3 + (e - c) * (4 - 6 * v * v + 3 * v ** 3) + (g - c) * u ** 3) / 6
      const z =
        d + ((b - d) * v ** 3 + (f - d) * (4 - 6 * v * v + 3 * v ** 3) + (h - d) * u ** 3) / 6
      const dx = 0.5 * ((c - a) * v * v + (e - c) * (1 + 2 * u * v) + (g - e) * u * u)
      const dz = 0.5 * ((d - b) * v * v + (f - d) * (1 + 2 * u * v) + (h - f) * u * u)
      const ddx = (a - 2 * c + e) * v + (c - 2 * e + g) * u
      const ddz = (b - 2 * d + f) * v + (d - 2 * f + h) * u
      const curvature = Math.abs(dx * ddz - dz * ddx) / Math.max(1e-9, Math.hypot(dx, dz) ** 3)
      const prev = nodes.at(-1)
      const dist = prev ? Math.hypot(x - prev.x, z - prev.z) : 0
      if (prev && dist < 1e-8) continue
      const length = Math.max(1e-9, Math.hypot(dx, dz))
      nodes.push({ x, z, v: 0, d: dist, time: 0, curvature, tx: dx / length, tz: dz / length })
    }
  }
  return nodes
}

// Integrate a smooth ramp, cruise, and symmetric brake. The end positions
// still have zero velocity and acceleration, without a long slow approach.
export function slew(t: number, ramp: number): number {
  if (!(ramp >= 0 && ramp <= 0.5))
    throw new RangeError('Each ramp must fit within half the motion.')
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (t > 1 - ramp) return 1 - slew(1 - t, ramp)
  if (t >= ramp) return (t - ramp / 2) / (1 - ramp)
  const u = t / ramp
  return (ramp / (1 - ramp)) * u * u * u * (1 - 0.5 * u)
}

// The same uniform cubic basis drives arbitrary joint coordinates and
// two-axis time splines. Only the latter need analytic velocity samples.
function cubicWeights(u: number, derivative = false) {
  const v = 1 - u
  return derivative
    ? [-3 * v * v, -12 * u + 9 * u * u, 12 * v - 9 * v * v, 3 * u * u]
    : [v ** 3, 4 - 6 * u * u + 3 * u ** 3, 4 - 6 * v * v + 3 * v ** 3, u ** 3]
}

// Repeat endpoints for a rest-to-rest curve through the two task goals.
export function cubicSpline<Q extends number[]>(points: readonly Q[]) {
  if (!points.length) throw new RangeError('A spline needs at least one point.')
  if (points.some((q) => q.length !== points[0].length || !q.every(Number.isFinite)))
    throw new RangeError('Expected finite, equally sized spline points.')
  if (points.length === 1) return (_s: number) => points[0].slice() as Q
  const controls = [points[0], points[0], ...points, points.at(-1)!, points.at(-1)!]
  return (s: number): Q => {
    const f = Math.max(0, Math.min(1, s)) * (controls.length - 3)
    const i = Math.min(Math.floor(f), controls.length - 4)
    const h = cubicWeights(f - i)
    return controls[i].map(
      (x, k) =>
        (h[0] * x +
          h[1] * controls[i + 1][k] +
          h[2] * controls[i + 2][k] +
          h[3] * controls[i + 3][k]) /
        6,
    ) as Q
  }
}

// A worker can transfer the actual cubic controls rather than a sampled
// polyline. Use the same basis for both playback and the acceleration check.
export type DriveSpline = { controls: Point[]; minTime: number }
export function driveSpline(controls: readonly Point[]) {
  if (controls.length < 4 || controls.some(([x, z]) => !Number.isFinite(x) || !Number.isFinite(z)))
    throw new RangeError('A drive spline needs at least four finite controls.')
  const count = controls.length - 3
  // A stationary route also round-trips through serialized controls.
  const stationary =
    count === 1 && controls.every(([x, z]) => x === controls[0][0] && z === controls[0][1])
  function at(s: number, derivative = false): Point {
    if (stationary) return derivative ? [0, 0] : [...controls[0]]
    s = Math.max(0, Math.min(1, s))
    // The end controls are repeated. Averaging an identical coordinate
    // can still move it by one ulp and break exact replay at a handoff.
    if (!derivative && (s === 0 || s === 1)) return controls[s === 0 ? 0 : count + 2]
    const i = Math.min(count - 1, Math.floor(count * s))
    const h = cubicWeights(count * s - i, derivative)
    let x = 0,
      z = 0
    for (let k = 0; k < 4; k++) {
      x += h[k] * controls[i + k][0]
      z += h[k] * controls[i + k][1]
    }
    return [x / 6, z / 6]
  }
  const speed = (s: number) => Math.hypot(...at(s, true)) * count
  return { at, speed }
}

// Both the offline time spline and the online follower use this same
// curvature budget and forward/backward acceleration pass.
function profile(
  nodes: ReturnType<typeof fairRoute>,
  { maxSpeed, speedLimit, acceleration: acc, forwardAcceleration }: PathOptions,
  entry: number,
  exit: number,
) {
  for (const k of nodes) {
    k.v = Math.min(
      maxSpeed,
      speedLimit?.(k.x, k.z) ?? Infinity,
      Math.sqrt((0.94 * acc) / Math.max(1e-7, k.curvature)),
    )
    if (!(k.v >= 0)) throw new RangeError('Invalid local speed limit.')
  }
  nodes[0].v = Math.min(nodes[0].v, entry)
  nodes.at(-1)!.v = Math.min(nodes.at(-1)!.v, exit)
  function advance(i: number, j: number) {
    const p = nodes[i],
      q = nodes[j],
      ds = nodes[Math.max(i, j)].d
    const normal = Math.min(acc, p.curvature * p.v * p.v)
    // The loaded drive loses motor torque as back EMF increases.
    // Taper the last part of acceleration instead of stretching the whole leg.
    const tangent = Math.min(
      Math.sqrt(Math.max(0, acc * acc - normal * normal)),
      j > i && forwardAcceleration ? Math.max(0, forwardAcceleration(p.v)) : Infinity,
    )
    q.v = Math.min(q.v, Math.sqrt(p.v * p.v + 2 * tangent * ds))
  }
  for (let i = 1; i < nodes.length; i++) advance(i - 1, i)
  for (let i = nodes.length - 2; i >= 0; i--) advance(i + 1, i)
  for (let i = 1; i < nodes.length; i++) {
    const p = nodes[i - 1],
      q = nodes[i]
    const speed = p.v + q.v
    if (!Number.isFinite(speed)) throw new RangeError('Invalid acceleration profile.')
    // Adjacent stopped knots cannot traverse a nonzero span.
    if (!speed) return false
    q.time = p.time + (2 * q.d) / speed
    if (!Number.isFinite(q.time) || q.time <= p.time) return false
  }
  return true
}

function validatePath(pts: readonly Point[], options: PathOptions) {
  if (!pts.length || pts.some(([x, z]) => !Number.isFinite(x) || !Number.isFinite(z)))
    throw new RangeError('A path requires finite waypoints.')
  for (const limit of [options.maxSpeed, options.acceleration, options.spacing ?? 0.32])
    if (!(limit > 0 && Number.isFinite(limit))) throw new RangeError('Invalid path limit.')
  const { passes = 100, tension = 0.08 } = options
  if (!Number.isSafeInteger(passes) || passes < 0 || !Number.isFinite(tension) || tension < 0)
    throw new RangeError('Invalid path smoothing options.')
}

// Budget acceleration as a vector. v² k is the normal component, leaving
// sqrt(a² - (v² k)²) to speed up or slow down. A turn carries full speed
// whenever its radius permits it. A tight bend uses the available traction.
// A non-finite minTime indicates an impassable speed profile or rejected span.
// Without that predicate, blocks guide the solve but do not certify clearance.
// Sample at(s) on [0, 1]. Divide speed(s) by the chosen duration for m/s.
export function timedPath(pts: readonly Point[], blocks: Obstacles, options: PathOptions) {
  const {
    maxSpeed,
    acceleration: acc,
    splineAcceleration: splineLimit = acc,
    measureSpeed,
    spanClear,
  } = options
  validatePath(pts, options)
  if (!(splineLimit > 0 && Number.isFinite(splineLimit)))
    throw new RangeError('Invalid spline limit.')
  const nodes = fairRoute(pts, blocks, options)
  if (nodes.length < 2 || !profile(nodes, options, 0, 0)) {
    const p = pts[0]
    const controls = [p, p, p, p]
    const rejected = nodes.length >= 2 || (spanClear && !spanClear(p[0], p[0], p[1], p[1]))
    return {
      ...driveSpline(controls),
      minTime: rejected ? Infinity : 0,
      crossing: Infinity,
      controls,
    }
  }
  let crossing = Infinity
  const finish = nodes.at(-1)!.time
  if (measureSpeed)
    for (const q of nodes)
      if (measureSpeed(q.x, q.z, q.time, finish)) crossing = Math.min(crossing, q.v)
  const samples: Point[] = []
  let j = 1
  // Use 50 Hz for normal drives. Very slow mechanisms need no more than
  // 512 time samples per spatial interval to describe the same curve.
  const dt = Math.max(0.02, finish / (512 * (nodes.length - 1)))
  const ticks = Math.ceil(finish / dt)
  if (!Number.isSafeInteger(ticks)) throw new RangeError('Invalid path duration.')
  for (let i = 0; i <= ticks; i++) {
    const t = i * dt
    while (j < nodes.length - 1 && nodes[j].time < t) j++
    const p = nodes[j - 1],
      q = nodes[j],
      s = Math.min(1, (t - p.time) / Math.max(1e-9, q.time - p.time))
    const u = (s * (2 * p.v + (q.v - p.v) * s)) / (p.v + q.v)
    samples.push(i === ticks ? pts.at(-1)! : [p.x + (q.x - p.x) * u, p.z + (q.z - p.z) * u])
  }
  // Average seven samples (normally 140 ms) at each knot. Longer windows also pad
  // both ends with rest, postponing launch and starting braking early.
  // The constrained acceleration pass below smooths the remaining jerk.
  const radius = 3
  const controls: Point[] = []
  for (let i = -radius - 2; i <= ticks + radius + 2; i++) {
    if (i <= -radius || i >= ticks + radius) {
      controls.push(i < 0 ? pts[0] : pts.at(-1)!)
      continue
    }
    let x = 0,
      z = 0
    for (let k = -radius; k <= radius; k++) {
      const q = samples[Math.max(0, Math.min(ticks, i + k))]
      x += q[0]
      z += q[1]
    }
    controls.push([x / (2 * radius + 1), z / (2 * radius + 1)])
  }
  // Minimize squared acceleration on the *time* spline as well as
  // bending in space. At a uniform cubic knot a = (P- - 2P + P+)/dt².
  // Alternating coordinate minimization of sum |a|² with a tracking
  // penalty keeps the optimized positions within 2 mm of the timed path.
  // Fix both ends, including the zero-speed and zero-acceleration controls.
  const tracking = controls.map(([x, z]): Point => [x, z])
  for (let iter = 0; iter < 24; iter++)
    for (let j = 5; j < controls.length - 5; j++) {
      const i = iter % 2 ? controls.length - 1 - j : j
      for (let d = 0; d < 2; d++) {
        const target = tracking[i][d]
        const x =
          (4 * (controls[i - 1][d] + controls[i + 1][d]) -
            controls[i - 2][d] -
            controls[i + 2][d] +
            0.04 * target) /
          6.04
        controls[i][d] = Math.max(target - 0.0014, Math.min(target + 0.0014, x))
      }
    }
  const count = controls.length - 3
  const { at, speed } = driveSpline(controls)
  let minTime = count * dt
  for (let i = 0; i < count; i++) {
    // Every point on a cubic span lies inside its four controls' convex
    // hull. Check the enclosing box after the final smoothing pass, too.
    const a = controls[i],
      b = controls[i + 1],
      c = controls[i + 2],
      d = controls[i + 3]
    if (
      spanClear &&
      !spanClear(
        Math.min(a[0], b[0], c[0], d[0]),
        Math.max(a[0], b[0], c[0], d[0]),
        Math.min(a[1], b[1], c[1], d[1]),
        Math.max(a[1], b[1], c[1], d[1]),
      )
    ) {
      minTime = Infinity
      break
    }
    if (options.accelerationCheck !== 'interval') {
      // Acceleration is linear on each cubic span, so the maximum
      // magnitude occurs at a knot. The final knot is fixed at rest.
      const accel = Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1])
      minTime = Math.max(minTime, count * Math.sqrt(accel / splineLimit))
      continue
    }
    // An interval check limits the change in velocity across a whole span.
    const [x, z] = at(i / count, true),
      [u, v] = at((i + 1) / count, true)
    minTime = Math.max(minTime, count * Math.sqrt(Math.hypot(x - u, z - v) / splineLimit))
  }
  return { at, speed, minTime, crossing, controls }
}

// Live route. Carry the measured component along the entry tangent. The
// final speed is an upper bound at a handoff (e.g. a moving intake).
// Use cubic Hermite spans in time between the faired spatial knots.
// Adjacent spans share position and the full velocity vector.
export function rollingPath(
  points: readonly Point[],
  blocks: Obstacles,
  options: PathOptions & { velocity: Point; exitSpeed?: number },
) {
  validatePath(points, options)
  const { velocity, exitSpeed = 0 } = options
  if (!velocity.every(Number.isFinite) || !Number.isFinite(exitSpeed) || exitSpeed < 0)
    throw new RangeError('Invalid boundary velocity.')
  const nodes = fairRoute(points, blocks, options)
  if (nodes.length < 2) return
  const first = nodes[0],
    last = nodes.at(-1)!
  const [vx, vz] = velocity
  if (!profile(nodes, options, Math.max(0, vx * first.tx + vz * first.tz), exitSpeed)) return
  // Bound each complete Bezier hull, including overshoot between knots.
  const clear = options.spanClear
  if (clear)
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1],
        b = nodes[i],
        h = (b.time - a.time) / 3
      const x = a.x + h * a.v * a.tx,
        z = a.z + h * a.v * a.tz
      const u = b.x - h * b.v * b.tx,
        w = b.z - h * b.v * b.tz
      if (
        !clear(
          Math.min(a.x, x, u, b.x),
          Math.max(a.x, x, u, b.x),
          Math.min(a.z, z, w, b.z),
          Math.max(a.z, z, w, b.z),
        )
      )
        return
    }
  const at = (seconds: number) => {
    const t = Math.max(0, Math.min(seconds, last.time))
    let lo = 0,
      hi = nodes.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (nodes[mid].time < t) lo = mid
      else hi = mid
    }
    const a = nodes[lo],
      b = nodes[hi],
      h = b.time - a.time,
      s = (t - a.time) / h
    const p = s * s * (3 - 2 * s),
      q = h * s * (1 - s) ** 2,
      r = -h * s * s * (1 - s)
    const dp = (6 * s * (1 - s)) / h,
      dq = 1 - 4 * s + 3 * s * s,
      dr = s * (3 * s - 2)
    return {
      x: a.x + (b.x - a.x) * p + q * a.v * a.tx + r * b.v * b.tx,
      z: a.z + (b.z - a.z) * p + q * a.v * a.tz + r * b.v * b.tz,
      vx: (b.x - a.x) * dp + dq * a.v * a.tx + dr * b.v * b.tx,
      vz: (b.z - a.z) * dp + dq * a.v * a.tz + dr * b.v * b.tz,
    }
  }
  return { at, duration: last.time }
}
