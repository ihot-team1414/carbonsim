import { FieldContacts, bumperClearance, type Body } from '../../shared/physics'
import type { Stock } from './notes'
import type { Alliance2024 } from './alliance'
import type { Player } from './robot'
import { AUTO_SECONDS, ENDGAME_START } from './rules'
import { FIELD, LENGTH, NOTE_RADIUS, START_NOTES, X, type Alliance, type XZ } from './field'
import { acrossCenter, opponent, protectedContact, transferRule, wingEdge } from './zones'
import type { Launch, Note } from './types'

type Rule = 'G404' | 'G405' | 'G414' | 'G420' | 'G422' | 'G423' | 'G424'
type Competitor = { team: Alliance2024; player: Player; name: Launch['player'] }
export type Call = {
  time: number
  rule: Rule
  detail: string
  player: Launch['player']
  side: Alliance
  awarded: Alliance
  points: number
  other?: Launch['player']
}
const { abs, cos, sin, hypot, max } = Math
const dist = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const sixFeet = 1.8288
// SAT gives an exact face gap, but can underestimate distance between
// two corners. In the ambiguous band test vertices against opposite edges.
function separated(a: Body, b: Body) {
  const gap = bumperClearance(a, b, a.half, b.half)
  if (gap >= sixFeet) return true
  if (gap < sixFeet / Math.SQRT2) return false
  function closeCorner(p: Body, q: Body) {
    const c = cos(p.yaw) * p.half,
      s = sin(p.yaw) * p.half,
      u = cos(q.yaw),
      v = sin(q.yaw)
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const x = p.x - q.x + i * c - j * s,
          z = p.z - q.z + i * s + j * c
        if (
          hypot(max(0, abs(x * u + z * v) - q.half), max(0, abs(z * u - x * v) - q.half)) < sixFeet
        )
          return true
      }
    return false
  }
  return !closeCorner(a, b) && !closeCorner(b, a)
}

// G420: contact starts a count. Breaking contact alone does not clear it.
// Separation and displacement have independent pause/reset clocks.
export class PinCount {
  private start?: { a: XZ; b: XZ }
  private apart?: number
  private moved?: number
  private last = 0
  started = 0
  private elapsed = 0
  private threshold = 5
  get open() {
    return !!this.start
  }
  get seconds() {
    return this.start && this.moved === undefined && this.apart === undefined ? this.elapsed : 0
  }
  update(now: number, a: Body, b: Body, blocked: boolean, reversed = false, pressureSeconds = 0) {
    if (reversed) this.start = undefined
    if (!this.start) {
      if (!blocked || reversed) return
      this.start = { a: { x: a.x, z: a.z }, b: { x: b.x, z: b.z } }
      this.apart = this.moved = undefined
      this.started = now
      this.threshold = 5
      this.elapsed = pressureSeconds
      this.last = now
    }
    const away = separated(a, b)
    const moved = dist(this.start.a, a) >= sixFeet || dist(this.start.b, b) >= sixFeet
    if (this.moved === undefined && this.apart === undefined) this.elapsed += now - this.last
    this.last = now
    this.apart = away ? (this.apart ?? now) : undefined
    this.moved = moved ? (this.moved ?? now) : undefined
    if (now - Math.min(this.apart ?? Infinity, this.moved ?? Infinity) > 5) {
      this.start = undefined
      return
    }
    if (this.elapsed > this.threshold + 1e-8) {
      this.threshold += 5
      return this.threshold === 10 ? 2 : 5
    }
  }
}
function noteContact(a: Player, b: Body) {
  const n = a.held
  if (!n || n.y > 0.35) return false
  const x = n.x - b.x,
    z = n.z - b.z,
    c = cos(b.yaw),
    s = sin(b.yaw)
  return (
    hypot(max(0, abs(x * c + z * s) - b.half), max(0, abs(z * c - x * s) - b.half)) <= NOTE_RADIUS
  )
}
// A pin is a referee judgment. Require sustained compression of a slow
// robot against a boundary, a solid or a third bumper behind it.
const walls = new FieldContacts(FIELD)
function trapped(pusher: Body, b: Body, roster: Competitor[]) {
  if (hypot(b.vx, b.vz) > 0.2) return false
  const dx = b.x - pusher.x,
    dz = b.z - pusher.z
  if (walls.backed(b, dx, dz, 0.01, 0.5)) return true
  return roster.some(
    ({ player: { body: o } }) =>
      o !== b &&
      o !== pusher &&
      (o.x - b.x) * dx + (o.z - b.z) * dz > 0.5 * hypot(dx, dz) * dist(b, o) &&
      bumperClearance(o, b, o.half, b.half) < 0.01,
  )
}

