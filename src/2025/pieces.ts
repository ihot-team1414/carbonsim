import { draw } from '../../shared/sim'
import type { Body } from '../../shared/physics'
import {
  ALGAE_RADIUS,
  BRANCHES,
  CORAL_BORE,
  CORAL_LENGTH,
  CORAL_RADIUS,
  FACES,
  LENGTH,
  MARKS,
  NET,
  NETS,
  PIPE_RADIUS,
  PROCESSORS,
  REEFS,
  REEF_FACE,
  STATIONS,
  TROUGH,
  WIDTH,
  place,
  reefGap,
  sides,
  sign,
  stagedAlgae,
  type Alliance,
  type Branch,
  type Level,
  type StationBay,
  type XZ,
} from './field'
import { inch, type Point3 } from './design'
import { CORAL_SUPPLY } from './rules'

const { abs, cos, exp, hypot, log, max, min, PI, sign: signum, sin, sqrt } = Math
const g = 9.80665

// One seeded stream per source of variation, read in simulation order.
export class Dice {
  private n = 0
  constructor(private readonly seed: number) {}
  next() {
    return draw(this.seed, this.n++)
  }
  normal(sigma = 1) {
    return sigma * sqrt(-2 * log(1 - this.next())) * cos(2 * PI * this.next())
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next()
  }
}

export type CoralState =
  'chute' | 'flight' | 'floor' | 'held' | 'exit' | 'seating' | 'scored' | 'trough'
export type Coral = Point3 & {
  id: number
  state: CoralState
  vx: number
  vy: number
  vz: number
  /** Unit vector along the bore. */
  dir: Point3
  /** Standing on a Coral mark. */
  upright: boolean
  holder?: number
  /** Supplying alliance. */
  side: Alliance
  branch?: number
  clock: number
  from?: Point3 & { dir: Point3 }
  lane?: { bay: StationBay; along: number; slide: number; run: number }
  /** Yaw rate, rad/s. Positive turns +X toward +Z. */
  spin: number
}
export type AlgaeState = 'reef' | 'mark' | 'floor' | 'flight' | 'held' | 'net' | 'player'
export type Algae = Point3 & {
  id: number
  state: AlgaeState
  vx: number
  vy: number
  vz: number
  holder?: number
  side: Alliance
  face?: number
  /** Coral underneath while it waits on a mark. */
  on?: number
  clock: number
}
export type Score =
  | { kind: 'coral'; side: Alliance; level: Level; by?: number; coral: Coral; branch?: Branch }
  | { kind: 'net' | 'processor'; side: Alliance; by?: number; algae: Algae }

const flat = (yaw: number): Point3 => ({ x: cos(yaw), y: 0, z: sin(yaw) })
const unit = (v: Point3) => {
  const n = hypot(v.x, v.y, v.z) || 1
  return { x: v.x / n, y: v.y / n, z: v.z / n }
}

// Estimates. PVC tube slides on low pile, but rolls easily across its axis.
// The ball is a light playground ball, so air drag matters on a net shot.
const slideDrag = 3.4,
  rollDrag = 0.8,
  ballDrag = 0.45,
  ballMass = 0.7
const airDrag = (0.5 * 1.2 * 0.47 * PI * ALGAE_RADIUS ** 2) / ballMass
// Coral rolls crosswise down the chute, so spin takes part of the energy.
const chuteRoll = 0.54
export const chuteRun = 15 * inch
// A bore inclined past this angle binds on the pipe instead of dropping on.
const maxTilt = cos(38 * (PI / 180))

export type Footprint = Body & {
  /** Skips contact while a robot swallows or releases this piece. */
  ignore?: number
  /** Extra bumper length ahead of and behind the collision square. */
  nose?: number
  /** Lowered intake: its front, half width and the half width of its mouth. */
  scoop?: { front: number; half: number; mouth: number }
}

