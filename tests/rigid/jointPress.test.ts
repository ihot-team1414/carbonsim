import { expect, test } from 'bun:test'
import { emptyField, loadPhysics, RigidWorld, turn } from '../../shared/physics/rigid'
import type { Joint, RobotSpec } from '../../shared/robot'
import { pieces, radius } from '../../src/2026/fuel'
import { expectPose } from '../posed'

await loadPhysics()

const ball = pieces.fuel.spec
const firm = ball.skin.firm!
const half = [0.01, 0.075, 0.125] as const
const shape = { type: 'box', half } as const
const slide: Joint = {
  id: 'jaw',
  type: 'prismatic',
  origin: [0.025, 0.08, 0],
  axis: [1, 0, 0],
  min: 0,
  max: 0.1,
  rate: 0.55,
  acceleration: 4,
}
const hinge: Joint = {
  id: 'jaw',
  type: 'revolute',
  origin: [0.025, 0.08, -0.25],
  axis: [0, 1, 0],
  min: 0,
  max: 0.4,
  rate: 2.2,
  acceleration: 16,
}
const stand = {
  id: 'stand',
  name: 'Stand',
  mass: 57,
  team: 1,
  half: 0.42,
  credit: { url: '', terms: '' },
  rollers: [],
  handles: {},
  pockets: [],
  transport: 'free',
} as const

// Left face at x = -75 mm. The right face can move from +115 to +15 mm.
// On the hinged jaw, this travel is the arc around a pivot 250 mm away.
function run(rate: number, kind: 'slide' | 'rotate' | 'single' | 'escape') {
  const rotating = kind === 'rotate'
  const angle = kind === 'escape' ? 1 : 0
  const joint = rotating ? hinge : slide
  const spec: RobotSpec = {
    ...stand,
    joints: [joint],
    poses: { stow: [0], open: [joint.max] },
    colliders: [
      {
        link: 'base',
        shape,
        at: [-0.085 * Math.cos(angle), 0.08, kind === 'single' ? 0.55 : 0.085 * Math.sin(angle)],
        rotation: turn([0, 1, 0], angle),
      },
      { link: 'jaw', shape, at: [0, 0, rotating ? 0.25 : 0] },
    ],
  }
  const w = new RigidWorld({
    ...emptyField,
    pieces: { ball },
    rate,
    reactions: true,
    robot: angle ? { friction: 0, restitution: 0 } : undefined,
  })
  let fork: RigidWorld | undefined
  try {
    const bot = w.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'open')
    const id = w.add('ball', { position: [0, radius, 0] })
    const piece = w.get(id)!
    let loaded = 0,
      pair = 0,
      peak = 0
    for (let i = 0; i < 2 * rate; i++) {
      if (i === rate * 0.75) fork = w.fork()
      const target = i < rate * 0.2 || i >= rate * 1.3 ? 'open' : 'stow'
      bot.aim(target)
      w.step()
      if (fork) {
        fork.robots[0].aim(target)
        fork.step()
        if (w.hash() !== fork.hash()) throw Error('Fork diverged at ' + i)
      }
      const contacts = w.contacts(id).filter((c) => c.other.type === 'robot' && c.force > 0)
      if (contacts.length) loaded++
      if (contacts.length === 2) pair++
      for (const c of contacts) peak = Math.max(peak, c.depth)
      if (piece.gate !== undefined || piece.holder !== undefined || w.get(id) !== piece)
        throw Error('Lost free ball')
      if (i === rate) {
        if (kind === 'slide' || rotating) {
          expect(pair).toBeGreaterThan(rate / 4)
          expect(bot.arrived).toBeFalse()
          // A 90 mm terminal gap would require 60 mm of travel in the foam.
          if (!rotating) expect(bot.joints[0]).toBeCloseTo(2 * radius - 0.09 - firm, 5)
          else expect(bot.joints[0]).toBeWithin(0.1, 0.15)
          expect(contacts).toHaveLength(2)
        } else {
          expect(loaded).toBeGreaterThan(0)
          if (kind === 'single') expect(pair).toBe(0)
          else expect(pair).toBeGreaterThan(0)
          expect(bot.arrived).toBeTrue()
          expect(bot.joints[0]).toBe(0)
          expect(Math.hypot(piece.position[0], piece.position[2])).toBeGreaterThan(radius)
        }
      }
    }
    expect(peak).toBeLessThan(firm)
    expect(bot.joints[0]).toBe(joint.max)
    expect(bot.arrived).toBeTrue()
    expect(fork!.robots[0].joints).toEqual(bot.joints)
  } finally {
    fork?.free()
    w.free()
  }
}

