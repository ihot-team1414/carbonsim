import type { Detail, GameField, GameFixture } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import { turn, type Feeder, type Region } from '../../shared/physics/rigid'
import { multiply } from '../../shared/physics/rigid/math'
import { arena } from './arena'
import { hands } from './crew'
import { assembly } from './fabrication'
import {
  bays,
  fromRail,
  hatchHeight,
  heading,
  length,
  middle,
  panelY,
  point,
  rocket,
  ship,
  stations,
  width,
  type Bay,
  type Station,
} from './layout'
import { floorId, hookId, spacecraft } from './spacecraft'

export const verticalPanel = (yaw: number) => multiply(heading(yaw), turn([0, 0, 1], Math.PI / 2))
export const atBrushes = 0.034
export const cargoGate = (s: Station) => s.id + '-chute'
export const bucket = (b: Bay) => b.id + '-cargo'

function makeField(): GameField {
  const fixtures: GameFixture[] = [],
    details: Detail[] = [],
    feeders: Feeder[] = [...hands],
    regions: Region[] = []
  const build = assembly(fixtures, details)
  arena(build)
  spacecraft(build)
  const segments: [number, number, number, number][] = []
  for (const s of stations) {
    feeders.push(
      {
        id: s.id,
        piece: 'hatch',
        at: point(s, atBrushes, hatchHeight),
        rotation: verticalPanel(s.yaw),
        supply: s.wing === -1 ? 11 : 10,
        gate: true,
      },
      { id: cargoGate(s), piece: 'cargo2019', at: point(s, -0.149, 1.114), supply: 6 },
    )
  }
  for (const b of bays) {
    if (!b.blank)
      feeders.push({
        id: hookId(b),
        piece: 'hatch',
        at: point(b, 0, panelY(b)),
        supply: 0,
        fixedMount: true,
      })
    // Coordinates are in the face frame. A single supply port feeds each
    // rocket level but there is a separate resting place behind each hatch.
    const side = b.craft === 'rocket'
    regions.push({
      id: bucket(b),
      accepts: ['cargo2019'],
      clear: true,
      dwell: 0.22,
      volume: {
        at: point(b, side ? -0.159 : -0.247, panelY(b) + (side ? 0 : 0.12)),
        rotation: heading(b.yaw),
        shape: { type: 'box', half: side ? [0.141, 0.193, 0.245] : [0.245, 0.346, 0.258] },
      },
    })
    if (!side || b.level) continue
    const x = b.port.x
    const z = fromRail(b.wing, rocket.edge)
    const corner = x + Math.sign(b.x - x) * rocket.half
    segments.push([corner, z, 2 * b.x - corner, 2 * b.z - z])
    if (b.end === -1) {
      segments.push([x - rocket.half, z, x + rocket.half, z])
      const edge = fromRail(b.wing, 0.164)
      segments.push([x - 1.245, edge, x + 1.245, edge])
    }
  }
  return {
    fixtures,
    details,
    feeders,
    regions,
    surfaces,
    rate: 120,
    walls: {
      bounds: [0, length, 0, width],
      segments,
      obstacles: [
        [
          ship.bow + 0.187,
          length - ship.bow - 0.187,
          middle - ship.half + 0.132,
          middle + ship.half - 0.132,
        ],
      ],
    },
  }
}
export const field = makeField()

/** Ship floors that the magnets let go of when the Sandstorm ends. */
export const floors = bays.filter((b) => b.craft === 'ship').map(floorId)
