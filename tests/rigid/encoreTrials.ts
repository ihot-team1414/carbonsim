// Encore's whole cycle on nothing but contact: over a Note, away with it, up with
// the shooter, and a shot. Nobody puts the Note anywhere along the way.
import { emptyField, RigidWorld, type PieceSpec, type Vec3 } from '../../shared/physics/rigid'
import { relative } from '../../shared/physics/rigid/math'
import { AMPS, SPEAKERS } from '../../src/2024/field'
import { crescendo, goalRegion, pieces } from '../../src/2024/pieces'
import { encore } from '../../src/2024/robots/encore'
import { speed } from './setup'

const ease = (t: number) => {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}
/** Speed up and slow down at 6 m/s², ending `far` metres on. */
function rush(pace: number, far: number) {
  let x = 0,
    v = 0
  return () => {
    v += Math.max(-0.05, Math.min(0.05, (x < far - (v * v) / 12 ? pace : 0) - v))
    return (x += v / 120)
  }
}

/** Drive over a Note lying off centre, stop, and back away with it. */
export function collect(side: number, pace: number, note: PieceSpec = pieces.note) {
  const world = new RigidWorld({ ...emptyField, pieces: { note } })
  const id = world.add('note', { position: [1.1, 0.0254, side] })
  const robot = world.addRobot(encore, { x: 0, z: 0, yaw: 0 }, 'intake')
  robot.intake()
  const forward = rush(pace, 0.9)
  let x = 0,
    v = 0
  const seconds = 0.9 / pace + 0.9
  for (let i = 0; i < seconds * 120; i++) {
    robot.drive({ x: (x = forward()), z: 0, yaw: 0 })
    world.step()
  }
  const caught = robot.held.some((p) => p.id === id)
  for (let i = 0; i < 120; i++) {
    v = Math.max(-2.5, v - 0.05)
    robot.drive({ x: (x += v / 120), z: 0, yaw: 0 })
    world.step()
  }
  const kept = robot.held.some((p) => p.id === id)
  const { position, bend } = world.get(id)!
  const seat = relative(robot.link('base'), { position, rotation: [0, 0, 0, 1] }).position
  const grip = robot.grips[0]?.limit ?? 0
  world.free()
  return { caught, kept, grip, seat, bend: Math.max(...bend!.map(Math.abs)) }
}

export type Shot = {
  scored: boolean
  why?: 'never picked up' | 'dropped' | 'jammed' | 'missed'
  /** From the command to the flywheels letting go, s, and the speed then, m/s. */
  feed: number
  speed: number
}
/** The whole cycle, with an error on the pickup and on where it stops to shoot. */
export function cycle(goal: 'speaker' | 'amp', side: number, error: number): Shot {
  const world = new RigidWorld(crescendo)
  const speaker = goal === 'speaker'
  // It shoots over its back, so it faces away from the goal.
  const stop = speaker
    ? { x: 1.42 + error, z: SPEAKERS.blue.z + error, yaw: 0 }
    : { x: AMPS.blue.x + error, z: 0.475, yaw: -Math.PI / 2 }
  const start = speaker ? { ...stop, x: 2.6, yaw: 0 } : { ...stop, z: 3, yaw: -Math.PI / 2 }
  const [fx, fz] = speaker ? [1, 0] : [0, -1]
  const id = world.add('note', {
    position: [start.x + 1.1 * fx - side * fz, 0.0254, start.z + 1.1 * fz + side * fx],
  })
  const robot = world.addRobot(encore, start, 'intake')
  robot.intake()
  const forward = rush(1.2, 0.85)
  for (let i = 0; i < 190; i++) {
    const s = forward()
    robot.drive({ x: start.x + s * fx, z: start.z + s * fz, yaw: start.yaw })
    world.step()
  }
  const done = (why: Shot['why'], feed = 0, pace = 0): Shot => {
    world.free()
    return { scored: !why, why, feed, speed: pace }
  }
  if (!robot.held.length) return done('never picked up')
  const from = robot.chassis
  robot.aim(speaker ? 'subwoofer' : 'amp')
  for (let i = 0; i < 260; i++) {
    const t = ease(i / 200)
    robot.drive({
      x: from.x + t * (stop.x - from.x),
      z: from.z + t * (stop.z - from.z),
      yaw: from.yaw + t * (stop.yaw - from.yaw),
    })
    world.step()
  }
  if (!robot.held.length) return done('dropped')
  robot.eject(speaker ? 1 : 0.17, 'shoot')
  let feed = 0,
    pace = 0
  for (let i = 1; i < 720; i++) {
    if (i === 150) robot.stop()
    world.step()
    const fast = speed(world.get(id)!.velocity as Vec3)
    if (!feed && fast > 1.5 && !robot.gripping.length) [feed, pace] = [i / 120, fast]
    if (i % 10 === 0 && world.settled(goalRegion('blue', goal)).includes(id))
      return done(undefined, feed, pace)
  }
  return done(feed ? 'missed' : 'jammed', feed, pace)
}
