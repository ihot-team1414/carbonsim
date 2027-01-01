import { expect, test } from 'bun:test'
import { checkField, type PieceSpec, type Pose, type Vec3 } from '../shared/physics/rigid'
import { add, dot, rotate } from '../shared/physics/rigid/math'
import { rate, Trial } from '../shared/trial'
import design from '../src/2025/design.json'
import { pieces, coralInner } from '../src/2025/pieces'
import { placementTrial } from '../src/2025/placement'
import { reefBranch, reefStand, threaded, type BranchLevel } from '../src/2025/reef'
import { atoll } from '../src/2025/robots/atoll'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { expectPose } from './posed'

const inch = 0.0254
const levels = ['L2', 'L3', 'L4'] as const
const place = { physics: reefStand, walls: reefStand.walls }
const coral = pieces.coral.spec

function begin(level: BranchLevel, offset = 0, spec: PieceSpec = coral) {
  const { start, run } = placementTrial(level, offset)
  return new Trial({ robot: atoll, place, pieces: { coral: spec } }, start, run)
}

// Coordinates of a world point relative to the axis of the loose pipe.
function inBore(pipe: Pose, point: Vec3) {
  const axis = rotate(pipe.rotation, [0, 1, 0])
  const delta = add(point, pipe.position, -1)
  const along = dot(delta, axis)
  return { along, radial: Math.hypot(...add(delta, axis, -along)) }
}

test('both sets of physical branch tips meet the Reef drawing', () => {
  expect(checkField({ ...reefStand, pieces: { coral } })).toEqual([])
  const { reef } = design
  for (const side of [-1, 1] as const) {
    for (const level of levels) {
      const branch = reefBranch(level, side)
      const part = reefStand.fixtures.find((f) => f.id === branch.id)!.parts[0]
      expect(part.pin).toBe(true)
      if (part.shape.type !== 'cylinder') throw new Error('Expected a straight pipe at the tip')
      expect(part.shape.radius / inch).toBeCloseTo(0.83, 5)
      const axis = rotate(part.rotation!, [0, 1, 0])
      const [x, y, z] = add(part.at!, axis, part.shape.halfHeight)
      const [r, h] = reef.tips_from_centre[level]
      expect(x / inch).toBeCloseTo(side * reef.branch_y, 5)
      expect(y / inch).toBeCloseTo(h, 5)
      expect(z / inch + reef.face_from_centre).toBeCloseTo(r, 5)
      expect((Math.atan2(axis[1], axis[2]) * 180) / Math.PI).toBeCloseTo(
        level === 'L4' ? 90 : 35,
        5,
      )
    }
  }
})

for (const level of levels) {
  const right = reefBranch(level)
  for (const branch of [right, reefBranch(level, -1)]) {
    test(`Atoll picks up one Coral and threads ${branch.id}, then drives clear`, () => {
      const trial = begin(level, branch.tip[0] - right.tip[0])
      try {
        const pipe = trial.pieces[0]
        const release = trial.log.find(({ command }) => command.wheels === 'out')!.step
        expect(trial.changes).toHaveLength(0)
        expect(pipe.position[1]).toBeCloseTo(2.25 * inch, 5)
        expect(pipe.holder).toBeUndefined()
        let pickedUp = false,
          seated = 0
        while (trial.repeat()) {
          // Only the bumper leans on the face of the Reef.
          expect(trial.robot.clashes.filter((c) => c.link !== 'base')).toHaveLength(0)
          if (pipe.holder === trial.robot.id && pipe.position[1] < 0.2) pickedUp = true
          if (trial.step === release) {
            expect(pickedUp).toBe(true)
            expect(trial.robot.held[0]?.id).toBe(pipe.id)
            expect(trial.robot.grips[0].limit).toBeGreaterThan(coral.mass * 9.81)
            expectPose(trial.robot, atoll.poses[level])
            expect(trial.chassis.z - atoll.half).toBeWithin(-0.002, 0.01)
            const tip = inBore(pipe, branch.tip)
            expect(tip.along).toBeGreaterThan((11.875 * inch) / 2)
            expect(tip.radial).toBeLessThan(coralInner - 0.83 * inch)
            expect(threaded(pipe, branch)).toBe(false)
          }
          if (trial.step > release) {
            seated = pipe.asleep && threaded(pipe, branch) ? seated + 1 : 0
          }
        }
        expect(trial.pieces).toHaveLength(1)
        expect(trial.pieces[0]).toBe(pipe)
        expect(trial.chassis.z - atoll.half).toBeGreaterThan(0.45)
        expect(trial.robot.held).toHaveLength(0)
        expect(seated).toBeGreaterThan(rate / 2)
        expect(inBore(pipe, branch.tip).along).toBeLessThan(-3 * inch)
        // The pin bears on the 2-inch inner radius. The bend or upright
        // supplies the other reaction with the robot completely clear.
        const { contacts, touching } = trial.reading(trial.time)
        expect(touching.some((p) => p.type === 'robot')).toBe(false)
        expect(
          contacts.some(
            (c) =>
              c.other.type === 'fixture' &&
              c.other.id === branch.id &&
              c.force > 0 &&
              Math.abs(inBore(pipe, c.at).radial - coralInner) < 0.002,
          ),
        ).toBe(true)
        const events = trial.events
        expect(
          events.some((e) => e.type === 'released' && e.piece === pipe.id && e.speed > 2),
        ).toBe(true)
        expect(events.filter((e) => e.type === 'scored').map((e) => e.region)).toEqual([branch.id])

        const hash = trial.hash()
        trial.rewind(release / rate - 0.5)
        while (trial.repeat());
        expect(trial.hash()).toBe(hash)
      } finally {
        trial.free()
      }
    })
  }
}

