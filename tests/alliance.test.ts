import { expect, test } from 'bun:test'
import { Alliance, type AllyPickup, type Roster } from '../src/2023/alliance'
import { Match, idOf, nodeInfo, type Placement } from '../src/2023/match'
import { Pieces } from '../src/2023/handling'
import { slice } from '../src/2023/pieceField'
import { defaults, laneZ, matches, plan, startingBase } from '../src/2023/motion'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'
import { allianceTotals, gameOptions } from '../tools/game'

const shelf: AllyPickup = { team: 973, source: 'shelf-left', x: -12.4, z: 3.3 }
const roster: Roster = { key: 'test', mirror: false, partners: [{ team: 973, index: 0 }] }
function node(id: number): Placement {
  return { ...defaults, ...nodeInfo(id), piece: id % 3 === 1 ? 'cube' : 'cone' }
}

test('the observed column stays fixed while link value, occupied rows and the active goal change', () => {
  const board = new Match()
  const view = board.scoreboard()
  expect(Object.keys(view).sort()).toEqual(['canScore', 'gain', 'scores'])
  expect(Object.keys(view.scores)).toEqual(['has'])
  board.scores.set(9, node(9)).set(10, node(10))
  const lane = laneZ(-1, 2) + 0.12
  expect(view.scores.has(11)).toBeFalse()
  expect(view.gain(node(11)).total).toBe(8)
  const scored = board.recordDelivery(shelf, lane)!
  expect(idOf(scored)).toBe(11)
  expect(view.scores.has(11)).toBeTrue()
  expect(view.gain(node(11)).total).toBe(0)
  expect(scored.teammate).toEqual(shelf)
  expect(board.links).toBe(1)
  expect(board.points).toBe(14)
  expect(idOf(board.recordDelivery(shelf, lane, 2)!)).toBe(20)
  expect(board.recordDelivery(shelf, lane, 2)).toBeUndefined()
  expect(idOf(board.recordDelivery(shelf, lane)!)).toBe(2)
  expect(board.recordDelivery(shelf, lane)).toBeUndefined()
  for (const c of board.choices(defaults, startingBase(defaults)))
    expect(board.scores.has(idOf(c.config))).toBeFalse()
})

test('a partner’s delivery puts a real piece in the node, where it counts and stays', () => {
  const pieces = new Pieces(undefined, undefined, 0)
  const own = { x: -4, z: 0, yaw: 0 }
  for (let id = 0; id < 27; id++) pieces.deliver(id, id % 3 === 1 ? 'cube' : 'cone')
  for (let t = 0; t < 4; t += slice) pieces.field.step({ own, peers: [], ...pieces.changes() })
  const { events } = pieces.field.tape
  const counted = events.filter((e) => e.type === 'scored').map((e) => e.node!)
  expect(counted.sort((a, b) => a - b)).toEqual(Array.from({ length: 27 }, (_, id) => id))
  expect(events.some((e) => e.type === 'lost')).toBeFalse()
  pieces.field.free()
})

test('both shelves can supply either type, a low cone or a field cube can only use compatible rows', () => {
  for (const source of ['shelf-left', 'shelf-right'] as const) {
    const b = new Match()
    expect(b.recordDelivery({ ...shelf, source }, 0)).toMatchObject({ piece: 'cube', row: 0 })
    expect(b.recordDelivery({ ...shelf, source }, laneZ(0, 0))).toMatchObject({
      piece: 'cone',
      row: 0,
    })
  }
  const b = new Match()
  expect(b.recordDelivery({ ...shelf, source: 'chute' }, 0)).toMatchObject({
    piece: 'cone',
    row: 2,
  })
  expect(b.recordDelivery({ ...shelf, source: 'field' }, laneZ(0, 2))).toMatchObject({
    piece: 'cube',
    row: 2,
  })
  expect(b.recordDelivery({ ...shelf, source: 'field' }, laneZ(0, 2))).toBeUndefined()
})

