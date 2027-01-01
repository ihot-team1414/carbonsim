import { Trial } from '../shared/trial'
import { pieces } from '../src/2025/pieces'
import { coralTrial } from '../src/2025/trial'

import { expect, test } from 'bun:test'
import { checkRobot, readRobotSpec, mounted, solveLinks } from '../shared/robot'
import { Simulation, emptyField, mechanismOf } from '../shared/physics/rigid'
import { stop } from '../shared/physics'
import { atoll } from '../src/2025/robots/atoll'
import design from '../src/2025/design.json'
import { expectPose } from './posed'

test('the hand, rest and intake use the contact faces and materials from the Atoll drawings', () => {
  const inch = 0.0254
  const contact = atoll.colliders
  expect(contact.every((c) => c.surface)).toBe(true)
  expect(contact[0].surface).toBe('bumper')
  const hand = contact.filter((c) => c.link === 'arm')
  const slot = atoll.pockets.find((p) => p.link === 'arm' && p.piece === 'coral')!.at
  const rails = hand.filter((c) => c.shape.type === 'box' && c.surface === 'acetal')
  expect(rails).toHaveLength(2)
  for (const [i, c] of rails.entries()) {
    if (c.shape.type !== 'box') throw new Error('Expected a flat rub rail')
    expect((c.at[0] - slot[0]) / inch).toBeCloseTo(i ? 0.9 : -0.9, 6)
    expect((c.at[1] - slot[1]) / inch).toBeCloseTo(2.445, 6)
    expect((c.at[2] - slot[2]) / inch).toBeCloseTo(-3.2, 6)
    expect(c.shape.half.map((h) => (2 * h) / inch)).toEqual(
      [0.3, 0.71, 2.9].map((h) => expect.closeTo(h, 6)),
    )
  }
  const rest = hand.filter((c) => c.shape.type === 'cylinder').sort((a, b) => a.at[0] - b.at[0])
  expect(rest.map((c) => c.surface)).toEqual(['acetal', 'aluminum', 'acetal'])
  let end = -2.82
  for (const c of rest) {
    if (c.shape.type !== 'cylinder') throw new Error('Expected a round rod or sleeve')
    expect((c.at[0] - c.shape.halfHeight) / inch).toBeCloseTo(end, 6)
    end = (c.at[0] + c.shape.halfHeight) / inch
    expect((2 * c.shape.radius) / inch).toBeCloseTo(c.surface === 'aluminum' ? 0.374 : 0.75, 6)
  }
  expect(end).toBeCloseTo(2.82, 6)
  expect(contact.filter((c) => c.link === 'intake' && c.surface === 'polycarbonate')).toHaveLength(
    4,
  )
})

test('the 2025 CAD contract, packed links and robot file agree at every tool pose', () => {
  expect(checkRobot(atoll)).toEqual([])
  const imported = readRobotSpec(JSON.parse(JSON.stringify(atoll)))
  expect(imported.problems).toEqual([])
  const spec = imported.spec!
  expect(spec.mesh).toBeUndefined()
  const mechanism = mechanismOf(spec)
  const pocket = spec.pockets.find((p) => p.link === 'arm' && p.piece === 'coral')!
  for (const [name, { Pz, arm }] of Object.entries(design.poses)) {
    const q = spec.poses[name]
    const links = solveLinks(spec, q)
    const slot = mounted(links, pocket).position
    // Independently use the CAD definition, +Y left and +Z high, in inches.
    expect(slot.x / 0.0254).toBeCloseTo(7.713, 5)
    expect(-slot.z / 0.0254).toBeCloseTo(4.03 + 13 * Math.cos((arm * Math.PI) / 180), 5)
    expect(slot.y / 0.0254).toBeCloseTo(Pz + 13 * Math.sin((arm * Math.PI) / 180), 5)
    const solved = mechanism.solve({ x: 0, z: 0, yaw: 0 }, q)
    for (const [id, link] of links) {
      const actual = solved[mechanism.indexOf(id)]
      for (let axis = 0; axis < 3; axis++)
        expect(actual.position[axis], name + ' ' + id).toBeCloseTo(
          link.position.getComponent(axis),
          6,
        )
    }
  }
})

