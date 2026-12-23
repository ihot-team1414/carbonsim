import { levels, other, type Alliance, type Level } from './field'
import type { Action, Event, Game2025 } from './game'
import { displayClock, type Barge, type Tally } from './rules'

// Display values only. Pieces are packed into flat arrays, so a whole match
// stays small enough to scrub.
export const coralStates = [
  'chute',
  'flight',
  'floor',
  'held',
  'exit',
  'seating',
  'scored',
  'trough',
] as const
export const algaeStates = ['reef', 'mark', 'floor', 'flight', 'held', 'net', 'player'] as const
export const CORAL_STRIDE = 7,
  ALGAE_STRIDE = 4

function snapshot(t: Tally, robots: number) {
  const count = (period: 'auto' | 'teleop') => ({ ...t.coral[period] })
  return {
    score: t.score,
    coral: Object.fromEntries(levels.map((l) => [l, t.count(l)])) as Record<Level, number>,
    auto: count('auto'),
    teleop: count('teleop'),
    processor: t.processor,
    net: t.net,
    leaves: t.leaves.size,
    barge: [...t.barge] as Barge[],
    fouls: t.fouls,
    coralPoints: t.coralPoints,
    algaePoints: t.algaePoints,
    bargePoints: t.bargePoints,
    rp: t.rankingPoints(robots),
  }
}
export type AllianceScore = ReturnType<typeof snapshot>

export function capture(g: Game2025, matchNumber = 1) {
  const { robot, pieces } = g
  const coral = new Float32Array(pieces.coral.length * CORAL_STRIDE)
  pieces.coral.forEach((c, i) =>
    coral.set(
      [coralStates.indexOf(c.state), c.x, c.y, c.z, c.dir.x, c.dir.y, c.dir.z],
      i * CORAL_STRIDE,
    ),
  )
  const algae = new Float32Array(pieces.algae.length * ALGAE_STRIDE)
  pieces.algae.forEach((a, i) =>
    algae.set([algaeStates.indexOf(a.state), a.x, a.y, a.z], i * ALGAE_STRIDE),
  )
  const b = robot.body
  const live = g.liveDrive
  return {
    time: g.time,
    clock: displayClock(g.time),
    phase: g.phase,
    seed: g.seed,
    side: g.side,
    traffic: g.traffic,
    mode: g.mode,
    liveDrive: live,
    matchNumber,
    robots: [
      {
        name: '1414',
        side: g.side,
        x: b.x,
        z: b.z,
        yaw: b.yaw,
        vx: b.vx,
        vz: b.vz,
        rise: robot.rise,
        pitch: robot.hang?.pitch ?? 0,
        mast: 0,
        action: live ? 'Driver control' : g.pilot.label,
      },
      ...g.peers.map((p) => ({
        name: p.spec.name,
        side: p.side,
        x: p.body.x,
        z: p.body.z,
        yaw: p.body.yaw,
        vx: p.body.vx,
        vz: p.body.vz,
        rise: p.climb * 0.3,
        pitch: 0,
        mast: p.mast,
        action: p.climb > 0 ? 'Climb' : p.action,
      })),
    ],
    atoll: {
      elevator: robot.lift.elevator.q,
      arm: robot.lift.arm.q,
      intake: robot.intake.q,
      front: robot.front,
      jaw: robot.jaw,
      hooks: robot.hooks.q,
      rollers: robot.rollers,
      wheels: robot.wheels,
      modules: g.modules.map((m) => [m.angle, m.roll] as [number, number]),
      climb: robot.climb,
      climbing: robot.climbing,
      cage: robot.climbing === 'no' ? -1 : g.cages.at[g.side].indexOf(g.nearestCage(b)),
      coral: robot.coral?.stage ?? null,
      piece: robot.coral?.piece.id ?? -1,
      algae: !!robot.algae,
      reach: robot.reach,
      clearance: robot.hang?.clearance ?? 0,
    },
    coral,
    algae,
    cages: [...g.cages.at.blue, ...g.cages.at.red].map((c) => [c.x, c.z] as [number, number]),
    supply: { ...pieces.supply },
    home: snapshot(g.tallies[g.side], g.traffic ? 3 : 1),
    away: g.traffic ? snapshot(g.tallies[other(g.side)], 3) : undefined,
    own: { ...g.own },
    ownPoints: g.ownPoints + (g.tally.leaves.has(0) ? 3 : 0),
    ownLeave: g.tally.leaves.has(0),
    actions: g.actions.map((a) => ({ ...a })) as Action[],
    events: g.events.slice(-12) as Event[],
    calls: g.referee.calls.slice(-1),
    path: live ? [] : g.pilot.path.map(({ x, z }) => ({ x, z })),
    options: live
      ? []
      : g.pilot.options.map(({ x, z, label, chosen }) => ({ x, z, label, chosen })),
    estimate: g.traffic ? g.estimate : undefined,
    pose: robot.estimate(),
    collisions: g.collisions,
    driven: g.driven,
    drops: robot.misses,
  }
}
export type Frame = ReturnType<typeof capture>

