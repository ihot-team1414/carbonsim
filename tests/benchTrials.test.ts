import { expect, test } from 'bun:test'
import { rate, sequence, Trial } from '../shared/trial'
import { counterLane, inCounter } from '../src/2026/returns'
import { coralTrial } from '../src/2025/trial'
import { experiment } from '../src/bench/experiment'
import { explain, measure } from '../src/bench/explain'
import { seasonPieces } from '../src/bench/pieces'
import { robots } from '../src/bench/robots'
import {
  describe,
  restore,
  toFragment,
  fromFragment,
  longest,
  type Setup,
} from '../src/bench/setup'
import { atollTrials, loftTrials, trials, trialSetup } from '../src/bench/trials'

const setup: Setup = {
  ...coralTrial(1.2, 0.017452, 0.07312),
  robot: robots.get('atoll')!,
  piece: 'coral',
  place: 'empty',
  pose: 'pickup',
  invented: [],
}
function rig({ robot, place, invented, sample }: Setup) {
  return experiment(place, robot.spec, [...seasonPieces, ...invented], sample)
}
async function roundTrip(original: Setup) {
  const hash = await toFragment(describe(original, true))
  expect(hash.length).toBeLessThan(longest)
  const restored = restore(await fromFragment(hash))
  if (typeof restored === 'string') throw new Error(restored)
  expect(restored.start).toEqual(original.start)
  expect(restored.sample).toEqual(original.sample)
  return restored
}

for (const level of ['high', 'low']) {
  test('nominal ' + level + ' Reef pickup seats on the rear wheels and stays supported', () => {
    const example = trialSetup('atoll-algae-' + level)!
    const sim = new Trial(rig(example), example.start, example.run!)
    try {
      const shafts = sim.robot.spec.rollers
      const front = shafts.filter((r) => r.id.startsWith('front'))
      // Compare peak normal load with the static spring force for
      // crushing the two front treads through their entire radii. They firm up
      // near the end, so a hard bite can pass that by a little.
      const crush = front.reduce((sum, r) => sum + r.stiffness * r.radius, 0)
      let first = 0,
        rear = 0,
        peak = 0,
        frontLoad = 0
      while (sim.repeat()) {
        const contact = sim.robot.gripping[0]
        if (!contact || !contact.force) continue
        first ||= sim.step
        peak = Math.max(peak, contact.force)
        for (const [i, force] of contact.rollers.entries()) {
          const r = shafts[i]
          if (r.id.startsWith('rear')) rear = Math.max(rear, force)
          if (r.id.startsWith('front'))
            frontLoad = Math.max(frontLoad, force / (r.stiffness * r.radius))
        }
      }
      expect(first).toBeGreaterThan(36)
      expect(frontLoad).toBeGreaterThan(0)
      expect(frontLoad).toBeLessThan(1.3)
      expect(peak).toBeLessThan(1.3 * crush)
      expect(rear).toBeGreaterThan(5)
      expect(sim.events.map((event) => event.type)).toEqual(['gripped'])
      expect(sim.robot.held.map((piece) => piece.id)).toEqual([1])
    } finally {
      sim.free()
    }
  })
}

test('slow Reef pickup displays the recorded pressure at contact and estimates it in the grip', () => {
  const example = trialSetup('atoll-algae-high', { mode: 'typical', seed: 101 })!
  const sim = new Trial(rig(example), example.start, example.run!)
  const factsAt = (time: number) => {
    const state = sim.sample(time)
    const reading = sim.reading(time)
    const piece = state.pieces.find((p) => p.id === reading.piece)!
    return measure(
      state.specs.get(piece.id)!,
      piece,
      sim.robot.spec,
      state.robot.links,
      reading,
      () => 'Algae',
    )
  }
  try {
    sim.rewind(0.65)
    const contact = factsAt(sim.time)
    const pressing = sim.robot.gripping[0]
    expect(pressing.force).toBeGreaterThan(0)
    expect(contact.estimated).toBeFalse()
    expect(contact.stalled).toBeFalse()
    for (const wheel of contact.wheels) expect(wheel.force).toBe(pressing.rollers[wheel.index])
    expect(contact.wheels.reduce((sum, w) => sum + w.force, 0)).toBeCloseTo(pressing.force, 6)
    sim.rewind(sim.length / 120)
    const held = factsAt(sim.time)
    expect(held.hold).toBeGreaterThan(0)
    expect(held.estimated).toBeTrue()
    expect(factsAt(0.65)).toEqual(contact)
    sim.rewind(0.65)
    expect(factsAt(sim.time)).toEqual(contact)
  } finally {
    sim.free()
  }
})
test('exporting a bench run preserves the exact approach, tool angle and yaw of a loose tube', async () => {
  await roundTrip(setup)
})

