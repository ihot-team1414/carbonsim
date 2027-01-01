// Exercise the drive and feedback loops too. The direct RigidWorld checks in
// match.ts supply chassis poses and bypass the swerve and wheel-load solvers.
import { neutral, type GameMatch } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import { stop } from '../../shared/physics'
import { compile } from '../../shared/physics/rigid/dents'
import { squeeze, type Plate } from '../../shared/physics/rigid/squeeze'
import { turn } from '../../shared/physics/rigid/math'
import { FieldDrives } from '../../shared/physics/rigid/fieldRollers'
import type { Shaft } from '../../shared/physics/rigid/wheels'
import { Perception } from '../../shared/sim'
import { Trial } from '../../shared/trial'
import { season as powerUp } from '../../src/2018/game'
import { season as deepSpace } from '../../src/2019/game'
import { season as rapidReact } from '../../src/2022/game'
import { pieces, radius } from '../../src/2026/fuel'
import { poweredReturn } from '../../src/2026/counter'
import type { Assembly } from '../../src/2026/stock'
import { Match } from '../../src/2026/game'
import { experiment } from '../../src/bench/experiment'
import { localField } from '../../src/bench/fields'
import { seasonPieces } from '../../src/bench/pieces'
import { describe, restore } from '../../src/bench/setup'
import { trialSetup } from '../../src/bench/trials'

// Static colliders are constructed in JS before Rapier takes a copy. The
// stock world hash covers moving bodies and mechanisms, not these inputs.
function numberHash(...parts: unknown[]) {
  const fields: number[] = []
  function collect(value: unknown) {
    if (typeof value === 'number') fields.push(value)
    else if (value && typeof value === 'object')
      for (const part of Object.values(value)) collect(part)
  }
  collect(parts)
  const bytes = new Uint8Array(new Float64Array(fields).buffer)
  return bytes.reduce((h, b) => Math.imul(h ^ b, 16777619), 2166136261).toString(16)
}

// Vary the rotor inertia to cover different electrical time constants.
// An unloaded counter can reveal a one-bit speed difference before a hit.
function counter() {
  const dt = 1 / 60
  const hashes = Array.from({ length: 32 }, (_, i) => {
    const assembly: Assembly = { parts: [], detail: [] }
    poweredReturn(assembly, { rotorInertia: (i + 1) * 1e-5 })
    const drives = new FieldDrives([{ id: 'counter', ...assembly }])
    const shafts: Shaft[][] = []
    drives.append(shafts, dt)
    drives.finish(shafts, new Set(), dt)
    return numberHash(drives.state)
  })
  return { hashes }
}

function opening(match: GameMatch) {
  const { world, bodies } = match.simulation
  try {
    const hashes = [
      numberHash(
        world.spec.fixtures,
        world.robots.map((r) => r.spec.colliders),
      ),
    ]
    for (let tick = 1; tick <= 2 * world.rate; tick++) {
      match.step(neutral)
      if (tick !== 3 && tick % 15) continue
      const drive = bodies.flatMap(({ x, z, yaw, vx, vz, omega }, i) => {
        const { y = 0, pitch = 0, roll = 0 } = world.robots[i].chassis
        return [x, y, z, yaw, pitch, roll, vx, vz, omega]
      })
      hashes.push(world.hash(drive))
    }
    if (match instanceof Match) return { hashes, launches: match.magazines.map((m) => m.fired) }
    return { hashes }
  } finally {
    match.dispose()
  }
}

function recorded(id: string) {
  const example = trialSetup(id)!
  const setup = restore(JSON.parse(JSON.stringify(describe(example, true))))
  if (typeof setup === 'string') throw new Error(setup)
  const rig = experiment(setup.place, setup.robot.spec, seasonPieces, setup.sample)
  const trial = new Trial(rig, setup.start, setup.run)
  try {
    const hashes = [numberHash(rig.place.physics.fixtures, trial.robot.spec.colliders)]
    while (trial.repeat()) {
      if (trial.step % 60 === 0 || trial.step === trial.length) hashes.push(trial.hash())
    }
    const { flights, impacts } = trial.flightTrace()
    return {
      hashes,
      events: trial.events,
      impacts,
      airborne: new Set(flights.map((f) => f.piece)).size,
      flightData: numberHash(flights),
    }
  } finally {
    trial.free()
  }
}

