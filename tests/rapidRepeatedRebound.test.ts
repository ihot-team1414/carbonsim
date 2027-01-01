import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { pieces, radius } from '../src/2022/cargo'
import { field } from '../src/2022/field'

await loadPhysics()

// First contact frame, fitted horizontal and initial upward speeds (m/s),
// then measured gaps (ms). Only the first gap was used to find upward speed.
// The 3 psi comparison was chosen from the Far chute in
// docs/kickoff/observations/2022.md. These are different trajectories.
const returns = [
  // Einstein Final 1, Red chute, EgPMnpp-PnQ
  [840, 0.63360741, 4.78125, [950.18, 821.05, 661.66, 553.86, 464.47]],
  [1188, 0.83479371, 4.640625, [926.34, 770.79, 634.66]],
  [1442, 0.55701351, 4.828125, [960.38, 761.27, 681.54, 569.16]],
  [1542, 0.63160759, 4.875, [968.87, 810.2, 672.91, 583.82, 454.48]],
  [1916, 0.77780018, 4.875, [968.5, 794.57, 643.52]],
  [1933, 0.95309499, 4.734375, [939.14, 761.12, 630.9]],
  [2010, 0.68970316, 4.828125, [960.48, 796.42, 673.81, 569.34]],
  [2635, 0.56391517, 4.828125, [954.44, 781.3, 660.16, 563.51, 470.37, 398.59]],
  // Einstein Final 1, Blue chute, EgPMnpp-PnQ
  [2400, 0.78055886, 4.734375, [945.63, 767.6, 643.21, 503.88]],
  [3074, 0.81905815, 4.734375, [945.55, 767.0, 647.31]],
  [3938, 0.78473471, 4.78125, [947.61, 772.28, 637.85]],
  [4566, 0.73345806, 4.6875, [937.1, 763.79, 638.37, 525.26, 436.89]],
  // Week 0 Q4 (ZdKckNSvvg8) twice, Q9 (NygBdHhy59o) and Q13 (BkBTt34EpVQ).
  // These can begin partway through a bounce sequence.
  [3328, 1.12998133, 2.699609375, [551.98, 487.85, 430.52, 385.65]],
  [3812, 0.14870904, 3.703125, [745.94, 653.77, 514.87, 465.89]],
  [3074, 0.27019963, 3.6796875, [744.88, 609.72, 509.15, 442.95, 371.3]],
  [4433, 0.75455157, 4.03125, [810.31, 689.48, 594.0, 474.4, 429.62]],
] as const

test('the 3 psi Cargo profile covers repeated carpet bounces on two fields', () => {
  const { spec, tolerance } = pieces.blueCargo
  const fill = 3 / 3.5
  const profile = {
    inflation: [fill, fill] as const,
    inflationEnergyShare: tolerance!.inflationEnergyShare,
  }
  const errors: number[] = []
  for (const [frame, vx, vy, observed] of returns) {
    const world = new RigidWorld({
      rate: 120,
      surfaces: field.surfaces,
      fixtures: field.fixtures.filter((f) => f.id === 'carpet'),
      pieces: { blueCargo: spec },
      variation: { seed: 1414, profiles: { blueCargo: profile } },
    })
    try {
      const ball = world.get(
        world.add('blueCargo', { position: [2, radius + 0.0005, 3], velocity: [vx, vy, 0] }),
      )!
      let last = 0,
        i = 0
      for (let tick = 1; tick <= 7 * world.rate && i < observed.length; tick++) {
        const previous = ball.velocity[1]
        world.step()
        if (previous >= 0 || ball.velocity[1] < 0) continue
        const error = Math.abs((1000 * (tick - last)) / world.rate - observed[i])
        if (i === 0)
          expect(error, 'initial flight at frame ' + frame).toBeLessThan(1000 / world.rate)
        else errors.push(error)
        last = tick
        i++
      }
      expect(i, 'all flights at frame ' + frame).toBe(observed.length)
    } finally {
      world.free()
    }
  }
  // The reading allowance is about 50 ms per interval. Adjacent gaps
  // share a mark. Leave room for occasional larger discrepancies.
  expect(errors).toHaveLength(50)
  expect(errors.filter((e) => e <= 50).length).toBeGreaterThanOrEqual(45)
  expect(errors.reduce((a, b) => a + b, 0) / errors.length).toBeLessThan(30)
})
