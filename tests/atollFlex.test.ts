import { expect, test } from 'bun:test'
import { stop } from '../shared/physics'
import { emptyField, loadPhysics, mechanismOf, Simulation } from '../shared/physics/rigid'
import { checkRobot } from '../shared/robot'
import { rate, Trial } from '../shared/trial'
import { reefBranch, threaded } from '../src/2025/reef'
import { atoll } from '../src/2025/robots/atoll'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { trialSetup } from '../src/bench/trials'

await loadPhysics()
const origin = { x: 0, z: 0, yaw: 0 }
const sample = { mode: 'nominal', seed: 37 } as const
const flexible = experiment('empty', atoll, [], sample).robot

test('only sampled runs of the stock Atoll gain structural compliance', () => {
  expect(experiment('empty', atoll, []).robot).toBe(atoll)
  expect(atoll.flex).toBeUndefined()
  const revision = { ...atoll, mass: 59 }
  expect(experiment('empty', revision, [], sample).robot).toBe(revision)
  expect(checkRobot(flexible)).toEqual([])
  expect(flexible.mass).toBe(atoll.mass)
  expect(flexible.balance).toBe(atoll.balance)
  for (const mode of ['typical', 'limits'] as const)
    expect(experiment('empty', atoll, [], { mode, seed: 1 }).robot.flex).toEqual(flexible.flex)
  const mounts = new Map(flexible.flex!.map((p) => [p.link, p]))
  expect(mounts.get('carriage')!.mass).toBeCloseTo(19.41 * 0.45359237, 8)
  expect(mounts.get('intake')!.mass).toBeCloseTo(11.86 * 0.45359237, 8)
  expect(mounts.get('jawFront')!.center[0]).toBeLessThan(0)
  expect(mounts.get('jawRear')!.center[0]).toBeGreaterThan(0)
})

test('L4 lags forward acceleration and loads radially in a steady turn', () => {
  const rig = mechanismOf(flexible)
  const motion = rig.start(origin, flexible.poses.L4)
  const carriage = () => rig.deflections(motion).find((d) => d.link === 'carriage')!
  let loadedEnergy = 0
  for (let i = 1; i <= 3 * rate; i++) {
    const t = i / rate
    const a = Math.max(0, t - 1)
    // 20 rad/s² to 4 rad/s, within the design's acceleration limit.
    const yaw = a < 0.2 ? 10 * a * a : 4 * a - 0.4
    motion.target = { ...origin, x: t <= 0.5 ? 4 * t ** 2 : 4 * t - 1, yaw }
    motion.due = 1
    rig.advance(motion, 1 / rate)
    if (i === rate / 2) {
      const d = carriage()
      expect(d.force[0]).toBeCloseTo(-8 * 19.41 * 0.45359237, 2)
      // The carriage mass lies off the centre line. Forward acceleration
      // twists the mast about Y much more readily than it bends about Z.
      expect(d.rotation[1]).toBeGreaterThan(0.01)
      expect(d.rotation[1]).toBeGreaterThan(5 * Math.abs(d.rotation[2]))
      loadedEnergy = d.elastic + d.kinetic
    }
    // The torsional mode is still ringing after half a second of coasting.
    if (i === rate)
      expect(carriage().elastic + carriage().kinetic).toBeLessThan(0.005 * loadedEnergy)
  }
  const { mass, center } = flexible.flex!.find((p) => p.link === 'carriage')!
  const radial = Math.hypot(center[0], center[2]) * mass * 4 ** 2
  expect(Math.hypot(...carriage().force)).toBeCloseTo(radial, 1)
})

for (const [pose, at, part, mount, vx, vz] of [
  ['floor', [0.85, 0.125, 0.178], 'swing', 'intake', 1, 0],
  ['L4', [0.269, 1.86, -0.73], 'jawFront', 'carriage', 0, -1],
] as const) {
  test('a post catches the ' + pose + ' roller and loads the ' + mount + ' until retreat', () => {
    const sim = new Simulation({
      walls: { bounds: [-5, 5, -5, 5] },
      fixtures: [
        ...emptyField.fixtures!,
        { id: 'post', parts: [{ at, shape: { type: 'box', half: [0.025, 0.07, 0.025] } }] },
      ],
      pieces: {},
      rate,
      reactions: true,
    })
    try {
      const robot = sim.addRobot(flexible, origin, pose)
      let hit = false,
        local = 0,
        opposite = 0,
        upstream = 0
      // Drive into one roller, back off, then let the wheel supports settle.
      for (let i = 1; i <= 3 * rate; i++) {
        const speed = i < rate * 0.52 ? 0.65 : i < rate * 0.93 ? -0.55 : 0
        sim.step([{ ...stop, vx: vx * speed, vz: vz * speed }])
        if (!robot.clashes.some((c) => c.link === part && (c.impulse ?? 0) > 0)) continue
        hit = true
        for (const d of robot.deflections) {
          const distance = Math.hypot(...d.displacement)
          if (d.link === part) local = Math.max(local, distance)
          if (d.link === 'jawRear') opposite = Math.max(opposite, distance)
          if (d.link === mount) upstream = Math.max(upstream, distance)
        }
      }
      expect(hit).toBe(true)
      if (pose === 'L4') {
        expect(local).toBeGreaterThan(0.001)
        expect(local).toBeGreaterThan(10 * opposite)
      }
      expect(upstream).toBeGreaterThan(0.002)
      expect(robot.clashes).toHaveLength(0)
      for (const d of robot.deflections) expect(d.elastic + d.kinetic).toBeLessThan(1e-3)
    } finally {
      sim.free()
    }
  })
}

for (const target of ['L2', 'L3', 'L4', 'net', 'processor'] as const) {
  test(
    'nominal Atoll retains and releases the piece at ' + target,
    () => {
      const setup = trialSetup('atoll-' + target.toLowerCase())!
      const trial = new Trial(
        experiment(setup.place, setup.robot.spec, seasonPieces, sample),
        setup.start,
        setup.run,
      )
      try {
        const release = trial.log.find((e) => e.command.wheels === 'out')!.step
        let clashes = 0
        while (trial.repeat()) {
          // The bumper rests against the Reef. Nothing above it may touch.
          clashes += trial.robot.clashes.filter((c) => c.link !== 'base').length
          if (trial.step === release) expect(trial.pieces[0].holder).toBe(trial.robot.id)
        }
        expect(clashes).toBe(0)
        const out = trial.events.filter((e) => e.type === 'released')
        expect(out).toHaveLength(1)
        expect(out[0].step).toBe(release + 1)
        expect(trial.robot.held).toHaveLength(0)
        if (target === 'net') expect(out[0].speed).toBeWithin(2.9, 3.8)
        else if (target === 'processor') expect(out[0].speed).toBeGreaterThan(0.5)
        else {
          const branch = reefBranch(target)
          expect(trial.events.some((e) => e.type === 'scored' && e.region === branch.id)).toBe(true)
          expect(threaded(trial.pieces[0], branch)).toBe(true)
          expect(trial.pieces[0].asleep).toBe(true)
          expect(trial.chassis.z - atoll.half).toBeGreaterThan(0.45)
        }
        if (target === 'L4') {
          const hash = trial.hash()
          const frame = trial.sample(5).robot
          expect(frame.deflections).toHaveLength(flexible.flex!.length)
          trial.rewind(5)
          while (trial.repeat()) {}
          expect(trial.hash()).toBe(hash)
        }
      } finally {
        trial.free()
      }
    },
    120000,
  )
}