// Point on a segment nearest to another segment, both on the carpet.
function between(a: Coral, b: Coral) {
  const h = CORAL_LENGTH / 2 - CORAL_RADIUS
  let best = { d: Infinity, dx: 0, dz: 0 }
  const test = (p: XZ, q: XZ) => {
    const dx = q.x - p.x,
      dz = q.z - p.z,
      d = hypot(dx, dz)
    if (d < best.d) best = { d, dx, dz }
  }
  const on = (c: Coral, p: XZ) => {
    const t = max(-h, min(h, (p.x - c.x) * c.dir.x + (p.z - c.z) * c.dir.z))
    return { x: c.x + t * c.dir.x, z: c.z + t * c.dir.z }
  }
  for (const t of [-h, 0, h]) {
    const p = { x: a.x + t * a.dir.x, z: a.z + t * a.dir.z }
    test(p, on(b, p))
    const q = { x: b.x + t * b.dir.x, z: b.z + t * b.dir.z }
    test(on(a, q), q)
  }
  return best
}

export class Pieces {
  readonly coral: Coral[] = []
  readonly algae: Algae[] = []
  /** Coral id on each Branch. */
  readonly occupied: Record<Alliance, (number | undefined)[]> = { blue: [], red: [] }
  readonly trough: Record<Alliance, number[]> = { blue: [], red: [] }
  readonly supply: Record<Alliance, number> = { blue: CORAL_SUPPLY, red: CORAL_SUPPLY }
  readonly scores: Score[] = []
  private readonly dice: Dice
  constructor(seed: number) {
    this.dice = new Dice(seed ^ 0x51f1)
    for (const side of sides) {
      for (const p of MARKS[side]) {
        const c = this.addCoral(side, 'floor')
        Object.assign(c, { ...p, y: CORAL_LENGTH / 2, dir: { x: 0, y: 1, z: 0 }, upright: true })
        const a = this.addAlgae(side, 'mark')
        Object.assign(a, { ...p, y: CORAL_LENGTH + ALGAE_RADIUS - 0.4 * inch, on: c.id })
      }
      for (const face of FACES[side])
        Object.assign(this.addAlgae(side, 'reef'), { ...stagedAlgae(side, face), face: face.id })
    }
  }
  addCoral(side: Alliance, state: CoralState): Coral {
    const c: Coral = {
      id: this.coral.length,
      state,
      side,
      x: 0,
      y: CORAL_RADIUS,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      dir: flat(0),
      upright: false,
      clock: 0,
      spin: 0,
    }
    this.coral.push(c)
    return c
  }
  private addAlgae(side: Alliance, state: AlgaeState): Algae {
    const a: Algae = {
      id: this.algae.length,
      state,
      side,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      clock: 0,
    }
    this.algae.push(a)
    return a
  }

  preload(side: Alliance, holder: number) {
    const c = this.addCoral(side, 'held')
    c.holder = holder
    this.supply[side]--
    return c
  }
  faceAlgae(side: Alliance, face: number) {
    return this.algae.find((a) => a.state === 'reef' && a.side === side && a.face === face)
  }
  // A staged ball blocks every Branch whose seated Coral would touch it.
  blocker(side: Alliance, b: Branch) {
    const a = this.faceAlgae(side, b.face)
    return a && touches(b, a) ? a : undefined
  }
  open(side: Alliance, b: Branch) {
    return this.occupied[side][b.id] === undefined && !this.blocker(side, b)
  }

  // Human player. The Coral starts partway up the slope and rolls crosswise.
  feed(side: Alliance, bay: StationBay, along: number, yawError: number, run = chuteRun) {
    if (this.supply[side] <= 0) return
    this.supply[side]--
    const c = this.addCoral(side, 'chute')
    c.lane = { bay, along, slide: 0, run }
    const s = STATIONS[side][bay]
    const yaw = Math.atan2(s.along.z, s.along.x) + yawError
    c.dir = flat(yaw)
    this.chute(c, 0)
    return c
  }
  private chute(c: Coral, dt: number) {
    const lane = c.lane!
    const s = STATIONS[c.side][lane.bay]
    const a = g * sin(s.slope) * chuteRoll
    const speed = hypot(c.vx, c.vy, c.vz) + a * dt
    lane.slide += speed * dt
    const left = lane.run - lane.slide
    const back = left * cos(s.slope)
    c.x = s.center.x + s.along.x * lane.along - s.inward.x * back
    c.z = s.center.z + s.along.z * lane.along - s.inward.z * back
    c.y = s.lip + left * sin(s.slope) + CORAL_RADIUS / cos(s.slope)
    c.vx = s.inward.x * speed * cos(s.slope)
    c.vz = s.inward.z * speed * cos(s.slope)
    c.vy = -speed * sin(s.slope)
    if (left <= 0) {
      c.state = 'flight'
      c.lane = undefined
    }
  }

