import { expect, test } from 'bun:test'
import { field } from '../../shared/physics/rigid/shapes'
import { press, type Shaft, type Support, type Pressed } from '../../shared/physics/rigid/wheels'

// A shaft can pass above a box with its two treads outside the ends. A
// broad-phase candidate with no tread contact has no physical effect. This
// occurs when several intakes converge on a covered crate along a bumper.
test('an untouched shaft cannot amplify the stored compression of a pinched box', () => {
  const body: Pressed = {
    center: [0, 0, 0],
    velocity: [0, 0, 0],
    spin: [0, 0, 0],
    inverseMass: 1 / 1.5,
    inverseInertia: [42, 0, 0, 37, 0, 42],
    parts: [
      {
        surface: field({ type: 'box', half: [0.165, 0.14, 0.165] }),
        skin: { stiffness: 12000, firm: 0.01, relaxation: 0.01 },
      },
    ],
  }
  const shaft: Shaft = {
    radius: 0.05,
    wheels: [-0.23, 0.23],
    width: 0.02,
    stiffness: 4000,
    friction: 0.8,
    center: [0, 0.16, 0],
    axis: [0, 0, 1],
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
    speed: 3.6,
    target: 3.6,
    pull: 50,
  }
  // A body squeezed from both sides. Only the nonlinear part of each
  // contact is ours. The rigid integrator supplies the linear reaction.
  const support: Support = {
    at: [0.165, 0, 0],
    normal: [1, 0, 0],
    friction: 0.23,
    velocity: [0, 0, 0],
  }
  const braces = [
    {
      ...support,
      at: [-0.165, 0, 0] as const,
      normal: [-1, 0, 0] as const,
      force: 2000,
      stiffness: 150000,
    },
  ]
  const bare = press([], braces, [], body, 1 / 120, 9.81)!
  const beside = press([shaft], braces, [support], body, 1 / 120, 9.81)!
  expect(beside.shafts).toEqual([0])
  expect(bare.impulse[0]).toBeGreaterThan(0)
  expect(beside.impulse).toEqual(bare.impulse)
  expect(beside.twist).toEqual(bare.twist)
})
