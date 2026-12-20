import type { Frame, ScoredPiece } from './game'
import type { Snapshot } from './session'
import { cleanName } from '../../../shared/multiplayer/name.js'

export type Person = { id: number; name: string }
export type Roster = { time: number; teams: number[]; seats: (Person | null)[] }
export type Tape = {
  version: 1
  id: string
  started: number
  rosters: Roster[]
  frames: Frame[]
  plays: ScoredPiece[]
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
      version: 1,
      id: s.matchId!,
      started: Date.now(),
      frames: [],
      rosters: [],
      plays: [],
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
    this.tape.frames.push(structuredClone(frame))
  }
  finish(frame: Frame, plays: ScoredPiece[]) {
    this.capture(frame)
    this.tape.plays = plays.slice()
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
    for (const play of tape.plays) {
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
