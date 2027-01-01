import { surfaces, type MaterialId } from '../materials'
import { checkPiece, gravity, RigidWorld, type PieceSpec } from '../physics/rigid'

export type Drop = {
  /** Bottom clearance in metres at each tick, starting at release. */
  heights: number[]
  /** Ticks per second. */
  rate: number
  /** First load on the plate and first rebound apex, in ticks. */
  impact: number
  peak: number
}

/** Release a centred sphere from rest onto a level plate. Uses the game solver,
 *  including air resistance. Call loadPhysics() once before running trials. */
export function dropBall(ball: PieceSpec, surface: MaterialId, height: number): Drop {
  if (!(height > 0 && height <= 3)) throw new RangeError('Drop height must be in (0, 3] metres')
  if (!Object.hasOwn(surfaces, surface)) throw new Error('Unknown landing surface')
  const [part] = ball.body
  if (
    ball.body.length !== 1 ||
    part.shape.type !== 'ball' ||
    part.at?.some(Boolean) ||
    ball.center?.some(Boolean) ||
    ball.bends
  ) {
    throw new Error('A drop requires one centred ball')
  }
  const problems = checkPiece(ball)
  if (problems.length) throw new Error(problems.join(', '))
  const rate = 240
  const { radius } = part.shape
  const world = new RigidWorld({
    rate,
    pieces: { ball },
    surfaces,
    fixtures: [
      {
        id: 'plate',
        parts: [{ shape: { type: 'box', half: [1, 0.1, 1] }, at: [0, -0.1, 0], surface }],
      },
    ],
  })
  try {
    const id = world.add('ball', { position: [0, height + radius, 0] })
    const heights = [height]
    let impact = 0
    let peak = 0
    const flight = Math.ceil(rate * Math.sqrt((2 * height) / gravity))
    // Wait for actual contact, even on very light, high-drag test pieces.
    // Once it hits, record at least a full rebound and a second landing.
    for (let tick = 1; tick <= (impact ? impact + 3 * flight : 8 * rate); tick++) {
      world.step()
      const state = world.get(id)!
      const clearance = Math.max(0, state.position[1] - radius)
      heights.push(clearance)
      if (!impact && world.contacts(id).length) impact = tick
      if (impact && !peak && state.velocity[1] <= 0 && tick > impact) {
        peak = heights[tick - 1] > clearance ? tick - 1 : tick
      }
    }
    if (!impact || !peak) throw new Error('Drop did not finish within the trial window')
    return { heights, rate, impact, peak }
  } finally {
    world.free()
  }
}
