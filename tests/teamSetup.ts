// Multiplayer tests need the physics engine, and most of them a crew of Carbons.
import { loadPhysics } from '../shared/physics/rigid'
import { carbon } from '../src/2023/pieces/carbon'
import type { Goal } from '../src/2023/team/alignment'
import { idle } from '../src/2023/team/controls'
import { names, TeamGame, type Crew } from '../src/2023/team/game'

await loadPhysics()

export const carbonGame = () => new TeamGame(names.map(() => carbon))
/** Everybody at the controls with their hands off. */
export function crewed(game = carbonGame()) {
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  const tick = (n: number, each?: () => void) => {
    for (let k = 0; k < n; k++) {
      game.step(1 / 60, seats)
      each?.()
    }
  }
  return { game, seats, tick }
}
/** Chassis pose with some way still to go to a goal, and off to one side. */
export function short(g: Goal, by: number, aside = 0, turn = 0) {
  const c = Math.cos(g.heading),
    s = Math.sin(g.heading)
  return { x: g.x - by * c - aside * s, z: g.z - by * s + aside * c, yaw: g.yaw + turn }
}
/** Empty the carpet of everything a robot could collect. */
export function clearFloor(game: TeamGame) {
  for (const p of game.world.pieces)
    if (p.holder === undefined && p.gate === undefined) game.world.remove(p.id)
}
