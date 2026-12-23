import { cleanName } from '../../../shared/multiplayer/name'
import { Seats } from '../../../shared/multiplayer/room'
import { stop } from '../../../shared/physics'
import { dock, reflect } from './alignment'
import { nodeZ } from './grid'
import { TeamGame, duration, names, type Frame, type Robot } from './game'
import { idle, parseInput } from './controls'
import { carbon } from '../pieces/carbon'
import { lineup as cast } from '../robots/lineup'
import { zebraMatches } from '../zebra'

export const npcTeams = zebraMatches[0].teams
const carbonTeams = [1414, 9414, 8414, 7414, 6414, 5414]
type Owners = (number | null)[]
export type Snapshot = {
  frame: Frame
  running: boolean
  owners: Owners
  teams: number[]
  players?: Record<number, string>
  matchId?: string
}

// Allocate once per robot, including operator-only crews. Reserve all existing
// numbers first so a new arrival never renumbers a teammate. Also handles an
// older host with no numbers, or an invalid/duplicated number on the wire.
export function lineup(owners: Owners, prior?: number[], matchId?: string) {
  const available = new Set(carbonTeams)
  const teams = cast(matchId).map(({ team }, i) => {
    if (owners[2 * i] == null && owners[2 * i + 1] == null) return team
    const number = prior?.[i]
    if (number && available.delete(number)) return number
    return 0
  })
  const next = available.values()
  return teams.map((team) => team || next.next().value!)
}

// crypto.randomUUID is restricted to secure contexts. LAN hosts still
// need a unique local ID for each game.
function newMatchId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (byte, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + byte.toString(16).padStart(2, '0'),
  ).join('')
}

/** What a page shows before the first packet, without a world to simulate. */
export function beforeMatch(): Snapshot {
  const designs = cast()
  return {
    running: false,
    owners: Array(2 * names.length).fill(null),
    teams: lineup([]),
    frame: {
      time: 0,
      scores: [0, 0],
      tilts: [0, 0],
      pieces: [],
      robots: designs.map((spec, i): Robot => ({
        ...stop,
        design: spec.id,
        x: reflect(dock - 0.3, i),
        z: nodeZ([8, 4, 0, 0, 4, 8][i]),
        yaw: i < 3 ? 0 : Math.PI,
        half: spec.half,
        mass: spec.mass,
        joints: [...spec.poses.stow],
        task: 'stow',
        mode: 'cone',
        held: null,
        status: 'Stowed',
        placed: [],
        limited: false,
      })),
      coach: [0, 1].map(() => ({ board: Array(27).fill(null), calls: [null, null, null] })),
    },
  }
}

/** Needs the physics engine. Await `loadPhysics()` first. */
export class Session {
  matchId = newMatchId()
  game = new TeamGame(cast(this.matchId))
  // Sample on physics ticks so frame drops cannot skip a section of the replay.
  record?: (frame: Frame) => void
  private tick = 0
  running = false
  private players = new Map<number, string>()
  private final?: Snapshot
  disconnect(player: number) {
    this.players.delete(player)
    this.seats.leave(player)
  }
  private remainder = 0
  private teams = lineup([], undefined, this.matchId)
  seats = new Seats(names.length, idle, (seat) => {
    const i = Math.floor(seat / 2)
    this.game.changeOwner(i, !!(seat % 2))
    const teams = lineup(this.seats.owners, this.teams, this.matchId)
    // A new crew starts at zero. A partner joining or leaving keeps the tally.
    // Flights keep their release-time tally until they settle.
    if (teams[i] !== this.teams[i]) this.game.newCrew(i)
    this.teams = teams
    this.game.recast(i, this.design(i))
  })
  /** Players drive Carbon. An empty seat gets the robot this match cast in it. */
  private design(i: number) {
    const crewed = this.seats.owners[2 * i] !== null || this.seats.owners[2 * i + 1] !== null
    return crewed ? carbon : cast(this.matchId)[i]
  }
  // The authority assigns player IDs. Never read an ID from a control packet.
  receive(player: number, data: unknown, now: number) {
    if (!data || typeof data !== 'object') return
    if ('name' in data) {
      const name = cleanName(data.name)
      if (name) this.players.set(player, name)
      else this.players.delete(player)
      return true
    }
    if ('spectate' in data) {
      this.seats.leave(player)
      return true
    }
    if ('seat' in data && typeof data.seat === 'number') return this.seats.claim(player, data.seat)
    const input = parseInput(data)
    if (input) this.seats.input(player, input, now)
  }
  reset() {
    this.record = undefined
    this.seats.clearInputs()
    this.final = undefined
    this.matchId = newMatchId()
    this.tick = 0
    this.teams = lineup(this.seats.owners, this.teams, this.matchId)
    this.game.dispose()
    this.game = new TeamGame(names.map((_, i) => this.design(i)))
    this.remainder = 0
    this.running = false
  }
  advance(now: number, elapsed: number) {
    if (!this.running) return
    this.remainder += Math.min(0.25, elapsed)
    const seats = names.map((_, i) => ({
      driver: this.seats.read(i * 2, now)?.drive,
      operator: this.seats.read(i * 2 + 1, now)?.buttons,
    }))
    while (this.remainder >= 1 / 60) {
      this.game.step(1 / 60, seats)
      if (++this.tick % 4 === 0 && this.game.time < duration - 1e-6)
        this.record?.(this.game.frame(false))
      this.remainder -= 1 / 60
    }
    if (this.game.time >= duration) {
      this.running = false
      // A departure during results must not erase who scored.
      this.final = structuredClone(this.snapshot())
    }
  }
  /** The physics engine keeps its memory until told. */
  dispose() {
    this.game.dispose()
  }
  snapshot(): Snapshot {
    return (
      this.final ?? {
        matchId: this.matchId,
        players: Object.fromEntries(this.players),
        frame: this.game.frame(),
        owners: this.seats.owners.slice(),
        teams: this.teams,
        running: this.running,
      }
    )
  }
}
