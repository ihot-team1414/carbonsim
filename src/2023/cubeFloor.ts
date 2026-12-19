import { Euler, Quaternion, Vector3 } from 'three'
import type { Forecast, Robot } from './avoidance'
import type { Body } from './bumperContact'
import type { Driver } from './drive'
import { FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X } from './fieldLayout'
import { BUMPER, clamp, grip, type Config } from './kinematics'
import type { Plan } from './motion'
import { cubeBumpers } from './cubeBumpers'
import { restingFrame } from './cubeThrow'
import { cubeBody, support } from './cubeTumble'
import { releasedCube } from './throwTraffic'

const { abs, atan2, cos, max, min, sin } = Math
const half = grip('cube')
type Loose = NonNullable<Config['loose']>
type Chassis = Robot & Partial<Pick<Body, 'half' | 'omega'>>
type Probe = ReturnType<typeof cubeBumpers>

// Keep the orientation in the original printed frame while moving. On
// sleep relabel the upper face for a level grip without rotating the print.
function restingBody(pose: Loose) {
  const q = new Quaternion().setFromEuler(new Euler(pose.bank ?? 0, -pose.yaw, pose.roll, 'YZX'))
  if (pose.printFrame) q.multiply(new Quaternion(...pose.printFrame))
  return cubeBody({
    p: new Vector3(pose.x, pose.y + half, pose.z),
    q,
    v: new Vector3(),
    spin: new Vector3(),
    restitution: 0.35,
  })
}

class FloorCube {
  body: ReturnType<typeof cubeBody>
  moving = false
  lost = false
  constructor(readonly pose: Loose) {
    this.body = restingBody(pose)
  }

  snapshot() {
    const { p, q, v, spin, quiet } = this.body
    const motion = {
      p: p.clone(),
      q: q.clone(),
      v: v.clone(),
      spin: spin.clone(),
      restitution: 0.35,
    }
    const original = { ...this.pose }
    const { moving, lost } = this
    return () => {
      delete this.pose.bank
      delete this.pose.printFrame
      Object.assign(this.pose, original)
      this.body = cubeBody(motion, quiet)
      this.moving = moving
      this.lost = lost
    }
  }

  // A motionless cube needs no gravity solve. Bracket the first actual
  // contact before integrating the remainder of the crossing step.
  step(t: number, h: number, probe: Probe) {
    if (this.lost) return Infinity
    const { p, q } = this.body
    if (!this.moving) {
      const gap = probe(t, p, q)
      if (gap >= -1e-8) return gap
      let low = t - h,
        high = t
      while (high - low > 1e-7) {
        const mid = 0.5 * (low + high)
        if (probe(mid, p, q) <= 0) high = mid
        else low = mid
      }
      this.moving = true
      h = t - high
      if (this.body.advance(high, 0, probe) === -Infinity) this.lost = true
    }
    if (!this.lost && h && this.body.advance(t, h, probe) === -Infinity) this.lost = true
    if (this.lost) {
      // Save the terminal contact even if a single seek skipped the
      // entire shove. Otherwise the pose depends on the last drawn frame.
      this.publish()
      this.moving = false
      return Infinity
    }
    if (this.body.sleeping) {
      const { face, rest } = restingFrame(q)
      const print = face.clone().invert()
      this.body.v.set(0, 0, 0)
      this.body.spin.set(0, 0, 0)
      p.y = half
      q.multiplyQuaternions(rest, print)
      // Release residual wall compression only once the cube is level.
      // X and Z then have equal support. Round it outward so reconstructing
      // the printed corners from yaw cannot put them back across a wall.
      const side = support(q, true) + 2 * Number.EPSILON
      p.x = clamp(p.x, HIGH_X + side, GRID - side)
      p.z = clamp(p.z, FIELD_MIN_Z + side, FIELD_MAX_Z - side)
      Object.assign(this.pose, {
        x: p.x,
        y: 0,
        z: p.z,
        yaw: -2 * atan2(rest.y, rest.w),
        roll: 0,
        bank: 0,
        printFrame: print.toArray(),
      })
      this.moving = false
    }
    return 0
  }

  publish() {
    if (!this.moving) return
    const { p, q } = this.body
    const { x: bank, y, z: roll } = new Euler().setFromQuaternion(q, 'YZX')
    Object.assign(this.pose, {
      x: p.x,
      y: max(p.y, support(q)) - half,
      z: p.z,
      yaw: -y,
      roll,
      bank,
      printFrame: undefined,
    })
  }
}

