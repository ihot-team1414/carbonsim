import { expect, test } from 'bun:test'
import { surfaces } from '../shared/materials'
import { loadPhysics, RigidWorld, type PieceSpec, type Vec3 } from '../shared/physics/rigid'
import { dropBall } from '../shared/trial/drop'
import { pieces } from '../src/2025/pieces'

await loadPhysics()

// Two synchronized views, each restart fitted before contact. Height is
// the ball centre in metres. The last two columns are observed crest in
// inches and frames between lows at 30000/1001 fps. See observations/2025.md.
const arcs = [
  [0.37585, [0.9065, -1.9103, 0.2524], 20.4, 16],
  [0.32247, [0.0108, -1.9879, -0.0021], 17.93, 15],
  [0.36441, [0.5001, -1.7921, 0.3791], 17.66, 14],
  [0.3144, [0.5177, -1.6609, 0.5676], 15.84, 14],
  [0.27528, [0.5041, -1.5996, 0.31], 14.47, 12],
  [0.28414, [0.4003, -1.2889, 0.0867], 13.16, 11],
  [0.27708, [0.3472, -1.0652, -0.1004], 12.3, 10],
  [0.42414, [-0.0971, -3.2663, -0.0989], 31.91, 23],
] as const satisfies readonly [number, readonly number[], number, number][]

const algae: PieceSpec = pieces.algae.spec
const inch = 0.0254

function rebound(height: number, velocity: Vec3, rate: number) {
  const world = new RigidWorld({
    rate,
    pieces: { algae },
    surfaces,
    sweptBalls: true,
    reactions: true,
    fixtures: [
      {
        id: 'floor',
        parts: [
          { at: [0, -0.05, 0], surface: 'carpet', shape: { type: 'box', half: [20, 0.05, 20] } },
        ],
      },
    ],
  })
  try {
    const id = world.add('algae', { position: [0, height, 0], velocity })
    let hit = 0,
      peak = 0,
      previous = false
    for (let i = 1; i <= rate * 2; i++) {
      world.step()
      const loaded = world.contacts(id).some((c) => c.force > 0.001)
      if (loaded && !previous) {
        if (hit) return { height: peak / inch, duration: (i - hit) / rate }
        hit = i
      }
      if (hit) peak = Math.max(peak, world.get(id)!.position[1])
      previous = loaded
    }
    throw Error('The ball did not complete a bounce')
  } finally {
    world.free()
  }
}

test('the fitted high-speed Macon restart retains its rebound as the clock changes', () => {
  for (const rate of [60, 120, 240, 480]) {
    const b = rebound(15.65 * inch, [-1.41, -6.43, -1.66], rate)
    expect(Math.abs(b.height - 70.87)).toBeLessThan(5)
    expect(Math.abs(b.duration - (36 * 1001) / 30000)).toBeLessThan(0.15)
  }
})

test('Silicon Valley and Contra Costa rebounds agree with the held-out heights and low-to-low intervals', () => {
  let heightError = 0,
    timeError = 0
  for (const [y, velocity, height, frames] of arcs) {
    const b = rebound(y, [...velocity], 120)
    heightError += Math.abs(b.height - height)
    timeError += Math.abs(b.duration - (frames * 1001) / 30000)
    expect(Math.abs(b.height - height)).toBeLessThan(3)
  }
  expect(heightError / arcs.length).toBeLessThan(1.5)
  // Some film intervals include prolonged deformation before separation.
  expect(timeError / arcs.length).toBeLessThan(0.1)
})

test('carpet calibration leaves the ball on other materials unchanged', () => {
  const control = { ...algae, surfaceRestitution: undefined }
  for (const surface of ['steel', 'net', 'polycarbonate'] as const) {
    expect(dropBall(algae, surface, 1)).toEqual(dropBall(control, surface, 1))
  }
})
