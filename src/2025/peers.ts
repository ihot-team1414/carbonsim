import { stop, type Twist } from '../../shared/physics'
import {
  BRANCHES,
  CAGES,
  CORAL_LENGTH,
  FACES,
  LENGTH,
  NETS,
  PROCESSORS,
  REEFS,
  REEF_FACE,
  STATIONS,
  WIDTH,
  heading,
  inBargeZone,
  inReefZone,
  other,
  sign,
  type Alliance,
  type BranchLevel,
  type Level,
  type StationBay,
  type XZ,
} from './field'
import { around, approach, follow, inside, legal, obstacles, route, spin, wrap } from './navigation'
import { inch, toField, turnToField } from './design'
import { Dice, squareGap, type Algae, type Coral, type Footprint, type Pieces } from './pieces'
import { HORN, TELEOP_START, type Barge } from './rules'
import { MASS, peerDrive } from './drivetrain'

const { PI, atan2, cos, hypot, max, min, sin } = Math

// Representative partners and rivals. They drive with the same solver and
// obey the same collisions, but their mechanisms are timers with seeded
// spread. These figures are estimates of ordinary event robots.
export type PeerSpec = {
  name: string
  pace: number
  load: number
  place: number
  accuracy: number
  levels: Level[]
  endgame: Barge
  algae: 'none' | 'net' | 'processor'
  defend?: boolean
  cage: number
  /** Starting offset from the field's middle along Z, in blue coordinates. */
  start: number
}
export const partners: PeerSpec[] = [
  {
    name: 'P1',
    pace: 0.82,
    load: 1.6,
    place: 1.7,
    accuracy: 0.9,
    levels: ['L3', 'L2', 'L4'],
    endgame: 'park',
    algae: 'none',
    cage: 0,
    start: 1.7,
  },
  {
    name: 'P2',
    pace: 0.74,
    load: 2.1,
    place: 1.7,
    accuracy: 0.88,
    levels: ['L1', 'L2'],
    endgame: 'park',
    algae: 'none',
    cage: 2,
    start: 0,
  },
]
export const rivals: PeerSpec[] = [
  {
    name: 'R1',
    pace: 0.9,
    load: 1.2,
    place: 1.4,
    accuracy: 0.9,
    levels: ['L4', 'L3', 'L2'],
    endgame: 'deep',
    algae: 'none',
    cage: 1,
    start: 1.9,
  },
  {
    name: 'R2',
    pace: 0.82,
    load: 1.6,
    place: 1.7,
    accuracy: 0.88,
    levels: ['L3', 'L2'],
    endgame: 'park',
    algae: 'net',
    cage: 0,
    start: -1.7,
  },
  {
    name: 'R3',
    pace: 0.86,
    load: 2,
    place: 1.7,
    accuracy: 0.86,
    levels: ['L1', 'L2'],
    endgame: 'park',
    algae: 'processor',
    cage: 2,
    start: 0,
  },
]

type Goal = { x: number; z: number; yaw: number }
type Task =
  | { kind: 'fetch'; bay: StationBay; along: number; asked: boolean }
  | { kind: 'place'; branch?: number; face: number; lat: number }
  | { kind: 'ball'; face: number }
  | { kind: 'net' }
  | { kind: 'processor' }
  | { kind: 'barge' }
  | { kind: 'defend' }
  | { kind: 'hold' }

// Velocity away from every bumper within reach and from nearby walls.
export function clearOut(own: XZ, others: readonly XZ[], speed: number) {
  let x = 0,
    z = 0
  const push = (dx: number, dz: number, gain: number) => {
    x += dx * gain
    z += dz * gain
  }
  for (const o of others) {
    const dx = own.x - o.x,
      dz = own.z - o.z,
      d = hypot(dx, dz)
    if (d > 0.05 && d < 1.7) push(dx / d, dz / d, (1.7 - d) * 1.2)
  }
  const wall = (gap: number, nx: number, nz: number) => {
    if (gap < 1) push(nx, nz, 1 - gap)
  }
  wall(own.x, 1, 0)
  wall(LENGTH - own.x, -1, 0)
  wall(own.z, 0, 1)
  wall(WIDTH - own.z, 0, -1)
  for (const side of ['blue', 'red'] as const) {
    for (const { center: c, inward: n } of STATIONS[side])
      wall((own.x - c.x) * n.x + (own.z - c.z) * n.z, n.x, n.z)
    const c = REEFS[side]
    const d = hypot(own.x - c.x, own.z - c.z)
    wall(d - 1.1, (own.x - c.x) / d, (own.z - c.z) / d)
  }
  const n = hypot(x, z)
  return n < 1e-6 ? { vx: 0, vz: 0 } : { vx: (x / n) * speed, vz: (z / n) * speed }
}