// The robot solver already owns the chassis impulses. Use its actual
// post-contact poses as kinematic surfaces, including 1414's wider pads.
type Physical = { sample(t: number): { own: Body; peers: Body[] } | undefined }
function replayWorld(plan: Plan, impacts?: Physical, fallback?: Forecast): Forecast {
  return (t) => {
    const frame = impacts?.sample(t)
    if (frame) return [...frame.peers, frame.own]
    const s = plan.sample(t),
      prev = plan.sample(t - 0.001)
    const turn = s.yaw - prev.yaw
    const own: Chassis = {
      x: s.q[3],
      z: s.q[4],
      yaw: s.yaw,
      half: BUMPER,
      vx: (s.q[3] - prev.q[3]) * 1000,
      vz: (s.q[4] - prev.q[4]) * 1000,
      omega: atan2(sin(turn), cos(turn)) * 1000,
    }
    return [...(fallback?.(t) ?? []), own]
  }
}

type Playback = {
  cubes: FloorCube[]
  reset: (() => void)[]
  worlds: { start: number; at: Forecast }[]
  tick: number
  next: number
  probe: Probe
}

export class FloorCubes {
  readonly dropped = new Map<Loose, Config>()
  private bodies = new WeakMap<Loose, FloorCube>()
  private source?: { c: Config; cube: FloorCube }
  private playback?: Playback
  private previous?: Chassis[]
  private robots: Chassis[] = []
  private probe = cubeBumpers(() => this.robots)

  private get(pose: Loose) {
    let cube = this.bodies.get(pose)
    if (!cube) this.bodies.set(pose, (cube = new FloorCube(pose)))
    return cube
  }
  moving(pose?: Loose) {
    return !!pose && !!this.bodies.get(pose)?.moving
  }
  lost(pose?: Loose) {
    return !!pose && !!this.bodies.get(pose)?.lost
  }
  get rolling() {
    for (const pose of this.dropped.keys()) if (this.moving(pose)) return true
    return false
  }
  reset() {
    this.dropped.clear()
    this.bodies = new WeakMap()
    this.source = this.previous = this.playback = undefined
  }

  // The next pass owns a different body. Hand the old one to the floor
  // at the last executed pose, even if it's still tumbling or was never
  // struck. A projected out-of-bounds event has no effect before its time.
  leaveThrow(p: Plan) {
    const flight = p.incoming
    const age = p.total - p.feedStart
    if (!flight || !p.lostThrow || age < 0) return
    if (p.req.deflection?.lost && age >= flight.duration) {
      if (p.c.loose) this.dropped.delete(p.c.loose)
      return
    }
    const { cargo: [x, y, z], cargoYaw: yaw, roll, bank } = flight.at(age)
    const pose = { x, y, z, yaw, roll, bank, printFrame: flight.printFrame(0), origin: p.c.loose?.origin ?? p.c.source }
    const loose = p.c.loose ? Object.assign(p.c.loose, pose) : pose
    const cube = new FloorCube(loose)
    if (age < flight.duration) {
      cube.body = cubeBody(releasedCube(p, p.total))
      cube.moving = true
      cube.publish()
    }
    this.bodies.set(loose, cube)
    this.dropped.set(loose, { ...p.c, loose, source: 'floor', feedError: 0 })
    return loose
  }

  // The previous cycle can share a moving, abandoned cube with several
  // later cycles. Keep its original impulses and any mid-cycle field edits.
  bookmark() {
    const dropped = new Map(this.dropped)
    const { playback, bodies } = this
    const poses = [...dropped.keys()].map(pose => ({ pose, start: { ...pose } }))
    return () => {
      this.reset()
      this.bodies = bodies
      for (const [pose, config] of dropped) this.dropped.set(pose, config)
      for (const { pose, start } of poses) Object.assign(pose, start)
      if (playback) {
        this.playback = playback
        for (const reset of playback.reset) reset()
        playback.next = 1
        this.seek(0)
      }
    }
  }

