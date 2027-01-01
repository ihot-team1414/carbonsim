import { beforeAll, expect, test } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { rate, scoresAt, Trial } from '../shared/trial'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { trialSetup } from '../src/bench/trials'

beforeAll(loadPhysics)

function launch(target: 'net' | 'processor', seed = 37, x = 0) {
  const { place, robot, start, run } = trialSetup('atoll-' + target + '-target')!
  start.robot.x += x
  for (const piece of start.pieces) {
    const [a, b, c] = piece.position
    piece.position = [a + x, b, c]
  }
  return new Trial(
    experiment(place, robot.spec, seasonPieces, { mode: 'typical', seed }),
    start,
    run,
  )
}

test('only the loaded span sags, and the Net score follows support through replay and removal', () => {
  const trial = launch('net')
  try {
    const at = (id: string) => trial.sample(trial.time).fixtures![id].position[1]
    const home = at('Net 2')
    let lowest = home,
      tick = 0
    while (trial.repeat()) {
      const y = at('Net 2')
      if (y < lowest) {
        lowest = y
        tick = trial.step
      }
      expect(at('Net 3')).toBeCloseTo(home, 6)
    }
    expect(home - lowest).toBeGreaterThan(0.01)
    expect(lowest).toBeGreaterThanOrEqual(74.18 * 0.0254)
    const frame = trial.sample(tick / rate).fixtures!
    expect(frame['Net 2'].position[1]).toBeCloseTo(lowest, 6)
    expect(frame['Net 3'].position[1]).toBeCloseTo(home, 6)
    const end = () => ({ hash: trial.hash(), events: structuredClone(trial.events) })
    const snapshot = end()
    const result = scoresAt(trial.events)
    expect(result).toMatchObject([{ region: 'Net', piece: 1 }])
    expect(scoresAt(trial.events, tick)).toEqual([])
    expect(
      trial.reading(trial.time).contacts.some((c) => c.other.id === 'Net 2' && c.force > 0),
    ).toBe(true)
    for (const from of [tick - 1, tick + 2, result[0].step + 3, 1100]) {
      trial.rewind(from / rate)
      while (trial.repeat()) {}
      expect(end()).toEqual(snapshot)
    }
    trial.remove(1)
    trial.advance(trial.log.at(-1)!.command)
    expect(scoresAt(trial.events)).toEqual([])
    expect(scoresAt(trial.events, trial.step - 1)).toEqual(result)
  } finally {
    trial.free()
  }
}, 120000)

test('a shot across a Net end plate earns no capture on the field beyond', () => {
  const trial = launch('net', 37, -1.8)
  try {
    while (trial.repeat()) {}
    expect(trial.events.some((e) => e.type === 'released')).toBe(true)
    expect(trial.pieces[0].position[1]).toBeLessThan(0.3)
    expect(scoresAt(trial.events)).toEqual([])
  } finally {
    trial.free()
  }
})

test('a free ball must roll down the Processor ramp to the array before scoring', () => {
  const trial = launch('processor')
  try {
    let entry = 0
    while (trial.repeat()) {
      const p = trial.pieces[0]
      if (!entry && p.holder === undefined && p.position[2] < -0.1) entry = trial.step
      if (p.position[0] > -0.58) expect(scoresAt(trial.events)).toHaveLength(0)
    }
    expect(entry).toBeGreaterThan(5 * rate)
    const scores = scoresAt(trial.events)
    expect(scores).toMatchObject([{ region: 'Processor', piece: 1 }])
    expect(scores[0].step - entry).toBeGreaterThan(rate)
    const hash = trial.hash()
    trial.rewind((entry + rate) / rate)
    expect(scoresAt(trial.events)).toEqual([])
    while (trial.repeat()) {}
    expect(scoresAt(trial.events)).toEqual(scores)
    expect(trial.hash()).toBe(hash)
  } finally {
    trial.free()
  }
})

test('a misaligned ball can hit the Processor wall without triggering its array', () => {
  const trial = launch('processor', 37, 0.47)
  try {
    let struck = false
    while (trial.repeat()) {
      struck ||= trial
        .reading(trial.time)
        .contacts.some((c) => c.other.id === 'Mouth' && c.force > 0)
    }
    expect(struck).toBe(true)
    expect(scoresAt(trial.events)).toHaveLength(0)
  } finally {
    trial.free()
  }
})