/** Two robots at the Reef need this much between their centres, even across a corner. */
export const elbow = 1.08
export type PeerWorld = {
  time: number
  pieces: Pieces
  bodies: readonly Footprint[]
  /** Branches and bays that others are already using. */
  claimed: { branches: ReadonlySet<number>; bays: ReadonlySet<string>; docks: readonly XZ[] }
  quarry?: Footprint
  /** Cage that 1414 has called for its climb. */
  reserved?: XZ
}

export class Peer {
  readonly body: Footprint
  readonly profile
  coral?: Coral
  algae?: Algae
  task: Task = { kind: 'hold' }
  action = 'Preload'
  climb = 0
  barge: Barge = 'none'
  mast = 0
  defending = false
  private timer = 0
  private path: XZ[] = []
  private nextRoute = 0
  private stuck = 0
  private retreat = 0
  private expect?: Coral
  private readonly dice: Dice
  private readonly climbs: boolean
  request: Twist = stop
  constructor(
    readonly side: Alliance,
    readonly slot: number,
    readonly spec: PeerSpec,
    seed: number,
    start: Goal,
  ) {
    this.dice = new Dice((seed ^ Math.imul(slot + 3, 0x9e3779b1)) >>> 0)
    this.profile = peerDrive(spec.pace)
    this.body = { ...stop, ...start, half: 17.3 * inch, mass: MASS }
    this.climbs = this.dice.next() < 0.75
  }
  get branch() {
    return this.task.kind === 'place' ? this.task.branch : undefined
  }
  /** Where this robot will stand at the Reef, as its drivers would call it. */
  get dock() {
    const { task } = this
    return task.kind === 'place' || task.kind === 'ball' ? this.reefSpot(task) : undefined
  }
  private reefSpot(task: Extract<Task, { kind: 'place' | 'ball' }>): Goal {
    const f = FACES[this.side][task.face]
    const lat = task.kind === 'place' ? task.lat : 0
    const c = REEFS[this.side]
    const r = REEF_FACE + this.body.half
    return {
      x: c.x + f.n.x * r + f.t.x * lat,
      z: c.z + f.n.z * r + f.t.z * lat,
      yaw: wrap(f.angle + PI),
    }
  }
  get bay() {
    return this.task.kind === 'fetch' ? this.task.bay + ':' + (this.task.along < 0 ? '-' : '+') : ''
  }

  private spread(mean: number) {
    return max(mean * 0.55, mean * (1 + this.dice.normal(0.25)))
  }
  private next(w: PeerWorld) {
    const { side, spec, body: b } = this
    this.timer = 0
    this.path = []
    if (w.time > HORN - (spec.endgame === 'park' ? 9 : 15)) {
      this.task = { kind: 'barge' }
      return
    }
    if (this.algae) {
      this.task = { kind: spec.algae === 'processor' ? 'processor' : 'net' }
      return
    }
    if (spec.defend && w.time > TELEOP_START + 12 && w.time < HORN - 32 && !this.coral) {
      this.task = { kind: 'defend' }
      this.defending = true
      return
    }
    this.defending = false
    if (this.coral) {
      // Room beside every spot at the Reef that the alliance has already called.
      const room = (face: number, lat: number) => {
        const p = this.reefSpot({ kind: 'place', face, lat })
        return w.claimed.docks.every((q) => hypot(q.x - p.x, q.z - p.z) > elbow)
      }
      const open = BRANCHES[side].filter(
        (q) =>
          spec.levels.includes(q.level) &&
          w.pieces.open(side, q) &&
          !w.claimed.branches.has(q.id) &&
          room(q.face, q.hand * 6.47 * inch),
      )
      const cost = (q: (typeof open)[number]) => {
        const n = FACES[side][q.face].n
        const c = REEFS[side]
        return (
          hypot(b.x - c.x - n.x * 1.4, b.z - c.z - n.z * 1.4) +
          spec.levels.indexOf(q.level as BranchLevel) * 1.6
        )
      }
      const best = open.reduce<(typeof open)[number] | undefined>(
        (a, q) => (!a || cost(q) < cost(a) ? q : a),
        undefined,
      )
      if (spec.levels[0] === 'L1' || !best) {
        const lat = this.dice.range(-0.2, 0.2)
        const free = FACES[side].filter((f) => room(f.id, lat))
        const face = (free.length ? free : FACES[side]).reduce((a, f) => {
          const c = REEFS[side]
          const d = (q: typeof f) => hypot(b.x - c.x - q.n.x * 1.4, b.z - c.z - q.n.z * 1.4)
          return d(f) < d(a) ? f : a
        })
        this.task = { kind: 'place', face: face.id, lat }
      } else
        this.task = {
          kind: 'place',
          branch: best.id,
          face: best.face,
          lat: best.hand * 6.47 * inch,
        }
      return
    }
    if (spec.algae !== 'none' && w.time > TELEOP_START && this.dice.next() < 0.4) {
      const faces = FACES[side].filter((f) => w.pieces.faceAlgae(side, f.id))
      if (faces.length) {
        this.task = { kind: 'ball', face: faces[Math.floor(this.dice.next() * faces.length)].id }
        return
      }
    }
    const options = ([0, 1] as const).flatMap((bay) =>
      [-0.45, 0.45].map((along) => ({ bay, along })),
    )
    const free = options.filter((o) => !w.claimed.bays.has(o.bay + ':' + (o.along < 0 ? '-' : '+')))
    const near = (o: (typeof options)[number]) => {
      const s = STATIONS[side][o.bay]
      return hypot(s.center.x + s.along.x * o.along - b.x, s.center.z + s.along.z * o.along - b.z)
    }
    // A lane with another robot in it is not worth queueing for.
    const cost = (o: (typeof options)[number]) => {
      const st = STATIONS[side][o.bay]
      const x = st.center.x + st.along.x * o.along + st.inward.x * 0.5,
        z = st.center.z + st.along.z * o.along + st.inward.z * 0.5
      const busy = w.bodies.some((q) => q !== b && hypot(q.x - x, q.z - z) < 0.85)
      return near(o) + (busy ? 4 : 0)
    }
    const pick = (free.length ? free : options).reduce((a, o) => (cost(o) < cost(a) ? o : a))
    this.task = { kind: 'fetch', ...pick, asked: false }
  }

