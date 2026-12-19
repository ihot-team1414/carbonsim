import { driverStations, type Station } from '../../../shared/view/stations'
import { sides, sign, X, LENGTH, WIDTH, AMPS, SOURCES, SPEAKERS } from '../field'
export const stations: Station[] = sides.flatMap((side) => {
  const { a, b, feed } = SOURCES[side]
  const span = Math.hypot(a.x - b.x, a.z - b.z)
  const s = sign(side)
  const amp = AMPS[side]
  return [
    ...driverStations(
      side,
      X(side, 0),
      s,
      [-67, 67, 139].map((d) => SPEAKERS[side].z + d * 0.0254),
      { x: LENGTH / 2, z: WIDTH / 2 },
    ),
    {
      id: side + '-source',
      name: 'Source',
      eye: {
        x: (a.x + b.x) / 2 + (s * 0.55 * (b.z - a.z)) / span,
        y: 1.68,
        z: (a.z + b.z) / 2 + (0.55 * Math.abs(a.x - b.x)) / span,
      },
      target: { x: feed.x - s * 2, y: 0.5, z: feed.z - 2 },
      near: 0.94,
    },
    {
      id: side + '-amp',
      name: 'Amp',
      eye: { x: amp.x, y: 1.65, z: amp.z - 0.54 },
      target: { x: amp.x + s * 1.6, y: 0.42, z: amp.z + 4 },
      near: 0.9,
    },
  ]
})
