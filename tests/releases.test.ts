// Letting go at the grid. The wheels push, and after that only gravity and what
// the piece touches decide where it ends up.
import { expect, test } from 'bun:test'
import { Match, idOf } from '../src/2023/match'
import {
  BUMPER,
  defaults,
  fk,
  GRID,
  grip,
  laneZ,
  plan,
  RAD,
  type Piece,
  type Pose,
} from '../src/2023/motion'
import { PieceField, type Wheels } from '../src/2023/pieceField'
import { startOf } from '../src/2023/practice'
import { exitOf, nominalExit, releaseHold } from '../src/2023/rollouts'
import { regions } from '../src/2023/pieces/field'
import { nodeRegion } from '../src/2023/pieces'
import { keeper } from './soloDrive'

const pieces = ['cone', 'cube'] as const
const column = (piece: Piece) => (piece === 'cube' ? 1 : 2)
function placement(piece: Piece, row: number, gap = 0, exitSpeed?: number) {
  const col = column(piece)
  const base = { x: GRID - BUMPER - gap, z: laneZ(0, col), yaw: 0 }
  return plan({ ...defaults, seed: 0, piece, row, col, gap }, { mode: 'score', exitSpeed, ...base })
}
function inNode(id: number, [x, y, z]: readonly number[], margin = 0) {
  const { volume } = regions.find((r) => r.id === nodeRegion('blue', id))!
  if (volume.shape.type !== 'box') throw Error('Nodes are boxes')
  const { half } = volume.shape
  return [x, y, z].every((v, i) => Math.abs(v - volume.at![i]) < half[i] + margin)
}

test('both pieces score on every row across the bumper gap range', () => {
  for (const piece of pieces)
    for (const row of [0, 1, 2])
      for (const gap of [0, 0.0508, 0.1016, 0.1524]) {
        const p = placement(piece, row, gap)
        expect(p.flight.scored).toBeTrue()
        expect(p.flight.impacts).toBeGreaterThan(0)
        expect(p.flight.duration).toBeLessThan(3.5)
        // The robot and multiplayer let go at the same speed.
        expect(p.flight.exitSpeed).toBeCloseTo(exitOf(p.c) ?? nominalExit(piece, row), 8)
        // And the practice run of the whole command agrees with the prediction.
        const end = p.sample(p.total)
        const height = piece === 'cube' ? grip('cube') : 0.1034
        expect(inNode(idOf(p.c), [end.cargo[0], end.cargo[1] + height, end.cargo[2]], 0.06)).toBe(
          true,
        )
      }
})

test('a release that is too slow misses, and never earns points', () => {
  for (const [piece, row, speed] of [
    ['cone', 0, 0.3],
    ['cone', 1, 0.3],
    ['cube', 0, 0.3],
  ] as const) {
    const miss = placement(piece, row, 0, speed)
    expect(miss.flight.exitSpeed).toBe(speed)
    expect(miss.flight.scored).toBeFalse()
    const board = new Match()
    board.record(miss)
    expect(board.points).toBe(0)
    expect(board.scores.size).toBe(0)
  }
  // A long gap is no excuse. The planner finds another angle over the same spot.
  expect(plan({ ...defaults, gap: 0.1524 }).flight.scored).toBeTrue()
})

/** Let go of a piece with the robot at rest, `off` to the side and `back`. */
function letGo(piece: Piece, row: number, { off = 0, back = 0, speed = 1.47 } = {}) {
  const p = placement(piece, row)
  const x = p.place[3] - back,
    z = p.place[4] + off
  const q = [...p.place.slice(0, 3), x, z] as Pose
  const own = { x, z, yaw: 0 }
  const field = new PieceField({ staged: false, own: { at: own, arm: q, load: { kind: piece } } })
  const keep = keeper(field)
  const step = (wheels: Wheels, arm = q) => keep(own, { q: arm, wheels })
  for (let i = 0; i < 10; i++) step(piece)
  const id = field.held!.id
  const from = field.time
  const path: number[][] = []
  for (let i = 0; i < 240; i++) {
    const t = field.time - from
    const away = Math.min(1, Math.max(0, t - releaseHold[piece] - 0.1) * 2)
    const arm = [...q] as Pose
    arm[0] += 12 * away
    step(t < 0.5 ? { eject: 'high', kind: piece, speed } : 'stop', arm)
    path.push([...field.world.get(id)!.position])
  }
  const nodes = field.board.nodes.flatMap((n) => (n ? [n.node] : []))
  const { position, velocity } = field.world.get(id)!
  field.free()
  return { p, path, nodes, position, velocity }
}

