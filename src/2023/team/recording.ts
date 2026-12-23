import type { Frame, LostPiece, Robot, ScoredPiece } from './game'
import type { Snapshot } from './session'
import { cleanName } from '../../../shared/multiplayer/name.js'
import { decodeFrames, encodeFrames, pack, unpack } from './wire.js'

export type Person = { id: number; name: string }
export type Roster = { time: number; teams: number[]; seats: (Person | null)[] }
/** Version 1 came before the shared physics engine. Its pieces have no IDs, and
 *  every robot is described by Carbon's arm. */
export type Tape = {
  version: 1 | 2
  id: string
  started: number
  rosters: Roster[]
  frames: Frame[]
  plays: ScoredPiece[]
  losses: LostPiece[]
}
/** A piece in a version 1 frame. */
export type OldPiece = {
  piece: 'cone' | 'cube'
  x: number
  y: number
  z: number
  roll: number
  yaw?: number
  orientation?: [number, number, number, number]
}
type OldFrame = Omit<Frame, 'pieces' | 'robots'> & {
  pieces: OldPiece[]
  robots: (Omit<Robot, 'design' | 'joints'> & { q: [number, number, number, number, number] })[]
}
/** Read any stored recording. Throws if it is not one. */
export function openTape(data: unknown): Tape {
  const tape = data as Tape
  if (!tape || !Array.isArray(tape.frames) || !Array.isArray(tape.plays))
    throw Error('Unsupported replay')
  if (tape.version === 2)
    return {
      ...tape,
      losses: tape.losses ?? [],
      frames: decodeFrames(tape.frames, 256).map(unpack),
    }
  if (tape.version !== 1) throw Error('Unsupported replay')
  const frames = (tape.frames as unknown as OldFrame[]).map(
    ({ pieces, robots, ...frame }): Frame => ({
      ...frame,
      pieces: [],
      old: pieces,
      robots: robots.map((b) => ({
        ...b,
        design: '',
        joints: b.q.slice(0, 3).map((v) => (v * Math.PI) / 180),
      })),
    }),
  )
  return { ...tape, frames, losses: [] }
}
/** What to store or send. Pass it to JSON.stringify. */
export function storedTape({ frames, ...tape }: Tape) {
  return { ...tape, frames: [...encodeFrames(frames)] }
}
/** Plays whose piece was still in its node at the end. */
export function standing({ plays, losses }: Pick<Tape, 'plays' | 'losses'>) {
  return plays.filter(
    (p) =>
      !losses.some(
        (l) => l.time >= p.time && l.side === p.side && l.node === p.node && l.item === p.item,
      ),
  )
}

export function playerLabel(snapshot: Snapshot, id: number) {
  return cleanName(snapshot.players?.[id]) || (id === 0 ? 'Host' : 'P' + id)
}

// Only the host records. Roster changes have their own timestamps so a crew
// swap during a roller stroke or a pause cannot rewrite earlier credit.
export class Recorder {
  readonly tape: Tape
  constructor(s: Snapshot) {
    this.tape = {
      version: 2,
      id: s.matchId!,
      started: Date.now(),
      frames: [],
      rosters: [],
      plays: [],
      losses: [],
    }
    this.roster(s)
    this.capture(s.frame)
  }
  roster(s: Snapshot) {
    const prior = this.tape.rosters.at(-1)
    if (
      prior &&
      s.owners.every((id, i) =>
        id === null
          ? !prior.seats[i]
          : prior.seats[i]?.id === id && prior.seats[i]?.name === playerLabel(s, id),
      ) &&
      s.teams.every((n, i) => n === prior.teams[i])
    )
      return
    const next = {
      time: s.frame.time,
      teams: s.teams.slice(),
      seats: s.owners.map((id) => (id === null ? null : { id, name: playerLabel(s, id) })),
    }
    if (prior?.time === next.time) this.tape.rosters.pop()
    this.tape.rosters.push(next)
  }
  capture = (frame: Frame) => {
    // Keep what a replay will show, rounded the same way.
    this.tape.frames.push(unpack(pack(frame)))
  }
  finish(frame: Frame, plays: readonly ScoredPiece[], losses: readonly LostPiece[]) {
    this.capture(frame)
    // Rounded like the frames, so a play and the frame it shows in still agree.
    const tidy = (time: number) => Math.round(time * 1e5) / 1e5
    this.tape.plays = plays.map((p) => ({
      ...p,
      time: tidy(p.time),
      release: tidy(p.release),
    }))
    this.tape.losses = losses.map((l) => ({ ...l, time: tidy(l.time) }))
    return this.tape
  }
}

