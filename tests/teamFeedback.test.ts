import { expect, test } from 'bun:test'
import { TeamGame, names } from '../src/2023/team/game'
import { idle } from '../src/2023/team/controls'
import { impactRumble } from '../src/2023/ui/team/haptics'
import { driveSound } from '../src/2023/ui/team/robotAudio'
import { FIELD_MIN_Z, stations } from '../src/2023/fieldLayout'
import { LoosePieces } from '../src/2023/team/loosePieces'
import type { Cargo } from '../src/2023/team/feeds'
import { field } from '../src/2023/team/alignment'

function strike(speed: number, offset = 0) {
  const cube: Cargo = { piece: 'cube', x: -5, z: 0, source: 0 }
  const floor = [cube],
    world = new LoosePieces(field)
  const pad = { x: -5.62, z: offset, half: 0.451, yaw: 0, vx: speed, vz: 0, omega: 0, mass: 54 }
  let high = 0,
    far = 0,
    force = 0
  for (let k = 0; k < 240; k++) {
    const before = { ...pad }
    if (k === 15) pad.vx = 0
    pad.x += pad.vx / 60
    world.step(
      1 / 60,
      floor,
      [before],
      [pad],
      [0, 0],
      (_, strength) => (force = Math.max(strength, force)),
    )
    expect(floor.length + world.pieces().length).toBe(1)
    const piece = world.pieces()[0]
    if (piece) {
      high = Math.max(high, piece.y)
      far = Math.max(far, piece.x + 5)
      expect(Math.hypot(...piece.orientation!)).toBeCloseTo(1)
    }
  }
  expect(floor[0]).toBe(cube)
  expect(floor[0].source).toBe(0)
  return { high, far, force, x: cube.x, z: cube.z }
}

test('a low dribble and a full-speed bumper launch retain one retrievable cube', () => {
  const slow = strike(0.72),
    fast = strike(4.6),
    graze = strike(4.6, 0.51)
  expect(slow.x).toBeGreaterThan(-4.94)
  expect(slow.high).toBeLessThan(0.09)
  expect(fast.high).toBeGreaterThan(0.32)
  expect(fast.far).toBeGreaterThan(2)
  expect(fast.force).toBeGreaterThan(slow.force)
  expect(Math.abs(graze.z)).toBeGreaterThan(0.1)
  expect(graze.far).toBeLessThan(fast.far)
})

test('a driven bumper shoves a heavy cone, which rocks, slides and settles upright', () => {
  function push(speed: number, yaw = 0) {
    const cone: Cargo = { piece: 'cone', x: -5, z: 0 }
    const floor = [cone],
      world = new LoosePieces(field)
    const pad = { x: -5.7, z: 0.04, half: 0.451, yaw, vx: speed, vz: 0, omega: 0, mass: 54 }
    let rocked = 0
    for (let k = 0; k < 240; k++) {
      const before = { ...pad }
      if (k === 15) pad.vx = 0
      pad.x += pad.vx / 60
      world.step(1 / 60, floor, [before], [pad], [0, 0], () => {})
      const piece = world.pieces()[0]
      if (!piece) continue
      expect(piece.orientation).toBeUndefined()
      expect(piece.y).toBeGreaterThanOrEqual(0)
      // The top leans away from the robot, short of the balance point.
      expect(piece.roll).toBeLessThanOrEqual(0)
      expect(piece.roll).toBeGreaterThan(-0.6)
      rocked = Math.max(rocked, -piece.roll)
    }
    // The same object returns to the intake targets, clear of the bumper.
    expect(floor).toHaveLength(1)
    expect(floor[0]).toBe(cone)
    expect(world.pieces()).toHaveLength(0)
    expect(cone.x - pad.x).toBeGreaterThan(pad.half + 0.1)
    return { x: cone.x, rocked }
  }
  const slow = push(1.4),
    fast = push(4.4)
  expect(slow.x).toBeGreaterThan(-5)
  expect(fast.x).toBeGreaterThan(slow.x + 0.4)
  expect(fast.x).toBeLessThan(-2)
  expect(fast.rocked).toBeGreaterThan(slow.rocked)
})

