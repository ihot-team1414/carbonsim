import type { RobotSpec } from '../../shared/robot'
import type { Forecast } from './avoidance'
import type { GridAgreement } from './agreement'
import type { Match, Placement } from './match'
import { CONE_Z, CUBE_Z, GRID, LOW_X, STEP, STATION_X, type Piece } from './motion'

type Point = { x: number; z: number }
type Source = 'chute' | 'shelf-left' | 'shelf-right' | 'field'
export type AllyPickup = Point & { team: number; source: Source; piece?: Piece }
export type AllyState = { team: number; pickup?: AllyPickup }
export type Roster = {
  key: string
  mirror: boolean
  partners: { team: number; index: number }[]
}
// Keep the roster with the world, never with a planner's camera forecast.
// A pinned target can still share the board with the other two robots.
export type AllianceWorld = Forecast & {
  alliance?: { roster: Roster; board?: Match; agreement?: GridAgreement }
  /** The robot behind each recorded path, in the order of the poses. */
  robots?: readonly RobotSpec[]
}

type Stop = Point & { site: Source | 'grid'; since: number; slowest: number }
type Track = AllyState & {
  previous?: Point
  stop?: Stop
  approach?: number
  pass?: Point
  reachedGrid?: boolean
}
export type AllianceMemory = {
  key: string
  elapsed: number
  last?: number
  robots: Track[]
  // 1414 can launch the next drive before the previous piece settles.
  rebound?: { node: number; settles: number }
}

function pending(rebound: AllianceMemory['rebound'], now: number) {
  // Rebased contact and flight clocks can differ by a few ulps at rest.
  return rebound && now + 1e-9 < rebound.settles ? rebound : undefined
}

// The replay already mirrors red into the blue attack direction. The
// opposite end's packed chassis centres stop short of the blue shelf.
function site({ x, z }: Point, mirror: boolean): Stop['site'] | undefined {
  if (x >= GRID - 0.96 && x <= GRID && Math.abs(z) <= 4.5 * STEP) return 'grid'
  if (z < 3 || z > 4.95) return
  if (x <= (mirror ? -11.59 : STATION_X + 0.24))
    return z < (CONE_Z + CUBE_Z) / 2 ? 'shelf-left' : 'shelf-right'
  if (Math.abs(x - LOW_X) < 0.76 && z > 4) return 'chute'
  if (x >= -10.55 && x <= -4 && z >= 3.1) return 'field'
}

// Use only measured centre positions. A pass can be taken on the turn
// without coming to the full stop required to place a piece on the grid.
function observe(
  track: Track,
  p: Point,
  now: number,
  dt: number,
  mirror: boolean,
  board?: Match,
  reserved?: number,
  bouncing?: number,
) {
  const { team, previous } = track
  const { x, z } = p
  track.previous = { x, z }
  if (!previous) return
  const speed = Math.hypot(x - previous.x, z - previous.z) / dt
  const zone = site(p, mirror)
  if (zone === 'grid') track.reachedGrid = true
  if (track.reachedGrid && x < -1) {
    // A drive through the community without a stop is not a delivery.
    track.pickup = track.reachedGrid = undefined
  }
  track.approach = Math.max(track.approach ?? x, x)
  if (track.pass) {
    if (x < track.pass.x - 0.3 || z < 2.8) track.pass = undefined
    else if (x > track.pass.x + 0.4) {
      track.pickup = { team, source: 'field', piece: 'cube', ...track.pass }
      track.pass = undefined
    }
  }
  const grid = zone === 'grid'
  if (
    !zone ||
    (grid && !track.pickup) ||
    (zone === 'field' && (track.pickup || track.approach - x < 0.7)) ||
    speed > (grid ? 0.65 : 1.1)
  ) {
    track.stop = undefined
    return
  }
  const last = track.stop
  if (!last || last.site !== zone || Math.hypot(x - last.x, z - last.z) > (grid ? 0.15 : 0.25)) {
    track.stop = { x, z, site: zone, since: now, slowest: speed }
    return
  }
  const slowest = Math.min(last.slowest, speed)
  track.stop = { ...last, slowest }
  if (now - last.since + 1e-9 < (grid ? 0.5 : 0.2)) return
  if (zone === 'field') {
    // A robot merely slowing on its way to the shelves has not taken
    // a cube. Wait until the return leg is visible before claiming it.
    if (slowest <= 0.9 && (!track.pass || x < track.pass.x)) track.pass = { x, z }
    return
  }
  if (grid) {
    if (slowest > 0.35) return
    const pickup = track.pickup!
    // Consume the delivery even if this column is full. The same stop
    // cannot score again after a redirect, a rewind or a board reset.
    track.pickup = track.stop = undefined
    return board?.recordDelivery(pickup, z, reserved, bouncing)
  }
  if (slowest > 0.55 || track.pickup?.source === zone) return
  track.pass = undefined
  track.pickup = { team, source: zone, x, z, piece: zone === 'chute' ? 'cone' : undefined }
}

// One independent clock per physical replay. Rebase onto a new command
// without losing a partial stop, or inheriting a different lineup's cargo.
export class Alliance {
  private readonly elapsed: number
  private readonly rebound?: AllianceMemory['rebound']
  private last?: number
  private robots: Track[]
  constructor(
    readonly roster: Roster,
    initial?: AllianceMemory,
  ) {
    const prior = initial?.key === roster.key ? initial : undefined
    this.elapsed = prior?.elapsed ?? 0
    this.rebound = prior?.rebound
    this.last = prior?.last
    this.robots = prior?.robots ?? roster.partners.map(({ team }) => ({ team }))
  }
  memory(t: number): AllianceMemory {
    const elapsed = this.elapsed + t
    return {
      key: this.roster.key,
      elapsed,
      last: this.last,
      robots: this.robots,
      rebound: pending(this.rebound, elapsed),
    }
  }
  observe(t: number, peers: readonly Point[], board?: Match, reserved?: number) {
    const now = this.elapsed + t
    const dt = now - (this.last ?? -Infinity)
    if (dt < 0.05 - 1e-9) return
    this.last = now
    const bouncing = pending(this.rebound, now)?.node
    const placed: Placement[] = []
    this.robots = this.roster.partners.map(({ index, team }, i) => {
      const p = peers[index]
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return { team }
      const prev = this.robots[i].previous
      // A gap in the feed or a discontinuous jump is no evidence that
      // the robot carried a piece across the field.
      const keep = prev && dt <= 0.2 && Math.hypot(p.x - prev.x, p.z - prev.z) <= 0.1 + 6.5 * dt
      const track = keep ? { ...this.robots[i] } : { team }
      const score = observe(track, p, now, dt, this.roster.mirror, board, reserved, bouncing)
      if (score) placed.push(score)
      return track
    })
    return placed
  }
}

// The transferred contact buffer already contains every measured pose.
// Rebuild only the requested prefix, never read the tape or the live board.
export function allianceHistory(
  roster: Roster,
  initial: AllianceMemory | undefined,
  frames: { peers: Point[] }[],
  start: number,
  step: number,
) {
  const tracker = new Alliance(roster, initial)
  const origin = tracker.memory(0)
  const samples: { time: number; state: AllianceMemory }[] = []
  let i = 0
  return (t: number) => {
    while (i < frames.length && start + i * step <= t) {
      const time = start + i * step
      if (tracker.observe(time, frames[i].peers))
        samples.push({ time, state: tracker.memory(time) })
      i++
    }
    const state = samples.findLast((s) => s.time <= t)?.state ?? origin
    const elapsed = origin.elapsed + t
    return { ...state, elapsed, rebound: pending(state.rebound, elapsed) }
  }
}
