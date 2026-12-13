import { clearance, otherHalf, type Robot, type Forecast } from './avoidance'
import { FINAL_ALIGNMENT } from './approach'
import { collide, type Body } from './bumperContact'
import { DockTracker, startAtContact, type Point } from './contactTracking'
import { BUMPER, clamp, extent, fk, grip, inside, type Config, type Pose } from './kinematics'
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
  return at(t).map((r, i) => ({ ...r, omega: before[i] ? turn(r.yaw - before[i].yaw) / step : 0 }))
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
function follow(previous: Body, goal: Body, dt: number, dock = false) {
  const dx = goal.x - previous.x,
    dz = goal.z - previous.z,
    da = turn(goal.yaw - previous.yaw)
  // On the final correction use the stopping distance, so the chassis
  // brakes into the target instead of creeping along the last few cm.
  const gainP = dock ? min(14, Math.sqrt(9 / max(0.001, hypot(dx, dz)))) : 4.8
  const vx = goal.vx + clamp(gainP * dx, -2, 2),
    vz = goal.vz + clamp(gainP * dz, -2, 2)
  const limit = min(1, 5.12 / max(0.001, hypot(vx, vz)))
  const ax = vx * limit - previous.vx,
    az = vz * limit - previous.vz
  const gain = min(1, (5.7 * dt) / max(0.001, hypot(ax, az)))
  const out = body(previous, goal.mass, goal.half)
  out.vx += ax * gain
  out.vz += az * gain
  const turnRate = dock ? clamp(da * 12, -Math.sqrt(20 * abs(da)), Math.sqrt(20 * abs(da))) : da * 5
  out.omega += clamp(goal.omega + turnRate - out.omega, -12 * dt, 12 * dt)
  out.x += out.vx * dt
  out.z += out.vz * dt
  out.yaw += out.omega * dt
  if (
    hypot(goal.x - out.x, goal.z - out.z) < 0.001 &&
    abs(turn(goal.yaw - out.yaw)) < 0.001 &&
    hypot(goal.vx - out.vx, goal.vz - out.vz) < 0.05 &&
    abs(out.omega - goal.omega) < 0.05
  )
    return { ...goal }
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

type Frame = { own: Body; peers: Body[]; last?: Impact; split?: { fraction: number; frame: Frame } }

// Keep the solved trajectory independent of the planner's closures. Phase
// indices identify postponed reaches on a separately reconstructed plan.
export type ContactData = {
  from: number
  start: number
  times: number[]
  frames: Frame[]
  delayed: number[]
  unaligned: number
  maxOffset: number
  last?: Impact
}

// At a fast corner strike, the nearest bumper face can change within
// one step. Both solved endpoints can be clear while the interpolated
// corners overlap. Split just that step to resolve the incoming face.
function clippedCorner(prior: Body[], bodies: Body[]) {
  const a = bodies[0]
  for (let i = 1; i < bodies.length; i++) {
    const b = bodies[i]
    if (!prior[i] || abs(a.x - b.x) > 1.4 || abs(a.z - b.z) > 1.4 || clearance(a, b) > 0.06)
      continue
    for (const u of [0.5, 0.25, 0.75]) {
      if (clearance(interpolate(prior[0], a, u), interpolate(prior[i], b, u)) < -0.0015) return u
    }
  }
  return 0
}

class World {
  private poses?: Body[]
  private previous: (Body | undefined)[] = []
  last?: Impact
  advance(
    own: Body,
    peers: Motion[],
    time: number,
    dt: number,
    live = false,
    waypoint?: Point,
  ): Frame {
    const goals = [own, ...peers.map((p) => body(p))]
    const bodies = goals.map((g, i) => {
      const prior = this.previous[i]
      if (!prior || (live && i === 0)) return { ...g }
      return follow(
        prior,
        i === 0 && waypoint ? { ...g, ...waypoint } : g,
        dt,
        i === 0 && !g.vx && !g.vz,
      )
    })
    // A newly selected tape may already intersect the measured chassis.
    // Initialize it at contact without moving the starting pose of 1414.
    if (!live && !this.previous.length)
      for (let i = 1; i < bodies.length; i++) {
        const peer = bodies[i]
        if (clearance(own, peer) < 0) startAtContact(own, peer)
      }
    let last = this.last
    for (let pass = 0; pass < 36; pass++) {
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
            (!last || time - last.time > 0.65 || hit.impulse > last.impulse)
          )
            last = { ...hit, time, index: j - 1 }
        }
      }
      if (!touched) break
      for (const b of bodies) walls(b)
      // Only a stack wedged against a rail needs extra constraint passes.
      if (pass >= 5 && !bodies.some((b, i) => i && clearance(bodies[0], b) < -0.001)) break
    }
    // Defer committing the trial contacts until the interval is clear.
    const before = this.poses
    const u = !live && before && dt === step && clippedCorner(before, bodies)
    if (before && u) {
      const [mid, ...others] = goals.map((g, i) =>
        before[i] && !this.previous[i] ? interpolate(before[i], g, u) : g,
      )
      const frame = this.advance(mid, others, time - dt * (1 - u), dt * u, false, waypoint)
      const end = this.advance(own, peers, time, dt * (1 - u), false, waypoint)
      end.split = { fraction: u, frame }
      return end
    }
    this.last = last
    this.poses = bodies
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
  private current?: Frame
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

