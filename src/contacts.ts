import { clearance, otherHalf, type Robot, type Forecast } from './avoidance'
import { collide, type Body } from './bumperContact'
import { BUMPER, clamp, extent, fk, grip, type Config, type Pose } from './kinematics'
import { fieldClear, fitField } from './navigation'
import { swerve, weights } from './physics'
import type { Plan } from './motion'
import type { Driver } from './drive'

const { abs, atan2, cos, sin, hypot, min, max } = Math
const turn = (a: number) => atan2(sin(a), cos(a))
const step = 1 / 180
type Motion = Robot & { omega: number }
type Impact = {
  time: number
  index: number
  impulse: number
  closing: number
  x: number
  z: number
}
const massOf = (c: Config, held: boolean) => weights(c, held).reduce((sum, m) => sum + m, 0)
function body(r: Motion, mass = 54, half = otherHalf): Body {
  return { ...r, mass, half }
}
function reference(at: Forecast, t: number) {
  const before = at(t - step)
  return at(t).map((r, i) => ({ ...r, omega: turn(r.yaw - before[i].yaw) / step }))
}
function robot(p: Plan, t: number, mass: number) {
  const { q, yaw } = p.sample(t),
    a = p.sample(t - step / 2),
    b = p.sample(t + step / 2)
  return body(
    {
      x: q[3],
      z: q[4],
      yaw,
      vx: (b.q[3] - a.q[3]) / step,
      vz: (b.q[4] - a.q[4]) / step,
      omega: turn(b.yaw - a.yaw) / step,
    },
    mass,
    BUMPER,
  )
}

// Track error relative to the unmodified Zebra data. Exact tracking requires
// no integration until contact. The perturbed robot uses limited traction to
// recover its line instead of snapping back to a recorded pose on the next tick.
function follow(previous: Body, goal: Body, dt: number) {
  const dx = goal.x - previous.x,
    dz = goal.z - previous.z,
    da = turn(goal.yaw - previous.yaw)
  const vx = goal.vx + clamp(4.8 * dx, -2, 2),
    vz = goal.vz + clamp(4.8 * dz, -2, 2)
  const limit = min(1, 5.12 / max(0.001, hypot(vx, vz)))
  const ax = vx * limit - previous.vx,
    az = vz * limit - previous.vz
  const gain = min(1, (5.7 * dt) / max(0.001, hypot(ax, az)))
  const out = body(previous, goal.mass, goal.half)
  out.vx += ax * gain
  out.vz += az * gain
  out.omega += clamp(goal.omega + da * 5 - out.omega, -12 * dt, 12 * dt)
  out.x += out.vx * dt
  out.z += out.vz * dt
  out.yaw += out.omega * dt
  if (
    hypot(goal.x - out.x, goal.z - out.z) < 0.001 &&
    abs(turn(goal.yaw - out.yaw)) < 0.001 &&
    hypot(goal.vx - out.vx, goal.vz - out.vz) < 0.05 &&
    abs(out.omega - goal.omega) < 0.05
  )
    return goal
  return out
}
function walls(b: Body) {
  const r = (extent(b.yaw) * b.half) / BUMPER
  if (fieldClear(b.x, b.z, r)) return
  const { x, z } = b
  fitField(b, r)
  const dx = b.x - x,
    dz = b.z - z
  const into = min(0, (b.vx * dx + b.vz * dz) / max(1e-14, dx * dx + dz * dz))
  b.vx -= into * dx
  b.vz -= into * dz
}

class World {
  private previous: (Body | undefined)[] = []
  last?: Impact
  advance(own: Body, peers: Motion[], time: number, dt: number, live = false) {
    const goals = [own, ...peers.map((p) => body(p))]
    const bodies = goals.map((g, i) => {
      const prior = this.previous[i]
      return prior && !(live && i === 0) ? follow(prior, g, dt) : { ...g }
    })
    for (let pass = 0; pass < 6; pass++) {
      let touched = false
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i]
        if (this.previous[i]) walls(a)
        for (let j = i + 1; j < bodies.length; j++) {
          const hit = collide(a, bodies[j])
          if (!hit) continue
          touched = true
          if (
            !i &&
            hit.impulse > 4 &&
            (!this.last || time - this.last.time > 0.65 || hit.impulse > this.last.impulse)
          )
            this.last = { ...hit, time, index: j - 1 }
        }
      }
      if (!touched) break
      for (const b of bodies) walls(b)
    }
    this.previous = bodies.map((b, i) => {
      const g = goals[i]
      return b.x !== g.x ||
        b.z !== g.z ||
        b.yaw !== g.yaw ||
        b.vx !== g.vx ||
        b.vz !== g.vz ||
        b.omega !== g.omega
        ? b
        : undefined
    })
    return { own: bodies[0], peers: bodies.slice(1), last: this.last }
  }
}

