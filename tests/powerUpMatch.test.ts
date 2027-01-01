import { expect, test } from 'bun:test'
import { neutral, type Input } from '../shared/game'
import { loadPhysics, type PieceState } from '../shared/physics/rigid'
import {
  assignments,
  autoLine,
  autonomous,
  center,
  cubeHeight,
  duration,
  endgame,
  sides,
} from '../src/2018/dimensions'
import { PowerUpMatch, season } from '../src/2018/game'
import { beamIds } from '../src/2018/goals'
import { halfLength } from '../src/2018/robot'
import { Scorekeeper } from '../src/2018/scoring'
import { PowerUps } from '../src/2018/vault'
import { Vision } from '../src/2018/vision'

await loadPhysics()

test('2018 uses the four FMS layouts and the lights follow the actual moving plates', () => {
  const patterns = new Set<string>()
  for (const seed of [0, 1, 2, 3]) {
    const layout = assignments(seed)
    patterns.add(JSON.stringify(layout))
    const table = new Scorekeeper(layout)
    const lights = table.lights(0)
    for (const detail of season.field.details!)
      if (detail.light) expect(Number.isInteger(lights[detail.light])).toBeTrue()
    for (const id of beamIds) {
      const sign = id === 'scale' ? layout.scale : layout.switch
      const blue = lights[id + sign],
        red = lights[id + -sign]
      expect(blue & 255).toBeGreaterThan(blue >> 16)
      expect(red & 255).toBeLessThan(red >> 16)
      expect(season.field.fixtures.find((f) => f.id === id)?.moving).toBeTrue()
    }
  }
  expect(patterns.size).toBe(4)
  expect(season.autoSeconds).toBe(15)
  expect(season.duration).toBe(150)
  for (const pose of season.poses) expect(season.robot.poses[pose]).toBeDefined()
})

test('the field timer changes periods and counts down to zero', () => {
  const table = new Scorekeeper(assignments(0))
  const lit = (time: number) => {
    const lamps = table.lights(time)
    return [0, 1, 2].map(
      (n) =>
        Array.from({ length: 7 }, (_, i) => lamps['timer' + n + i]).filter((v) => v === 0xff4313)
          .length,
    )
  }
  expect(lit(0)).toEqual([6, 2, 5]) // 0:15
  expect(lit(15)).toEqual([5, 2, 5]) // 2:15
  expect(lit(149.4)).toEqual([6, 6, 2]) // 0:01
  expect(lit(150)).toEqual([6, 6, 6]) // 0:00
})

test('force and boost have switch, scale and combined levels, one play and one opposing queue', () => {
  for (const level of [1, 2, 3]) {
    const power = new PowerUps()
    power.red.count.force = power.blue.count.boost = power.red.count.boost = level
    power.red.count.levitate = 2
    expect(power.press('red', 'force', 14.99)).toBeFalse()
    expect(power.press('red', 'force', 20)).toBeTrue()
    expect(power.press('red', 'boost', 20.01)).toBeFalse()
    expect(power.affects('red', 'force', 'switch')).toBe(level !== 2)
    expect(power.affects('red', 'force', 'scale')).toBe(level !== 1)
    expect(power.press('blue', 'boost', 24)).toBeTrue()
    expect(power.press('red', 'levitate', 24)).toBeFalse()
    power.red.count.levitate++
    expect(power.press('red', 'levitate', 25)).toBeTrue()
    expect(power.press('red', 'levitate', 25)).toBeFalse()
    // Banked after activation still counts in the vault but cannot change the paid level.
    power.red.count.force = 3
    power.advance(29.999)
    expect(power.active?.level).toBe(level)
    expect(power.active?.side).toBe('red')
    expect(power.queued?.until).toBe(40)
    power.advance(30)
    expect(power.affects('red', 'force', 'scale')).toBeFalse()
    expect(power.affects('blue', 'boost', 'switch')).toBe(level !== 2)
    expect(power.affects('blue', 'boost', 'scale')).toBe(level !== 1)
    power.advance(40)
    expect(power.active).toBeUndefined()
    expect(power.press('red', 'force', 41)).toBeFalse()
    expect(power.press('red', 'boost', duration)).toBeFalse()
  }
})