  // A new lap inherits the last displayed state, even mid-bounce. A field
  // switch keeps the executed prefix for reverse scrubbing. The pickup
  // target is exclusively owned by the plan until the grip or a miss.
  start(plan: Plan, impacts?: Physical, fallback?: Forecast, splice?: number) {
    this.source = this.previous = undefined
    if (!this.dropped.size) {
      this.playback = undefined
      return
    }
    const at = replayWorld(plan, impacts, fallback)
    if (this.playback && splice !== undefined) {
      const lap = this.playback
      this.seek(splice)
      while (lap.worlds.length && lap.worlds.at(-1)!.start >= splice) lap.worlds.pop()
      lap.worlds.push({ start: splice, at })
      lap.next = lap.tick + 1
      return
    }
    const cubes: FloorCube[] = []
    for (const [pose, c] of this.dropped)
      if (c.piece === 'cube' && pose !== plan.c.loose) cubes.push(this.get(pose))
    if (!cubes.length) {
      this.playback = undefined
      return
    }
    const worlds = [{ start: 0, at }]
    this.playback = {
      cubes,
      worlds,
      reset: cubes.map((cube) => cube.snapshot()),
      tick: 0,
      next: 1,
      probe: cubeBumpers((t) => (worlds.findLast((w) => w.start < t) ?? worlds[0]).at(t)),
    }
  }

  seek(seconds: number) {
    const lap = this.playback
    if (!lap) return
    const end = Math.floor(seconds * 1000 + 1e-8)
    if (end < lap.tick) {
      for (const reset of lap.reset) reset()
      lap.next = 1
    }
    while (lap.next <= end) {
      const t = lap.next / 1000
      let gap = Infinity
      for (const cube of lap.cubes) gap = min(gap, cube.step(t, 0.001, lap.probe))
      // Bound translation and rotating corners just as on a sleeping toss.
      // The next tick is independent of renderer cadence and seek length.
      const stride = max(1, min(25, Math.floor(gap * 100)))
      lap.next += stride
      // A different recording can put a new bumper nearby between two
      // sleeping probes. Replay exactly the first tick after that edit.
      if (stride > 1 && lap.worlds.length > 1) {
        const next = lap.worlds.find((w) => w.start >= t)
        if (next) lap.next = min(lap.next, Math.floor(next.start * 1000 + 1e-8) + 1)
      }
    }
    lap.tick = end
    for (const cube of lap.cubes) cube.publish()
  }

  // Driver.step calls this after each chassis substep, not just once per
  // draw. Interpolate the actual sweep across the shortest yaw arc.
  live(driver: Driver, c: Config, dt: number, peers: Chassis[] = []) {
    this.playback = undefined
    const active = !driver.held && !driver.placed && c.piece === 'cube' && c.source === 'floor'
    if (active && c.loose && !this.dropped.has(c.loose)) this.dropped.set(c.loose, c)
    if (active && !c.loose) {
      if (this.source?.c !== c) {
        const {
          cargo: [x, y, z],
          cargoYaw: yaw,
          roll,
        } = driver.sample(c)
        const pose: Loose = { x, y, z, yaw, roll, origin: 'floor' }
        this.source = { c, cube: this.get(pose) }
      }
    } else this.source = undefined
    if (!this.source && !this.dropped.size) {
      this.previous = undefined
      return c
    }
    const current = [...peers, { ...driver.pose, ...driver.twist, half: BUMPER }]
    const previous = this.previous
    this.previous = current
    if (!(dt > 0)) return c
    this.robots = current.map((b, i) => {
      const a = previous?.length === current.length ? previous[i] : undefined
      const angle = a ? b.yaw - a.yaw : 0
      if (!a || abs(b.x - a.x) + abs(b.z - a.z) > 16 * dt) return { ...b, omega: b.omega ?? 0 }
      return {
        ...b,
        vx: (b.x - a.x) / dt,
        vz: (b.z - a.z) / dt,
        omega: atan2(sin(angle), cos(angle)) / dt,
      }
    })
    const probe: Probe = (t, p, q, emit) => {
      for (let i = 0; i < current.length; i++) {
        const b = this.robots[i],
          end = current[i]
        b.x = end.x + (t - dt) * b.vx
        b.z = end.z + (t - dt) * b.vz
        b.yaw = end.yaw + (t - dt) * b.omega!
      }
      return this.probe(t, p, q, emit)
    }
    const n = Math.ceil(dt * 1000),
      h = dt / n
    const advance = (cube: FloorCube) => {
      if (!cube.moving && probe(dt, cube.body.p, cube.body.q) > 12 * dt) return
      for (let i = 1; i <= n; i++) cube.step(i * h, h, probe)
      cube.publish()
    }
    for (const [pose, piece] of this.dropped) if (piece.piece === 'cube') advance(this.get(pose))
    if (this.source) {
      const { cube } = this.source
      advance(cube)
      if (cube.moving || cube.lost) {
        const next = { ...c, loose: cube.pose, feedError: 0 }
        this.dropped.set(cube.pose, next)
        this.source = undefined
        return next
      }
    }
    return c
  }
}