test('the pre-match agreement is exclusive across all rows, projection and replenishment', () => {
  const columns = [1414, 973, 4607, 973, 1414, 973, 4607, 4607, 1414]
  const board = new Match(columns)
  columns[0] = 973
  expect(Object.isFrozen(board.agreement)).toBeTrue()
  expect(board.remaining).toBe(9)
  const own = [0, 4, 8, 9, 13, 17, 18, 22, 26]
  const view = board.scoreboard()
  for (let id = 0; id < 27; id++) {
    expect(board.canScore(id)).toBe(own.includes(id))
    expect(view.canScore(id, 973)).toBe([1, 3, 5].includes(id % 9))
  }
  expect(board.recordDelivery(shelf, 0)).toBeUndefined()
  expect(board.recordDelivery(shelf, laneZ(1, 1))).toBeUndefined()
  expect(idOf(board.recordDelivery(shelf, laneZ(-1, 1))!)).toBe(1)
  const wrong = plan(node(5), { mode: 'cycle', ...startingBase(defaults) })
  board.record(wrong)
  expect(board.scores.has(5)).toBeFalse()
  const legal = board.next(node(5))!
  expect(board.canScore(idOf(legal))).toBeTrue()
  expect(board.nearestOpen('cube', 0, -1.8)).toEqual(nodeInfo(4))
  const base = startingBase(defaults)
  for (const { config } of board.choices(defaults, base)) expect(own).toContain(idOf(config))
  const first = board.auto(defaults, base)!
  const projection = board.projected(first)
  expect(projection.agreement).toBe(board.agreement)
  expect(projection.remaining).toBe(8)
  expect(board.remaining).toBe(9)
  for (const id of own) if (id !== 0) board.scores.set(id, node(id))
  expect(board.next(node(4))).toBeNull() // A held cube cannot be traded for a cone.
  expect(board.remaining).toBe(1)
  expect(idOf(board.auto(defaults, base)!.c)).toBe(0)
  board.scores.set(0, node(0))
  expect(board.full).toBeTrue()
  expect(board.canScore(0)).toBeTrue()
  expect(board.auto(defaults, base)).toBeNull()
  board.reset()
  expect(board.remaining).toBe(9)
  expect(board.agreement).toEqual(projection.agreement)
})

// Piecewise positions only, without a velocity, yaw or a future sample.
type Key = [time: number, x: number, z: number]
function trace(path: Key[]) {
  const tracker = new Alliance(roster)
  const board = new Match()
  const events: Placement[] = []
  for (let i = 0; i <= path.at(-1)![0] * 20; i++) {
    const t = i / 20
    const [a, x, z] = path.findLast((k) => k[0] <= t)!
    const [b, x2, z2] = path.find((k) => k[0] > t) ?? [t + 1, x, z]
    const u = (t - a) / (b - a)
    const point = { x: x + u * (x2 - x), z: z + u * (z2 - z) }
    events.push(...(tracker.observe(t, [point], board) ?? []))
  }
  return { tracker, board, events }
}

test('a parked robot, a passing stop, a position jump and a fast grid traverse do not earn a piece', () => {
  expect(
    trace([
      [0, 1, 0],
      [12, 1, 0],
    ]).events,
  ).toBeEmpty()
  expect(
    trace([
      [0, -11.2, 4.5],
      [0.1, -11.2, 4.5],
      [4, 1, 0],
      [6, 1, 0],
    ]).events,
  ).toBeEmpty()
  expect(
    trace([
      [0, -12.4, 3.3],
      [1, -12.4, 3.3],
      [1.05, 1, 0],
      [5, 1, 0],
    ]).events,
  ).toBeEmpty()
  expect(
    trace([
      [0, -12.4, 3.3],
      [1, -12.4, 3.3],
      [5, 1, 2],
      [6, 1, -2],
    ]).events,
  ).toBeEmpty()
  // A pause along the rail en route to the station isn't a field pass.
  const through = trace([
    [0, -4, 4],
    [1, -6, 4],
    [1.7, -6, 4],
    [3, -10, 4],
  ])
  expect(through.tracker.memory(3).robots[0].pickup).toBeUndefined()
})