  private goal(w: PeerWorld): Goal {
    const { side, task, body: b } = this
    const h = b.half
    switch (task.kind) {
      case 'fetch': {
        const s = STATIONS[side][task.bay]
        const r = h + 0.04
        return {
          x: s.center.x + s.inward.x * r + s.along.x * task.along,
          z: s.center.z + s.inward.z * r + s.along.z * task.along,
          yaw: s.yaw,
        }
      }
      case 'place':
      case 'ball':
        return this.reefSpot(task)
      case 'net': {
        const [lo, hi] = NETS[side].z
        return {
          x: LENGTH / 2 - sign(side) * 1.35,
          z: max(lo + 0.5, min(hi - 0.5, b.z)),
          yaw: heading(side, 0),
        }
      }
      case 'processor': {
        const p = PROCESSORS[side]
        return { x: p.x, z: p.z + p.inward.z * (h + 0.02), yaw: atan2(-p.inward.z, 0) }
      }
      case 'barge': {
        const c = CAGES[side][this.spec.cage]
        const climbs = this.spec.endgame === 'deep' && this.climbs
        // Line up outside the zone first, clear of the neighbouring Cages.
        const lined = Math.abs(b.z - c.z) < 0.12
        const inset = !lined ? 1.95 : climbs ? 0.05 : 0.58 + h - 0.24
        return { x: c.x - sign(side) * inset, z: c.z, yaw: heading(side, PI) }
      }
      case 'defend': {
        const q = w.quarry!
        // Sit between 1414 and the station it is most likely to use.
        const home = other(side)
        const s = STATIONS[home].reduce((a, o) =>
          hypot(o.center.x - q.x, o.center.z - q.z) < hypot(a.center.x - q.x, a.center.z - q.z)
            ? o
            : a,
        )
        const dx = s.center.x - q.x,
          dz = s.center.z - q.z,
          d = hypot(dx, dz) || 1
        const lead = min(1.1, d * 0.5)
        const p = { x: q.x + (dx / d) * lead + q.vx * 0.3, z: q.z + (dz / d) * lead + q.vz * 0.3 }
        return { ...p, yaw: atan2(q.z - b.z, q.x - b.x) }
      }
      case 'hold':
        return b
    }
  }