  step(dt: number, bodies: readonly Footprint[]) {
    for (const c of this.coral) {
      if (c.state === 'chute') this.chute(c, dt)
      else if (c.state === 'flight') this.fly(c, dt)
      else if (c.state === 'floor') this.rest(c, dt, bodies)
      else if (c.state === 'seating') this.seat(c, dt)
    }
    const loose = this.coral.filter((c) => c.state === 'floor' && !c.upright)
    for (let i = 0; i < loose.length; i++)
      for (let j = i + 1; j < loose.length; j++) {
        const a = loose[i],
          b = loose[j]
        if (hypot(a.x - b.x, a.z - b.z) > CORAL_LENGTH + 2 * CORAL_RADIUS) continue
        const { d, dx, dz } = between(a, b)
        const overlap = 2 * CORAL_RADIUS - d
        if (overlap <= 0) continue
        const nx = d > 1e-6 ? dx / d : 1,
          nz = d > 1e-6 ? dz / d : 0
        a.x -= (nx * overlap) / 2
        a.z -= (nz * overlap) / 2
        b.x += (nx * overlap) / 2
        b.z += (nz * overlap) / 2
      }
    for (const a of this.algae) {
      if (a.state === 'flight') this.flyAlgae(a, dt)
      else if (a.state === 'floor') this.roll(a, dt, bodies)
      else if (a.state === 'mark') {
        for (const b of bodies) if (this.topple(a, b)) break
      }
    }
  }

  // Bumpers reach the standing tube well before they reach the ball.
  private topple(a: Algae, b: Footprint) {
    const c = this.coral[a.on!]
    if (squareGap(b, c) > CORAL_RADIUS) return false
    const speed = hypot(b.vx, b.vz)
    if (speed < 0.05) return false
    a.state = 'flight'
    a.on = undefined
    a.vx = b.vx * 0.9 + this.dice.normal(0.25)
    a.vz = b.vz * 0.9 + this.dice.normal(0.25)
    a.vy = 0.3
    c.upright = false
    const yaw = Math.atan2(b.vz, b.vx) + this.dice.normal(0.9)
    c.dir = unit({ ...flat(yaw), y: 1.2 })
    c.vx = b.vx * 0.7
    c.vz = b.vz * 0.7
    return true
  }

  private confine(p: Point3, support: (nx: number, nz: number) => number) {
    let hit: XZ | undefined
    const push = (nx: number, nz: number, depth: number) => {
      p.x += nx * depth
      p.z += nz * depth
      hit = { x: nx, z: nz }
    }
    const wx = support(1, 0),
      wz = support(0, 1)
    if (p.x < wx) push(1, 0, wx - p.x)
    if (p.x > LENGTH - wx) push(-1, 0, p.x - LENGTH + wx)
    if (p.z < wz) push(0, 1, wz - p.z)
    if (p.z > WIDTH - wz) push(0, -1, p.z - WIDTH + wz)
    for (const side of sides) {
      for (const { center: c, inward: n } of STATIONS[side]) {
        const d = (p.x - c.x) * n.x + (p.z - c.z) * n.z - support(n.x, n.z)
        if (d < 0) push(n.x, n.z, -d)
      }
      const c = REEFS[side]
      if (hypot(p.x - c.x, p.z - c.z) < 1.35 && p.y < TROUGH) {
        let gap = -Infinity,
          n: XZ = { x: 1, z: 0 }
        for (const f of FACES[side]) {
          const d = (p.x - c.x) * f.n.x + (p.z - c.z) * f.n.z - REEF_FACE - support(f.n.x, f.n.z)
          if (d > gap) {
            gap = d
            n = f.n
          }
        }
        if (gap < 0) push(n.x, n.z, -gap)
      }
    }
    return hit
  }