test('one pickup allows one delivery through a long stay, a strafe and a grid reset', () => {
  const { tracker, board, events } = trace([
    [0, -11.2, 4.6],
    [1, -11.2, 4.6],
    [5, 1, 1.1],
    [8, 1, 1.1],
    [9, 1, -1.1],
    [11, 1, -1.1],
  ])
  expect(events).toHaveLength(1)
  expect(events[0].teammate).toMatchObject({ team: 973, source: 'chute' })
  board.reset()
  for (let i = 221; i < 300; i++) tracker.observe(i / 20, [{ x: 1, z: -1.1 }], board)
  expect(board.scores.size).toBe(0)
})

test('all 48 substitutions preserve the tape and constrain estimates to the partners’ assigned columns', () => {
  const sources = new Set<string>()
  let blue = 0,
    mirrored = 0
  for (const recording of zebraMatches) {
    for (const slot of recording.teams) {
      const traffic = new Traffic(true, recording, slot.team, true)
      const solo = new Traffic(true, recording, slot.team)
      const board = new Match(traffic.agreement)
      const world = traffic.world(board)
      expect(new Traffic(false, recording, slot.team, true).world(board).alliance).toBeUndefined()
      expect(solo.world(board).alliance).toBeUndefined()
      expect(world(0)).toEqual(solo.world()(0))
      expect(world(13.4)).toEqual(solo.world()(13.4))
      const roster = world.alliance!.roster
      const tracker = new Alliance(roster)
      const partners = recording.teams
        .filter((p) => p.alliance === slot.alliance && p.team !== slot.team)
        .map((p) => p.team)
      expect(roster.partners.map((p) => p.team)).toEqual(partners)
      for (let i = 0; i < recording.period * 20; i++) {
        const t = i / 20
        tracker.observe(t, world(t), board)
      }
      if (traffic.replay.mirror) mirrored += board.scores.size
      else blue += board.scores.size
      for (const [id, p] of board.scores) {
        expect(idOf(p)).toBe(id)
        expect(partners).toContain(p.teammate!.team)
        expect(board.agreement![id % 9]).toBe(p.teammate!.team)
        expect(matches(p.piece, p.row, p.col)).toBeTrue()
        sources.add(p.teammate!.source)
      }
    }
  }
  expect(blue).toBeGreaterThan(0)
  expect(mirrored).toBeGreaterThan(0)
  expect([...sources].sort()).toEqual(['chute', 'field', 'shelf-left', 'shelf-right'])
})

test('SF12 team 973 has three field passes, only assigned stops count in a coordinated match', () => {
  const match = zebraMatches.find((m) => m.match.endsWith('sf12m1'))!
  const t = new Traffic(true, match, 2075, true)
  const tracker = new Alliance(t.roster!)
  const board = new Match()
  const coordinated = new Match(t.agreement)
  const playing = new Alliance(t.roster!)
  for (let i = 0; i <= 41 * 20; i++) {
    const peers = t.replay.at(i / 20)
    tracker.observe(i / 20, peers, board)
    playing.observe(i / 20, peers, coordinated)
  }
  const scores = [...board.scores.values()].filter((p) => p.teammate!.team === 973)
  expect(scores.map(idOf)).toEqual([4, 13, 1])
  const legal = [...coordinated.scores.values()].filter((p) => p.teammate!.team === 973)
  expect(legal.map(idOf)).toEqual(scores.map(idOf).filter((id) => coordinated.canScore(id, 973)))
  scores.forEach((p, i) => {
    expect(p.piece).toBe('cube')
    expect(p.teammate!.source).toBe('field')
    expect(p.teammate!.x).toBeCloseTo([-5, -6, -8][i], 0)
    expect(p.teammate!.z).toBeCloseTo(4, 0)
  })
})

