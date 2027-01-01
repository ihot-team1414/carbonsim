import { expect, test } from 'bun:test'
import { names } from '../src/2023/team/game'
import { idle } from '../src/2023/team/controls'
import { impactRumble } from '../src/2023/ui/team/haptics'
import { driveSound } from '../src/2023/ui/team/robotAudio'
import { FIELD_MIN_Z, stations } from '../src/2023/fieldLayout'
import { carbonGame, clearFloor, crewed } from './teamSetup'

/** Drive one bumper into a piece in the open, then stop. */
function strike(kind: 'cone' | 'cube', speed: number, aside = 0) {
  const { game, seats, tick } = crewed()
  clearFloor(game)
  const id = game.world.add(kind, { position: [-5.4, kind === 'cube' ? 0.121 : 0, 2.6] })
  game.place(1, { x: -6.5, z: 2.6 + aside, yaw: 0 })
  const b = game.robots[1]
  let high = 0,
    tap = 0
  // Blue's drivers look toward -X.
  tick(200, () => {
    seats[1].driver!.forward = game.time < 0.42 ? -speed / 4.8 : 0
    high = Math.max(high, game.world.get(id)!.position[1])
    tap = Math.max(tap, b.cubeHit?.strength ?? 0)
  })
  const [x, , z] = game.world.get(id)!.position
  const found = game.floor.find((p) => p.id === id)
  return { high, far: x + 5.4, side: z - 2.6, tap, found, b }
}

test('bumpers send a light cube flying, shove a heavy cone, and either can be collected again', () => {
  const nudge = strike('cube', 1),
    cube = strike('cube', 4.8),
    cone = strike('cone', 4.8),
    graze = strike('cube', 4.8, 0.5)
  expect(cube.high).toBeGreaterThan(nudge.high)
  expect(cube.far).toBeGreaterThan(nudge.far + 0.5)
  expect(cone.far).toBeGreaterThan(0.4)
  expect(Math.abs(graze.side)).toBeGreaterThan(0.05)
  for (const { found } of [nudge, cube, cone]) expect(found).toBeDefined()
  // The real impulse of the blow drives the rumble and the sound.
  expect(cube.tap).toBeGreaterThan(nudge.tap)
  expect(cone.tap).toBeGreaterThan(cube.tap)
  expect(cone.tap).toBeLessThanOrEqual(1)
  // A piece of a few hundred grams is no crash.
  expect(cone.b.hit).toBeUndefined()
}, 60000)

test('cones in the way get pushed aside, and pass the push on', () => {
  const { game, seats, tick } = crewed()
  clearFloor(game)
  const spots = [
    [0, 0],
    [0.32, 0.2],
    [0.34, -0.22],
    [0.7, 0.02],
  ]
  const ids = spots.map(([x, z]) => game.world.add('cone', { position: [-5.4 + x, 0, 2.6 + z] }))
  game.place(1, { x: -6.6, z: 2.6, yaw: 0 })
  const b = game.robots[1]
  tick(260, () => (seats[1].driver!.forward = game.time < 0.75 ? -0.7 : 0))
  const half = b.half
  for (const [k, id] of ids.entries()) {
    const p = game.world.get(id)!
    expect(
      Math.hypot(p.position[0] + 5.4 - spots[k][0], p.position[2] - 2.6 - spots[k][1]),
    ).toBeGreaterThan(0.05)
    // Nothing ends up inside the bumpers.
    const inside =
      Math.abs(p.position[0] - b.x) < half - 0.05 && Math.abs(p.position[2] - b.z) < half - 0.05
    expect(inside).toBe(false)
  }
}, 60000)

