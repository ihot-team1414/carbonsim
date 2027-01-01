import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity, loadPhysics, type Vec3 } from '../shared/physics/rigid'
import { add, cross } from '../shared/physics/rigid/math'
import type { RobotSpec } from '../shared/robot'
import { Balance } from '../src/2018/balance'
import { Platform } from '../src/2018/climb'
import { pieces } from '../src/2018/cubes'
import { center, cubeHeight, inch, rim, signs, trayHalfX, trayHalfZ } from '../src/2018/dimensions'
import { field } from '../src/2018/field'
import { reach, robot, slide } from '../src/2018/robot'

await loadPhysics()

// Lower the real fork onto a rim, lift it into the underside, or run the
// slide into the outer wall. Read angular velocity from successive poses.
type Stroke = 'lower' | 'raise' | 'slide' | 'grip' | 'switch' | 'fence' | 'miss'
function touch(stroke: Stroke, rate: number, side: 1 | -1) {
  const low = stroke === 'switch' || stroke === 'fence'
  const balance = new Balance(low ? (side > 0 ? 'blue' : 'red') : 'scale', -1)
  const { x, y, radius } = balance.beam
  const shaft: Vec3 = [x, y + 7.5 * inch, center]
  const moment = (p: Vec3, j: Vec3) => cross(add(p, shaft, -1), j)[0]
  const sim = makeSimulation(
    {
      ...field,
      rate,
      reactions: true,
    },
    pieces,
  )
  try {
    const { world } = sim
    const end = stroke === 'slide',
      up = stroke === 'raise',
      grip = stroke === 'grip'
    const z = center + side * (radius - (low ? trayHalfZ : 0.335))
    const gap = stroke === 'fence' ? 0.632 : low ? 0.745 : stroke === 'miss' ? 0.823 : 0.68
    const pose = end
      ? { x: x + 0.15, z: center + side * (radius + reach + 0.138), yaw: (-side * Math.PI) / 2 }
      : { x: x - side * (trayHalfX + gap), z, yaw: side > 0 ? 0 : Math.PI }
    const level = up ? y - 0.062 - 0.122 : y + rim + (grip ? cubeHeight / 2 : 0.0965)
    const start = end ? y + rim / 2 : up ? level - 0.012 : level + (low ? 0.19 : 0.012)
    const initial = [start, end ? slide - 0.034 : slide, 1.15, 0, 0]
    const goal = end ? start : up ? level + 0.003 : level - (low ? 0.002 : 0.003)
    const r = sim.addRobot(robot, pose, initial)
    const box = grip
      ? world.add('powerCube', { position: [pose.x + side * reach, start, z] })
      : undefined
    if (grip) r.intake()
    const angle = () => 2 * Math.atan2(balance.pose.rotation[0], balance.pose.rotation[3])
    let fence = false
    let omega = 0,
      net = 0,
      direct = 0,
      pressure = 0,
      last = 0
    for (let i = 0; i < rate * 1.25; i++) {
      if (i === Math.round(rate * 0.3)) {
        r.stop()
        r.aim([goal, slide, 1.15, 0, 0])
      }
      if (i === Math.round(rate * (low ? 0.73 : end ? 0.49 : 0.44))) r.aim(initial)
      // Cube pressure comes from the last tick. A link exchanges its
      // impulse during the current sweep.
      let expected = 0
      if (box !== undefined) {
        for (const c of world.contacts(box)) {
          if (c.other.type !== 'fixture' || c.other.id !== balance.id || !c.force) continue
          expect(world.get(box)!.holder).toBe(r.id)
          expected += moment(c.at, c.normal) * c.force * world.dt
          pressure++
        }
      }
      const theta = angle()
      sim.step([stop])
      balance.read(world)
      for (const { other, loads } of r.clashes) {
        if (other.type === 'fixture' && other.id === balance.id + 'Fence') fence = true
        if (other.type !== 'fixture' || other.id !== balance.id) continue
        for (const patch of loads ?? []) {
          expected -= moment(patch.at, patch.impulse)
          direct++
        }
      }
      if (expected) last = i
      const next = (angle() - theta) * rate
      const actual = (low ? 85 : 170) * (next - omega)
      omega = next
      net += actual
      expect(balance.supported.size).toBe(0)
    }
    expect(world.fixturePose(balance.id)).toEqual(balance.pose)
    expect(last).toBeLessThan(rate)
    if (stroke === 'miss' || stroke === 'fence') {
      if (stroke === 'fence') expect(fence).toBeTrue()
      expect(direct).toBe(0)
      expect(angle()).toBe(0)
    } else {
      expect(grip ? pressure : direct).toBeGreaterThan(0)
      if (grip) expect(direct).toBe(0)
      expect(net * side * (up ? -1 : 1)).toBeGreaterThan(0.1)
    }
  } finally {
    sim.free()
  }
}
for (const stroke of ['lower', 'raise', 'slide', 'grip', 'switch', 'fence', 'miss'] as const)
  test('2018 plate reacts only to signed contact patches · ' + stroke, () => {
    for (const rate of [60, 120, 240]) for (const side of signs) touch(stroke, rate, side)
  })