// Only the arm and its roller feed need a clear window. The chassis can
// continue following the approach even when the reach must be postponed.
function dockingWindows(p: Plan) {
  const docks = []
  for (const [i, phase] of p.phases.entries()) {
    const pickup = phase.name === 'Intake'
    const score = phase.name === 'Place'
    const returning = phase.name === 'Approach' && phase.end === p.total
    if (!pickup && !score && !returning) continue
    const previous = p.phases[i - 1]
    const reach = previous && ['Approach', 'Deploy'].includes(previous.name) ? previous : phase
    const next = p.phases[i + 1]
    const end = next && ['Grip', 'Release'].includes(next.name) ? next.end : phase.end
    docks.push({
      begin: pickup && !p.incoming ? min(reach.start, p.feedStart) : reach.start,
      stop: reach.approach?.stop ?? reach.start,
      end,
      loaded: score,
      reach,
    })
  }
  return docks
}

// Run the same solver on the planned path. A small broad-phase margin
// between 25 ms probes covers a pair's maximum closing distance to the
// nearest sample. Clear legs retain their exact IK and timing, bit for bit.
export function contactReplay(p: Plan, at: Forecast, from = 0, sink?: (data: ContactData) => void) {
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
  const docks = dockingWindows(p).filter((d) => d.end > start)
  // A late hit can invalidate a reach that started before the first
  // broad-phase probe. Only the unplayed part of the plan is editable.
  if (docks.length) start = max(from, min(start, docks[0].begin - step))
  const world = new World(),
    frames: Frame[] = []
  const times: number[] = []
  const mass = [massOf(p.c, false), massOf(p.c, true)]
  const delayed: number[] = []
  let contact = false,
    maxOffset = 0,
    unaligned = Infinity
  let tau = start,
    rate = 1
  function advance(command: Body, waypoint?: Point) {
    const t = start + frames.length * step
    times.push(tau)
    const peers = reference(at, t)
    if (!frames.length && peers.some((b) => clearance(command, b) < 0)) contact = true
    const frame = world.advance(command, peers, t, step, false, waypoint)
    frames.push(frame)
    const b = frame.own
    const delta = hypot(b.x - command.x, b.z - command.z)
    const angle = abs(turn(b.yaw - command.yaw))
    const disturbed =
      delta > 1e-8 ||
      angle > 1e-8 ||
      hypot(b.vx - command.vx, b.vz - command.vz) > 1e-6 ||
      abs(b.omega - command.omega) > 1e-6
    if (disturbed || frame.last) contact = true
    maxOffset = max(maxOffset, delta)
    return { t, delta, angle, disturbed }
  }
  // Slow the reference for lost ground without slowing any free body.
  function track(moving: boolean, speed: number, delta: number, angle: number) {
    const want =
      moving && speed < 3.95 ? 1 - clamp((max(delta, 0.3 * angle) - 0.01) * 1.75, 0, 0.79) : 1
    rate = moving ? rate + clamp(want - rate, -2.6 * step, 1.8 * step) : 1
  }
  function travel(until: number) {
    while (tau < until) {
      const s = p.sample(tau)
      const command = robot(p, tau, mass[+s.held])
      command.vx *= rate
      command.vz *= rate
      command.omega *= rate
      const { delta, angle } = advance(command)
      const moving = ['To pickup', 'Drive', 'Return', 'Strafe'].includes(s.phase.name)
      track(moving, s.speed, delta, angle)
      tau += rate * step
    }
  }
  for (const dock of docks) {
    travel(dock.begin)
    const hold = times.at(-1) ?? tau
    const arrival = frames.length
    const committed = from > dock.begin && !inside(p.sample(from).q, p.c.piece, dock.loaded)
    const stop = robot(p, dock.stop, mass[+dock.loaded])
    stop.vx = stop.vz = stop.omega = 0
    const tracker = new DockTracker()
    // The original overlap may have stretched a short wrist motion over
    // several metres of driving. Once parked, replay it at its checked
    // joint speed. A feed already sliding down the chute keeps real time.
    const reach = dock.reach
    const blend = reach.approach
    const retryRate = blend ? blend.span / blend.duration : 1
    const freeUntil = min(
      reach.start + (blend?.span ?? 0),
      dock.loaded || p.incoming ? Infinity : p.feedStart,
    )
    let pending = arrival,
      driving = tau,
      retry = false
    // The reach may overlap the final braking ramp. If interrupted, keep
    // that ramp, but reserve an uninterrupted aligned interval for the arm
    // at the stop. Only the uncommitted arm samples are rescheduled. The
    // chassis, peers, impacts and flight all keep their original wall time.
    while (tau < dock.end) {
      const command = driving < dock.stop ? robot(p, driving, stop.mass) : stop
      const moving = driving < dock.stop - FINAL_ALIGNMENT
      const speed = hypot(command.vx, command.vz)
      if (moving) {
        command.vx *= rate
        command.vz *= rate
        command.omega *= rate
      }
      const last = frames.at(-1)
      const waypoint =
        retry && driving >= dock.stop && last
          ? tracker.steer(start + frames.length * step, last.own, last.peers, command)
          : undefined
      const { t, disturbed, delta, angle } = advance(command, waypoint)
      track(moving, speed, delta, angle)
      if (disturbed || (retry && driving < dock.stop)) {
        // A change of recording cannot undo an already exposed arm.
        if (committed) {
          unaligned = t
          break
        }
        times.fill(hold, pending)
        pending = frames.length
        tau = hold
        retry = true
        // Leave a finite prefix for the planner if the dock stays blocked.
        if ((pending - arrival) * step > 20) {
          unaligned = t
          break
        }
      } else if (retry && retryRate > 1 && tau >= reach.start && tau < freeUntil) {
        tau += step + min(step * (retryRate - 1), max(0, freeUntil - tau - step))
      } else tau += rate * step
      driving = min(dock.stop, driving + rate * step)
    }
    if (retry) delayed.push(p.phases.indexOf(dock.reach))
    if (Number.isFinite(unaligned)) break
    rate = 1
  }
  if (!Number.isFinite(unaligned)) travel(p.total + step)
  if (!contact) return
  const data = { from, start, times, frames, delayed, unaligned, maxOffset, last: world.last }
  sink?.(data)
  return restoreContact(p, data)
}