  private rest(c: Coral, dt: number, bodies: readonly Footprint[]) {
    if (c.upright) return
    // Fall flat after toppling or landing on one end.
    if (c.dir.y !== 0) {
      const y = abs(c.dir.y) < 0.02 ? 0 : c.dir.y * exp(-dt * 11)
      const h = hypot(c.dir.x, c.dir.z) || 1
      const scale = sqrt(1 - y * y) / h
      c.dir = { x: c.dir.x * scale, y, z: c.dir.z * scale }
    }
    c.y = CORAL_RADIUS * sqrt(1 - c.dir.y ** 2) + (abs(c.dir.y) * CORAL_LENGTH) / 2
    if (c.spin) {
      turnFlat(c, c.spin * dt)
      c.spin *= exp(-dt * 7)
      if (abs(c.spin) < 0.05) c.spin = 0
    }
    const along = c.vx * c.dir.x + c.vz * c.dir.z,
      across = c.vz * c.dir.x - c.vx * c.dir.z
    if (along || across) {
      const u = signum(along) * max(0, abs(along) - slideDrag * dt),
        v = signum(across) * max(0, abs(across) - rollDrag * dt)
      c.vx = u * c.dir.x - v * c.dir.z
      c.vz = u * c.dir.z + v * c.dir.x
      c.x += c.vx * dt
      c.z += c.vz * dt
    }
    const support = (nx: number, nz: number) =>
      CORAL_RADIUS + (CORAL_LENGTH / 2 - CORAL_RADIUS) * abs(c.dir.x * nx + c.dir.z * nz)
    for (const b of bodies) if (b.ignore !== c.id) bulldoze(c, b, support, 0.15)
    const n = this.confine(c, support)
    if (n) bounce(c, n, 0.2)
  }
  private roll(a: Algae, dt: number, bodies: readonly Footprint[]) {
    const speed = hypot(a.vx, a.vz)
    if (speed) {
      const scale = max(0, 1 - (ballDrag * dt) / speed)
      a.vx *= scale
      a.vz *= scale
      a.x += a.vx * dt
      a.z += a.vz * dt
    }
    a.y = ALGAE_RADIUS
    for (const b of bodies) if (b.ignore !== -1 - a.id) bulldoze(a, b, () => ALGAE_RADIUS, 0.45)
    const n = this.confine(a, () => ALGAE_RADIUS)
    if (n) bounce(a, n, 0.55)
  }

