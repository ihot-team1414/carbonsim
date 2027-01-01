import { test, expect } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { makePrototype } from '../shared/robot/prototype'
import { Trial, rate, type Placed } from '../shared/trial'
import { prototypeTrial } from '../shared/trial/prototype'
import { Bench } from '../src/bench/ui/bench'
import { experiment } from '../src/bench/experiment'
import { invent, seasonPieces } from '../src/bench/pieces'
import { describe, restore, type Setup } from '../src/bench/setup'
await loadPhysics()
const spec = makePrototype()
const sample = { mode: 'typical', seed: 37 } as const
const at = (x: number, kind = 'fuel'): Placed => ({
  kind,
  position: [x, 0.5, 2],
  rotation: [0, 0, 0, 1],
})
const setup: Setup = {
  robot: { id: 'local-' + spec.id, spec, from: 'Test', look: 'shapes', loaded: true },
  place: 'empty',
  pose: 'floor',
  piece: 'fuel',
  invented: [],
  sample,
  start: { ...prototypeTrial(spec).start, pieces: [at(2), at(3, 'tennis')] },
}
const begin = (value: Setup) =>
  new Trial(
    experiment(value.place, spec, [...seasonPieces, ...value.invented], sample),
    value.start,
    value.run,
  )
const mass = (sim: Trial, kind: string) =>
  sim.sample(sim.time).specs.get(sim.pieces.find((p) => p.kind === kind)!.id)!.mass
test('Putting the first piece in hand before driving cannot reroll the unrelated second piece', () => {
  const bench: Bench = Reflect.construct(Bench, [setup])
  const internals = bench as unknown as { sim: Trial; rebuild(): void }
  internals.rebuild()
  try {
    const before = mass(internals.sim, 'tennis')
    bench.putInHand()
    expect(mass(internals.sim, 'tennis')).toBe(before)
  } finally {
    internals.sim.free()
  }
})
test('A 13th custom piece in a recording must survive reload or the reader must flag it', () => {
  const invented = Array.from({ length: 13 }, (_, i) =>
    invent('mine-' + i, {
      ...seasonPieces.find((p) => p.id === 'fuel')!.draft,
      name: 'custom ' + i,
    }),
  )
  const start = { ...setup.start, pieces: invented.map((p, i) => at(i, p.id)) }
  const loaded = restore(JSON.parse(JSON.stringify(describe({ ...setup, invented, start }))))
  if (typeof loaded !== 'string') expect(loaded.start.pieces.length).toBe(13)
})
test('A pinned flexible Note preserves its physical specimen through checkpoint restore', () => {
  const original = { ...setup, start: { ...setup.start, pieces: [at(2), at(3, 'note')] } }
  const a = begin(original)
  const park = { ...prototypeTrial(spec).run.log[0].command, vx: 0, wheels: 'stop' as const }
  try {
    a.remove(1)
    a.advance(park)
    const first = mass(a, 'note')
    const loaded = restore(JSON.parse(JSON.stringify(describe({ ...original, start: a.now() }))))
    if (typeof loaded === 'string') throw new Error(loaded)
    const b = begin(loaded)
    try {
      for (let i = 0; i < 365; i++) b.advance(park)
      const hash = b.hash()
      b.rewind(360 / rate)
      while (b.repeat()) {}
      expect(b.hash()).toBe(hash)
      expect(mass(b, 'note')).toBe(first)
    } finally {
      b.free()
    }
  } finally {
    a.free()
  }
})
