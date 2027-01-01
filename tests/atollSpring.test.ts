import { expect, test } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { checkRobot, readRobotSpec } from '../shared/robot'
import { mountCsv, scoresAt, Trial, rate } from '../shared/trial'
import { atoll } from '../src/2025/robots/atoll'
import { atollSpring } from '../src/2025/robots/atollSpring'
import { reefBranch, threaded } from '../src/2025/reef'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, restore, type Setup } from '../src/bench/setup'
import { trialSetup } from '../src/bench/trials'
import { pickup } from '../tools/2025/pickup'

await loadPhysics()

function replay({ robot, place, sample, start, run }: Setup) {
  return new Trial(experiment(place, robot.spec, seasonPieces, sample), start, run)
}

test('the spring intake is a portable loose-pipe variant with no commanded nose lift', () => {
  const robot = atollSpring
  expect(checkRobot(robot)).toEqual([])
  expect(readRobotSpec(JSON.parse(JSON.stringify(robot))).problems).toEqual([])
  expect(robot.transport).toBe('free')
  expect(robot.poses.pickup[5]).toBe(0)
  expect(atoll.poses.pickup[5]).toBeGreaterThan(0)
  const shaft = (id: string) => robot.rollers.find((r) => r.id === id)!
  expect(shaft('A').treads).toHaveLength(8)
  expect(shaft('K').treads).toHaveLength(7)
  expect(shaft('A').treads![0].tractionAngle).toBe(-shaft('A').treads![7].tractionAngle!)
  expect(trialSetup('atoll-spring-l2', { mode: 'typical', seed: 4 })!.sample).toEqual({
    mode: 'typical',
    seed: 4,
    physicsRate: 960,
  })
})

test('L4 clears the folded intake and scores by contact on every substep, including replay', () => {
  const setup = trialSetup('atoll-spring-l4')!
  const rig = replay(setup)
  try {
    expect(rig.physicsRate).toBe(960)
    let visits = 0,
      peak = 0,
      constrained = false
    const id = rig.pieces[0].id
    while (
      rig.repeat(undefined, () => {
        visits++
        const [p] = rig.pieces
        if (p.id !== id || p.holder !== undefined || p.gate !== undefined || rig.robot.held.length)
          constrained = true
        peak = Math.max(peak, rig.robot.deflections.find((d) => d.link === 'swing')!.rotation[2])
      })
    ) {}
    expect(visits).toBe((rig.length * rig.physicsRate) / rate)
    expect(constrained).toBeFalse()
    expect(peak).toBeGreaterThan((5 * Math.PI) / 180)
    expect(peak).toBeLessThan((40 * Math.PI) / 180)
    const motion = rig.mountTrace()!
    const swing = motion.links.indexOf('swing')
    expect(swing).toBeGreaterThanOrEqual(0)
    expect(motion.rate).toBe(960)
    expect(motion.firstStep).toBe(0)
    expect(motion.length).toBe(visits + 1)
    const angles = Array.from(
      { length: motion.length },
      (_, i) => motion.vector(i, swing, 'rotation')[2],
    )
    expect(Math.max(...angles)).toBeCloseTo(peak, 6)
    const csv = mountCsv(motion).split('\n')
    const angleColumn = csv[0]
      .split(',')
      .findIndex((name) => name.endsWith('_swing_rotation_z_rad'))
    expect(angleColumn).toBeGreaterThan(0)
    const atPeak = angles.indexOf(Math.max(...angles))
    const row = csv[atPeak + 1].split(',').map(Number)
    expect(row[0]).toBe(atPeak / rig.physicsRate)
    expect(row[angleColumn]).toBeCloseTo(peak, 6)
    const result = scoresAt(rig.events, rig.step)
    expect(result.map((e) => [e.region, e.piece])).toEqual([['L4 right', id]])
    const end = rig.hash()
    rig.rewind(2.7)
    expect(rig.mountTrace()!.length).toBe(1 + Math.round(2.7 * rig.physicsRate))
    expect(motion.length).toBe(visits + 1)
    expect(rig.step).toBe(Math.round(2.7 * rate))
    expect(scoresAt(rig.events, rig.step)).toEqual([])
    while (rig.repeat()) {}
    expect(rig.hash()).toBe(end)
    expect(mountCsv(rig.mountTrace()!) === csv.join('\n')).toBeTrue()
    expect(scoresAt(rig.events, rig.step)).toEqual(result)
  } finally {
    rig.free()
  }
}, 120000)

// The passive handoff can slip at 480 Hz, so this rig runs at 960 and up.
for (const physicsRate of [960, 1920]) {
  for (const level of ['L2', 'L3', 'L4'] as const) {
    if (level === 'L4' && physicsRate === 960) continue // replay check above
    test(`${level} stays threaded after the spring intake backs clear at ${physicsRate} Hz`, () => {
      const setup = trialSetup('atoll-spring-' + level.toLowerCase())!
      const rig = replay({ ...setup, sample: { ...setup.sample!, physicsRate } })
      const branch = reefBranch(level)
      try {
        expect(rig.physicsRate).toBe(physicsRate)
        const id = rig.pieces[0].id
        while (rig.repeat()) {
          const [p] = rig.pieces
          if (p.holder !== undefined || p.gate !== undefined || rig.robot.held.length)
            throw new Error('Constrained the pipe during free placement')
          if (rig.step > rig.length - rate && !threaded(p, branch))
            throw new Error('Pipe slipped off the branch at tick ' + rig.step)
        }
        expect(rig.chassis.z).toBeGreaterThan(atollSpring.half + 0.4)
        expect(scoresAt(rig.events).map((e) => [e.region, e.piece])).toEqual([[branch.id, id]])
      } finally {
        rig.free()
      }
    }, 120000)
  }
}

for (const yawDeg of [0, 35, -35]) {
  test(
    'the live hood interlock saves replayable commands for a ' + yawDeg + ' degree approach',
    async () => {
      const { setup, report } = await pickup({
        level: 'L4',
        speed: 1,
        offsetMm: 0,
        yawDeg,
        shimMm: 6.35,
        sample: { mode: 'nominal', seed: 0 },
      })
      expect(report.physicsHz).toBe(960)
      expect(report.scored).toBe(yawDeg >= 0)
      if (yawDeg >= 0) expect(report.foldAtS!).toBeGreaterThanOrEqual(report.scheduledFoldS)
      else {
        expect(report.foldAtS).toBeNull()
        expect(setup.run!.log.at(-1)!.command.wheels).toBe('stop')
      }
      const saved = restore(JSON.parse(JSON.stringify(describe(setup))))
      if (typeof saved === 'string') throw new Error(saved)
      const rig = replay(saved)
      try {
        while (rig.repeat()) {}
        expect(rig.hash()).toBe(report.hash)
        expect(scoresAt(rig.events, rig.step)).toEqual(report.scores)
      } finally {
        rig.free()
      }
    },
    120000,
  )
}