  private fly(c: Coral, dt: number) {
    c.clock += dt
    c.vy -= g * dt
    c.x += c.vx * dt
    c.y += c.vy * dt
    c.z += c.vz * dt
    if (c.spin) turnFlat(c, c.spin * dt)
    const half = (abs(c.dir.y) * CORAL_LENGTH) / 2 + CORAL_RADIUS * sqrt(1 - c.dir.y ** 2)
    for (const side of sides) {
      const gap = reefGap(side, c)
      if (gap >= 0) continue
      // Dropped onto the sloped rim. It slides into the trough and counts.
      if (c.y - half < TROUGH && gap > -0.35 && c.vy < 0) {
        // A few skip off the rim and land on the carpet. An estimate.
        if (this.dice.next() < 0.05) this.skipOff(c, side)
        else this.settleTrough(c, side)
        return
      }
      // Still above the rim, among the pipes. Bleed off the drift.
      c.vx *= exp(-dt * 6)
      c.vz *= exp(-dt * 6)
    }
    if (c.y > half) {
      this.confine(c, () => CORAL_RADIUS)
      return
    }
    c.y = half
    if (c.vy < -1.1) {
      // One end lands first, which turns the tube. It keeps more of its speed
      // across its axis, where it can roll.
      const hit = -c.vy
      c.vy *= -0.28
      const along = (c.vx * c.dir.x + c.vz * c.dir.z) * 0.45
      const across = (c.vz * c.dir.x - c.vx * c.dir.z) * 0.72
      c.vx = along * c.dir.x - across * c.dir.z + this.dice.normal(0.03 * hit)
      c.vz = along * c.dir.z + across * c.dir.x + this.dice.normal(0.03 * hit)
      c.spin = c.spin * 0.5 + this.dice.normal(0.55 * hit)
      return
    }
    c.vy = 0
    c.state = 'floor'
  }
  private skipOff(c: Coral, side: Alliance) {
    const reef = REEFS[side]
    const d = hypot(c.x - reef.x, c.z - reef.z) || 1
    const nx = (c.x - reef.x) / d,
      nz = (c.z - reef.z) / d
    const out = REEF_FACE / cos(PI / 6) + CORAL_LENGTH * 0.6
    c.x = reef.x + nx * out
    c.z = reef.z + nz * out
    c.vx = nx * 0.9
    c.vz = nz * 0.9
    c.vy = 0
    c.dir = flat(Math.atan2(nz, nx) + PI / 2 + this.dice.normal(0.5))
  }
  private settleTrough(c: Coral, side: Alliance) {
    const reef = REEFS[side]
    const face = FACES[side].reduce((a, b) =>
      (c.x - reef.x) * a.n.x + (c.z - reef.z) * a.n.z >
      (c.x - reef.x) * b.n.x + (c.z - reef.z) * b.n.z
        ? a
        : b,
    )
    const lat = max(-9 * inch, min(9 * inch, (c.x - reef.x) * face.t.x + (c.z - reef.z) * face.t.z))
    // Stack on Coral already lying on the same stretch of rim.
    const layer = this.trough[side].filter((id) => {
      const o = this.coral[id]
      return (
        hypot(
          o.x - reef.x - face.n.x * 0.69 - face.t.x * lat,
          o.z - reef.z - face.n.z * 0.69 - face.t.z * lat,
        ) < CORAL_LENGTH
      )
    }).length
    const r = (27.3 + (layer % 2) * 3.4) * inch
    c.x = reef.x + face.n.x * r + face.t.x * lat
    c.z = reef.z + face.n.z * r + face.t.z * lat
    c.y = TROUGH + (1.3 + layer * 2.1) * inch
    c.dir = { x: face.t.x, y: 0, z: face.t.z }
    c.vx = c.vy = c.vz = 0
    c.state = 'trough'
    this.trough[side].push(c.id)
    this.scores.push({ kind: 'coral', side, level: 'L1', by: c.holder, coral: c })
  }

  // Watch the leading rim while a Coral leaves a mechanism. A Branch enters
  // the bore only if its tip crosses the rim inside the clearance.
  thread(c: Coral, side: Alliance, ahead = 0): 'threaded' | 'hit' | undefined {
    for (const b of BRANCHES[side]) {
      const dx = b.tip.x - c.x,
        dy = b.tip.y - c.y,
        dz = b.tip.z - c.z
      if (abs(dx) > 0.5 || abs(dy) > 0.5 || abs(dz) > 0.5) continue
      const along = dx * c.dir.x + dy * c.dir.y + dz * c.dir.z
      const depth = along - CORAL_LENGTH / 2
      if (depth > ahead || depth < -0.09) continue
      const radial = hypot(dx - along * c.dir.x, dy - along * c.dir.y, dz - along * c.dir.z)
      if (radial > CORAL_RADIUS + PIPE_RADIUS) continue
      const tilt = abs(c.dir.x * b.dir.x + c.dir.y * b.dir.y + c.dir.z * b.dir.z)
      if (radial > CORAL_BORE - PIPE_RADIUS || tilt < maxTilt || !this.open(side, b)) return 'hit'
      c.state = 'seating'
      c.clock = 0
      c.branch = b.id
      c.from = { x: c.x, y: c.y, z: c.z, dir: { ...c.dir } }
      // Keep the same end leading while the axis swings onto the pipe.
      this.occupied[side][b.id] = c.id
      c.side = side
      return 'threaded'
    }
  }
  private seat(c: Coral, dt: number) {
    const b = BRANCHES[c.side][c.branch!]
    c.clock += dt
    const u = min(1, c.clock / 0.19)
    const s = u * u * (1.6 - 0.6 * u)
    const from = c.from!
    const flip = from.dir.x * b.dir.x + from.dir.y * b.dir.y + from.dir.z * b.dir.z < 0 ? -1 : 1
    c.x = from.x + (b.seat.x - from.x) * s
    c.y = from.y + (b.seat.y - from.y) * s
    c.z = from.z + (b.seat.z - from.z) * s
    c.dir = unit({
      x: from.dir.x + (flip * b.dir.x - from.dir.x) * s,
      y: from.dir.y + (flip * b.dir.y - from.dir.y) * s,
      z: from.dir.z + (flip * b.dir.z - from.dir.z) * s,
    })
    c.vx = c.vy = c.vz = 0
    if (u < 1) return
    c.state = 'scored'
    this.scores.push({
      kind: 'coral',
      side: c.side,
      level: b.level,
      by: c.holder,
      coral: c,
      branch: b,
    })
  }
  // A Coral that catches the pipe keeps little of its speed and drops.
  drop(c: Coral, vx = 0, vz = 0) {
    c.state = 'flight'
    c.clock = 0
    c.vx = vx + this.dice.normal(0.3)
    c.vz = vz + this.dice.normal(0.3)
    c.vy = 0
  }

