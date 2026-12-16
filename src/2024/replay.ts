import { recoveryAction } from './load'
import type { Game2024, Aim } from './game'
import type { Body } from '../../shared/physics'
import type { Note } from './types'
import type { RoutePoint } from '../../shared/view/trails'

// Record display values, never controllers or references into the live physics world.
// Resolve identity relationships before copying so camera changes work in replay.
function alliance(team: Game2024['home'], game: Game2024, notes: Note[]) {
  const m = team.match
  const windows = m.windows.map((w) => ({ start: w.start, shots: w.shots.slice() }))
  const players = team.players.map((p) => ({
    body: { ...p.body },
    torque: p.load.torque,
    current: p.load.current,
    strain: p.load.seconds,
    side: p.side,
    ready: p.ready,
    target: p.target,
    held: p.held && notes.find((n) => n.id === p.held?.id),
    speed: p.speed,
    pitch: p.pitch,
    pin: game.referee.pinSignal(p),
    lift: game.lift(p.body),
    climber: team.climber === p,
    designated: team.designatedDefender === p,
  }))
  return {
    match: {
      side: m.side,
      elapsed: m.elapsed,
      remaining: m.remaining,
      phase: m.phase,
      counts: { ...m.counts },
      score: m.score,
      charge: m.charge,
      amplified: m.amplified,
      ampRemaining: m.ampRemaining,
      ampShotsLeft: m.ampShotsLeft,
      windows,
      lastWindow: windows.at(-1),
      parks: m.parks,
      endgame: m.endgame,
      foulPoints: m.foulPoints,
      leaves: m.leaves,
    } as const,
    players,
    lead: players[0],
    tactic: team.tactic,
    role: team.role,
    actions: [...team.actions],
    radio: team.radio && { ...team.radio },
    perfect: team.perfect,
    names: team.names.slice(),
    passes: team.passes,
    steals: team.steals,
    takeaways: team.takeaways.slice(),
    hunter: team.hunter,
    ampOwner: team.ampOwner,
    contester: team.contester,
    defender: team.defender,
    guardSupplying: team.defense.some((d) => d.supplying),
    designatedDefender: !!team.designatedDefender,
    rotating: team.rotating,
    shift: team.shift,
    climb: team.climb,
    aimContact: team.aimContact,
    feedsContested: team.feedsContested,
  }
}

export function capture(g: Game2024, goal: Aim, matchNumber: number, lastResult: string) {
  const notes = g.notes
    .filter((n) => n.state !== 'scored')
    .map((n) => ({ ...n, lift: g.noteLift(n) }))
  const home = alliance(g.home, g, notes)
  const away = g.away && alliance(g.away, g, notes)
  const peerPlayers = [...home.players.slice(1), ...(away?.players ?? [])]
  const scout = g.scout
  const insight = g.insight
  return {
    goal,
    matchNumber,
    seed: g.seed,
    homeDefense: g.homeDefense,
    lastResult,
    home,
    away,
    match: home.match,
    peerPlayers,
    peers: peerPlayers.map((p) => p.body),
    robot: home.lead.body,
    notes,
    held: home.lead.held,
    side: g.side,
    time: g.time,
    traffic: g.traffic,
    mode: g.mode,
    liveDrive: g.liveDrive,
    target: g.target,
    passTarget: { ...g.passTarget },
    autoAmplify: g.autoAmplify,
    comms: g.comms,
    passVision: g.passVision,
    defense: g.defense,
    action: g.action,
    look: g.look,
    ready: g.ready,
    pitch: g.pitch,
    speed: g.speed,
    intake: g.intake,
    solution: { ...g.solution },
    climb: g.climb,
    estimate: g.estimate,
    sightings: g.home.lead.floor(g.time),
    landings: g.home.lead.landings(g.time).map((p) => ({ ...p })),
    singleRunner: g.coveringRunner,
    requestedSpeed: Math.hypot(g.home.lead.command.vx ?? 0, g.home.lead.command.vz ?? 0),
    path: g.path.map(({ x, z, plannedSpeed }: RoutePoint): RoutePoint => ({ x, z, plannedSpeed })),
    credits: g.credits.slice(),
    passes: g.passes,
    supplyPasses: g.supplyPasses,
    received: g.received,
    movingGoals: g.movingGoals,
    misses: g.misses,
    screens: g.screens,
    staged: g.staged,
    calls: g.referee.calls.slice(),
    insight: { action: insight.action, options: insight.options.map((o) => ({ ...o })) },
    scout: scout && {
      estimate: scout.estimate,
      plan: scout.plan,
      reason: scout.reason,
      change: scout.switches.at(-1)?.at,
      hold: scout.hold(g.time, g.match.score - (away?.match.score ?? 0)),
    },
  }
}

export type Frame = ReturnType<typeof capture>
export function lift(frame: Frame, body: Body) {
  return body === frame.robot
    ? frame.climb
    : (frame.peerPlayers.find((p) => p.body === body)?.lift ?? 0)
}

export const interval = 1 / 15
export class Recording {
  private frames: Frame[] = []
  readonly events: { time: number; label: string; home: number; away: number }[] = []
  constructor(public head: Frame) {
    this.frames.push(head)
  }
  record(frame: Frame) {
    const previous = this.head
    this.head = frame
    const labels: string[] = []
    for (const key of ['home', 'away'] as const) {
      const team = frame[key]?.match
      const prior = previous[key]?.match
      if (!team || !prior) continue
      frame[key]!.actions.forEach((action, i) => {
        if (action === recoveryAction && previous[key]?.actions[i] !== action)
          labels.push(frame[key]!.names[i] + ' backed off · drive load')
      })
      const delta = team.score - prior.score
      if (delta) {
        const c = team.counts,
          p = prior.counts
        const reason =
          team.foulPoints > prior.foulPoints
            ? 'Foul'
            : c.amplified > p.amplified
              ? 'Boosted Speaker'
              : c.autoSpeaker + c.speaker > p.autoSpeaker + p.speaker
                ? 'Speaker'
                : c.autoAmp + c.amp > p.autoAmp + p.amp
                  ? 'Amp'
                  : team.leaves > prior.leaves
                    ? 'Leave'
                    : 'Stage'
        labels.push(team.side + ' +' + delta + ' · ' + reason)
      }
      if (team.windows.length > prior.windows.length) labels.push(team.side + ' amplified')
    }
    if (frame.home.tactic !== previous.home.tactic) labels.push('1414 changed strategy')
    if (labels.length)
      this.events.push({
        time: frame.time,
        home: frame.match.score,
        away: frame.away?.match.score ?? 0,
        label: labels.join(' / '),
      })
    if (labels.length || frame.time - this.frames.at(-1)!.time >= interval - 1e-8)
      this.frames.push(frame)
  }
  at(time: number) {
    if (time >= this.head.time) return this.head
    let lo = 0,
      hi = this.frames.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (this.frames[mid].time <= time) lo = mid
      else hi = mid
    }
    return this.frames[lo]
  }
}
