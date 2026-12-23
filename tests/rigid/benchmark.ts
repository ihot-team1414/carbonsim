// Ten rooms of a late match, with six robots driving, reaching and intaking.
// Run with `bun run bench:physics [rooms] [seconds] [passes]`. Every pass plays
// the same match, so the fastest time of each step leaves out whatever else the
// machine was doing.
import { statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { loadPhysics, RigidWorld, sin, type Vec3 } from '../../shared/physics/rigid'
import { carbon, chargedUp, nodeRegion, staging } from '../../src/2023/pieces'
import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../../src/2023/fieldLayout'

const rooms = Number(process.argv[2] ?? 10)
const seconds = Number(process.argv[3] ?? 20)
const passes = Number(process.argv[4] ?? 3)
const started = performance.now()
await loadPhysics()
const loaded = performance.now() - started

function room(seed: number) {
  const world = new RigidWorld(chargedUp)
  for (const side of ['blue', 'red'] as const) {
    staging(side).forEach((position, i) => {
      const cube = (i + seed) % 2
      world.add(cube ? 'cube' : 'cone', {
        position: cube ? [position[0], 0.121, position[2]] : position,
      })
    })
    // Forty-four pieces already on the grids.
    for (let id = 0; id < 22; id++) {
      const region = chargedUp.regions!.find((r) => r.id === nodeRegion(side, id))!
      const cube = id % 3 === 1
      const [x, y, z] = region.volume.at!
      world.add(cube ? 'cube' : 'cone', {
        position: [x, id >= 18 ? (cube ? 0.13 : 0.01) : cube ? y : y - 0.09, z],
      })
    }
  }
  for (let i = 0; i < 8; i++)
    world.add(i % 2 ? 'cube' : 'cone', {
      position: [FIELD_CENTER_X - 3.5 + i, 0.3, FIELD_CENTER_Z + 2.2] as Vec3,
    })
  for (let i = 0; i < 6; i++) world.addRobot(carbon, path(seed, i, 0), 'stow')
  return world
}
function path(seed: number, i: number, t: number) {
  const phase = seed * 0.7 + i * 1.1
  const x = FIELD_CENTER_X + 5 * sin(0.55 * t + phase),
    z = FIELD_CENTER_Z + 3.3 * sin(0.83 * t + 1.7 * phase)
  return { x, z, yaw: 0.9 * t * (i % 2 ? 1 : -1) + phase }
}
const poses = ['stow', 'floor cube', 'floor cone', 'high cone', 'stow', 'mid cube']

const steps = seconds * 120,
  warm = 120
const fastest = new Float64Array(steps * rooms).fill(Infinity)
const asIs: number[] = []
let cpu = 0,
  awake = 0,
  pieces = 0
for (let pass = 0; pass < passes; pass++) {
  const worlds = Array.from({ length: rooms }, (_, i) => room(i))
  for (let step = 0; step < steps + warm; step++) {
    if (step === warm) cpu -= process.cpuUsage().user
    const t = step / 120
    worlds.forEach((world, seed) => {
      const before = performance.now()
      for (const robot of world.robots) {
        robot.drive(path(seed, robot.id, t))
        if (step % 90 !== robot.id * 15) continue
        const pose = poses[(Math.floor(step / 90) + robot.id + seed) % poses.length]
        robot.aim(pose)
        if (pose.startsWith('floor')) robot.intake(pose.slice(6))
        else if (robot.held.length && pose !== 'stow') robot.eject(0.6)
      }
      world.step()
      const spent = performance.now() - before
      if (step < warm) return
      const i = (step - warm) * rooms + seed
      fastest[i] = Math.min(fastest[i], spent)
      asIs.push(spent)
      if (!pass) awake += world.pieces.filter((p) => !p.asleep).length
    })
  }
  cpu += process.cpuUsage().user
  pieces = worlds[0].pieces.length
  for (const world of worlds) world.free()
}
const frame = Array.from(fastest).sort((a, b) => a - b)
const at = (q: number) => frame[Math.min(frame.length - 1, Math.floor(q * frame.length))]
const mean = frame.reduce((a, b) => a + b, 0) / frame.length
const wasm = createRequire(process.cwd() + '/x.js').resolve(
  '@dimforge/rapier3d-deterministic-compat',
)
const table = {
  runtime: typeof Bun === 'undefined' ? `Node ${process.version}` : `Bun ${Bun.version}`,
  rooms,
  pieces,
  'awake pieces': +(awake / frame.length).toFixed(1),
  'load, ms': +loaded.toFixed(0),
  'WebAssembly, MB': +(
    statSync(wasm.replace(/[^/]+$/, 'rapier_wasm3d_bg.wasm')).size / 1e6
  ).toFixed(2),
  'mean step, ms': +mean.toFixed(3),
  'median step, ms': +at(0.5).toFixed(3),
  '99.9% step, ms': +at(0.999).toFixed(2),
  'longest step, ms': +at(1).toFixed(2),
  'core per room, %': +(mean * 12).toFixed(2),
  'with interruptions, %': +((asIs.reduce((a, b) => a + b, 0) / asIs.length) * 12).toFixed(2),
  'process CPU per room, %': +((cpu / (passes * seconds * 1e6) / rooms) * 100).toFixed(2),
}
for (const [k, v] of Object.entries(table)) console.log(k.padEnd(24), v)