  private flyAlgae(a: Algae, dt: number) {
    const before = a.y,
      z0 = a.z
    advanceBall(a, dt)
    a.clock += dt
    if (before >= NET.rim && a.y < NET.rim && abs(a.x - LENGTH / 2) < NET.half) {
      for (const side of sides) {
        const [lo, hi] = NETS[side].z
        if (a.z > lo && a.z < hi) {
          this.settleNet(a, side)
          return
        }
      }
    }
    for (const side of sides) {
      const p = PROCESSORS[side]
      const crossed = (z0 - p.z) * -p.inward.z <= 0 && (a.z - p.z) * -p.inward.z > 0
      const slack = p.width / 2 - ALGAE_RADIUS + 0.5 * inch
      if (
        crossed &&
        abs(a.x - p.x) < slack &&
        a.y - ALGAE_RADIUS > p.bottom - 1 * inch &&
        a.y + ALGAE_RADIUS < p.top + 1 * inch
      ) {
        this.process(a, side)
        return
      }
    }
    if (a.y > ALGAE_RADIUS) {
      const n = this.confine(a, () => ALGAE_RADIUS)
      if (n) bounce(a, n, 0.5)
      return
    }
    a.y = ALGAE_RADIUS
    if (a.vy < -0.7) {
      a.vy *= -0.62
      a.vx *= 0.8
      a.vz *= 0.8
    } else {
      a.vy = 0
      a.state = 'floor'
      a.holder = undefined
    }
  }
  settleNet(a: Algae, side: Alliance, by = a.holder) {
    const n = this.algae.filter((o) => o.state === 'net' && o.side === side).length
    const [lo, hi] = NETS[side].z
    const middle = (lo + hi) / 2
    // The mesh sags toward the middle. Balls roll together and pile up.
    const row = n % 8
    a.state = 'net'
    a.side = side
    a.x = LENGTH / 2 + (floor2(n) % 2 ? 0.13 : 0)
    a.z = middle + (row % 2 ? 1 : -1) * Math.ceil(row / 2) * 2 * ALGAE_RADIUS
    a.y = NET.low + ALGAE_RADIUS + 0.03 + Math.floor(n / 8) * 1.7 * ALGAE_RADIUS
    a.vx = a.vy = a.vz = 0
    this.scores.push({ kind: 'net', side, by, algae: a })
  }
  process(a: Algae, side: Alliance) {
    this.scores.push({ kind: 'processor', side, by: a.holder, algae: a })
    a.state = 'player'
    // Held by the opposing human player beside the wall.
    a.side = side === 'blue' ? 'red' : 'blue'
    a.clock = 0
    const p = PROCESSORS[side]
    const parked = this.algae.filter((o) => o !== a && o.state === 'player' && o.side === a.side)
    a.x = p.x + (parked.length % 3) * 0.44 - 0.44
    a.z = p.z - p.inward.z * 0.62
    a.y = 29.4 * inch + ALGAE_RADIUS
    a.vx = a.vy = a.vz = 0
  }
  // Opposing human player's throw. Accuracy is a caller's estimate.
  toss(a: Algae, made: boolean) {
    const side = a.side
    if (made) {
      this.settleNet(a, side, undefined)
      return
    }
    a.state = 'flight'
    a.holder = undefined
    const spot = place(side, LENGTH / 2 - this.dice.range(0.8, 1.6), WIDTH / 2 + 2.2)
    a.x = spot.x
    a.z = spot.z
    a.y = 1.9
    a.vx = -sign(side) * this.dice.range(0.2, 1.3)
    a.vy = 0
    a.vz = this.dice.normal(0.5)
  }
}
function turnFlat(c: Coral, angle: number) {
  const co = cos(angle),
    s = sin(angle)
  c.dir = { x: c.dir.x * co - c.dir.z * s, y: c.dir.y, z: c.dir.x * s + c.dir.z * co }
}
const floor2 = (n: number) => Math.floor(n / 8)

