// Any piece with any robot, on open floor. These combinations were never
// designed for, so the tests assert what the shapes allow and nothing more.
import { expect, test } from 'bun:test'
import { dents, emptyField, RigidWorld, type Pieces } from '../../shared/physics/rigid'
import { compile, deepest } from '../../shared/physics/rigid/dents'
import type { RobotSpec } from '../../shared/robot'
import { carbon, chargedUp, pieces as charged } from '../../src/2023/pieces'
import { robots as visitors } from '../../src/2023/robots'
import { pieces as crescendo } from '../../src/2024/pieces'
import { offer } from './noteTrials'
import { forklift, spool, underBumper } from './otherGames'
import { play, speed } from './setup'

const everything: Pieces = { ...charged, ...crescendo, spool }
const fleet: Record<string, RobotSpec> = {
  carbon,
  'under-bumper': underBumper,
  forklift,
  ...visitors,
}

// Predictions. Carbon's wheels were set for its own pieces before any of this.
test('Carbon picks a flat Note up with its hand low and level, because it bends', () => {
  const missed: string[] = []
  for (const output of [0.25, 0.5, 1])
    for (const side of [-0.12, -0.06, 0, 0.06, 0.12]) {
      const note = offer('flat, driven into', { side, output })
      const label = `${side} m off centre at ${output}`
      if (!note.held || !note.lifted) {
        missed.push(label)
        continue
      }
      expect(note.grip, label).toBeGreaterThan(10 * 0.235 * 9.80665)
      // Reversing the wheels drops it again.
      expect(note.back, label).toBeLessThan(0.3)
    }
  expect(missed.length, missed.join(', ')).toBeLessThan(3)
  // From straight above, the 47 cm rollers cannot straddle a 25 cm hole.
  for (const shift of [-0.03, 0, 0.03])
    expect(offer('flat, from above', { shift }).held, `${shift}`).toBeFalse()
})

test('Carbon drives over a flat Note in every pose but the low and level one', () => {
  for (const [pose, joints] of Object.entries(carbon.poses)) {
    const world = new RigidWorld({ ...emptyField, pieces: everything })
    const id = world.add('note', { position: [2, 0.0254, 0] })
    const robot = world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, joints)
    for (let i = 0; i < 300; i++) {
      robot.drive({ x: i / 100, z: 0, yaw: 0 })
      world.step()
    }
    // The chassis clears it by 11 mm. A level hand at 8 cm does not.
    const moved = world.get(id)!.position[0] - 2
    if (pose === 'fallen cone') expect(moved, pose).toBeGreaterThan(1)
    else expect(Math.abs(moved), pose).toBeLessThan(0.01)
    world.free()
  }
})

test('Carbon can pinch the top of a Note leaning on a wall if its wheels run slowly', () => {
  // The hand is as solid as the wall, so it has to come down short of it.
  for (const shift of [-0.06, -0.05, -0.04, -0.03])
    for (const side of [0, 0.1]) {
      const note = offer('against a wall', { side, shift, output: 0.3 })
      const label = `${side} m off centre, ${-shift} m short of it`
      expect(note.held && note.lifted, label).toBeTrue()
      expect(note.grip, label).toBeGreaterThan(10 * 0.235 * 9.80665)
    }
  // The ring has to pass between the rollers, so the aim matters. Aimed at the wall,
  // the hand stops against it. It may still catch the ring on its way back up.
  for (const shift of [0, 0.02, 0.04, 0.06])
    expect(offer('against a wall', { shift, output: 0.3 }).held, `${shift}`).toBeFalse()
})

test('a cone and a cube do not fit under a Note robot’s bumper', () => {
  for (const [piece, height, reach] of [
    ['cone', 0, 0.106],
    ['cube', 0.121, 0.121],
  ] as const) {
    const world = new RigidWorld({ ...emptyField, pieces: everything })
    const id = world.add(piece, { position: [1, height, 0] })
    const robot = world.addRobot(underBumper, { x: 0, z: 0, yaw: 0 }, 'stow')
    robot.intake()
    let x = 0
    play(world, 2, (i) => {
      if (i < 120) x += 1 / 120
      robot.drive({ x, z: 0, yaw: 0 })
    })
    expect(robot.held).toEqual([])
    // Shoved along ahead of the bumper. A soft cube gives by a few centimetres.
    const ahead = world.get(id)!.position[0] - x - underBumper.half
    expect(ahead).toBeGreaterThan(reach - 0.05)
    world.free()
  }
})

test('any pieces go on any field', () => {
  const world = new RigidWorld({ ...chargedUp, pieces: everything })
  const ids = Object.keys(everything).map((kind, i) =>
    world.add(kind, { position: [-3 + i * 0.6, 0.4, 2.2] }),
  )
  play(world, 4)
  for (const id of ids) expect(world.get(id)!.asleep).toBeTrue()
  expect(() => world.feed('blue chute')).not.toThrow()
  world.free()
})

