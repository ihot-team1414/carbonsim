import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { gravity, loadPhysics, turn } from '../shared/physics/rigid'
import { relative } from '../shared/physics/rigid/math'
import { Platform } from '../src/2018/climb'
import { loadRobot, pieces } from '../src/2018/cubes'
import {
  center,
  cubeHeight as h,
  cubeWidth,
  fenceHalfX,
  forward,
  fromWall,
  inch,
  opposite,
  sides,
  switchEdge,
  switchX,
  trayHalfZ,
} from '../src/2018/dimensions'
import { Driver } from '../src/2018/driver'
import { field } from '../src/2018/field'
import { robot } from '../src/2018/robot'
import { Scorekeeper } from '../src/2018/scoring'
import { Vision } from '../src/2018/vision'

await loadPhysics()

test('both Switch pilots can deliver from midfield over the staged fence row', () => {
  for (const side of sides) {
    const sim = makeSimulation({ ...field }, pieces, 17)
    try {
      const { world, bodies } = sim
      const layout = { switch: 1, scale: 1 } as const
      const referee = new Scorekeeper(layout)
      const beam = referee.beams[side]
      const driver = new Driver(side, 'switch', layout, 17)
      const camera = new Vision(17)
      const sign = forward(side)
      const r = sim.addRobot(
        robot,
        {
          x: fromWall(side, switchX + 2.12),
          z: center + sign * (switchEdge - 0.25),
          yaw: side === 'blue' ? Math.PI : 0,
        },
        'stow',
      )
      // The forks point back toward the alliance wall.
      loadRobot(world, opposite(side), r.id)
      const box = world.pieces[0]
      for (const row of [1.5, 2.5])
        world.add('powerCube', {
          position: [
            fromWall(side, switchX + fenceHalfX + cubeWidth / 2 + 0.004),
            h / 2,
            center + sign * row * 28 * inch,
          ],
        })
      let secured = false
      while (world.time < 4) {
        const request = driver.driveRobot(r, {
          body: bodies[0],
          time: world.time,
          owners: referee.owners,
          vault: 0,
          latched: false,
          frame: camera.read(world.time, r.id, bodies, world.pieces),
        })
        sim.step([request])
        beam.read(world)
        referee.update(world.time)
        secured ||= box.holder === r.id
      }
      expect(secured).toBeTrue()
      expect(beam.supported.has(box.id)).toBeTrue()
      expect(beam.owner).toBe(side)
    } finally {
      sim.free()
    }
  }
})

test('a roller delivery lands on the rising plate and reverses two unequal stacks at every rate', () => {
  const crossings: number[] = []
  for (const rate of [60, 120, 240]) {
    const sim = makeSimulation({ ...field, rate }, pieces, 17)
    try {
      const ref = new Scorekeeper({ scale: 1, switch: 1 })
      const { world } = sim,
        beam = ref.beams.scale
      const { x, y, radius } = beam.beam
      const arm = radius - trayHalfZ
      // Approach from Blue and use the normal first scale shot. The near
      // cube is below the intake. The opposing pair has the shorter lever.
      const target = x - 1.323
      const r = sim.addRobot(
        robot,
        { x: target - 0.32, z: center + radius - 0.258, yaw: 0 },
        'stow',
      )
      loadRobot(world, 'blue', r.id)
      const box = world.pieces[0]
      world.add('powerCube', { position: [x - 0.08, y + h / 2 + 0.025, center - arm - 0.05] })
      world.add('powerCube', {
        position: [x - 0.07, y + 1.5 * h + 0.045, center - arm - 0.05],
        rotation: turn([0, 1, 0], 0.05),
      })
      const bottom = world.add('powerCube', {
        position: [x - 0.17, y + h / 2 + 0.035, center + arm + 0.18],
      })
      const release = Math.round(2.4 * rate)
      let free = false,
        hit = false,
        crossed = false
      for (let i = 0; i < 7 * rate; i++) {
        if (i === Math.round(0.2 * rate)) {
          r.stop()
          r.aim('scale')
        }
        const approach = i >= Math.round(1.4 * rate) && i < release
        const vx = approach ? Math.max(-1, Math.min(0.75, 6 * (target - r.chassis.x))) : 0
        if (i === release) {
          expect(box.holder).toBe(r.id)
          expect(beam.owner).toBe('red')
          expect(beam.supported.has(box.id)).toBeFalse()
          r.eject(0.36)
        }
        if (i === release + Math.round(0.43 * rate)) r.stop()
        const vy = box.velocity[1]
        sim.step([{ ...stop, vx }])
        beam.read(world)
        ref.update(world.time)
        if (i < release) continue
        if (!hit) {
          const contacts = world.contacts(box.id)
          const inHand = box.holder !== undefined || r.gripping.some((p) => p.piece === box.id)
          if (!inHand && !contacts.length && !free) {
            expect(beam.supported.has(box.id)).toBeFalse()
            free = true
          }
          if (free && box.velocity[1] - vy + gravity / rate > 0.15) {
            // Air drag alone cannot provide this upward impulse. A crate at
            // the correct final height can still have lost the first impact.
            expect(
              contacts.some(
                (c) => c.other.type === 'piece' && c.other.id === bottom && c.force > 0,
              ),
            ).toBeTrue()
            hit = true
          }
        }
        if (!crossed && beam.height('blue') < y) {
          crossings.push((i - release + 1) / rate)
          crossed = true
        }
      }
      expect(hit && crossed).toBeTrue()
      expect(beam.supported.size).toBe(4)
      expect(relative(beam.pose, box).position[1]).toBeGreaterThan(h)
      expect(beam.owner).toBe('blue')
    } finally {
      sim.free()
    }
  }
  expect(Math.max(...crossings) - Math.min(...crossings)).toBeLessThan(0.25)
})