test('the folded intake stops a shortcut and the driver can back out through hover', () => {
  const sim = new Simulation({ ...emptyField, walls: { bounds: [-2, 2, -2, 2] }, pieces: {} })
  try {
    const robot = sim.addRobot(atoll, { x: 0, z: 0, yaw: 0 }, 'load')
    function go(pose: string) {
      robot.aim(pose, true)
      for (let i = 0; i < 240; i++) sim.step([stop])
    }
    expect(robot.canSwing('carry_coral')).toBe(false)
    go('carry_coral')
    expect(robot.arrived).toBeFalse()
    expect(robot.clashes.some((c) => c.other.type === 'robot' && c.other.id === robot.id)).toBe(
      true,
    )
    for (const name of ['hover', 'carry_coral', 'hover', 'L4']) {
      go(name)
      expectPose(robot, atoll.poses[name], 0.01)
    }
  } finally {
    sim.free()
  }
})

test('a real drivetrain, the swing and both sets of rollers transfer one loose pipe, lift it to L4 and eject', () => {
  const { start, run } = coralTrial()
  const trial = new Trial(
    {
      robot: atoll,
      place: { physics: emptyField, walls: { bounds: [-11, 11, -4.4, 4.4] } },
      pieces: { coral: pieces.coral.spec },
    },
    start,
    run,
  )
  try {
    const first = trial.pieces[0].id
    const heights: number[] = []
    let peak = 0
    while (trial.repeat()) {
      expect(trial.robot.clashes).toHaveLength(0)
      for (const contact of trial.robot.gripping) peak = Math.max(peak, contact.force)
      expect(trial.pieces).toHaveLength(1)
      expect(trial.pieces[0].id).toBe(first)
      if (trial.robot.held.length) heights.push(trial.pieces[0].position[1])
    }
    expect(Math.min(...heights)).toBeLessThan(0.18)
    expect(Math.max(...heights)).toBeGreaterThan(1.9)
    expect(peak).toBeLessThan(330)
    expect(trial.robot.held).toHaveLength(0)
    expect(trial.events.some((e) => e.type === 'released' && e.piece === first)).toBe(true)
    const hash = trial.hash()
    trial.rewind(1.7)
    while (trial.repeat());
    expect(trial.hash()).toBe(hash)
  } finally {
    trial.free()
  }
}, 120000)

// The same open-loop motion must tolerate realistic setup errors. The
// controller gets no knowledge of the pipe angle or its lateral offset.
// The largest load can occur between the endpoints when the swing closes
// on a rebounding pipe. Check intermediate speeds and skews too.
for (const speed of [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2]) {
  test(
    'Atoll transfers a loose Coral at ' + speed + ' m/s across offset and yaw errors',
    () => {
      const experiment = {
        robot: atoll,
        place: { physics: emptyField, walls: { bounds: [-11, 11, -4.4, 4.4] as const } },
        pieces: { coral: pieces.coral.spec },
      }
      for (const offset of [-0.02, -0.01, 0, 0.01, 0.02])
        for (const degrees of [-5, -2.5, 0, 2.5, 5]) {
          const label = 'offset ' + offset + ' m, yaw ' + degrees + '°'
          const { start, run } = coralTrial(speed, offset, (degrees * Math.PI) / 180)
          const sim = new Trial(experiment, start, run)
          try {
            const pipe = sim.pieces[0]
            let low = Infinity,
              high = 0,
              clashes = 0,
              peak = 0
            while (sim.repeat()) {
              if (pipe.holder === sim.robot.id) {
                low = Math.min(low, pipe.position[1])
                high = Math.max(high, pipe.position[1])
              }
              clashes += sim.robot.clashes.length
              for (const grip of sim.robot.gripping) peak = Math.max(peak, grip.force)
            }
            const release = sim.events.filter((e) => e.type === 'released' && e.piece === pipe.id)
            expect(clashes, label).toBe(0)
            expect(peak, label).toBeLessThan(330)
            expect(low, label).toBeLessThan(0.18)
            expect(high, label).toBeGreaterThan(1.9)
            expect(release, label).toHaveLength(1)
            expect(sim.robot.held, label).toHaveLength(0)
          } finally {
            sim.free()
          }
        }
    },
    120000,
  )
}
