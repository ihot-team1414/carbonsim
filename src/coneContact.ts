import { FIELD_MAX_Z, LOW_Z } from './fieldLayout'

type State = { x: number; y: number; roll: number; vx: number; vy: number; omega: number }
type Release = State & {
  row: number
  goalX: number
  goalY: number
  rest: number
  gridX?: number
  chute?: { z: number; yaw: number }
  // Offset and speed perpendicular to the fall plane, relative to the post.
  lateral?: { z: number; vz: number }
}

const { sin, cos, abs, min, max, hypot } = Math
// Integrate at the mass center (90 mm up the axis, as in physics.ts).
// Impulses are per unit mass, so inertia is I/m, an estimated squared
// radius of gyration for the base-weighted shell. Lengths and time are SI.
const dt = 1 / 1000,
  g = 9.80665,
  com = 0.09,
  inertia = 0.009
const pole = 0.022,
  wall = 0.004,
  lip = 0.008

// Approximate the transition from the chute lip to the top of the
// FE-00010 panel by a slope. Project the far corners of the square rim
// onto the plane of fall, including the bevel and 1.5 mm of solver slop.
const rim = 0.1064,
  panelTop = 0.4826
const spokes = Array.from({ length: 16 }, (_, i) => {
  const angle = (i * Math.PI) / 16
  return { u: cos(angle), v: sin(angle) }
})
function chuteWall({ z, yaw }: NonNullable<Release['chute']>) {
  const along = sin(yaw)
  return {
    x: (FIELD_MAX_Z - z - rim * abs(cos(yaw)) - 0.0015) / along,
    slope: (LOW_Z - FIELD_MAX_Z) / ((0.695 - panelTop) * along),
  }
}

