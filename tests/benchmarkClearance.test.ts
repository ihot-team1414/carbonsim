import { expect, test } from 'bun:test'
import { folded } from '../src/2023/kinematics'
import { routeClear } from './routeClearance'

const tolerance = 2e-6

test('SF13 lap 23 clears the station guard only with the load tucked', () => {
  // At 16.370 s the bounding square overlaps by 1.85 mm, but the bumper clears by 40.85 mm.
  const q = folded(0.1365901810369012, 0.708997868380129)
  const sample = { q, yaw: -0.1609358814940469, held: true }
  expect(routeClear(sample, 'cone', tolerance)).toBeTrue()

  // At this wrist angle a seated cone fits and a cube protrudes past the rollers.
  q[2] = 130
  expect(routeClear(sample, 'cone', tolerance)).toBeTrue()
  expect(routeClear(sample, 'cube', tolerance)).toBeFalse()
  expect(routeClear({ ...sample, held: false }, 'cube', tolerance)).toBeTrue()
})

test('changing the sign of yaw can put the same bumper through the scoring divider', () => {
  // The two headings give the same bounding square but opposite clearance decisions.
  const sample = { q: folded(-0.901, 2.499), yaw: 0.45, held: true }
  expect(routeClear(sample, 'cube', tolerance)).toBeTrue()
  expect(routeClear({ ...sample, yaw: -0.45 }, 'cube', tolerance)).toBeFalse()
})