// A saved piece may carry a single-precision rotation from a previous frame.
// An imported wall and support panel are compiled afresh on each machine.
function imported() {
  const example = describe(trialSetup('atoll')!, true)
  const hashes = Array.from({ length: 32 }, (_, i) => {
    const yaw = ((i + 1) * 1.3) / 33
    const rotation = turn([1, 0, 0], yaw).map(Math.fround)
    const setup = restore({ ...example, pieces: [['coral', [0, 1, 0], rotation]] })
    if (typeof setup === 'string') throw new Error(setup)
    const field = localField({
      version: 1,
      name: 'Practice ramp',
      bounds: [-4, 6, -3, 3],
      spots: { Start: { x: -1.65, z: 0, yaw: 0 } },
      terrain: [
        {
          id: 'ramp',
          at: [0, 0.26, 0],
          length: 2.8,
          width: 2.8,
          thickness: 0.04,
          pitch: 0.05 + i / 400,
          yaw,
        },
      ],
      fixtures: [
        {
          id: 'rail',
          at: [3.25, 0, 0],
          rotation: turn([0, 1, 0], -yaw),
          parts: [
            {
              at: [0, 0.22, 0],
              shape: { type: 'box', half: [0.19, 0.22, 0.61] },
              surface: 'steel',
            },
          ],
        },
      ],
    })
    const ramp = field.physics.fixtures?.find((f) => f.id === 'ramp')
    if (!ramp || field.walls.oriented?.length !== 1) throw new Error('Incomplete field')
    return numberHash(setup.start.pieces[0].rotation, field.walls.oriented, [
      ramp.at,
      ramp.rotation,
      ramp.parts.map((p) => [p.at, p.rotation]),
    ])
  })
  return { hashes }
}

// A defender starts reading tracked opponents after the opening match check.
// Observe a moving peer with missed exposures, then compare both the fit
// and a forecast beyond the coasting interval.
function observations() {
  const camera = new Perception(312, undefined, { portableMath: true, cameraRange: 6 })
  const hashes: string[] = []
  for (let i = 0; i < 64; i++) {
    const t = i / 20
    const own = { x: 0.05 * t, z: 0.82, yaw: -0.3 }
    const peer = { x: 1.8 + 0.7 * t, z: 1.1 + t * 0.93 - 0.18 * t * t, yaw: 3.1 + 0.36 * t }
    if (i % 7 !== 4) camera.record(t, { own, peers: [undefined, peer] })
    const estimate = camera.snapshot(t)
    if (estimate.tracks.length) hashes.push(numberHash(estimate.tracks, estimate.predict(t + 0.92)))
  }
  return { hashes }
}

// A grounded ball can support a slightly tilted chassis. Use the float
// contact normals delivered by the narrow phase and inspect the grip left
// after the vertical support has used part of the friction cone.
function underbody() {
  const fuel = compile(pieces.fuel.spec)
  const grip = (surface: 'bumper' | 'carpet') =>
    Math.fround(fuel.material.friction) * Math.fround(surfaces[surface].friction)
  const floor: Plate = {
    normal: [0, -1, 0],
    support: [0, -radius, 0],
    at: [0, -radius + 0.0006, 0],
    other: { type: 'fixture', id: 'carpet' },
    travel: [0, 0, 0],
    collider: 0,
    friction: grip('carpet'),
    gap: -0.0006,
  }
  const hashes = Array.from({ length: 64 }, (_, i) => {
    const x = Math.fround((((i * 47) % 149) - 74) / 333)
    const z = Math.fround((((i * 17) % 157) - 78) / 357)
    const y = Math.fround(Math.sqrt(1 - x * x - z * z))
    const r = radius + floor.gap
    const top: Plate = {
      ...floor,
      normal: [x, y, z],
      support: [x * radius, y * radius, z * radius],
      at: [x * r, y * r, z * r],
      other: { type: 'robot', id: 0, link: 'base' },
      collider: 1,
      friction: grip('bumper'),
    }
    const pair = squeeze(1, fuel, [top, floor], [0, 0, 0], undefined, true)
    if (!pair) throw new Error('Missing vertical support')
    return numberHash(pair.ends.map((p) => p.friction))
  })
  return { hashes }
}

export function replayChecks() {
  return {
    powerUp: opening(powerUp.create({ seed: 12, auto: true })),
    deepSpace: opening(deepSpace.create({ seed: 12, auto: true })),
    rapidReact: opening(rapidReact.create({ seed: 12, auto: true })),
    rebuilt: opening(new Match({ seed: 5, auto: true })),
    camera: observations(),
    imported: imported(),
    powered: counter(),
    underbody: underbody(),
    placement: recorded('atoll-l4-left'),
    // The Processor exposes a release-speed event even when every world hash agrees.
    release: recorded('atoll-processor'),
    net: recorded('atoll-net-target'),
    stationary: recorded('loft'),
    moving: recorded('loft-contact'),
    rising: recorded('loft-rising'),
    geared: recorded('loft-r-drive'),
  }
}