/** Sample the open base center, including its velocity from rotation. */
export function coneContact(input: Release) {
  const { row, goalX, goalY, rest } = input
  let { roll, omega } = input
  let z = input.lateral?.z ?? 0,
    vz = input.lateral?.vz ?? 0
  const lateralFrames = [z]
  let x = input.x - com * sin(roll),
    y = input.y + com * cos(roll)
  let vx = input.vx - com * cos(roll) * omega,
    vy = input.vy - com * sin(roll) * omega
  const frames: State[] = []
  const save = () =>
    frames.push({
      x: x + com * sin(roll),
      y: y - com * cos(roll),
      roll,
      vx: vx + com * cos(roll) * omega,
      vy: vy + com * sin(roll) * omega,
      omega,
    })
  frames.push({ x: input.x, y: input.y, roll, vx: input.vx, vy: input.vy, omega })

  // Approximate the post as a vertical capsule. Match the two inner wall
  // tangencies at the specified insertion depth, allowing for the rounded
  // cap and wall thickness. The flange has a separate 73 mm opening.
  const top = goalY - pole
  const slope = 0.25
  const seat = top - rest
  const mouth = slope * seat + (pole + wall) * hypot(1, slope)
  let impacts = 0,
    firstImpact = Infinity,
    lastImpact = -1,
    still = 0
  const floor = row === 2 ? rest : 0
  const chute = input.chute && chuteWall(input.chute)
  let contact = false

  // Unilateral normal impulse with a small bounce on fresh impacts.
  // The tangential impulse uses the post-impact slip and Coulomb friction.
  function hit(px: number, py: number, nx: number, ny: number, depth: number, mu: number, nz = 0) {
    if (depth < 0) return
    const rx = px - x,
      ry = py - y
    const rn = rx * ny - ry * nx,
      rt = rx * nx + ry * ny
    const vn = vx * nx + vy * ny + omega * rn + vz * nz
    const j = max(
      0,
      (min(0.3, (depth * 0.18) / dt) - vn * (vn < -0.25 ? 1.08 : 1)) / (1 + (rn * rn) / inertia),
    )
    if (!j) return
    contact = true
    if (firstImpact === Infinity) firstImpact = (frames.length - 1) * dt
    // Count one impact for the near-simultaneous contacts of a flexible rim.
    if (vn < -0.18 && frames.length * dt - lastImpact > 0.012) {
      impacts++
      lastImpact = frames.length * dt
    }
    if (input.lateral) {
      // Three translation axes and pitch about the loaded rim. Apply one
      // friction budget along the actual 3D slip direction.
      vx += nx * j
      vy += ny * j
      vz += nz * j
      omega += (rn * j) / inertia
      const ux = vx - ry * omega,
        uy = vy + rx * omega
      const normal = ux * nx + uy * ny + vz * nz
      const tx = ux - normal * nx,
        ty = uy - normal * ny,
        tz = vz - normal * nz
      const slip = hypot(tx, ty, tz)
      if (slip < 1e-10) return
      const lever = (rx * ty - ry * tx) / slip
      const f = min(mu * j, slip / (1 + (lever * lever) / inertia))
      vx -= (f * tx) / slip
      vy -= (f * ty) / slip
      vz -= (f * tz) / slip
      omega -= (f * lever) / inertia
      return
    }
    const vt = -vx * ny + vy * nx + omega * rt + (rn * rt * j) / inertia
    const f = min(mu * j, max(-mu * j, -vt / (1 + (rt * rt) / inertia)))
    vx += nx * j - ny * f
    vy += ny * j + nx * f
    omega += (rn * j + rt * f) / inertia
  }

  // A missed cone can strike the sloping pole guard and the alliance wall.
  // Contact is evaluated at the four ends of the cone's side profile.
  const incline = 0.579 / 0.827
  const normalY = 1 / hypot(1, incline)
  function arena(px: number, py: number) {
    hit(px, py, 0, 1, floor - py, 0.55)
    if (input.gridX === undefined) return
    const local = px - input.gridX
    hit(px, py, -1, 0, local - 1.378, 0.32)
    if (local > 0.408 && local < 1.235) {
      const depth = (0.031 + (local - 0.408) * incline - py) * normalY
      hit(px, py, -incline * normalY, normalY, depth, 0.37)
    }
  }

  // Closest pair on a wall segment and the post centerline. Above the
  // shoulder use the round cap, below it the vertical shaft. Both the
  // inner and outer faces collide, so a missed throw can fall outside.
  function segment(ax: number, ay: number, bx: number, by: number, r: number, az = 0, bz = 0) {
    const dx = bx - ax,
      dy = by - ay,
      dz = bz - az
    let t = min(
      1,
      max(0, ((goalX - ax) * dx + (top - ay) * dy - az * dz) / (dx * dx + dy * dy + dz * dz)),
    )
    if (ay + t * dy < top && (dx || dz)) {
      t = min(
        1,
        max(0, dz ? ((goalX - ax) * dx - az * dz) / (dx * dx + dz * dz) : (goalX - ax) / dx),
      )
      if (ay + t * dy > top) t = (top - ay) / dy
    }
    const px = ax + t * dx,
      py = ay + t * dy
    const u = px - goalX,
      v = max(0, py - top)
    if (abs(u) > pole + r || v > pole + r) return
    const w = az + t * dz
    if (abs(w) > pole + r) return
    const d = w ? hypot(u, v, w) : hypot(u, v)
    if (d > 0) hit(px - (r * u) / d, py - (r * v) / d, u / d, v / d, pole + r - d, 0.12, w / d)
  }

  // At release speeds a millisecond moves the wall a few mm, well below
  // the post radius. Four impulse passes resolve opposing contacts without
  // moving the cone discontinuously. Bound the trace for missed throws.
  while (frames.length <= 1500) {
    contact = false
    const s = sin(roll),
      c = cos(roll),
      baseX = x + com * s,
      baseY = y - com * c
    vy -= 0.5 * g * dt
    for (let pass = 0; pass < 4; pass++) {
      for (const sign of [-1, 1]) {
        const u = sign * c,
          v = sign * s
        arena(baseX + u * 0.104, baseY + v * 0.104)
        if (chute) {
          const px = baseX + u * rim,
            py = baseY + v * rim
          const slope = py > panelTop ? chute.slope : 0
          const n = 1 / hypot(1, slope)
          hit(px, py, -n, slope * n, (px - chute.x - slope * (py - panelTop)) * n, 0.15)
        }
        const tipX = baseX - 0.326 * s + u * 0.019,
          tipY = baseY + 0.326 * c + v * 0.019
        arena(tipX, tipY)
        if (row !== 2 && (!input.lateral || abs(z) < rim + pole)) {
          const a = baseX - s * lip,
            b = baseY + c * lip
          // Sweep the lip and tapered wall around the opening. A sideways
          // miss can clip one edge, kick away, or slide onto the cap.
          for (let j = 0; j < (input.lateral ? spokes.length : 1); j++) {
            const dir = spokes[j],
              w = sign * dir.v
            if (abs(z + w * 0.06) > pole + lip + abs(w) * 0.045) continue
            const u = sign * c * dir.u,
              v = sign * s * dir.u
            segment(
              a + u * 0.081,
              b + v * 0.081,
              a + u * 0.098,
              b + v * 0.098,
              lip,
              z + w * 0.081,
              z + w * 0.098,
            )
            segment(
              a + u * (mouth - slope * lip),
              b + v * (mouth - slope * lip),
              baseX - s * 0.24 + u * (mouth - slope * 0.24),
              baseY + c * 0.24 + v * (mouth - slope * 0.24),
              wall,
              z + w * (mouth - slope * lip),
              z + w * (mouth - slope * 0.24),
            )
            segment(
              baseX - s * 0.24 + u * (mouth - slope * 0.24),
              baseY + c * 0.24 + v * (mouth - slope * 0.24),
              baseX - s * 0.322 + u * 0.016,
              baseY + c * 0.322 + v * 0.016,
              wall,
              z + w * (mouth - slope * 0.24),
              z + w * 0.016,
            )
          }
        }
      }
      if (!contact) break
      // A rounded point contact alone would make a frictionless pivot.
      // When the cap wedges into the taper, model the distributed load
      // around the real flat cap as a damped torsional spring. Fade in
      // over the last 25 mm of insertion, only while bearing on the post.
      if (pass === 0 && row !== 2 && baseY > floor + 0.12) {
        const inserted = -(goalX - baseX) * s + (top - baseY) * c
        const across = (goalX - baseX) * c + (top - baseY) * s
        if (
          abs(across) < 0.015 &&
          abs(z) < 0.015 &&
          inserted > seat - 0.025 &&
          inserted < seat + 0.015
        ) {
          const compression = min(1, (inserted - seat + 0.025) / 0.02)
          omega -= max(-180, min(180, roll * 1600 + 60 * omega)) * dt * compression
        }
      }
    }
    x += vx * dt
    y += vy * dt
    if (input.lateral) {
      z += vz * dt
      lateralFrames.push(z)
    }
    vy -= 0.5 * g * dt
    roll += omega * dt
    still =
      contact &&
      abs(vz) < 0.015 &&
      hypot(vx, vy, omega * 0.1) < 0.015 &&
      (abs(roll) < 0.005 || baseY < floor + 0.12)
        ? still + 1
        : 0
    save()
    if (still >= 12) break
  }
  const end = frames.at(-1)!
  if (still >= 12) end.vx = end.vy = end.omega = 0
  const scored =
    still >= 12 &&
    abs(end.x - goalX) < (row === 2 ? 0.1 : 0.055) &&
    abs(z) < (row === 2 ? 0.13 : 0.073 - pole) &&
    abs(end.y - rest) < 0.01 &&
    abs(end.roll) < 0.1
  function at(seconds: number) {
    const step = max(0, seconds / dt)
    if (step >= frames.length - 1) return { ...end }
    const i = Math.floor(step),
      a = frames[i],
      b = frames[i + 1],
      t = step - i
    return {
      x: a.x + t * (b.x - a.x),
      y: a.y + t * (b.y - a.y),
      roll: a.roll + t * (b.roll - a.roll),
      vx: a.vx + t * (b.vx - a.vx),
      vy: a.vy + t * (b.vy - a.vy),
      omega: a.omega + t * (b.omega - a.omega),
    }
  }
  function lateralAt(seconds: number) {
    const t = min(lateralFrames.length - 1, max(0, seconds / dt))
    const i = Math.floor(t)
    return lateralFrames[i] + (t - i) * (lateralFrames[Math.ceil(t)] - lateralFrames[i])
  }
  return { at, lateralAt, impacts, firstImpact, scored, duration: (frames.length - 1) * dt }
}