test('Atoll leaves a long Coral seated when backing off the angled L3 branch', () => {
  const { start, run } = placementTrial('L3')
  const branch = reefBranch('L3')
  const retreat = run.log.find(({ command }) => command.vz > 0)!.step
  const trial = new Trial(
    experiment('2025', atoll, seasonPieces, { mode: 'limits', seed: 801 }),
    start,
    run,
  )
  try {
    const pipe = trial.pieces[0]
    // The nose of the tube has reached the upright, but its trailing rim
    // is still between the wheels. Check the whole withdrawal for pullback.
    let depth = Infinity
    let seated = 0
    while (trial.repeat()) {
      if (trial.step < retreat) continue
      depth = Math.min(depth, -inBore(pipe, branch.tip).along)
      seated = pipe.asleep && threaded(pipe, branch) ? seated + 1 : 0
    }
    expect(depth).toBeGreaterThan(3 * inch)
    expect(seated).toBeGreaterThan(rate)
    expect(trial.events.some((e) => e.type === 'scored' && e.region === branch.id)).toBe(true)
    expect(trial.chassis.z - atoll.half).toBeGreaterThan(0.45)
  } finally {
    trial.free()
  }
}, 120000)

for (const offset of [-0.1, 0.1]) {
  test(`commanding ${offset * 100} cm along the face misses L4 after a real grip and release`, () => {
    const trial = begin('L4', offset)
    try {
      const branch = reefBranch('L4')
      expect(trial.start).toEqual(placementTrial().start)
      while (trial.repeat()) expect(threaded(trial.pieces[0], branch)).toBe(false)
      const miss = trial.chassis.x + design.arm.plane_x * inch - branch.tip[0]
      expect(Math.abs(miss - offset)).toBeLessThan(0.012)
      expect(trial.events.some((e) => e.type === 'released' && e.speed > 2)).toBe(true)
      expect(trial.events.some((e) => e.type === 'scored')).toBe(false)
      // It drops to the carpet, or catches on the lower part of the Reef.
      expect(trial.pieces[0].position[1]).toBeLessThan(0.7)
    } finally {
      trial.free()
    }
  })
}

test('the same commands with a plugged bore strike the L4 tip and fail to seat', () => {
  const trial = begin('L4', 0, { ...coral, cavity: undefined, rollerBore: undefined })
  try {
    const branch = reefBranch('L4')
    let hit = false
    while (trial.repeat()) {
      hit ||= trial
        .reading(trial.time)
        .contacts.some((c) => c.other.type === 'fixture' && c.other.id === branch.id && c.force > 0)
      expect(threaded(trial.pieces[0], branch)).toBe(false)
    }
    expect(hit).toBe(true)
    expect(trial.events.some((e) => e.type === 'released')).toBe(true)
    expect(trial.events.some((e) => e.type === 'scored')).toBe(false)
  } finally {
    trial.free()
  }
})
