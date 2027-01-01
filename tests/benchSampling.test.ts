// Exercise the Bench controller and real physics in Bun. Only drawing is stubbed.
import { expect, test } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { makePrototype } from '../shared/robot/prototype'
import { rate, Trial, type Placed } from '../shared/trial'
import { prototypeTrial } from '../shared/trial/prototype'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, restore, type Setup } from '../src/bench/setup'
import { Bench } from '../src/bench/ui/bench'
import { trials } from '../src/bench/trials'

await loadPhysics()

const spec = makePrototype()
const sample = { mode: 'typical', seed: 37 } as const
const setup: Setup = {
  robot: { id: 'local-' + spec.id, spec, from: 'Test', look: 'shapes', loaded: true },
  ...prototypeTrial(spec),
  place: 'empty',
  pose: 'floor',
  piece: 'fuel',
  invented: [],
  sample,
}
const parked = { ...setup.run!.log[0].command, vx: 0, wheels: 'stop' as const }
const at = (x: number, kind = 'fuel'): Placed => ({
  kind,
  position: [x, 1, 2],
  rotation: [0, 0, 0, 1],
})
const single = { ...setup, run: undefined, start: { ...setup.start, pieces: [at(3)] } }
const input = () => experiment('empty', spec, seasonPieces, sample)
const jsonFile = (v: unknown) =>
  new File([JSON.stringify(v)], 'fresh.json', { type: 'application/json' })
const masses = (sim: Trial) => [...sim.sample(sim.time).specs.values()].map((p) => p.mass)

function controller(value: Setup) {
  const bench: Bench = Reflect.construct(Bench, [value])
  const internals = bench as unknown as {
    sim: Trial
    scene: unknown
    rebuild(run?: Setup['run']): void
    grab: { id: number; moved: true }
    lift(point: { clientX: number; clientY: number }): void
  }
  internals.scene = {
    mark() {},
    setCatalog() {},
    setView() {},
    preview() {},
    setSetup: async () => true,
    setRobot: async () => true,
    floorAt: () => [4, 0, 1],
    controls: {},
  }
  internals.rebuild(value.run)
  return {
    bench,
    sim: () => internals.sim,
    move(id: number) {
      internals.grab = { id, moved: true }
      internals.lift({ clientX: 0, clientY: 0 })
    },
  }
}

test('Every menu trial retains an explicitly chosen mode and seed', async () => {
  const { bench, sim } = controller(setup)
  try {
    const missing = []
    for (const { id } of trials) {
      bench.resample(sample.mode, sample.seed)
      await bench.showTrial(id)
      const current = bench.config.read().sample
      if (
        current?.mode !== sample.mode ||
        current.seed !== sample.seed ||
        sim().experiment.variation?.seed !== sample.seed
      )
        missing.push(id)
    }
    expect(missing).toEqual([])
  } finally {
    sim().free()
  }
})

test('A legacy replay retains its physical model and a fresh robot file starts a sampled run', async () => {
  const { bench, sim } = controller(setup)
  try {
    expect(await bench.openFile(jsonFile(describe({ ...setup, sample: undefined })))).toBe('')
    const robot = jsonFile(makePrototype({ gap: 0.14 }))
    expect((await bench.load([robot], true)).problems).toEqual([])
    expect(sim().length).toBe(setup.run!.length)
    expect(sim().experiment.variation).toBeUndefined()
    expect((await bench.load([robot], false)).problems).toEqual([])
    expect(sim().length).toBe(0)
    expect(bench.config.read().sample?.mode).toBe('typical')
    expect(sim().experiment.variation?.seed).toBe(bench.config.read().sample!.seed)
  } finally {
    sim().free()
  }
})

test('A sampled fresh file and a sampled hardware revision both retain the chosen specimen', async () => {
  const { bench, sim } = controller(setup)
  try {
    const before = masses(sim())
    for (const replay of [true, false]) {
      const file = jsonFile(makePrototype({ id: 'new-id', gap: 0.14 }))
      expect((await bench.load([file], replay)).problems).toEqual([])
      expect(sim().length).toBe(replay ? setup.run!.length : 0)
      expect(bench.config.read().sample).toEqual(sample)
      expect(masses(sim())).toEqual(before)
    }
  } finally {
    sim().free()
  }
})