test('a sliding cone wakes the piece it hits, while touching neighbours stay asleep', () => {
  const floor: Cargo[] = [
    { piece: 'cone', x: -5, z: 0 },
    { piece: 'cube', x: -4.72, z: 0 },
    { piece: 'cone', x: -5, z: 2 },
    { piece: 'cone', x: -4.8, z: 2 },
  ]
  const [struck, next, ...pile] = floor
  const world = new LoosePieces(field)
  const pad = { x: -5.7, z: 0, half: 0.451, yaw: 0, vx: 3, vz: 0, omega: 0, mass: 54 }
  for (let k = 0; k < 240; k++) {
    const before = { ...pad }
    if (k === 12) pad.vx = 0
    pad.x += pad.vx / 60
    world.step(1 / 60, floor, [before], [pad], [0, 0], () => {})
  }
  expect(new Set(floor)).toEqual(new Set([struck, next, ...pile]))
  expect(next.x).toBeGreaterThan(struck.x + 0.2)
  expect(pile.map((p) => p.x)).toEqual([-5, -4.8])
})

test('a match bumper wakes the floor cube it reaches first and reports a light tap', () => {
  const g = new TeamGame(),
    b = g.robots[1]
  Object.assign(b, { x: -5.64, z: 0, vx: 4.8 })
  const cube: Cargo = { x: -5, z: 0, piece: 'cube' },
    cone: Cargo = { x: -4.8, z: 1.2, piece: 'cone' }
  g.floor = [cube, cone]
  const seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
  seats[1].driver.forward = -1
  for (let k = 0; k < 10; k++) g.step(1 / 60, seats)
  expect(g.floor).toEqual([cone])
  expect(g.frame().pieces.find((p) => p.piece === 'cube')!.y).toBeGreaterThan(0.12)
  expect(b.cubeHit?.strength).toBeGreaterThan(0.7)
  expect(b.hit).toBeUndefined()
})

test('a loaded rail slide gives varying pulses without retriggering a crash or buzzing at rest', () => {
  const g = new TeamGame(),
    b = g.robots[1]
  g.floor = []
  Object.assign(b, { x: -4, z: FIELD_MIN_Z + b.half + 0.0001, vx: -0.45, vz: -0.1 })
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
  const b = new TeamGame().robots[1]
  expect(driveSound(b).power).toBe(0)
  b.omega = 4
  const turning = driveSound(b)
  expect(turning.power).toBeGreaterThan(0.1)
  b.vx = 4
  expect(driveSound(b).pitch).toBeGreaterThan(turning.pitch)
})

test('both decks brake full stick through traction, clank three times and leave the cable lane fast', () => {
  for (const i of [1, 4])
    for (const offset of [0, -2, 2]) {
      const game = new TeamGame(),
        seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
      const b = game.robots[i],
        s = stations[Math.floor(i / 3)],
        direction = i === 1 ? 1 : -1
      game.floor = []
      Object.assign(b, { x: s.x - 2.8 * direction, z: s.z + offset, vx: 4.8 * direction })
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
        expect(center).toBeGreaterThan(4.5)
      } else {
        expect(jolts.size).toBe(3)
        expect(hitSpeed).toBeGreaterThan(4)
        expect(center).toBeGreaterThan(1.6)
        expect(center).toBeLessThan(2.2)
        expect(b.onStation).toBe(false)
        expect(b.hit).toBeUndefined()
      }
    }
})

test('a hard crash has a softer aftershock and no retrigger from duplicate snapshots', () => {
  const game = new TeamGame()
  const b = game.robots[1]
  Object.assign(b, { x: -4, z: FIELD_MIN_Z + b.half + 0.001, vz: -4.8 })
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
  game.step(
    1 / 60,
    names.map(() => ({ driver: idle().drive, operator: 0 })),
  )
  tick(16)
  tick(20)
  tick(320)
  expect(effects).toEqual([1])
  tick(350)
  tick(450)
  expect(effects).toEqual([1, 0.46])
})
