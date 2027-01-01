import { expect, test } from 'bun:test'
import { emptyField, loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { add, compose } from '../shared/physics/rigid/math'
import { Instruments } from '../shared/sim/instruments'
import { Trial, rate } from '../shared/trial'
import { guardedPickup, hood, hoodGate, hoodSensors, type HoodFrame } from '../src/2025/hood'
import { pieces } from '../src/2025/pieces'
import { atoll } from '../src/2025/robots/atoll'
import { coralTrial } from '../src/2025/trial'

await loadPhysics()
const bank = { coral: pieces.coral.spec }
const shim = 0.00635
const experiment = {
  robot: atoll,
  pieces: bank,
  place: { physics: emptyField, walls: { bounds: [-11, 11, -4.4, 4.4] as const } },
}

test('both hood windows follow the cassette, see one-sided returns and retain self occlusion', () => {
  const seat = atoll.pockets.find((p) => p.link === 'intake' && p.piece === 'coral')!
  for (const pose of ['pickup', 'floor', 'hover']) {
    const world = new RigidWorld({ ...emptyField, pieces: bank })
    try {
      const robot = world.addRobot(atoll, { x: 1, z: -1, yaw: 1.1 }, pose)
      const read = () => new Instruments(hood, { latency: 0 }).sample(world, robot)!.values
      expect(read()).toEqual({ left: null, right: null })
      for (const offset of [0, 0.08, -0.08]) {
        const id = world.add(
          'coral',
          compose(robot.link('intake'), {
            position: add(seat.at, [0, 0, offset]),
            rotation: seat.rotation!,
          }),
        )
        const { left, right } = read()
        expect(left === null).toBe(offset > 0)
        expect(right === null).toBe(offset < 0)
        for (const d of [left, right]) if (d !== null) expect(d).toBeCloseTo(0.0085, 3)
        world.remove(id)
      }
      // A cover over the left aperture must be visible to the host.
      const cover = {
        link: 'intake',
        at: hood.left.from,
        shape: { type: 'ball', radius: 0.002 },
      } as const
      const blocker = world.addRobot({ ...atoll, shell: [cover] }, { x: -2, z: 1, yaw: 0 }, pose)
      expect(new Instruments(hood, { latency: 0 }).sample(world, blocker)!.values).toEqual({
        left: 0,
        right: null,
      })
    } finally {
      world.free()
    }
  }
})

const frame = (time: number, left: number | null, right: number | null = left): HoodFrame => ({
  time,
  values: { left, right },
})
function entering(spacer = shim) {
  const read = hoodGate(spacer)
  read(0.01, frame(0, null))
  expect(read(0.02, frame(0.01, 0.06)).close).toBeFalse()
  expect(read(0.03, frame(0.02, 0.05)).close).toBeTrue()
  return read
}

test('only fresh paired exposures build dwell, and a missing side immediately cancels it', () => {
  const read = entering()
  const first = frame(0.03, 0.015)
  for (const t of [0.04, 0.05, 0.06, 0.07]) expect(read(t, first).fold).toBeFalse()
  expect(read(0.071, frame(0.061, 0.015)).fold).toBeFalse() // missing exposures
  const live = entering()
  for (const t of [0.03, 0.04, 0.05]) expect(live(t + 0.01, frame(t, 0.015)).fold).toBeFalse()
  expect(live(0.07, frame(0.06, 0.015)).fold).toBeTrue()
  expect(live(0.08, frame(0.07, null, 0.015)).fold).toBeFalse()
  expect(live(0.09, frame(0.08, 0.015)).fold).toBeFalse()
  expect(live(0.1, frame(0.12, 0.015)).fold).toBeFalse()
  expect(live(0.11, frame(0.02, 0.015)).fold).toBeFalse()
  expect(live(0.18, frame(0.09, 0.015)).fold).toBeFalse()
  expect(live(0.19, undefined).fold).toBeFalse()
})

test('empty, stuck, one-ended, skewed, nonfinite and too-close readings cannot authorize a fold', () => {
  for (const values of [
    [null, null],
    [null, 0.01],
    [0.01, null],
    [0.004, 0.03],
    [0.012, 0.045],
    [0, 0],
    [-0.01, 0.01],
    [NaN, 0.01],
    [0.01, Infinity],
  ] as const) {
    const read = entering()
    for (let i = 3; i < 20; i++)
      expect(read((i + 1) / 100, frame(i / 100, values[0], values[1])).fold).toBeFalse()
  }
  for (const clearFirst of [true, false]) {
    const read = hoodGate(shim)
    if (clearFirst) read(0.01, frame(0, null))
    for (let i = 1; i < 20; i++)
      expect(read((i + 1) / 100, frame(i / 100, 0.013))).toEqual({ close: false, fold: false })
  }
  for (const spacer of [0, shim]) {
    const read = entering(spacer)
    for (let i = 3; i < 7; i++) read((i + 1) / 100, frame(i / 100, 0.002))
    expect(read(0.08, frame(0.07, 0.002)).fold).toBe(spacer === shim)
  }
})

test('a stuck eye cannot use the opposite approach to close or fold', () => {
  for (const stuckLeft of [true, false]) {
    const read = hoodGate(shim)
    read(0.01, frame(0, null))
    for (let i = 1; i < 16; i++) {
      const good = i < 5 ? 0.06 : 0.015
      const packet = frame(i / 100, stuckLeft ? 0.015 : good, stuckLeft ? good : 0.015)
      expect(read((i + 1) / 100, packet)).toEqual({ close: false, fold: false })
    }
  }
})

test('a late seat pauses the recording before folding and a failed seat times out stopped', () => {
  const { run } = coralTrial()
  const fold = run.log.find((e) => e.command.joints[2] === atoll.poses.hover[2])!.step
  for (const delay of [10, Infinity]) {
    const next = guardedPickup(run, { shim })
    const commands = []
    for (let n = 0; n < run.length; n++) {
      const d = n < 20 ? null : n < fold + delay ? 0.06 : 0.016
      const cmd = next(frame(n / rate, d))
      if (!cmd) break
      commands.push(cmd)
    }
    const first = commands.findIndex((c) => c.joints[2] === atoll.poses.hover[2])
    if (delay === Infinity) {
      expect(first).toBe(-1)
      expect(commands.length).toBeLessThan(run.length)
      expect(commands.at(-1)).toMatchObject({
        wheels: 'stop',
        vx: 0,
        vz: 0,
        omega: 0,
        joints: atoll.poses.pickup,
      })
    } else {
      expect(first).toBeGreaterThan(fold + delay)
      expect(commands[fold]).toMatchObject({ joints: atoll.poses.floor, wheels: 'stop' })
    }
  }
})

test('the nominal command stream replays unchanged and a disconnected eye prevents closing', () => {
  const { start, run } = coralTrial()
  const original = structuredClone(run)
  for (const mode of ['connected', 'empty', 'disconnected']) {
    const sim = new Trial(experiment, mode === 'empty' ? { ...start, pieces: [] } : start)
    const sensors = hoodSensors()
    const next = guardedPickup(run, { shim })
    try {
      while (true) {
        const packet = sim.readInstruments(sensors)
        const command = next(
          mode === 'disconnected' && packet ? frame(packet.time, packet.values.left, null) : packet,
        )
        if (!command) break
        sim.advance(command)
      }
      if (mode === 'connected') {
        // It waits for the real joints, which settle a tick after their profile.
        expect(sim.log.map((e) => e.command)).toEqual(original.log.map((e) => e.command))
        sim.log.forEach((e, i) => expect(e.step - original.log[i].step).toBeWithin(0, 3))
        expect(sim.length - run.length).toBeWithin(0, 3)
        expect(sim.events.filter((e) => e.type === 'released')).toHaveLength(1)
      } else {
        for (const step of sim.log) expect(step.command.joints).toEqual(atoll.poses.pickup)
        expect(sim.log.at(-1)!.command.wheels).toBe('stop')
      }
      const hash = sim.hash(),
        events = structuredClone(sim.events)
      sim.reset()
      while (sim.repeat()) {}
      expect(sim.hash()).toBe(hash)
      expect(sim.events).toEqual(events)
      expect(run).toEqual(original)
    } finally {
      sim.free()
    }
  }
}, 120000)
