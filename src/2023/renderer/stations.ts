import { driverStations, type Station } from '../../../shared/view/stations'
import {
  FIELD_CENTER_X as x,
  FIELD_CENTER_Z as z,
  FIELD_MAX_X,
  FIELD_MIN_X,
  FIELD_MAX_Z,
  LOW_X,
  HIGH_Z,
} from '../fieldLayout'
export const stations: Station[] = (['blue', 'red'] as const).flatMap((side) => {
  const blue = side === 'blue'
  const wall = blue ? FIELD_MAX_X : FIELD_MIN_X
  const opposite = blue ? FIELD_MIN_X : FIELD_MAX_X
  const inward = blue ? 1 : -1
  return [
    ...driverStations(
      side,
      wall,
      -inward,
      [-3.0464, -1.2176, 0.6112].map((d) => z + d),
      { x, z },
    ),
    ...[0.098, 1.594].map((d, i) => ({
      id: side + '-double-' + (i ? 'outer' : 'inner'),
      name: 'Double substation · ' + (i ? 'outer' : 'inner'),
      eye: { x: opposite - inward * 0.5, y: 1.68, z: HIGH_Z + d },
      target: { x: opposite + inward * 4, y: 0.55, z: HIGH_Z + d - 0.8 },
      near: 1.22,
    })),
    {
      id: side + '-single',
      name: 'Single substation',
      eye: { x: blue ? LOW_X : 2 * x - LOW_X, y: 1.64, z: FIELD_MAX_Z + 0.52 },
      target: { x: blue ? LOW_X + 1 : 2 * x - LOW_X - 1, y: 0.38, z: FIELD_MAX_Z - 3.6 },
      near: 0.93,
    },
  ]
})