type DirectedPair = {
  attacker: Competitor
  other: Competitor
  pin: PinCount
  pressure: number
  calls: Map<Rule, number>
}
export class Referee {
  readonly calls: Call[] = []
  private roster: Competitor[] = []
  private byBody = new Map<Body, Competitor>()
  private pairs: { a: DirectedPair; b: DirectedPair; impact: boolean }[] = []
  private repeated = new Set<Player>()
  private transfers = new Map<Note, { by: Competitor; rule: 'G404' | 'G414'; called?: boolean }>()
  private staged = new Set(
    START_NOTES.flatMap((p, i) => (Math.abs(p.x - LENGTH / 2) > 1e-6 ? [i] : [])),
  )
  private inWing(side: Alliance, n: Note) {
    const toward = { x: side === 'blue' ? -1 : 1, z: 0 }
    return X(side, n.x) - this.stock.reach(n, toward) <= wingEdge + 1e-9
  }
  constructor(
    private teams: Alliance2024[],
    private stock: Stock,
  ) {
    for (const team of teams)
      team.players.forEach((player, i) => {
        const entry = { team, player, name: team.names[i] }
        this.byBody.set(player.body, entry)
        this.roster.push(entry)
      })
    const direction = (attacker: Competitor, other: Competitor): DirectedPair => ({
      attacker,
      other,
      pin: new PinCount(),
      pressure: 0,
      calls: new Map(),
    })
    for (const a of this.roster)
      for (const b of this.roster)
        if (a.team.side === 'blue' && b.team.side === 'red')
          this.pairs.push({ a: direction(a, b), b: direction(b, a), impact: false })
  }
  private call(by: Competitor, rule: Rule, detail: string, points = 5, other?: Competitor) {
    const side = by.team.side
    const receiving = this.teams.find((t) => t.side !== side)
    if (receiving) {
      receiving.match.foulPoints += points
      if (rule === 'G424') receiving.match.ensembleAwarded = true
    }
    this.calls.push({
      time: by.team.time,
      side,
      awarded: opponent(side),
      player: by.name,
      rule,
      detail,
      points,
      other: other?.name,
    })
  }
  // Save the bumper position at the last cause of movement, not the
  // robot's position when the ring finally enters the wing.
  release(n: Note, b: Body) {
    const by = this.byBody.get(b)!
    const rule = transferRule(by.team.side, b, by.team.time <= AUTO_SECONDS)
    if (rule && !this.inWing(by.team.side, n)) this.transfers.set(n, { by, rule })
    else this.transfers.delete(n)
  }
  touch = (n: Note, b: Body) => {
    const by = this.byBody.get(b)!
    if (
      this.staged.delete(n.id) &&
      by.team.time <= AUTO_SECONDS &&
      acrossCenter(by.team.side, b) &&
      X(by.team.side, START_NOTES[n.id].x) > LENGTH - wingEdge
    )
      this.call(by, 'G405', 'Staged Note')
    // Settle an incoming crossing before a new touch or intake can
    // transfer responsibility. G404 exempts continuous robot contact.
    this.checkEntry(n, by)
    if (n.state === 'intake') this.transfers.delete(n)
    else this.release(n, b)
  }
  // Q149: the original transfer can drive a different Note over the
  // stripe. Share one cause across the chain until a new robot acts.
  push = (from: Note, to: Note) => {
    this.staged.delete(to.id)
    const cause = this.transfers.get(from)
    if (!cause || cause.called || this.inWing(cause.by.team.side, to)) return
    if ((to.x - from.x) * (cause.by.team.side === 'blue' ? 1 : -1) < 0)
      this.transfers.set(to, cause)
  }
  private checkEntry(n: Note, touching?: Competitor) {
    const pending = this.transfers.get(n)
    if (!pending || pending.called || !this.inWing(pending.by.team.side, n)) return
    const { by, rule } = pending
    if (rule === 'G414') {
      pending.called = true
      this.call(by, rule, 'Full-court transfer', this.repeated.has(by.player) ? 7 : 2)
      this.repeated.add(by.player)
    } else if (touching !== by) {
      pending.called = true
      this.call(by, rule, 'Auto transfer')
    }
    this.transfers.delete(n)
  }
  checkNotes() {
    for (const n of this.transfers.keys()) {
      this.checkEntry(n)
      if (n.state !== 'flight' && (n.state !== 'floor' || hypot(n.vx, n.vz) < 1e-6))
        this.transfers.delete(n)
    }
  }
  impact(a: Player, b: Player) {
    if (a.side === b.side) return
    const pair = this.pairs.find(
      ({ a: dir }) =>
        dir.attacker.player === (a.side === 'blue' ? a : b) &&
        dir.other.player === (a.side === 'blue' ? b : a),
    )
    if (pair) pair.impact = true
  }
  private check(pair: DirectedPair, contact: boolean) {
    const { attacker, other, calls } = pair
    const t = attacker.team.time
    if (!contact) return
    const assess = (rule: Rule, area: string, points = 5) => {
      // Treat solver chatter as one encounter, including several
      // constraint passes in a single time step.
      if (t - (calls.get(rule) ?? -1) > 0.15) this.call(attacker, rule, area, points, other)
      calls.set(rule, t)
    }
    if (t <= AUTO_SECONDS && acrossCenter(attacker.team.side, attacker.player.body))
      assess('G405', 'Center line')
    const protectedArea = protectedContact(
      other.team.side,
      other.player.body,
      attacker.player.body,
      t >= ENDGAME_START,
      other.player.climber.active,
    )
    if (protectedArea)
      assess(protectedArea.rule, protectedArea.area, protectedArea.rule === 'G424' ? 10 : 5)
  }
  // Public referee signal: a paused count is still open. No tracking
  // coordinates or velocities are delivered to either alliance.
  pinSignal(player: Player) {
    let current: PinCount | undefined
    for (const { a, b } of this.pairs) {
      const pin =
        a.attacker.player === player ? a.pin : b.attacker.player === player ? b.pin : undefined
      if (pin?.open && (!current || pin.seconds > current.seconds)) current = pin
    }
    if (current) return { started: current.started, seconds: current.seconds }
  }
  pinSeconds(player: Player) {
    return this.pinSignal(player)?.seconds ?? 0
  }
  contacts(dt: number) {
    const pinned = new Set<Player>()
    for (const pair of this.pairs) {
      const { a, b, impact } = pair
      pair.impact = false
      const p = a.attacker.player,
        q = b.attacker.player,
        u = p.body,
        v = q.body
      const direct =
        impact ||
        (abs(u.x - v.x) < 1.5 &&
          abs(u.z - v.z) < 1.5 &&
          bumperClearance(u, v, u.half, v.half) <= 1e-6)
      if (impact) {
        for (const { attacker, other } of [a, b]) {
          if (
            (attacker.team.defender === attacker.name ||
              attacker.team.contester === attacker.name) &&
            other.team.isScorer(other.player)
          )
            attacker.team.recordPressure(other.player)
        }
      }
      const touch = direct || noteContact(p, v) || noteContact(q, u)
      this.check(a, touch)
      this.check(b, touch)
      a.pressure = impact && trapped(u, v, this.roster) ? a.pressure + dt : 0
      b.pressure = impact && trapped(v, u, this.roster) ? b.pressure + dt : 0
      if (a.pressure > 0.28) pinned.add(q)
      if (b.pressure > 0.28) pinned.add(p)
    }
    // G420 C applies even when a different opponent reverses the pin.
    for (const { a, b } of this.pairs) {
      for (const direction of [a, b]) {
        const { attacker, other, pin } = direction
        const foul = pin.update(
          attacker.team.time,
          attacker.player.body,
          other.player.body,
          direction.pressure > 0.28,
          pinned.has(attacker.player),
          direction.pressure,
        )
        if (foul) this.call(attacker, 'G420', 'Pin', foul, other)
      }
    }
  }
}