test('a bumper crossing counts once and timed powers obey the ownership clock', () => {
  const ref = new Scorekeeper(assignments(0))
  const atLine = { x: autoLine - halfLength, z: center, yaw: 0 }
  ref.autoRun(0, 'blue', { ...atLine, x: atLine.x - 0.001 })
  expect(ref.totals.blue.autoRun).toBe(0)
  ref.autoRun(0, 'blue', atLine)
  ref.autoRun(0, 'blue', atLine)
  expect(ref.totals.blue.autoRun).toBe(5)
  ref.power.blue.count.force = 3
  ref.power.red.count.boost = 2
  ref.power.press('blue', 'force', 20)
  ref.power.press('red', 'boost', 22)
  for (let step = 0; step <= 20 * 120; step++) {
    ref.update(20 + step / 120)
    if (step === 0) expect(ref.owners).toEqual({ blue: 'blue', scale: 'blue', red: undefined })
    if (step === 1200) expect(ref.owners.scale).toBeUndefined()
  }
  expect(ref.totals.blue.ownership).toBe(20)
  expect(ref.totals.red.ownership).toBe(0)
  expect(ref.score('blue')).toBe(25)
})

test('floor camera delivers old measurements and rejects high, occluded and distant cubes', () => {
  const detect = (id: number, x: number, z: number, y = cubeHeight / 2): PieceState => ({
    id,
    kind: 'powerCube',
    position: [x, y, z],
    rotation: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    asleep: true,
  })
  const cam = new Vision(11)
  const bodies = [
    { x: 1, z: 1, yaw: 0 },
    { x: 2, z: 1, yaw: 0 },
  ]
  const cubes = [detect(1, 2, 2), detect(2, 2, 2, 0.8), detect(3, 3, 1), detect(4, 12, 1)]
  expect(cam.read(0, 0, bodies, cubes).cubes).toHaveLength(0)
  cubes[0].position = [1, 0.15, 3]
  bodies[1].x = 4
  expect(cam.read(0.05, 0, bodies, cubes).traffic).toHaveLength(0)
  const first = cam.read(0.08, 0, bodies, cubes)
  expect(first.time).toBe(0)
  expect(first.traffic).toEqual([{ x: 2, z: 1 }])
  expect(first.cubes.map((c) => c.id)).toEqual([1])
  expect(first.cubes[0].x).toBeCloseTo(2, 1)
  expect(cam.read(0.13, 0, bodies, cubes).cubes[0].x).toBeCloseTo(1, 1)
})