  decide(w: PeerWorld, dt: number, active: boolean) {
    const { side, body: b, spec } = this
    if (!active || this.climb > 0) {
      this.request = stop
      return
    }
    if (this.task.kind === 'hold') this.next(w)
    if (w.time > HORN - (spec.endgame === 'park' ? 9 : 15) && this.task.kind !== 'barge')
      this.next(w)
    if (this.task.kind === 'defend' && w.time > HORN - 32) this.next(w)
    const task = this.task
    if (task.kind === 'place' && task.branch !== undefined) {
      if (!w.pieces.open(side, BRANCHES[side][task.branch])) this.next(w)
    }
    if (task.kind === 'ball' && !w.pieces.faceAlgae(side, task.face)) this.next(w)
    const goal = this.goal(w)
    const d = hypot(goal.x - b.x, goal.z - b.z)
    const turn = wrap(goal.yaw - b.yaw)
    if (w.time > this.nextRoute || !this.path.length) {
      this.nextRoute = w.time + 0.2
      const crossing = task.kind === 'defend'
      const shapes = obstacles(side).filter((_, i) => i < 3 || (!crossing && i < 9))
      for (const o of w.bodies) {
        if (o === b) continue
        const p = { x: o.x + o.vx * 0.3, z: o.z + o.vz * 0.3 }
        const near = hypot(p.x - b.x, p.z - b.z)
        if (near > 3.5 || (crossing && o === w.quarry) || hypot(p.x - goal.x, p.z - goal.z) < 1)
          continue
        const ringed = around(p, min(1.02, max(0.6, near - 0.05)))
        if (!inside(b, ringed)) shapes.push(ringed)
      }
      if (w.reserved) {
        const lane = around({ x: w.reserved.x - sign(side) * 0.55, z: w.reserved.z }, 0.95)
        if (!inside(b, lane) && !inside(goal, lane)) shapes.push(lane)
      }
      this.path = route(b, goal, shapes)
    }
    this.path[this.path.length - 1] = { x: goal.x, z: goal.z }
    const pace = { speed: 4.6 * spec.pace, accel: 5.2 * spec.pace, gain: 5 }
    let v = d < 0.35 ? approach(b, goal, pace) : follow(b, this.path, pace)
    if (task.kind === 'defend') v = this.guard(w, v)
    // Yield to a robot straight ahead instead of ramming it.
    for (const o of w.bodies) {
      if (o === b || task.kind === 'defend') continue
      const dx = o.x - b.x,
        dz = o.z - b.z,
        r = hypot(dx, dz)
      if (r > 1.35) continue
      const closing = (v.vx * dx + v.vz * dz) / r
      if (closing > 0) {
        const cut = closing * min(1, max(0, (1.35 - r) / 0.3))
        v = { vx: v.vx - (cut * dx) / r, vz: v.vz - (cut * dz) / r }
      }
    }
    // Back out of a jam before trying again.
    if (this.retreat > w.time) v = clearOut(b, w.bodies, 1.6)
    this.request = { ...v, omega: spin(turn, 5.5 * spec.pace, 14, 6) }
    const still = hypot(b.vx, b.vz) < 0.25
    this.stuck = still && d > 0.12 ? this.stuck + dt : 0
    if (this.stuck > (task.kind === 'defend' ? 4 : 1.5)) {
      this.stuck = 0
      this.retreat = w.time + 0.7 + 0.8 * this.dice.next()
      this.next(w)
      return
    }
    if (d < 0.13 && still && Math.abs(turn) < 0.14) this.act(w, dt)
    else if (this.task.kind !== 'fetch') this.timer = 0
    this.action = {
      fetch: 'Coral station',
      place: 'Score ' + (this.branch === undefined ? 'L1' : BRANCHES[side][this.branch].level),
      ball: 'Take Algae',
      net: 'Net shot',
      processor: 'Processor',
      barge: spec.endgame === 'deep' && this.climbs ? 'Climb' : 'Park',
      defend: 'Defend',
      hold: 'Hold',
    }[this.task.kind]
  }
  // Defenders stop short of a protected zone and give up a pin.
  private guard(w: PeerWorld, v: { vx: number; vz: number }) {
    const q = w.quarry!
    const { body: b } = this
    const home = other(this.side)
    const protectedNow = inReefZone(home, q) || inBargeZone(home, q)
    const dx = b.x - q.x,
      dz = b.z - q.z,
      d = hypot(dx, dz) || 1
    if (d < 1.15 && hypot(q.vx, q.vz) < 0.4) this.timer += 1 / 60
    else this.timer = max(0, this.timer - 1 / 120)
    if ((protectedNow && d < 1.6) || this.timer > 1.8) {
      if (this.timer > 1.8 && this.timer < 90) this.timer = 91
      if (this.timer > 90 && (this.timer += 1 / 60) > 92.6) this.timer = 0
      const back = { x: b.x + (dx / d) * 0.8, z: b.z + (dz / d) * 0.8 }
      if (legal(back)) return { vx: (dx / d) * 2.4, vz: (dz / d) * 2.4 }
    }
    return v
  }

