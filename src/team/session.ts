import { Seats } from '../../shared/multiplayer/room'
import { TeamGame, duration, names, type Frame } from './game'
import { idle, parseInput } from './controls'

export type Snapshot = { frame: Frame; running: boolean; owners: (number | null)[] }
export class Session {
  game = new TeamGame()
  running = false
  private remainder = 0
  seats = new Seats(names.length, idle, (seat) =>
    this.game.changeOwner(Math.floor(seat / 2), !!(seat % 2)),
  )
  // Guest IDs come from the host's data channels, never the packet.
  receive(player: number, data: unknown, now: number) {
    if (!data || typeof data !== 'object') return
    if ('seat' in data && typeof data.seat === 'number') return this.seats.claim(player, data.seat)
    const input = parseInput(data)
    if (input) this.seats.input(player, input, now)
  }
  reset() {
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
    if (this.game.time >= duration) this.running = false
  }
  snapshot(): Snapshot {
    return { frame: this.game.frame(), owners: this.seats.owners, running: this.running }
  }
}