const mix = (a: number, b: number, u: number) => a + (b - a) * u
const turn = (a: number, b: number, u: number) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * u

// Blend two recorded frames for smooth playback. Pieces that jump between
// owners keep the earlier position.
function blend(a: Frame, b: Frame, u: number, time: number): Frame {
  if (u <= 0) return a
  if (u >= 1) return b
  const pack = (p: Float32Array, q: Float32Array, stride: number) => {
    const out = p.slice()
    for (let i = 0; i < p.length; i += stride) {
      const jump = Math.hypot(q[i + 1] - p[i + 1], q[i + 2] - p[i + 2], q[i + 3] - p[i + 3])
      if (jump > 0.8 || !jump) continue
      for (let k = 1; k < stride; k++) out[i + k] = mix(p[i + k], q[i + k], u)
    }
    return out
  }
  return {
    ...a,
    time,
    clock: displayClock(time),
    robots: a.robots.map((r, i) => {
      const s = b.robots[i]
      return {
        ...r,
        x: mix(r.x, s.x, u),
        z: mix(r.z, s.z, u),
        yaw: turn(r.yaw, s.yaw, u),
        rise: mix(r.rise, s.rise, u),
        pitch: mix(r.pitch, s.pitch, u),
        mast: mix(r.mast, s.mast, u),
      }
    }),
    atoll: {
      ...a.atoll,
      elevator: mix(a.atoll.elevator, b.atoll.elevator, u),
      arm: mix(a.atoll.arm, b.atoll.arm, u),
      intake: mix(a.atoll.intake, b.atoll.intake, u),
      front: mix(a.atoll.front, b.atoll.front, u),
      jaw: mix(a.atoll.jaw, b.atoll.jaw, u),
      hooks: mix(a.atoll.hooks, b.atoll.hooks, u),
      climb: mix(a.atoll.climb, b.atoll.climb, u),
      modules: a.atoll.modules.map(([angle, roll], i) => [
        turn(angle, b.atoll.modules[i][0], u),
        mix(roll, b.atoll.modules[i][1], u),
      ]),
    },
    coral: pack(a.coral, b.coral, CORAL_STRIDE),
    algae: pack(a.algae, b.algae, ALGAE_STRIDE),
    cages: a.cages.map(([x, z], i) => [mix(x, b.cages[i][0], u), mix(z, b.cages[i][1], u)]),
  }
}

export const interval = 1 / 15
export class Recording {
  private readonly frames: Frame[] = []
  readonly marks: { time: number; label: string; side: Alliance; points: number }[] = []
  constructor(public head: Frame) {
    this.frames.push(head)
  }
  record(frame: Frame) {
    const last = this.head
    this.head = frame
    for (const e of frame.events)
      if (e.time > last.time)
        this.marks.push({
          time: e.time,
          side: e.side,
          points: e.points,
          label: (e.by ?? '') + ' · ' + e.label,
        })
    const kept = this.frames[this.frames.length - 1]
    if (frame.time - kept.time >= interval - 1e-6 || frame.phase !== kept.phase)
      this.frames.push(frame)
  }
  at(time: number): Frame {
    const { frames, head } = this
    if (time >= head.time) return head
    let lo = 0,
      hi = frames.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (frames[mid].time <= time) lo = mid
      else hi = mid
    }
    const a = frames[lo],
      b = frames[lo + 1] ?? head
    return blend(a, b, (time - a.time) / Math.max(1e-6, b.time - a.time), time)
  }
}