test('a loaded rail slide gives varying pulses without retriggering a crash or buzzing at rest', () => {
  const g = carbonGame(),
    b = g.robots[1]
  clearFloor(g)
  g.place(1, { x: -4, z: FIELD_MIN_Z + b.half + 0.0001, yaw: 0 })
  const seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
  const d = seats[1].driver
  d.right = 1
  d.forward = 0.75
  const effects: number[] = []
  const feedback = impactRumble(
    (_, s) => effects.push(s),
    () => g.time * 1000,
  )
  const pad = { id: 'slide', index: 0 }
  const tick = () => {
    g.step(1 / 60, seats)
    const f = g.frame()
    feedback(f, 2, pad, true)
    feedback(f, 2, pad, true)
  }
  for (let j = 0; j < 70; j++) tick()
  expect(effects.length).toBeGreaterThan(4)
  expect(effects.length).toBeLessThan(14)
  expect(Math.max(...effects)).toBeLessThan(0.5)
  expect(Math.max(...effects) - Math.min(...effects)).toBeGreaterThan(0.05)
  d.forward = 0
  for (let j = 0; j < 70; j++) tick()
  const silent = effects.length
  for (let j = 0; j < 40; j++) tick()
  expect(effects.length).toBe(silent)
})

test('swerve motor noise tracks module speed including rotation in place', () => {
  const b = carbonGame().robots[1]
  expect(driveSound(b).power).toBeCloseTo(0, 3)
  b.omega = 4
  const turning = driveSound(b)
  expect(turning.power).toBeGreaterThan(0.1)
  b.vx = 4
  expect(driveSound(b).pitch).toBeGreaterThan(turning.pitch)
})

test('both decks brake full stick through traction, clank three times and leave the cable lane fast', () => {
  for (const i of [1, 4])
    for (const offset of [0, -2, 2]) {
      const game = carbonGame(),
        seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
      const b = game.robots[i],
        s = stations[Math.floor(i / 3)],
        direction = i === 1 ? 1 : -1
      clearFloor(game)
      game.place(i, { x: s.x - 2.8 * direction, z: s.z + offset, yaw: b.yaw })
      seats[i].driver.forward = -1
      const jolts = new Set<number>()
      let center = 0,
        hitSpeed = 0
      for (let tick = 0; tick < 180 && (b.x - s.x) * direction < 1.43; tick++) {
        game.step(1 / 60, seats)
        if (b.stationHit) {
          if (!jolts.size) hitSpeed = Math.abs(b.vx)
          jolts.add(b.stationHit.time)
        }
        if (Math.abs(b.x - s.x) < 0.05) center = Math.abs(b.vx)
      }
      if (offset) {
        expect(jolts.size).toBe(0)
        // The cable cover is 2 cm high and costs a little speed.
        expect(center).toBeGreaterThan(4.2)
      } else {
        expect(jolts.size).toBe(3)
        expect(hitSpeed).toBeGreaterThan(4)
        // The nose goes up the ramp, and lifting the robot 23 cm takes most of the speed.
        expect(center).toBeGreaterThan(0.8)
        expect(center).toBeLessThan(2.2)
        expect(b.onStation).toBe(false)
        expect(b.hit).toBeUndefined()
      }
    }
}, 90000)

test('a hard crash has a softer aftershock and no retrigger from duplicate snapshots', () => {
  const { game, seats, tick: step } = crewed()
  const b = game.robots[1]
  clearFloor(game)
  game.place(1, { x: -4, z: FIELD_MIN_Z + b.half + 2.4, yaw: 0 })
  seats[1].driver!.right = 1
  let ms = 0
  const effects: number[] = []
  const feedback = impactRumble(
    (_, strength) => effects.push(strength),
    () => ms,
  )
  const tick = (t: number) => {
    ms = t
    feedback(game.frame(), 2, { index: 0, id: 'test' }, true)
  }
  tick(0)
  for (let k = 0; k < 120 && !b.hit; k++) step(1)
  tick(16)
  tick(20)
  tick(320)
  expect(effects).toEqual([1])
  tick(350)
  tick(450)
  expect(effects).toEqual([1, 0.46])
})
