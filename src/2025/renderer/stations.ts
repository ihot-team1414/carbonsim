import { driverStations, type Station } from '../../../shared/view/stations'
import { LENGTH, PROCESSORS, STATIONS, WIDTH, sides, sign } from '../field'

export const stations: Station[] = sides.flatMap((side) => {
  const s = sign(side)
  const wall = side === 'blue' ? 0 : LENGTH
  const processor = PROCESSORS[side]
  return [
    ...driverStations(
      side,
      wall,
      s,
      [-1.83, 0, 1.83].map((d) => WIDTH / 2 + d),
      { x: LENGTH / 2, z: WIDTH / 2 },
    ),
    ...STATIONS[side].map(({ center, inward }, i) => ({
      id: side + '-station-' + (i + 1),
      name: i ? 'Coral station, processor side' : 'Coral station, Barge side',
      eye: { x: center.x - inward.x * 0.85, y: 1.72, z: center.z - inward.z * 0.85 },
      target: { x: center.x + inward.x * 2.6, y: 0.5, z: center.z + inward.z * 2.6 },
      near: 0.75,
    })),
    {
      // The opponent's human player collects what this alliance processes.
      id: side + '-processor',
      name: 'Processor',
      eye: { x: processor.x + s * 0.9, y: 1.65, z: processor.z - processor.inward.z * 1.1 },
      target: { x: processor.x, y: 0.5, z: processor.z + processor.inward.z * 1.8 },
      near: 0.6,
    },
  ]
})