// Manual control feeds impulses back into the next motor solve, including
// when 1414 is stationary and a crossing robot is the one that hits it.
export class LiveContact {
  private world = new World()
  private current?: ReturnType<World['advance']>
  get last() {
    return this.current?.last
  }
  get peers() {
    return this.current?.peers
  }
  advance(driver: Driver, c: Config, at: Forecast, t: number, dt: number) {
    const incoming = body({ ...driver.pose, ...driver.twist }, massOf(c, driver.held), BUMPER)
    this.current = this.world.advance(incoming, reference(at, t), t, dt, true)
    const { x, z, yaw, vx, vz, omega } = this.current.own
    if (
      x === incoming.x &&
      z === incoming.z &&
      vx === incoming.vx &&
      vz === incoming.vz &&
      omega === incoming.omega
    )
      return
    driver.moved = true
    driver.pose = { x, z, yaw }
    driver.twist = { vx, vz, omega }
    driver.wheels = swerve(driver.twist, yaw)
  }
}

function interpolate(a: Body, b: Body, u: number): Body {
  const result = {
    x: a.x + u * (b.x - a.x),
    z: a.z + u * (b.z - a.z),
    yaw: a.yaw + u * turn(b.yaw - a.yaw),
    vx: a.vx + u * (b.vx - a.vx),
    vz: a.vz + u * (b.vz - a.vz),
    omega: a.omega + u * (b.omega - a.omega),
    mass: a.mass,
    half: a.half,
  }
  // The support radius is nonlinear in yaw. A straight interpolation
  // between two wall contacts can put a rotating corner outside the rail.
  walls(result)
  return result
}