// Use the same playback code for local solves and worker results.
export function restoreContact(p: Plan, data: ContactData) {
  const { from, start, times, frames, delayed, unaligned, maxOffset, last } = data
  const mass = [massOf(p.c, false), massOf(p.c, true)]
  // Preserve exact event boundaries through the inverse interpolation.
  // One ulp before a grab is an unheld piece, one ulp before drop is Place.
  const events = new Map<number, number>()
  const lastNominal = times.at(-1)!
  const waiting = times.at(-2) === lastNominal
  function clock(t: number) {
    if (t <= start) return t
    const event = events.get(t)
    if (event !== undefined) return event
    const f = clamp((t - start) / step, 0, times.length - 1),
      i = Math.floor(f)
    return times[i] + (times[min(i + 1, times.length - 1)] - times[i]) * (f - i)
  }
  function elapsed(t: number) {
    if (t < start || !Number.isFinite(t)) return t
    // When the recording ends during a hold, the event at the far
    // end of that hold (e.g. Deploy on a parked start) never happened.
    if (t > lastNominal || (waiting && t === lastNominal)) return Infinity
    let a = 0,
      b = times.length - 1
    while (b - a > 1) {
      const j = (a + b) >> 1
      if (times[j] > t) b = j
      else a = j
    }
    const duration = times[b] - times[a]
    const wall = start + step * (duration ? a + (t - times[a]) / duration : b)
    events.set(wall, t)
    return wall
  }
  function sample(t: number) {
    if (t < start) return
    const f = clamp((t - start) / step, 0, frames.length - 1),
      i = Math.floor(f)
    let a = frames[i],
      b = frames[min(i + 1, frames.length - 1)],
      u = f - i
    // Interpolate through the actual contact point on split steps.
    if (a !== b && b.split) {
      const { fraction, frame } = b.split
      if (u < fraction) {
        b = frame
        u /= fraction
      } else {
        a = frame
        u = (u - fraction) / (1 - fraction)
      }
    }
    const own = interpolate(a.own, b.own, u)
    // A late impact defers the transfer itself. Only an uninterrupted
    // reach can change mass, and only at its actual handoff instant.
    own.mass = mass[+(!p.missed && t >= grab && t < drop)]
    return {
      own,
      peers: a.peers.map((v, j) => interpolate(v, b.peers[j] ?? v, u)),
      last: a.last,
    }
  }
  const total = min(elapsed(p.total), start + (frames.length - 1) * step)
  const preloaded = p.req.mode === 'score'
  const release =
      preloaded || (p.incoming && p.feedStart <= from) ? p.feedStart : elapsed(p.feedStart),
    grab = preloaded ? p.grab : elapsed(p.grab),
    drop = elapsed(p.drop),
    free = elapsed(p.free)
  const captureClock = (t: number, nominal: number) =>
    p.incoming && t >= release && nominal < p.intakeStart
      ? min(p.intakeStart, p.feedStart + (t - release))
      : nominal
  const scheduled = p.phases.map((ph, index) => ({
    ...ph,
    start: elapsed(ph.start),
    end: min(total, elapsed(ph.end)),
    approach:
      ph.approach && !delayed.includes(index)
        ? { ...ph.approach, stop: elapsed(ph.approach.stop) }
        : undefined,
    at: (t: number) => resolved(t).q,
    yaw: (t: number) => resolved(t).yaw,
    speed: (t: number) => resolved(t).speed,
  }))
  // A robot already parked at its target may have no preceding drive
  // phase in which to wait. Keep the first reach and its feed on one clock.
  const phases = scheduled.filter((ph) => ph.start < total)
  const first = scheduled[0]
  if (first.start > 0)
    phases.unshift({
      ...first,
      name: 'Yield',
      start: 0,
      end: min(first.start, total),
      approach: undefined,
    })
  function resolved(t: number): ReturnType<Plan['sample']> {
    const nominal = clock(t),
      s = p.sample(nominal),
      physical = sample(t)
    s.phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
    if (!physical) return s
    // Time lost by the chassis cannot slow an already airborne cube.
    const flightTime = captureClock(t, nominal)
    if (flightTime !== nominal) {
      const free = p.sample(flightTime)
      s.cargo = free.cargo
      s.roll = free.roll
      s.cargoYaw = free.cargoYaw
      s.bank = free.bank
      s.face = free.face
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
      at: (t) => capture.at(captureClock(t, clock(t))),
    },
    total,
    flight:
      Number.isFinite(unaligned) && !Number.isFinite(free)
        ? { ...p.flight, scored: false }
        : p.flight,
    drop,
    settled: elapsed(p.settled),
    deploy: elapsed(p.deploy),
    stowed: elapsed(p.stowed),
    free,
    feedStart: release,
    intakeStart: preloaded ? p.intakeStart : elapsed(p.intakeStart),
    grab,
    driveStart: elapsed(p.driveStart),
    forces: (t) => {
      const original = p.forces(clock(t)),
        physical = sample(t)
      if (!physical) return original
      const b = physical.own
      return { ...original, wheels: swerve(b, b.yaw), speed: hypot(b.vx, b.vz) }
    },
  }
  return { sample, plan, aligned: unaligned === Infinity, unaligned, maxOffset, last }
}