test('Pin and save keep a surviving specimen, and the next fresh body gets a different draw', async () => {
  const { bench, sim } = controller({
    ...single,
    start: { ...single.start, pieces: [at(2, 'tennis'), at(3)] },
  })
  try {
    sim().remove(1)
    sim().advance(parked)
    const original = masses(sim())
    bench.keepAsStart()
    expect(masses(sim())).toEqual(original)
    expect(await bench.openFile(bench.file())).toBe('')
    expect(masses(sim())).toEqual(original)
    sim().add(at(4))
    sim().advance(parked)
    expect(new Set(masses(sim())).size).toBe(2)
  } finally {
    sim().free()
  }
})

test('Moving an existing loose piece after tick zero preserves its physical specimen after reload', async () => {
  const { bench, sim, move } = controller(single)
  try {
    sim().advance(parked)
    const before = masses(sim())
    move(1)
    sim().advance(parked)
    expect(sim().pieces[0].position[0]).toBeCloseTo(4, 3)
    const moved = masses(sim())
    expect(await bench.openFile(bench.file())).toBe('')
    while (sim().repeat()) {}
    expect(masses(sim())).toEqual(moved)
    expect(moved).toEqual(before)
  } finally {
    sim().free()
  }
})

function past() {
  const c = controller(single)
  c.sim().advance(parked)
  c.sim().remove(1)
  c.sim().add(at(4, 'tennis'))
  c.sim().advance(parked)
  c.bench.seek(1 / rate)
  return c
}

test('Clear while scrubbing applies to the displayed pieces and branches at the selected step', () => {
  const { bench, sim } = past()
  try {
    bench.clearPieces()
    expect(sim().changes).toEqual([{ step: 1, remove: 1 }])
    sim().advance(parked)
    expect(sim().pieces).toHaveLength(0)
  } finally {
    sim().free()
  }
})

test('A piece visible only in the past can be moved while scrubbing', () => {
  const { sim, move } = past()
  try {
    move(1)
    sim().advance(parked)
    expect(sim().step).toBe(2)
    expect(sim().pieces.map((p) => p.kind)).toEqual(['fuel'])
    expect(sim().pieces[0].position[0]).toBeCloseTo(4, 3)
  } finally {
    sim().free()
  }
})

test('A fractional frame has exactly the specimen definitions for the bodies in that frame', () => {
  const sim = new Trial(input(), single.start)
  try {
    sim.remove(1)
    sim.add(at(4, 'tennis'))
    sim.advance(parked)
    for (const step of [0, 0.25, 0.5, 0.75, 1]) {
      const frame = sim.sample(step / rate)
      expect([...frame.specs.keys()]).toEqual(frame.pieces.map((p) => p.id))
      expect(frame.pieces.map((p) => p.id)).toContain(sim.reading(step / rate).piece!)
    }
  } finally {
    sim.free()
  }
})

test('Recording limits cannot silently discard the 201st edit or the 61st starting piece', () => {
  const changes = Array.from({ length: 201 }, (_, i) =>
    i % 2 ? { step: i, remove: Math.floor(i / 2) + 1 } : { step: i, add: at(4) },
  )
  const long = { ...setup, run: { ...setup.run!, changes } }
  const large = {
    ...setup,
    start: { ...setup.start, pieces: Array.from({ length: 61 }, (_, i) => at(i * 0.3)) },
  }
  const lost: string[] = []
  for (const value of [long, large]) {
    const copy = restore(JSON.parse(JSON.stringify(describe(value))))
    if (typeof copy === 'string') continue // Rejecting an unsupported recording also avoids silent data loss.
    if (copy.start.pieces.length !== value.start.pieces.length) lost.push('starting piece')
    if (copy.run?.changes.length !== value.run?.changes.length) lost.push('recorded change')
  }
  expect(lost).toEqual([])
})