test('the trial owns a copy of a recording and rejects command gaps before starting', () => {
  const input = rig(setup)
  const run = structuredClone(setup.run!)
  const sim = new Trial(input, setup.start, run)
  try {
    run.log[0].command.vx = 0
    expect(sim.log[0].command.vx).toBe(1.2)
    expect(sim.repeat()).toBe(true)
    expect(sim.chassis.x).toBeGreaterThan(0)
  } finally {
    sim.free()
  }
  run.log[0].step = 1
  expect(() => new Trial(input, setup.start, run)).toThrow(/step/i)
  run.log[0].step = 0
  run.log[1].step = 0
  expect(() => new Trial(input, setup.start, run)).toThrow(/step/i)
  run.log[1].step = 5
  run.log[1].command.omega = NaN
  expect(() => new Trial(input, setup.start, run)).toThrow(/command/i)
})

test('a sequence starts each pose parked and extends a recording without mutating it', () => {
  const spec = setup.robot.spec
  const { run, hold } = sequence(spec, setup.run)
  expect(() => hold(0, 'L2')).toThrow()
  expect(() => hold(10, 'oops')).toThrow()
  hold(5, 'L3', { vx: 1, wheels: 'in' })
  hold(50, 'L3')
  expect(run.length).toBe(setup.run!.length + 55)
  expect(run.log.at(-1)?.command).toMatchObject({ vx: 0, wheels: 'stop', joints: spec.poses.L3 })
  expect(trialSetup('unknown')).toBeUndefined()
  expect(new Set(trials.map((t) => t.id)).size).toBe(trials.length)
})

for (const { id, name } of atollTrials) {
  test(
    id + ' replays the same physical outcome from a link',
    async () => {
      const original = trialSetup(id)!
      const restored = await roundTrip(original)
      const simulate = (recording: Setup) => {
        const { place, start, run } = recording
        const trial = new Trial(rig(recording), start, run)
        try {
          let peak = 0
          while (trial.repeat()) peak = Math.max(peak, trial.pieces[0].position[1])
          expect(trial.pieces).toHaveLength(1)
          if (place === '2025' && recording.piece === 'algae') {
            expect(trial.robot.held.map((p) => p.id)).toEqual([1])
            expect(trial.events.some((e) => e.type === 'gripped' && e.step > 36)).toBe(true)
            expect(trial.pieces[0].position[2]).toBeGreaterThan(0.25)
            expect(trial.chassis.z).toBeGreaterThan(start.robot.z)
            expect(run!.changes).toEqual([])
            return { hash: trial.hash(), events: trial.events }
          }
          expect(trial.robot.held).toHaveLength(0)
          const release = trial.events.find((e) => e.type === 'released')
          expect(release).toBeDefined()
          if (place === '2025')
            expect(trial.events.find((e) => e.type === 'scored')?.region).toEqual(name)
          if (id === 'atoll-net') {
            expect(peak).toBeGreaterThan(2.6)
            expect(release!.speed).toBeGreaterThan(2.9)
            expect(release!.speed).toBeLessThan(3.8)
          }
          return { hash: trial.hash(), events: trial.events }
        } finally {
          trial.free()
        }
      }
      expect(simulate(restored)).toEqual(simulate(original))
    },
    120000,
  )
}

test('a release measures speed at the rollers, without free fall or a later bounce', () => {
  const { start, run } = coralTrial()
  // Put the start of ejection just before a three-second checkpoint.
  const out = run.log.find((e) => e.command.wheels === 'out')!.step
  for (const entry of run.log) if (entry.step >= out) entry.step += 718 - out
  run.length += 718 - out
  const sim = new Trial(rig(setup), start, run)
  try {
    const measured = () => sim.events.find((e) => e.type === 'released')?.speed
    sim.rewind(6)
    const accelerating = measured()
    sim.rewind(run.length / 120)
    const exit = measured()
    expect(exit!).toBeGreaterThan(3.45)
    expect(exit!).toBeLessThan(3.8)
    expect(sim.pieces[0].position[1]).toBeLessThan(0.25)
    sim.rewind(6)
    expect(measured()).toBe(accelerating)
    sim.rewind(run.length / 120)
    expect(measured()).toBe(exit)
  } finally {
    sim.free()
  }
})