// Run through every fixed step including the real opening in manual mode.
// Different layouts exercise the two approaches past the switches.
for (const [seed, auto] of [
  [0, true],
  [1, false],
] as const) {
  test(
    '3v3 scores with physical bodies to the horn · ' + (auto ? 'AI' : 'manual + assist'),
    () => {
      const match = new PowerUpMatch({ seed, auto })
      try {
        const { simulation, referee, drivers } = match
        const { world } = simulation
        expect(match.sides).toEqual(['blue', 'blue', 'blue', 'red', 'red', 'red'])
        expect(world.pieces).toHaveLength(38)
        expect(world.robots).toHaveLength(6)
        expect(match.score().phase).toBe('Auto')
        const ids = world.pieces.map((p) => p.id)
        const attempted: Input = {
          ...neutral,
          pose: 'force',
          special: true,
          eject: true,
          vx: -4,
          vz: 3,
          omega: 6,
        }
        const assist: Input = { ...neutral, assist: true }
        const held = new Set<number>()
        for (let i = 0; i < Math.round(duration / world.dt); i++) {
          const time = world.time
          assist.special = time >= 124
          const input = auto
            ? neutral
            : time < autonomous
              ? attempted
              : time < 15.4
                ? { ...neutral, pose: 'carry', vz: 1 }
                : time === 15.4
                  ? { ...neutral, pose: 'force' }
                  : time === 19
                    ? { ...neutral, special: true }
                    : time < 19
                      ? neutral
                      : time < 19.02
                        ? { ...assist, pose: 'carry' }
                        : assist
          match.step(input)
          if (world.time === autonomous) {
            expect(match.score().phase).toBe('Teleop')
            expect(drivers[0].selected).toBe('carry')
            expect(referee.power.blue.preferred).toBeUndefined()
            for (const side of sides) {
              const tally = referee.totals[side]
              expect(tally.autoRun).toBe(15)
              expect(tally.autoOwnership).toBeGreaterThan(0)
              expect(tally.autoOwnership % 2).toBe(0)
              expect(tally.quest).toBeTrue()
            }
          }
          if (!auto && world.time === 15.4) expect(simulation.bodies[0].vz).toBeGreaterThan(0)
          if (!auto && time === 15.4)
            expect(match.score().stats![2]).toEqual({ label: 'Force', value: '0/3' })
          if (!auto && time === 19) {
            expect(referee.power.blue.count.force).toBe(1)
            expect(referee.power.active).toMatchObject({ side: 'blue', power: 'force', level: 1 })
            expect(match.score().status).toContain('Force')
          }
          if (world.time === endgame) expect(match.score().phase).toBe('Endgame')
          for (const r of world.robots) {
            const { x, y, z, yaw, pitch, roll } = r.chassis
            const b = simulation.bodies[r.id]
            if (
              !Number.isFinite(
                x + (y ?? 0) + z + yaw + (pitch ?? 0) + (roll ?? 0) + b.vx + b.vz + b.omega,
              ) ||
              !r.joints.every(Number.isFinite)
            )
              throw Error('Invalid robot ' + r.id + ' at ' + world.time)
            const grip = r.held[0]
            if (grip) held.add(grip.id)
          }
          for (const piece of world.pieces) {
            if (
              !piece.position.every(Number.isFinite) ||
              !piece.rotation.every(Number.isFinite) ||
              !piece.velocity.every(Number.isFinite) ||
              !piece.spin.every(Number.isFinite)
            )
              throw Error('Invalid cube ' + piece.id + ' at ' + world.time)
          }
        }
        const final = match.score()
        expect(final.phase).toBe('Final')
        expect(world.time).toBe(duration)
        expect(world.pieces.length).toBeGreaterThanOrEqual(ids.length)
        expect(world.pieces.length).toBeLessThanOrEqual(60)
        for (const id of ids) expect(world.get(id)).toBeDefined()
        expect(held.size).toBeGreaterThan(20)
        for (const id of beamIds) {
          const beam = referee.beams[id]
          expect(final.fixtures![id]).toEqual(beam.pose)
          expect(beam.supported.size).toBeGreaterThan(0)
          expect([...beam.supported].some((id) => held.has(id))).toBeTrue()
        }
        for (const side of sides) {
          const { power, totals } = referee
          expect(final[side]).toBeGreaterThan(100)
          expect(totals[side].ownership).toBeGreaterThan(totals[side].autoOwnership)
          expect(power[side].cubes).toBeGreaterThanOrEqual(3)
          expect(power[side].cubes).toBeLessThanOrEqual(9)
          expect(power[side].played.levitate).toBeTrue()
          for (const id of power[side].credited) expect(world.get(id)).toBeDefined()
          expect(totals[side].parked + totals[side].climbed).toBeGreaterThan(0)
        }
        expect(referee.totals.blue.climbed + referee.totals.red.climbed).toBeGreaterThan(0)
        match.step(attempted)
        expect(world.time).toBe(duration)
        expect(match.score()).toEqual(final)
      } finally {
        match.dispose()
      }
    },
    600000,
  )
}