test('game results credit links in settlement order, across grid resets and only up to the horn', () => {
  expect(gameOptions([]).teammateScoring).toBeTrue()
  expect(gameOptions(['--pickup=shelf', '--allies=0', '37:0:2']).teammateScoring).toBeFalse()
  expect(() => gameOptions(['--allies=maybe'])).toThrow('--allies')
  const deliveries = Array.from({ length: 27 }, (_, id) => ({
    grid: 1,
    time: id + 1,
    placement: node(id),
  }))
  deliveries[2].placement.teammate = shelf
  deliveries.push(
    { grid: 2, time: 135.01, placement: node(1) },
    { grid: 2, time: 135, placement: node(0) },
  )
  const totals = allianceTotals(deliveries.reverse(), undefined, [0, 28])
  expect(totals).toMatchObject({
    ownPoints: 130,
    teammatePoints: 10,
    alliancePoints: 140,
    teammatePieces: 1,
    alliancePieces: 28,
    links: 9,
    fullGrids: 1,
  })
  expect(totals.teammateTurns[0]).toMatchObject({ team: 973, node: 2, points: 10 })
})

test('a change of owner cannot take a reserved node or inherit its score', () => {
  const board = new Match([4607, 4607, 4607, 973, 973, 973, 1414, 1414, 1414])
  const released = node(15)
  board.scores.set(15, released)
  board.agreement = [4607, 4607, 4607, 1414, 1414, 1414, 2075, 2075, 2075]
  const next = { ...shelf, team: 2075 }
  const z = laneZ(1, 0)
  expect(idOf(board.recordDelivery(next, z, 6, 15)!)).toBe(24)
  expect(board.recordDelivery(next, z, 6)).toBeUndefined()
  expect(board.scores.get(15)).toBe(released)
  expect(board.scores.get(15)?.teammate).toBeUndefined()
  expect(board.scores.get(24)?.teammate?.team).toBe(2075)
})

test('a cross-team link belongs to the later landing, with no carryover at a reset or the horn', () => {
  const agreement = [4607, 4607, 4607, 973, 973, 973, 1414, 1414, 1414]
  const first = [6, 7, 8, 16, 17, 24, 25, 26].map((id, i) => ({
    grid: 1,
    time: i + 1,
    placement: node(id),
  }))
  const partners = [14, 13].map((id, i) => ({
    grid: 1,
    time: i + 9,
    placement: { ...node(id), teammate: shelf },
  }))
  const last = { grid: 1, time: 135, placement: node(15) }
  const at = allianceTotals([last, ...first, ...partners], agreement)
  expect(at.ownTurns.at(-1)).toMatchObject({ node: 15, points: 8 })
  expect(at).toMatchObject({ ownPoints: 45, teammatePoints: 6, links: 3, fullGrids: 1 })
  const after = allianceTotals([...first, ...partners, { ...last, time: 135.001 }], agreement)
  expect(after).toMatchObject({ ownPoints: 37, teammatePoints: 6, links: 2, fullGrids: 0 })
  const reset = allianceTotals(
    [...first, ...partners, { ...last, time: 11 }, { ...last, grid: 2 }],
    agreement,
    [0, 12],
  )
  expect(reset.ownTurns.at(-1)).toMatchObject({ grid: 2, node: 15, points: 3 })
  expect(reset.grids.map((g) => [g.points, g.links])).toEqual([
    [51, 3],
    [3, 0],
  ])
})

test('filling the last assigned node at the horn completes a grid without a second reset', () => {
  const ownership = [1414, 1414, 1414, 973, 973, 973, 4607, 4607, 4607]
  const ids = [0, 1, 2, 9, 10, 11, 18, 19, 20]
  const first = ids.map((id, i) => ({ grid: 1, time: 5 + i * 7, placement: node(id) }))
  const second = ids.map((id, i) => ({ grid: 2, time: 71 + i * 8, placement: node(id) }))
  const full = allianceTotals([...first, ...second], ownership, [0, 62])
  expect(full).toMatchObject({ fullGrids: 2, gridResets: 1, links: 6, ownPoints: 90 })
  expect(full.grids.map((g) => g.fullAt)).toEqual([61, 135])
  second.at(-1)!.time += 1e-6
  const late = allianceTotals([...first, ...second], ownership, [0, 62])
  expect(late).toMatchObject({ fullGrids: 1, gridResets: 1, links: 5, ownPoints: 83 })
  expect(late.grids[1].fullAt).toBeUndefined()
  expect(() => allianceTotals([...first, first[0]], ownership)).toThrow('Duplicate')
  expect(() => allianceTotals([{ time: 1, placement: node(3) }], ownership)).toThrow('assigned')
})