for (const { id } of loftTrials) {
  test(
    id + ' replays loose Fuel, passage through the Hub and airborne impacts from a link',
    async () => {
      const moving = id === 'loft-contact'
      const rising = id === 'loft-rising'
      const original = trialSetup(id)!
      expect(original.sample?.mode).toBe('typical')
      const restored = await roundTrip(original)
      expect(describe(restored)).toEqual(describe(original))
      expect(restored.robot.spec.transport).toBe('free')
      expect(restored.start.pieces).toHaveLength(8)
      expect(restored.run?.changes).toEqual([])
      const sim = new Trial(rig(restored), restored.start, restored.run)
      try {
        const live = () => {
          while (sim.repeat()) {
            if (
              sim.pieces.length !== 8 ||
              sim.pieces.some((p) => p.holder !== undefined || p.gate !== undefined)
            )
              throw Error('Fuel attached or disappeared on step ' + sim.step)
          }
          return { hash: sim.hash(), events: structuredClone(sim.events), air: sim.flightTrace() }
        }
        const result = live()
        if (moving) {
          const reading = sim.reading(1.8)
          const state = sim.sample(1.8)
          const at = state.pieces.find((p) => p.id === reading.piece)!
          expect(reading.pressed).toBeTrue()
          expect(reading.could).toBeUndefined()
          const facts = measure(
            state.specs.get(at.id)!,
            at,
            sim.robot.spec,
            state.robot.links,
            reading,
            () => 'fuel',
          )
          const names = { piece: 'fuel', kind: at.kind, robot: sim.robot.spec }
          const verdict = explain(facts, reading, names, 1.8, sim.events)
          expect(verdict.title).toBe(`Fuel #${at.id} at rollers`)
          expect(verdict.reason).toContain('normal force')
          expect(explain({ ...facts, stalled: true }, reading, names, 1.8, sim.events).title).toBe(
            'Possible jam',
          )
        }
        const scores = result.events.filter((e) => e.type === 'scored' && e.region === 'Blue Hub')
        // A ball can overtake another inside the counter. Require the
        // actual sensor crossing, and reproduce its precise order on rewind.
        expect(scores.length).toBeGreaterThanOrEqual(rising ? 3 : 5)
        expect(new Set(scores.map((s) => s.piece)).size).toBe(scores.length)
        for (const { piece, step } of scores) {
          const before = sim.sample((step - 1) / rate)
          const after = sim.sample(step / rate)
          const shape = after.specs.get(piece)!.body[0].shape
          if (shape.type !== 'ball') throw Error('Expected Fuel')
          const point = (frame: typeof after) =>
            inCounter('blue', frame.pieces.find((p) => p.id === piece)!.position)
          expect(counterLane(point(before), point(after), shape.radius)).toBeGreaterThanOrEqual(0)
        }
        const { impacts, flights } = result.air
        // Two balls collide over the launcher on the ascent. The stationary
        // example has a later interaction near the apex of its arc.
        if (rising || id === 'loft') expect(impacts.length).toBeGreaterThan(0)
        expect(new Set(flights.map((f) => f.piece)).size).toBe(8)
        for (const [i, impact] of impacts.entries()) {
          expect(impact.peakNs).toBeGreaterThan(0.05)
          if (id === 'loft') expect(impact.heightM).toBeGreaterThan(3.4)
          if (rising && !i) {
            expect(impact.heightM).toBeWithin(1, 2)
            const step = Math.round(impact.peakS * rate) - 1
            for (const id of impact.pair) {
              const flight = flights.find(
                (f) =>
                  f.piece === id && f.firstStep <= step && f.firstStep + f.samples.length > step,
              )!
              expect(flight.samples[step - flight.firstStep].velocity[1]).toBeGreaterThan(5)
            }
            // The blow knocks at least one of them off its line.
            const scored = impact.pair.filter((id) => scores.some((s) => s.piece === id))
            expect(scored.length).toBeLessThan(2)
          }
        }
        if (rising) {
          sim.rewind(2)
          expect(sim.flightTrace().impacts).toEqual(impacts.slice(0, 1))
          expect(sim.events).toEqual([])
          const snapshot = sim.flightTrace()
          sim.rewind(0.5)
          expect(sim.flightTrace().flights).toEqual([])
          expect(snapshot.impacts).toHaveLength(1)
        } else {
          // A ball inside the Hub at the 3 s checkpoint has yet to cross the
          // outlet. Its entrance must survive the rewind.
          sim.rewind(3)
          expect(sim.events).toEqual(scores.filter((e) => e.step <= 3 * rate))
        }
        expect(live()).toEqual(result)
      } finally {
        sim.free()
      }
    },
    120000,
  )
}
