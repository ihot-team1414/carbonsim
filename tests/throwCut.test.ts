import { expect, test } from 'bun:test'
import { clearance } from '../src/2023/avoidance'
import { defaults, plan } from '../src/2023/motion'
import { framePeriod, latency, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { draw } from '../src/2023/variation'

test('a throw reaction preserves the measured contact between ticks and the delayed camera clock', () => {
  const raw = plan(
    { ...defaults, piece: 'cube', col: 1, toss: true, seed: 4, pickupVariant: 'railPass' },
    { mode: 'pickup', x: -7, z: 2.1, yaw: 0 },
  )
  // One robot deflects the cube. A second is pushing us as the image
  // arrives between two physics ticks. Keep this independent of steering.
  const parked = { ...raw.incoming!.landing, yaw: 0, vx: 0, vz: 0 }
  function world(t: number) {
    const u = Math.max(0, Math.min(1, t - 1.1))
    const x = -4 - 3 * (Math.min(t, 1.1) + u - u ** 2 / 2)
    return [parked, { x, z: 3.1, yaw: 0, vx: -3 * (1 - u), vz: 0 }]
  }
  let records!: Recording[]
  const live = checkRoute(raw, world, 0, false, (r) => (records = r))
  const { seen, time } = records[0].reaction!
  const first = live.stages[0]
  const hit = first.plan.req.deflection!.hits[0]
  expect(hit.index).toBe(0)
  expect(seen).toBe(Math.ceil((hit.time + 0.02) / framePeriod) * framePeriod)
  expect(time).toBe(seen + latency)
  const view = first.response!.sample(seen)!
  const [x, , z] = first.plan.sample(seen).cargo
  expect(visible(view, { x, z }, Math.hypot(x - view.own.x, z - view.own.z))).toBeTrue()
  const measured = first.response!.sample(time)!
  // Interpolated cloth has a few micrometres of overlap. A second solve
  // at zero elapsed time would change both robots' positions and twist.
  expect(clearance(measured.own, measured.peers[1])).toBeLessThan(-1e-7)
  expect(Math.abs(measured.own.omega)).toBeGreaterThan(0.5)
  const memory = first.plan.historyAt!(time)!
  expect(memory.camera.elapsed).toBeCloseTo(time, 12)
  expect(memory.camera.frames.at(-1)![0] * framePeriod).toBeGreaterThan(seen)

  const packed = records.map(({ contact, ...r }) => ({ ...r, contact: packContact(contact!) }))
  const copy = structuredClone(packed, { transfer: packed.map((r) => r.contact.samples.buffer) })
  const replay = restoreRun(raw, copy.map((r) => ({ ...r, contact: unpackContact(r.contact) })))
  for (const run of [live, restoreRun(raw, structuredClone(records)), replay]) {
    const { plan: p, stages, impacts } = run
    const next = stages[1]
    expect(next.start).toBe(time)
    expect(next.command.sample(0).q).toEqual(first.plan.sample(time).q)
    expect(next.response!.sample(0)!.own).toEqual(measured.own)
    expect(next.response!.sample(0)!.peers).toEqual(measured.peers)
    expect(impacts!.sample(time)).toEqual(measured)
    expect(impacts!.clock(time)).toBeCloseTo(time, 12)
    // The physical tape also carries the reload time. Neither the
    // command nor the camera may use it to anticipate the next throw.
    const { cube, ...measuredHistory } = p.historyAt!(time)!
    expect(measuredHistory).toEqual(memory)
    const ready = raw.feedStart + (1.35 + 0.3 * draw(raw.c.seed!, 89)) - time
    expect(cube).toEqual({ knownHits: 0, pending: false, ready })
    expect(next.command.historyAt?.(0)?.cube).toBeUndefined()
    expect(p.observedAt!(time).plan.historyAt?.(0)?.cube).toBeUndefined()
    expect(p.estimateAt!(time)).not.toHaveProperty('ready')
    // The latest exposure is buffered but has not yet reached the driver.
    const tracks = next.plan.estimateAt!(0)!.tracks
    expect(tracks).toHaveLength(2)
    for (const target of tracks) expect(target.seen).toBeCloseTo(-latency, 12)
    expect(p.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
    const command = p.observedAt!(time, true)
    expect(command.elapsed).toBe(0)
    expect(command.twist).toEqual(measured.own)
    expect(command.plan.req.deflection!.data).toEqual(records[0].reaction!.observed)
    expect(p.sample(time).q).toEqual(first.plan.sample(time).q)
    expect(impacts!.sample(time + 1 / 180)).toEqual(live.impacts!.sample(time + 1 / 180))
  }
}, 15000)
