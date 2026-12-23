import { expect } from 'bun:test'
import {
  loadPhysics,
  RigidWorld,
  type PieceState,
  type RigidRobot,
  type Vec3,
} from '../../shared/physics/rigid'
import { FIELD_CENTER_X, FIELD_CENTER_Z, GRID } from '../../src/2023/fieldLayout'
import { carbon, chargedUp } from '../../src/2023/pieces'
import { compose, identity } from '../../shared/physics/rigid/math'

await loadPhysics()

export const speed = (v: Vec3) => Math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2)
/** 1 for a piece standing on its base, 0 on its side. */
export const upright = ({ rotation: [x, , z] }: Readonly<PieceState>) => 1 - 2 * (x * x + z * z)
export const inside = ([x, , z]: Vec3, margin = 0) =>
  Math.abs(x - FIELD_CENTER_X) < 8.2705 + margin && Math.abs(z - FIELD_CENTER_Z) < 4.0081 + margin

/** Step for a while, checking on every step that no piece jumps. Motion has to
 *  come from a velocity, give or take the solver easing two bodies apart. */
export function play(world: RigidWorld, seconds: number, each?: (step: number) => void) {
  const steps = Math.round(seconds * world.rate)
  for (let i = 0; i < steps; i++) {
    each?.(i)
    const before = new Map(world.pieces.map((p) => [p.id, { ...p }]))
    world.step()
    for (const now of world.pieces) {
      const last = before.get(now.id)
      if (!last) continue
      const moved = speed(now.position.map((v, k) => v - last.position[k]) as unknown as Vec3)
      const arm = 0.35 * Math.max(speed(now.spin), speed(last.spin))
      const fastest = Math.max(speed(now.velocity), speed(last.velocity)) + arm
      expect(moved).toBeLessThan(fastest * world.dt + 0.012)
    }
  }
}

export const field = () => new RigidWorld(chargedUp)
/** A point of the open carpet between the grids and the loading zone. */
export const open: Vec3 = [-3, 0, 2.2]
/** Where the chassis stops to score in a lane, measured as in alignment.ts. */
export const dock = (z: number) => ({ x: GRID - 0.45085 - 0.04, z, yaw: 0 })

/** Put a piece in Carbon's hand and let its wheels take hold. */
export function load(world: RigidWorld, robot: RigidRobot, piece: string) {
  const cone = piece === 'cone'
  const id = world.add(
    piece,
    compose(robot.link('wrist'), {
      position: cone ? [0.47, 0, 0.01] : [0.29, -0.05, 0.01],
      rotation: cone ? [0, 0, Math.SQRT1_2, Math.SQRT1_2] : identity,
    }),
  )
  robot.intake()
  play(world, 0.8)
  expect(robot.held.map((p) => p.id)).toEqual([id])
  return id
}
