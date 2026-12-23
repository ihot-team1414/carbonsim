// A 2024 Note offered to Carbon's 2023 intake. The wheels, the foam and the
// hand were all fixed before this was first run.
import { emptyField, RigidWorld, type Fixture } from '../../shared/physics/rigid'
import { pieces } from '../../src/2024/pieces'
import { bare, reach } from './trials'

const ring = { middle: 0.1524, tube: 0.0254 }
const wallFace = 1.4
const wall: Fixture = {
  id: 'wall',
  parts: [{ shape: { type: 'box', half: [0.2, 1, 8] }, at: [wallFace + 0.2, 1, 0] }],
}
export type Offer = 'flat, driven into' | 'flat, from above' | 'against a wall'
export type Outcome = { held: boolean; lifted: boolean; grip: number; moved: number; back: number }

/** `side` is how far off centre the Note lies and `shift` how far past it the hand
 *  comes down, metres. `output` is the share of full wheel speed. */
export function offer(
  how: Offer,
  { side = 0, shift = 0, output = 1, note = pieces.note } = {},
): Outcome {
  const leaning = how === 'against a wall'
  const world = new RigidWorld({
    fixtures: [...emptyField.fixtures!, ...(leaning ? [wall] : [])],
    pieces: { note },
  })
  const lean = 1.2 // rad up from flat
  const c = Math.cos(lean),
    s = Math.sin(lean)
  const id = world.add(
    'note',
    leaning
      ? {
          position: [
            wallFace - ring.tube - 0.002 - ring.middle * c,
            ring.tube + ring.middle * s,
            side,
          ],
          rotation: [0, 0, Math.sin(lean / 2), Math.cos(lean / 2)],
        }
      : { position: [1.2, ring.tube, side] },
  )
  const run = (seconds: number, each?: (t: number) => void) => {
    for (let i = 0; i < seconds * 120; i++) {
      each?.(i / 120)
      world.step()
    }
  }
  run(1)
  const start = [...world.get(id)!.position]
  const ease = (t: number) =>
    Math.min(1, Math.max(0, t)) ** 2 * (3 - 2 * Math.min(1, Math.max(0, t)))
  // Joints that put the wheels' centre line at a height and a distance out.
  const mouth = (x: number, y: number, pitch: number) => {
    const a = (pitch * Math.PI) / 180
    return reach('cone', x + 0.106 * Math.cos(a), y + 0.106 * Math.sin(a), pitch)
  }
  let base = 0
  let path: (t: number) => readonly number[]
  let drive = (_: number) => {}
  if (how === 'flat, driven into') {
    // As low and level as the wrist goes over carpet.
    path = () => mouth(0.93, 0.075, 0)
    const near = start[0] - ring.middle - ring.tube
    base = near - 0.93 - 0.1
    drive = (t) => (base = near - 0.93 - 0.1 + Math.min(0.45, 0.7 * t))
  } else if (how === 'flat, from above') {
    // Straddle the near side of the ring with the front wheels.
    const rim = start[0] - ring.middle + shift
    base = rim - 0.8
    path = (t) => mouth(0.8, 0.2 - 0.17 * ease(t / 0.5), -90)
  } else {
    // The top of the ring runs across in front of the wall. Pinch it from above.
    const top = [start[0] + ring.middle * c, start[1] + ring.middle * s]
    base = top[0] - 1 + shift
    path = (t) => mouth(1, top[1] + 0.13 - 0.12 * ease(t / 0.5), -80)
  }
  const robot = world.addRobot(bare, { x: base, z: 0, yaw: 0 }, path(0))
  robot.intake(undefined, output)
  run(1.6, (t) => {
    drive(t)
    robot.drive({ x: base, z: 0, yaw: 0 })
    robot.follow(path(t))
  })
  const held = robot.held.length > 0
  const grip = robot.grips[0]?.limit ?? 0
  const moved = world.get(id)!.position[0] - start[0]
  const last = robot.joints
  // Lift by raising the shoulder, whatever the hand is doing.
  run(0.9, (t) => robot.follow([last[0] + 0.3 * ease(t / 0.8), last[1], last[2]]))
  const lifted = robot.held.length > 0 && world.get(id)!.position[1] > start[1] + 0.12
  robot.eject()
  run(0.8)
  const back = world.get(id)!.position[1]
  world.free()
  return { held, lifted, grip, moved, back }
}