test('opposed hard links stop a sliding or hinged jaw on a loose ball and can reopen', () => {
  for (const rate of [60, 120, 240])
    for (const kind of ['slide', 'rotate'] as const) run(rate, kind)
})
test('a lone jaw and a frictionless wedge both leave an escape path', () => {
  for (const rate of [60, 120, 240])
    for (const kind of ['single', 'escape'] as const) run(rate, kind)
})

test('two independent slides can travel together under load without widening the gap', () => {
  // Two 15 mm offsets from the origin plus the two joint extensions.
  const extension = (2 * radius - firm - 0.03) / 2
  const spec: RobotSpec = {
    ...stand,
    joints: [{ ...slide, id: 'back', axis: [-1, 0, 0], origin: [-0.025, 0.08, 0] }, slide],
    poses: { open: [0.1, 0.1], stow: [0, 0], shift: [extension + 0.025, extension - 0.025] },
    colliders: [
      { link: 'base', shape, at: [0, 0.1, 0.95] },
      { link: 'back', shape, at: [0, 0, 0] },
      { link: 'jaw', shape, at: [0, 0, 0] },
    ],
  }
  for (const rate of [60, 120, 240]) {
    const w = new RigidWorld({ ...emptyField, pieces: { ball }, rate, reactions: true })
    try {
      const bot = w.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'open')
      w.add('ball', { position: [0, radius, 0] })
      let drift = 0
      for (let i = 0; i < 1.3 * rate; i++) {
        bot.aim(i < 0.2 * rate ? 'open' : i < 0.8 * rate ? 'stow' : 'shift')
        w.step()
        if (i >= 0.75 * rate) {
          const [a, b] = bot.joints
          drift = Math.max(drift, Math.abs(a + b - 2 * extension))
        }
      }
      expect(drift).toBeLessThan(0.0001)
      expectPose(bot, spec.poses.shift)
    } finally {
      w.free()
    }
  }
})

test('two loose balls can bear a steady plate load for over a second and recover', () => {
  // 300 mm clear between the unloaded faces. Close 20 mm beyond first
  // contact, hold the jaw, then reopen without moving either ball by hand.
  const spec: RobotSpec = {
    ...stand,
    joints: [
      {
        ...slide,
        origin: [0.16, 0.08, 0],
        min: -0.08,
        max: 0.05,
        rate: 0.2,
        acceleration: 2,
      },
    ],
    poses: { stow: [-0.02], open: [0.05] },
    colliders: [
      { link: 'base', shape, at: [-0.16, 0.08, 0] },
      { link: 'jaw', shape, at: [0, 0, 0] },
    ],
  }
  for (const rate of [60, 120, 240]) {
    const w = new RigidWorld({ ...emptyField, pieces: { ball }, rate, reactions: true })
    try {
      const bot = w.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'open')
      const [a, b] = [-radius, radius].map((x) =>
        w.get(w.add('ball', { position: [x, radius, 0] }))!,
      )
      let bearing = 0,
        longest = 0,
        peak = 0,
        depth = 0
      for (let tick = 0; tick < 3 * rate; tick++) {
        bot.aim(tick >= 0.25 * rate && tick < 2.25 * rate ? 'stow' : 'open')
        w.step()
        const p = a.position
        const q = b.position
        depth = 2 * radius - Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
        peak = Math.max(peak, depth)
        const loaded = w
          .contacts(a.id)
          .some((c) => c.other.type === 'piece' && c.other.id === b.id && c.force > 0)
        bearing = loaded && depth >= (bearing ? 0.005 : 0.01) ? bearing + 1 : 0
        longest = Math.max(longest, bearing)
      }
      expect(longest).toBeGreaterThan(rate)
      expect(peak).toBeLessThan(firm)
      expect(depth).toBeLessThan(0.005)
      expect(bot.joints[0]).toBe(0.05)
    } finally {
      w.free()
    }
  }
})
