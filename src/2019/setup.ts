import type { GameMatch } from '../../shared/game'
import { makeSimulation } from '../../shared/game'
import { field, verticalPanel } from './field'
import { bays, direction, fromWall, hab, middle, point, sides, wings } from './layout'
import { pieces } from './pieces'
import { robot } from './robot'

export const roster: GameMatch['sides'] = ['blue', 'blue', 'blue', 'red', 'red', 'red']
const seats = [-1, 1, 0] as const
export function start(seed?: number) {
  const sim = makeSimulation(field, pieces, seed)
  const { world } = sim
  for (const side of sides) {
    for (const lane of seats) {
      const yaw = direction(side) === 1 ? 0 : Math.PI
      const chassis = { x: fromWall(side, lane ? 0.64 : 1.684), z: middle + lane * hab.lane, yaw }
      const r = sim.addRobot(robot, chassis, 'preload')
      const position = r.link('plunger').position
      world.add('hatch', { position, rotation: verticalPanel(yaw) })
    }
    // The two staggered rows share space over the low depot rails.
    for (const s of wings)
      for (let i = 0; i < 3; i++) {
        world.add('cargo2019', {
          position: [fromWall(side, 0.17 + i * 0.335), 0.166, middle + s * 1.794],
        })
        world.add('cargo2019', {
          position: [fromWall(side, 0.336 + i * 0.335), 0.166, middle + s * 2.0835],
        })
      }
  }
  for (const b of bays) {
    if (b.craft === 'ship' && !b.blank)
      world.add('cargo2019', { position: point(b, -0.278, 0.468) })
  }
  return sim
}