// Run the same solver on the planned path. A small broad-phase margin
// between 25 ms probes covers a pair's maximum closing distance to the
// nearest sample. Clear legs retain their exact IK and timing, bit for bit.
export function contactReplay(p: Plan, at: Forecast, from = 0) {
  let start = Infinity
  for (let t = from; t <= p.total + 0.025; t += 0.025) {
    const s = p.sample(t),
      q = { x: s.q[3], z: s.q[4], yaw: s.yaw }
    if (at(t).some((b) => clearance(q, b) < 0.18)) {
      start = max(from, t - 0.03)
      break
    }
  }
  if (!Number.isFinite(start)) return
  const world = new World(),
    frames: ReturnType<World['advance']>[] = []
  const times: number[] = []
  const mass = [massOf(p.c, false), massOf(p.c, true)]
  let contact = false,
    maxOffset = 0,
    unaligned = Infinity
  let tau = start,
    rate = 1
  for (let i = 0; tau <= p.total + step && i < (p.total - start + 6) / step; i++) {
    const t = start + i * step,
      s = p.sample(tau)
    times.push(tau)
    const command = robot(p, tau, mass[+s.held])
    command.vx *= rate
    command.vz *= rate
    command.omega *= rate
    const frame = world.advance(command, reference(at, t), t, step)
    frames.push(frame)
    const b = frame.own
    const delta = hypot(b.x - command.x, b.z - command.z)
    const angle = abs(turn(b.yaw - command.yaw))
    if (delta > 1e-8 || angle > 1e-8 || frame.last) contact = true
    maxOffset = max(maxOffset, delta)
    // A glancing blow can lose ground along the reference spline. Move
    // its clock with progress so a delayed robot can still square up before
    // extending the intake. The replay clock and the other robots keep going.
    const travel = ['To pickup', 'Drive', 'Return', 'Strafe', 'Approach', 'Deploy'].includes(
      s.phase.name,
    )
    const want =
      travel && s.speed < 3.95 ? 1 - clamp((max(delta, 0.3 * angle) - 0.01) * 1.75, 0, 0.79) : 1
    rate += clamp(want - rate, -2.6 * step, 1.8 * step)
    tau += rate * step
    if (['Intake', 'Grip', 'Place', 'Release'].includes(s.phase.name)) {
      if (delta > 0.012 || angle > 0.012) unaligned = min(unaligned, t)
    }
  }
  if (!contact) return
  if (times.at(-1)! < p.total) unaligned = min(unaligned, start + (frames.length - 1) * step)
  function clock(t: number) {
    if (t <= start) return t
    const f = clamp((t - start) / step, 0, times.length - 1),
      i = Math.floor(f)
    return times[i] + (times[min(i + 1, times.length - 1)] - times[i]) * (f - i)
  }
  function elapsed(t: number) {
    if (t <= start || !Number.isFinite(t)) return t
    let a = 0,
      b = times.length - 1
    while (b - a > 1) {
      const j = (a + b) >> 1
      if (times[j] > t) b = j
      else a = j
    }
    return start + step * (a + (t - times[a]) / (times[b] - times[a]))
  }
  function sample(t: number) {
    if (t < start) return
    const f = clamp((t - start) / step, 0, frames.length - 1),
      i = Math.floor(f)
    const a = frames[i],
      b = frames[min(i + 1, frames.length - 1)]
    return {
      own: interpolate(a.own, b.own, f - i),
      peers: a.peers.map((v, j) => interpolate(v, b.peers[j], f - i)),
      last: a.last,
    }
  }
  const release = elapsed(p.feedStart)
  const phases = p.phases.map((ph) => ({
    ...ph,
    start: elapsed(ph.start),
    end: elapsed(ph.end),
    approach: ph.approach && { ...ph.approach, stop: elapsed(ph.approach.stop) },
    at: (t: number) => resolved(t).q,
    yaw: (t: number) => resolved(t).yaw,
    speed: (t: number) => resolved(t).speed,
  }))
  function resolved(t: number): ReturnType<Plan['sample']> {
    const s = p.sample(clock(t)),
      physical = sample(t)
    s.phase = phases[p.phases.indexOf(s.phase)]
    if (!physical) return s
    // Time lost by the chassis cannot slow an already airborne cube.
    if (p.incoming && t >= release && clock(t) < p.intakeStart) {
      const free = p.sample(min(p.intakeStart, p.feedStart + t - release))
      s.cargo = free.cargo
      s.roll = free.roll
      s.cargoYaw = free.cargoYaw
    }
    const b = physical.own
    const q: Pose = [s.q[0], s.q[1], s.q[2], b.x, b.z]
    const f = fk(q, p.c.piece)
    const cargo = s.held
      ? [b.x + cos(b.yaw) * (f.x - b.x), f.y - grip(p.c.piece), b.z + sin(b.yaw) * (f.x - b.x)]
      : s.cargo
    return {
      ...s,
      q,
      f,
      yaw: b.yaw,
      cargo,
      cargoYaw: s.held ? b.yaw : s.cargoYaw,
      speed: hypot(b.vx, b.vz),
    }
  }
  const capture = p.capture
  const plan: Plan = {
    ...p,
    sample: resolved,
    phases,
    capture: capture && {
      ...capture,
      drop: elapsed(capture.drop),
      impact: elapsed(capture.impact),
      settled: elapsed(capture.settled),
      at: (t) => capture.at(clock(t)),
    },
    total: elapsed(p.total),
    drop: elapsed(p.drop),
    settled: elapsed(p.settled),
    deploy: elapsed(p.deploy),
    stowed: elapsed(p.stowed),
    free: elapsed(p.free),
    feedStart: release,
    intakeStart: elapsed(p.intakeStart),
    grab: elapsed(p.grab),
    driveStart: elapsed(p.driveStart),
    forces: (t) => {
      const original = p.forces(clock(t)),
        physical = sample(t)
      if (!physical) return original
      const b = physical.own
      return { ...original, wheels: swerve(b, b.yaw), speed: hypot(b.vx, b.vz) }
    },
  }
  return { sample, plan, aligned: unaligned === Infinity, unaligned, maxOffset, last: world.last }
}