export function advanceBall(a: Point3 & { vx: number; vy: number; vz: number }, dt: number) {
  const k = airDrag * hypot(a.vx, a.vy, a.vz)
  a.vx -= k * a.vx * dt
  a.vz -= k * a.vz * dt
  a.vy -= (g + k * a.vy) * dt
  a.x += a.vx * dt
  a.y += a.vy * dt
  a.z += a.vz * dt
}

export function touches(b: Branch, a: Point3) {
  const t = max(
    -CORAL_LENGTH / 2,
    min(
      CORAL_LENGTH / 2,
      (a.x - b.seat.x) * b.dir.x + (a.y - b.seat.y) * b.dir.y + (a.z - b.seat.z) * b.dir.z,
    ),
  )
  const d = hypot(
    a.x - b.seat.x - t * b.dir.x,
    a.y - b.seat.y - t * b.dir.y,
    a.z - b.seat.z - t * b.dir.z,
  )
  return d < ALGAE_RADIUS + CORAL_RADIUS
}

// Signed distance from a point to a square bumper.
export function squareGap(b: Body, p: XZ) {
  const c = cos(b.yaw),
    s = sin(b.yaw)
  const u = abs((p.x - b.x) * c + (p.z - b.z) * s) - b.half,
    v = abs((p.z - b.z) * c - (p.x - b.x) * s) - b.half
  return max(u, v) > 0 ? hypot(max(0, u), max(0, v)) : max(u, v)
}
// Push a loose piece out of a bumper and let it pick up the face's speed.
function bulldoze(
  p: Point3 & { vx: number; vz: number },
  b: Footprint,
  support: (nx: number, nz: number) => number,
  restitution: number,
) {
  const dx = p.x - b.x,
    dz = p.z - b.z
  if (dx * dx + dz * dz > 1.3) return
  const c = cos(b.yaw),
    s = sin(b.yaw)
  const u = dx * c + dz * s,
    v = dz * c - dx * s
  const front = abs(u) > abs(v)
  const side = (front ? u : v) < 0 ? -1 : 1
  const nx = side * (front ? c : -s),
    nz = side * (front ? s : c)
  // The side plates of a lowered intake shove what misses the rollers.
  const plate = b.scoop && u > 0 && abs(v) > b.scoop.mouth && abs(v) < b.scoop.half
  const reach = plate ? b.scoop!.front : b.half + (front ? (b.nose ?? 0) : 0)
  const depth = reach + support(nx, nz) - max(abs(u), abs(v))
  if (depth <= 0) return
  p.x += nx * depth
  p.z += nz * depth
  const vx = b.vx - b.omega * (p.z - b.z),
    vz = b.vz + b.omega * (p.x - b.x)
  const closing = (vx - p.vx) * nx + (vz - p.vz) * nz
  if (closing <= 0) return
  p.vx += (1 + restitution) * closing * nx
  p.vz += (1 + restitution) * closing * nz
}
function bounce(p: { vx: number; vz: number }, n: XZ, e: number) {
  const v = p.vx * n.x + p.vz * n.z
  if (v >= 0) return
  p.vx -= (1 + e) * v * n.x
  p.vz -= (1 + e) * v * n.z
}