test('A paired robot revision keeps each named shaft on its original drift sequence', async () => {
  const remote = { ...spec.rollers[0], id: 'remote', link: 'base', at: [-0.25, 2, 0] as const }
  const revisions = [
    [...spec.rollers, remote],
    [remote, ...spec.rollers],
  ]
  function shoot(sim: Trial) {
    const idx = sim.robot.spec.rollers.findIndex((r) => r.id === 'left')
    sim.repeat()
    const tread = sim.robot.treads[idx]
    while (sim.repeat()) {}
    return { tread, release: sim.events.find((e) => e.type === 'released')!.speed }
  }
  const noDrift = []
  const paired = []
  for (const rollers of revisions) {
    const revision = { ...spec, rollers }
    const ex = experiment('empty', revision, seasonPieces, sample)
    ex.tolerances = { ...ex.tolerances!, motorDrift: 0, gripDrift: 0 }
    const control = new Trial(ex, setup.start, setup.run)
    const { bench, sim } = controller(setup)
    try {
      noDrift.push(shoot(control))
      expect((await bench.load([jsonFile(revision)], true)).problems).toEqual([])
      const measured = shoot(sim())
      paired.push(measured)
      expect(await bench.openFile(bench.file())).toBe('')
      expect(shoot(sim())).toEqual(measured)
      bench.resample(sample.mode, sample.seed)
      expect(shoot(sim())).toEqual(measured)
    } finally {
      control.free()
      sim().free()
    }
  }
  expect(noDrift[1]).toEqual(noDrift[0])
  expect(paired[1]).toEqual(paired[0])
})

test('The complete loose field and more than two hundred edits survive both directions', async () => {
  const pieces = Array.from({ length: 504 }, (_, i) => ({
    ...at((i % 32) * 0.16),
    position: [(i % 32) * 0.16, 0.08, 1 + Math.floor(i / 32) * 0.16] as const,
    specimen: 504 - i,
  }))
  const changes = pieces.map((_, i) => ({ step: i % 7, remove: i + 1 }))
  const data = { ...setup, start: { ...setup.start, pieces }, run: { ...setup.run!, changes } }
  const copy = restore(JSON.parse(JSON.stringify(describe(data))))
  if (typeof copy === 'string') throw new Error(copy)
  expect(copy.start.pieces).toEqual(pieces)
  expect(copy.run?.changes).toEqual(changes)
  expect(() =>
    describe({ ...data, start: { ...data.start, pieces: Array(1025).fill(at(3)) } }),
  ).toThrow(/1024/)
  expect(restore({ ...describe(data), pieces: Array(1025).fill([]) })).toMatch(/1024/)
  expect(restore({ ...describe(data), invented: Array(129).fill([]), pieces: undefined })).toMatch(
    /128/,
  )
  expect(restore({ ...describe(data), run: { changes: Array(4097).fill([]) } })).toMatch(/4096/)
  for (const bad of [null, 0, -1, 2.5, 0x100000000, '3']) {
    const packed = ['fuel', [1, 2, 3], [0, 0, 0, 1], 0, 0, 0, bad]
    expect(restore({ ...describe(single), pieces: [packed] })).toMatch(/specimen/)
    expect(restore({ ...describe(single), run: { changes: [[2, packed]] } })).toMatch(/specimen/)
  }
})

test('A move, pin and switch through nominal keep each sampled identity, including another of the same kind', () => {
  const { bench, sim } = controller({
    ...single,
    start: { ...single.start, pieces: [at(2), at(3)] },
  })
  try {
    const before = masses(sim())
    bench.resample('nominal', 0)
    bench.putInHand()
    expect(sim().pieces).toHaveLength(2)
    sim().remove(1)
    sim().advance(parked)
    bench.keepAsStart()
    bench.resample(sample.mode, sample.seed)
    expect(masses(sim())).toEqual([before[1]])
  } finally {
    sim().free()
  }
})

test('Taking over in a fractional frame keeps the last completed tick and its roster', () => {
  const { bench, sim, move } = past()
  try {
    bench.seek(1.9 / rate)
    move(1)
    sim().advance(parked)
    expect(sim().step).toBe(2)
    expect(sim().pieces.map((p) => p.kind)).toEqual(['fuel'])
    const digest = sim().hash()
    sim().rewind(0)
    while (sim().repeat()) {}
    expect(sim().hash()).toEqual(digest)
  } finally {
    sim().free()
  }
})