export function rosterAt(tape: Tape, time: number) {
  return tape.rosters.findLast((r) => r.time <= time) ?? tape.rosters[0]
}
export function snapshotAt(tape: Tape, time: number): Snapshot {
  const roster = rosterAt(tape, time)
  let lo = 0,
    hi = tape.frames.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (tape.frames[mid].time <= time) lo = mid
    else hi = mid
  }
  return {
    running: false,
    frame: tape.frames[lo],
    teams: roster.teams,
    matchId: tape.id,
    owners: roster.seats.map((person) => person?.id ?? null),
    players: Object.fromEntries(
      roster.seats.flatMap((person) => (person ? [[person.id, person.name]] : [])),
    ),
  }
}

export type Stint = {
  person: Person
  seat: number
  team: number
  start: number
  end: number
  meters: number
  peak: number
  pieces: number
  points: number
}

export function summarize(tape: Tape) {
  const last = tape.frames.at(-1)!
  const plays = standing(tape)
  const stints: Stint[] = []
  // Continue a stint through changes to *other* seats. Equal usernames are
  // never an identity key. Driver and operator share credit for a single play.
  const active: (Stint | undefined)[] = []
  for (const [i, roster] of tape.rosters.entries()) {
    for (const [seat, person] of roster.seats.entries()) {
      if (!person) {
        active[seat] = undefined
        continue
      }
      const team = roster.teams[seat >> 1]
      const previous = active[seat]
      const end = tape.rosters[i + 1]?.time ?? last.time
      if (
        previous &&
        previous.person.id === person.id &&
        previous.person.name === person.name &&
        previous.team === team
      ) {
        previous.end = end
        continue
      }
      const stint = {
        person,
        seat,
        team,
        start: roster.time,
        end,
        meters: 0,
        peak: 0,
        pieces: 0,
        points: 0,
      }
      active[seat] = stint
      stints.push(stint)
    }
  }
  for (const stint of stints) {
    const index = stint.seat >> 1
    // A seat change at the same tick as a release occurs after that step.
    for (const play of plays) {
      // Pushing a piece onto the other grid earns nobody a point here.
      if (play.side !== undefined && play.side !== Math.floor(index / 3)) continue
      if (play.robot !== index || play.release <= stint.start || play.release > stint.end) continue
      stint.pieces++
      stint.points += play.points
    }
    for (let j = 1; j < tape.frames.length; j++) {
      const a = tape.frames[j - 1],
        b = tape.frames[j]
      if (b.time <= stint.start) continue
      if (a.time >= stint.end) break
      const r = a.robots[index],
        s = b.robots[index]
      const share =
        (Math.min(b.time, stint.end) - Math.max(a.time, stint.start)) / (b.time - a.time)
      stint.meters += Math.hypot(s.x - r.x, s.z - r.z) * share
      stint.peak = Math.max(stint.peak, Math.hypot(s.vx, s.vz))
    }
    stint.meters = Math.round(stint.meters * 10) / 10
    stint.peak = Math.round(stint.peak * 100) / 100
  }
  return {
    id: tape.id,
    started: tape.started,
    scores: last.scores,
    duration: last.time,
    stints: stints.filter((s) => s.end > s.start),
  }
}
export type Result = ReturnType<typeof summarize>
