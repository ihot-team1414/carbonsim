import { expect, test } from 'bun:test'
import { compileFieldPackage, readFieldPackage } from '../shared/game/fieldPackage'
import { loadPhysics } from '../shared/physics/rigid'
import { makePrototype } from '../shared/robot/prototype'
import { Trial, sequence } from '../shared/trial'
import { seasonPieces } from '../src/bench/pieces'

await loadPhysics()
const piece = seasonPieces.find((p) => p.id === 'fuel')!
const robot = makePrototype()
const { run, hold } = sequence(robot)
hold(480, 'floor')
run.changes.push({
  step: 358,
  add: { kind: 'fuel', position: [2, 1, 2], rotation: [0, 0, 0, 1], velocity: [6, 0, 0] },
})
const start = { robot: { x: 1, z: 1, yaw: 0 }, joints: robot.poses.floor, pieces: [] }

function create(physicsRate: number) {
  const place = compileFieldPackage(
    readFieldPackage({
      version: 1,
      name: 'Two beam test',
      bounds: [0, 8, 0, 4],
      fixtures: [
        {
          id: 'frame',
          at: [2, 1, 2],
          parts: [{ shape: { type: 'box', half: [0.1, 0.1, 0.1] }, at: [0, 0, 0.5] }],
        },
      ],
      sensors: [
        {
          id: 'entry',
          type: 'passage',
          fixture: 'frame',
          gates: [{ at: [0.02, 0, 0], normal: [1, 0, 0], radius: 0.3 }],
        },
        {
          id: 'exit',
          type: 'passage',
          fixture: 'frame',
          gates: [0.02, 0.15].map((x) => ({ at: [x, 0, 0], normal: [1, 0, 0], radius: 0.3 })),
        },
        {
          id: 'caught',
          type: 'occupancy',
          dwell: 0.05,
          volume: { at: [2.25, 1, 2], shape: { type: 'box', half: [0.25, 0.2, 0.2] } },
        },
      ],
    }),
  )
  return new Trial({ place, robot, physicsRate, pieces: { fuel: piece.spec } }, start, run)
}

for (const hz of [120, 480])
  test('a tossed ball crosses both sensors across a checkpoint at ' + hz + ' Hz', () => {
    const trial = create(hz)
    try {
      while (trial.repeat()) {}
      const end = () => ({ events: structuredClone(trial.events), hash: trial.hash() })
      const full = end()
      expect(full.events).toMatchObject([
        { type: 'scored', region: 'entry', step: 359 },
        { type: 'scored', region: 'exit', step: 362 },
        { type: 'scored', region: 'caught', step: 364 },
      ])
      for (const step of [360, 361, 350, 0]) {
        trial.rewind(step / 120)
        while (trial.repeat()) {}
        expect(end()).toEqual(full)
      }
      trial.rewind(3)
      trial.remove(trial.pieces[0].id)
      trial.advance(run.log[0].command)
      expect(trial.events).toHaveLength(1)
      expect(trial.events[0]).toMatchObject({ type: 'scored', region: 'entry' })
    } finally {
      trial.free()
    }
  })
