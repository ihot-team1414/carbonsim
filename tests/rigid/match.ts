// A busy half minute for comparing runtimes. Everything it commands comes from
// arithmetic every JavaScript engine rounds the same way.
import { replayChecks } from './replay'
import { loadPhysics, RigidWorld, sin } from '../../shared/physics/rigid'
import { carbon, chargedUp, staging } from '../../src/2023/pieces'
import { FIELD_CENTER_X, FIELD_CENTER_Z, LOW_X, LOW_Z } from '../../src/2023/fieldLayout'
import { SPEAKERS } from '../../src/2024/field'
import { crescendo, goalRegion, staging as notes } from '../../src/2024/pieces'
import { encore } from '../../src/2024/robots/encore'

export function match(seconds = 30) {
  const world = new RigidWorld(chargedUp)
  for (const side of ['blue', 'red'] as const)
    staging(side).forEach(([x, , z], i) =>
      world.add(i % 2 ? 'cube' : 'cone', { position: [x, i % 2 ? 0.121 : 0, z] }),
    )
  const catcher = { x: LOW_X, z: LOW_Z - 0.94, yaw: 1.5707963267948966 }
  world.addRobot(carbon, catcher, 'chute').intake('cone')
  for (let i = 1; i < 6; i++) {
    const robot = world.addRobot(carbon, path(i, 0), 'floor cube')
    robot.intake(i % 2 ? 'cube' : 'cone')
  }
  const hashes: string[] = []
  for (let step = 0; step < seconds * world.rate; step++) {
    if (step === 60) world.feed('blue chute')
    if (step === 90) world.open('blue chute')
    if (step % 240 === 100)
      world.add(step % 480 === 100 ? 'cube' : 'cone', {
        position: [FIELD_CENTER_X, 1.5, FIELD_CENTER_Z + 1],
        velocity: [3 * sin(step), 1, 2],
        spin: [4, step % 7, -3],
      })
    for (let i = 1; i < 6; i++) {
      const robot = world.robots[i]
      robot.drive(path(i, step / world.rate))
      if (step % 180 === i * 20) robot.aim(step % 360 < 180 ? 'high cone' : 'floor cube')
      if (robot.held.length && step % 180 === 179) robot.eject()
      if (step % 180 === 60) robot.intake()
    }
    world.step()
    if (step % 600 === 599) hashes.push(world.hash())
  }
  const { pieces } = world
  const seen = { gripped: world.robots[0].held.length, pieces: pieces.length }
  world.free()
  return { hashes, seen }
}
/** Pieces that bend: Encore picks one up, shoots it and drives through the rest. */
export function notesMatch(side = 0.04) {
  const world = new RigidWorld(crescendo)
  const z = SPEAKERS.blue.z
  const id = world.add('note', { position: [3.7, 0.0254, z + side] })
  for (const position of notes.slice(3)) world.add('note', { position })
  const robot = world.addRobot(encore, { x: 2.6, z, yaw: 0 }, 'intake')
  robot.intake()
  const hashes: string[] = []
  let count = 0
  const go = (steps: number, from: number, to: number) => {
    for (let i = 1; i <= steps; i++) {
      const u = i / steps
      robot.drive({ x: from + (to - from) * u * u * (3 - 2 * u), z, yaw: 0 })
      world.step()
      if (++count % 60 === 0) hashes.push(world.hash())
    }
  }
  go(150, 2.6, 3.45)
  const picked = robot.held.length
  robot.aim('subwoofer')
  go(240, 3.45, 1.42)
  robot.eject(1, 'shoot')
  go(420, 1.42, 1.42)
  const scored = world.settled(goalRegion('blue', 'speaker')).includes(id)
  robot.aim('intake')
  robot.intake()
  go(400, 1.42, 9.5)
  const bend = world.pieces.map((p) => Math.max(...p.bend!.map(Math.abs)) > 0.05)
  world.free()
  return { hashes, seen: { picked, scored, bent: bend.filter(Boolean).length } }
}
function path(i: number, t: number) {
  const x = FIELD_CENTER_X + 4 * sin(0.7 * t + i * 1.3),
    z = FIELD_CENTER_Z + 2.8 * sin(0.9 * t + i * 2.1)
  return { x, z, yaw: 0.8 * t * (i % 2 ? 1 : -1) }
}

// Bundled on its own, this file prints its result for the test to read.
declare const PRINT_RESULT: boolean | undefined
if (typeof PRINT_RESULT !== 'undefined')
  void loadPhysics().then(() => {
    const text = JSON.stringify({ match: match(), notes: notesMatch(), replay: replayChecks() })
    if (typeof document === 'undefined') console.log(text)
    else document.title = text
  })