  private act(w: PeerWorld, dt: number) {
    const { task, spec, side, body: b } = this
    if (task.kind === 'fetch') {
      if (!this.timer) this.timer = this.spread(spec.load)
      this.timer = max(1e-6, this.timer - dt)
      if (this.timer <= 1e-6 && !task.asked) {
        task.asked = true
        this.expect = w.pieces.feed(side, task.bay, task.along + this.dice.normal(0.03), 0)
        if (!this.expect) this.task = { kind: 'hold' }
      }
      return
    }
    if (this.timer <= 0) this.timer = this.spread(task.kind === 'place' ? spec.place : 0.9)
    this.timer -= dt
    if (this.timer > 0) return
    const { pieces } = w
    if (task.kind === 'place' && this.coral) {
      const c = this.coral
      this.coral = undefined
      const f = FACES[side][task.face]
      const reef = REEFS[side]
      if (task.branch === undefined) {
        const spot = REEF_FACE - 4 * inch
        const made = this.dice.next() < spec.accuracy
        const r = made ? spot : REEF_FACE + 4 * inch
        c.x = reef.x + f.n.x * r + f.t.x * task.lat
        c.z = reef.z + f.n.z * r + f.t.z * task.lat
        c.y = 24 * inch
        c.dir = { x: f.t.x, y: 0, z: f.t.z }
        pieces.drop(c)
      } else {
        const branch = BRANCHES[side][task.branch]
        if (this.dice.next() < spec.accuracy && pieces.open(side, branch)) {
          c.state = 'seating'
          c.clock = 0
          c.branch = branch.id
          c.from = {
            x: branch.tip.x + branch.dir.x * CORAL_LENGTH * 0.6,
            y: branch.tip.y + branch.dir.y * CORAL_LENGTH * 0.6,
            z: branch.tip.z + branch.dir.z * CORAL_LENGTH * 0.6,
            dir: { ...branch.dir },
          }
          pieces.occupied[side][branch.id] = c.id
        } else {
          c.x = branch.tip.x + f.n.x * 0.1
          c.z = branch.tip.z + f.n.z * 0.1
          c.y = branch.tip.y
          pieces.drop(c, f.n.x * 0.4, f.n.z * 0.4)
        }
      }
    } else if (task.kind === 'ball') {
      const a = pieces.faceAlgae(side, task.face)
      if (a && this.dice.next() < 0.85) {
        a.state = 'held'
        a.holder = this.slot
        a.face = undefined
        this.algae = a
      }
    } else if (task.kind === 'net' && this.algae) {
      const a = this.algae
      this.algae = undefined
      if (this.dice.next() < 0.75) pieces.settleNet(a, side)
      else pieces.toss(a, false)
    } else if (task.kind === 'processor' && this.algae) {
      pieces.process(this.algae, side)
      this.algae = undefined
    } else if (task.kind === 'barge') {
      if (spec.endgame === 'deep' && this.climbs) this.climb = 1e-6
      return
    }
    this.task = { kind: 'hold' }
  }

  advance(dt: number, pieces: Pieces, active: boolean) {
    const { body: b } = this
    if (this.climb > 0 && this.climb < 1 && active) this.climb = min(1, this.climb + dt / 3.2)
    const e = this.expect
    if (e) {
      if (e.state === 'flight' && e.y < 0.85 && squareGap(b, e) < 0) {
        this.coral = e
        this.expect = undefined
        e.state = 'held'
        e.holder = this.slot
        this.task = { kind: 'hold' }
      } else if (e.state !== 'chute' && e.state !== 'flight') {
        this.expect = undefined
        this.task = { kind: 'hold' }
      }
    }
    const branch = this.branch
    const wanted =
      branch !== undefined && this.coral
        ? { L2: 0.25, L3: 0.62, L4: 1.25 }[BRANCHES[this.side][branch].level]
        : this.task.kind === 'net' && this.algae
          ? 1.2
          : 0
    const c = REEFS[this.side]
    const close = hypot(b.x - c.x, b.z - c.z) < 2 || this.task.kind === 'net'
    this.mast += max(-dt * 1.3, min(dt * 1.3, (close ? wanted : 0) - this.mast))
    const rise = this.climb * 0.3
    if (this.coral)
      Object.assign(this.coral, toField(b, [0.1, 0, 0.62 + this.mast], rise), {
        dir: turnToField(b.yaw, [cos(0.6), 0, sin(0.6)]),
      })
    if (this.algae) Object.assign(this.algae, toField(b, [0.36, 0, 0.72 + this.mast], rise))
  }
}