test('a wide release falls beside the post without being pulled to it', () => {
  const good = letGo('cone', 0)
  expect(good.nodes).toEqual([idOf(good.p.c)])
  for (const off of [-0.14, 0.14]) {
    const { path, nodes, p } = letGo('cone', 0, { off })
    // It may well end up on the low row below. That is where it fell.
    expect(nodes).not.toContain(idOf(p.c))
    const lane = p.goal.z
    // It leaves in line with the hand. Nothing steers it towards the lane before
    // it has hit something.
    for (const [, , z] of path.slice(0, 14)) expect(z - lane).toBeCloseTo(off, 2)
  }
})

test('a cube let go short of the high shelf falls to the middle one or the floor', () => {
  const { nodes, position, p } = letGo('cube', 0, { back: 0.34 })
  expect(nodes).not.toContain(idOf(p.c))
  expect(position[1]).toBeLessThan(0.75)
})

test('a released piece moves without jumps, bounces, and comes to rest', () => {
  for (const piece of pieces)
    for (const row of [0, 1, 2]) {
      const { path, velocity } = letGo(piece, row)
      let fastest = 0,
        rise = 0
      for (let i = 1; i < path.length; i++) {
        const [dx, dy, dz] = path[i].map((v, k) => v - path[i - 1][k])
        fastest = Math.max(fastest, Math.hypot(dx, dy, dz) * 60)
        rise = Math.max(rise, dy * 60)
      }
      expect(fastest).toBeLessThan(5)
      // A cone sits down on its post. A cube bounces.
      if (piece === 'cube') expect(rise).toBeGreaterThan(0.02)
      expect(Math.hypot(...velocity)).toBeLessThan(0.05)
    }
})

test('the wheels take the cube, not the arm: turned the other way they leave it', () => {
  const p = plan(
    { ...defaults, seed: 0, piece: 'cube', col: 1, source: 'floor' },
    { mode: 'pickup' },
  )
  const caught = (wheels: Wheels) => {
    const from = p.reachStart - 0.2
    const field = new PieceField({ staged: false, own: startOf(p, Math.max(0, from)) })
    const keep = keeper(field)
    const { cargo, rotation } = p.expected(0)
    const id = field.world.add('cube', {
      position: [cargo[0], cargo[1] + grip('cube'), cargo[2]],
      rotation,
    })
    // Come down as planned, then keep the hand where it is.
    for (let t = Math.max(0, from); t < p.bottom + 0.6; t += 1 / 60) {
      const { q, yaw } = p.robot(Math.min(t, p.bottom))
      keep({ x: q[3], z: q[4], yaw }, { q, wheels: t < p.reachStart ? 'stop' : wheels })
    }
    const held = field.held?.id === id
    field.free()
    return held
  }
  expect(caught('cube')).toBe(true)
  expect(caught({ eject: 'hybrid', kind: 'cube' })).toBe(false)
})

test('the command samples the same piece in any order, and nobody can edit it', () => {
  const p = plan({ ...defaults, seed: 0 })
  const times = [p.drop - 0.2, p.drop + 0.05, p.free, p.free + 0.2, p.total]
  const first = times.map((t) => p.sample(t))
  p.sample(p.free).cargo[1] = 9
  p.sample(p.total).q[0] = 9
  for (const i of [3, 0, 4, 1, 2]) expect(p.sample(times[i])).toEqual(first[i])
  // The hand has it up to the release, and the wheels turn the other way after.
  expect(first[0].held).toBe(true)
  expect(first[2].held).toBe(false)
  expect(first[2].rollerAngle).toBeLessThan(first[0].rollerAngle)
  expect(first[0].insertion).toBeGreaterThan(0.95)
  const tip = fk(p.place, 'cone')
  expect(Math.abs(tip.pitch * RAD)).toBeLessThan(1.6)
})
