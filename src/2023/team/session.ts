import { cleanName } from '../../../shared/multiplayer/name'
import { Seats } from '../../../shared/multiplayer/room'
import { TeamGame, duration, names, type Frame } from './game'
import { idle, parseInput } from './controls'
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
}

// Allocate once per robot, including operator-only crews. Reserve all existing
// numbers first so a new arrival never renumbers a teammate. Also handles an
// older host with no numbers, or an invalid/duplicated number on the wire.
export function lineup(owners: Owners, prior?: number[]) {
  const available = new Set(carbonTeams)
  const teams = npcTeams.map(({ team }, i) => {
    if (owners[2 * i] == null && owners[2 * i + 1] == null) return team
    const number = prior?.[i]
    if (number && available.delete(number)) return number
    return 0
  })
  const next = available.values()
  return teams.map((team) => team || next.next().value!)
}

export class Session {
  game = new TeamGame()
  running = false
  private players = new Map<number, string>()
  private final?: Snapshot
  disconnect(player: number) {
    this.players.delete(player)
    this.seats.leave(player)
  }
  private remainder = 0
  private teams = lineup([])
  seats = new Seats(names.length, idle, (seat) => {
    const i = Math.floor(seat / 2)
    this.game.changeOwner(i, !!(seat % 2))
    const teams = lineup(this.seats.owners, this.teams)
    // A new crew starts at zero. A partner joining or leaving keeps the tally.
    // Flights keep their release-time tally until they settle.
    if (teams[i] !== this.teams[i]) this.game.robots[i].placed = []
    this.teams = teams
  })
  // Guest IDs come from the host's data channels, never the packet.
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
    this.final = undefined
    this.game = new TeamGame()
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
      this.remainder -= 1 / 60
    }
    if (this.game.time >= duration) {
      this.running = false
      // A departure during results must not erase who scored.
      this.final = structuredClone(this.snapshot())
    }
  }
  snapshot(): Snapshot {
    return (
      this.final ?? {
        players: Object.fromEntries(this.players),
        frame: this.game.frame(),
        owners: this.seats.owners.slice(),
        teams: this.teams,
        running: this.running,
      }
    )
  }
}
