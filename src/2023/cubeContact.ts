import { clamp } from './kinematics'

type State = { x: number; y: number; roll: number; vx: number; vy: number; omega: number }
type Release = State & { row: number; goalX: number; goalY: number; rest: number }

const { abs, sin, cos, hypot, min, max } = Math
const dt = 0.001,
  gravity = 9.80665
// Same rounded square as cubeSkin and cubeExtent. Impulses are per unit mass.
// Approximate the inflated shell's I/m with a thin-walled hollow cube.
const core = 0.082,
  radius = 0.039,
  inertia = (10 / 9) * (core + radius) ** 2

function panel(ax: number, ay: number, bx: number, by: number, thickness = 0.0056) {
  const length = hypot(bx - ax, by - ay)
  return {
    ax,
    ay,
    bx,
    by,
    ux: (bx - ax) / length,
    uy: (by - ay) / length,
    length,
    skin: thickness / 2,
  }
}

// Center-lane cross section in metres from the grid front. GE-23076 shelves,
// GE-23077/79 dividers, sloping GE-23039 guard and alliance wall.
export const gridPanels = [
  panel(0.3627, 0.5202, 0.7945, 0.5202),
  panel(0.8062, 0.8242, 1.238, 0.8242),
  panel(0.3599, 0.0015, 0.3599, 0.5964),
  panel(0.7996, 0.5199, 0.7996, 0.9005),
  panel(1.238, 0.8242, 1.378, 0.905),
  panel(1.378, 0, 1.378, 1.972, 0),
]

type Contact = {
  nx: number
  ny: number
  rn: number
  rt: number
  target: number
  normal: number
  friction: number
  rolling: number
  patch: number
}

export function cubeContact(input: Release, maxSeconds = 2) {
  const { row, goalX, goalY, rest } = input
  const origin = goalX - [0.973, 0.582, 0.154][row]
  const base = goalY - [0.827, 0.523, 0.004][row]
  let { x, y, roll, vx, vy, omega } = input
  const frames: State[] = []
  const save = () => frames.push({ x, y, roll, vx, vy, omega })
  save()

  const contacts: Contact[] = []
  let impacts = 0,
    lastImpact = -Infinity,
    quiet = 0
  function contact(rx: number, ry: number, nx: number, ny: number, depth: number) {
    if (depth < 0) return
    const rn = rx * ny - ry * nx,
      rt = rx * nx + ry * ny
    const vn = vx * nx + vy * ny + omega * rn
    // Rebound only at impact. Correct residual compression gradually through
    // separating velocity so resting contacts don't add energy each pass.
    const rebound = vn < -0.25 ? -0.4 * vn : 0
    if (rebound && frames.length - lastImpact > 12) {
      impacts++
      lastImpact = frames.length
    }
    const target = max(rebound, min(0.2, (0.15 * depth) / dt))
    // The inflated skin flattens most on a fast, face-on hit. Approximate
    // its rolling resistance with a wider contact patch there, tapering
    // back to 3 mm for corner hits and static loads.
    const alignment = 2 * (nx * cos(roll) + ny * sin(roll)) ** 2 - 1
    const patch = 0.003 + 0.07 * alignment ** 2 * min(1, 3 * rebound)
    contacts.push({ nx, ny, rn, rt, target, normal: 0, friction: 0, rolling: 0, patch })
  }

  function detect() {
    contacts.length = 0
    const c = cos(roll),
      s = sin(roll)
    const u = x - origin,
      v = y - base
    // A closest pair is either a core vertex against a panel face or a
    // panel end against the rounded box. Include both vertices on flat hits.
    for (const a of [-core, core])
      for (const b of [-core, core]) {
        const rx = c * a - s * b,
          ry = s * a + c * b
        const px = u + rx,
          py = v + ry
        const floor = px >= 0 && px <= 0.36 ? 0.004 : 0
        contact(rx, ry - radius, 0, 1, floor + radius - py)
        for (const p of gridPanels) {
          const dx = px - p.ax,
            dy = py - p.ay
          const along = dx * p.ux + dy * p.uy
          if (along < 0 || along > p.length) continue
          const d = dy * p.ux - dx * p.uy
          if (abs(d) > radius + p.skin) continue
          const sign = d < 0 ? -1 : 1
          const nx = -p.uy * sign,
            ny = p.ux * sign
          contact(rx - radius * nx, ry - radius * ny, nx, ny, radius + p.skin - abs(d))
        }
      }
    function endpoint(px: number, py: number, skin: number) {
      const dx = px - u,
        dy = py - v
      const a = clamp(dx * c + dy * s, -core, core),
        b = clamp(dy * c - dx * s, -core, core)
      const rx = c * a - s * b,
        ry = s * a + c * b
      const d = hypot(rx - dx, ry - dy)
      if (!d || d > radius + skin) return
      const nx = (rx - dx) / d,
        ny = (ry - dy) / d
      contact(rx - radius * nx, ry - radius * ny, nx, ny, radius + skin - d)
    }
    for (const p of gridPanels) {
      endpoint(p.ax, p.ay, p.skin)
      endpoint(p.bx, p.by, p.skin)
    }
  }

  // Iterate accumulated normal and Coulomb friction impulses together so
  // simultaneous contacts share the load without applying restitution twice.
  function solve(p: Contact) {
    const { nx, ny, rn, rt } = p
    const vn = vx * nx + vy * ny + omega * rn
    const j = max(-p.normal, (p.target - vn) / (1 + (rn * rn) / inertia))
    p.normal += j
    const vt = -vx * ny + vy * nx + (omega + (rn * j) / inertia) * rt
    const limit = 0.52 * p.normal
    const f = clamp(p.friction - vt / (1 + (rt * rt) / inertia), -limit, limit) - p.friction
    p.friction += f
    vx += nx * j - ny * f
    vy += ny * j + nx * f
    omega += (rn * j + rt * f) / inertia
    const torque = p.patch * p.normal
    const r = clamp(p.rolling - omega * inertia, -torque, torque) - p.rolling
    p.rolling += r
    omega += r / inertia
  }

  const maxSteps = Math.round(maxSeconds / dt)
  while (frames.length <= maxSteps) {
    vy -= (gravity * dt) / 2
    x += vx * dt
    y += vy * dt
    roll += omega * dt
    vy -= (gravity * dt) / 2
    detect()
    if (contacts.length) {
      for (let pass = 0; pass < 16; pass++) for (const p of contacts) solve(p)
    }
    quiet = contacts.length && hypot(vx, vy, omega * 0.121) < 0.01 ? quiet + 1 : 0
    if (quiet >= 20) vx = vy = omega = 0
    save()
    if (quiet >= 20) break
  }

  const end = frames.at(-1)!
  const localX = end.x - origin
  const scored =
    quiet >= 20 &&
    localX >= [0.8062, 0.3627, 0][row] &&
    localX <= [1.238, 0.7945, 0.3571][row] &&
    abs(end.y - rest - 0.121) < 0.003
  function at(seconds: number): State {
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
  return { at, duration: (frames.length - 1) * dt, impacts, scored }
}
