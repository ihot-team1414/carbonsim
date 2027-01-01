import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { loadPhysics } from '../shared/physics/rigid'
import { field } from '../src/2026/field'
import { pieces } from '../src/2026/fuel'
import { robot, pickup } from '../src/2026/robot'

await loadPhysics()

// Roll a second ball toward an intake as a first ball rebounds from the carpet.
// The same sweep still needs floor backing when the approaching pair arms CCD.
function approach(rate: number, seed: number, second: boolean) {
  const sim = makeSimulation({ ...field, rate, reactions: true }, pieces, seed)
  try {
    const { world } = sim
    const pose = { x: 7, z: 4.2, yaw: 0 }
    const bot = sim.addRobot(robot, pose, 'pickup')
    for (let i = 0; i < rate / 10; i++) {
      bot.spin(pickup)
      world.step()
    }
    const x = pose.x + 0.76,
      z = pose.z + 0.0625
    const id = world.add('fuel', {
      position: [x, 0.0758, z],
      velocity: [0, -0.3, 0],
      spin: [0, 0, -12],
    })
    if (second) world.add('fuel', { position: [x + 0.258, 0.0758, z], velocity: [-2.4, 0, 0] })
    const ball = world.get(id)!
    const shape = world.pieceSpec(id).body[0].shape
    if (shape.type !== 'ball') throw Error('Expected sphere')
    const all = world.pieces
    const vx = 4.8
    let load = 0,
      floor = 0,
      vertical = 0
    for (let i = 0; i < rate / 10; i++) {
      const gap = ball.position[1] - shape.radius
      const before = ball.velocity[1]
      bot.drive({ ...pose, x: pose.x + (vx * (i + 1)) / rate }, { vx, vz: 0, omega: 0 })
      bot.spin(pickup)
      world.step()
      for (const p of all)
        if (world.get(p.id) !== p || p.gate !== undefined || p.holder !== undefined)
          throw Error('Lost loose ball')
      vertical = Math.max(vertical, Math.abs(ball.velocity[1]))
      const press = bot.gripping.find((g) => g.piece === id)
      if (!load && press && press.force > 0) {
        expect(gap).toBeGreaterThan(0)
        expect(gap).toBeLessThan(0.003)
        expect(before).toBeGreaterThan(0)
        load = press.force
        floor = world
          .contacts(id)
          .filter((c) => c.other.type === 'fixture' && c.other.id === 'carpet')
          .reduce((f, c) => f + c.force, 0)
      }
    }
    expect(load).toBeGreaterThan(0)
    expect(floor).toBeGreaterThan(0)
    // Neither the chassis nor the tread can supply a downward shot.
    expect(vertical).toBeLessThan(vx + robot.rollers[0].speed)
    return load
  } finally {
    sim.free()
  }
}
for (const rate of [60, 120, 240])
  test(`a second rolling Fuel preserves backing for a bouncing pickup at ${rate} Hz`, () => {
    for (const seed of [0, 12, 37, 113]) {
      const alone = approach(rate, seed, false)
      expect(approach(rate, seed, true)).toBeCloseTo(alone, 4)
    }
  })