/** Drive onto a piece with the wheels on, reach, throw it out and leave. */
function meet(spec: RobotSpec, piece: string, offset: number) {
  const world = new RigidWorld({ ...emptyField, pieces: everything })
  const kind = compile(everything[piece])
  const id = world.add(piece, {
    position: [1.6, 0.13, offset],
    rotation: [0, 0.1, 0, Math.sqrt(0.99)],
  })
  const names = Object.keys(spec.poses)
  const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, names[0])
  let x = 0,
    fastest = 0,
    lowest = Infinity
  const go = (seconds: number, pace: number) => {
    for (let i = 0; i < seconds * 120; i++) {
      x += pace / 120
      robot.drive({ x, z: 0, yaw: 0 })
      world.step()
      const p = world.get(id)!
      fastest = Math.max(fastest, speed(p.velocity))
      // Middle of the piece, which has to stay above the carpet.
      lowest = Math.min(lowest, p.position[1] + 0.06)
      expect(p.position.every(Number.isFinite)).toBeTrue()
    }
  }
  go(0.4, 0)
  robot.intake()
  go(0.7, 1.5)
  // Through every pose it knows, still pushing.
  for (const name of names.slice(0, 6)) {
    robot.aim(name)
    go(0.5, 0.4)
  }
  const held = robot.held.length > 0
  robot.eject()
  go(0.8, 0)
  robot.stop()
  robot.aim(names[0])
  go(1.5, -2)
  go(1, 0)
  const p = world.get(id)!
  // Anything still inside a part of the robot is stuck in it.
  let sunk = 0
  if (p.holder === undefined)
    for (const part of spec.colliders)
      sunk = Math.max(sunk, deepest(kind, p, part, robot.link(part.link))?.depth ?? 0)
  const links = Object.fromEntries(
    ['base', ...spec.joints.map((j) => j.id)].map((link) => [link, robot.link(link)]),
  )
  const drawn = dents(everything[piece], p, spec, links)
  const away = Math.abs(p.position[0] - x) + Math.abs(p.position[2])
  const result = { held, fastest, lowest, sunk, away, dents: drawn.length, hash: world.hash() }
  world.free()
  return result
}

test('every robot meets every piece without anything breaking', () => {
  expect(Object.keys(visitors).length).toBeGreaterThan(0)
  for (const [name, spec] of Object.entries(fleet))
    for (const piece of Object.keys(everything))
      for (const offset of [0, 0.14]) {
        const label = `${name} and ${piece} at ${offset}`
        const seen = meet(spec, piece, offset)
        // Arms and treads reach 10 m/s or so. Nothing should leave faster.
        expect(seen.fastest, label).toBeLessThan(16)
        expect(seen.lowest, label).toBeGreaterThan(0)
        expect(seen.sunk, label).toBeLessThan(0.02)
      }
}, 120_000)

// Nothing in the engine can stop an arm, so whatever it slams on has to give.
test('an arm swung onto a piece neither buries it nor fires it', () => {
  const names = Object.keys(carbon.poses)
  for (const piece of Object.keys(everything))
    for (let seed = 1; seed <= 20; seed++) {
      let s = seed * 7919
      const next = () => (s = (s * 48271) % 2147483647) / 2147483647
      const world = new RigidWorld({ ...emptyField, pieces: everything })
      const robot = world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'stow')
      const bearing = 1.4 * (next() - 0.5),
        away = 0.5 + 0.9 * next()
      const id = world.add(piece, {
        position: [away * Math.cos(bearing), 0.16, away * Math.sin(bearing)],
      })
      let x = 0,
        fastest = 0,
        lowest = 1
      for (let i = 0; i < 480; i++) {
        if (i === 30) robot.intake()
        if (i % 60 === 40) robot.aim(names[Math.floor(next() * names.length)])
        if (i === 400) robot.eject()
        if (i > 60 && i < 240) x += 0.8 / 120
        robot.drive({ x, z: 0, yaw: 0 })
        world.step()
        const { position, velocity } = world.get(id)!
        fastest = Math.max(fastest, speed(velocity))
        lowest = Math.min(lowest, position[1])
      }
      world.free()
      const label = `${piece}, seed ${seed}`
      // The origin of a cone and a spool is the base, and of the rest the middle.
      const base = piece === 'cone' || piece === 'spool'
      expect(lowest, label).toBeGreaterThan(base ? -0.04 : 0)
      expect(fastest, label).toBeLessThan(13)
    }
}, 120_000)

test('meeting the same piece twice gives the same bits', () => {
  for (const [name, spec] of Object.entries(fleet)) {
    const [a, b] = [0, 1].map(() => meet(spec, 'note', 0.05))
    expect(a, name).toEqual(b)
  }
}, 120_000)
