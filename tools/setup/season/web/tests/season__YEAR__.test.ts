import { expect, test } from 'bun:test'
import { robot } from '../src/__YEAR__/drivetrain'
import { extent, field, isInside, nearest, sides, solids, type Field } from '../src/__YEAR__/field'
import { Game__YEAR__, type GameOptions } from '../src/__YEAR__/game'
import { relative } from '../src/__YEAR__/pieces'

const slack = 0.005 // m of overlap that the contact solver may leave for a moment
function play(options: GameOptions = {}) {
  const game = new Game__YEAR__(options)
  const { length, width } = game.field
  const problems = new Set<string>()
  while (game.phase !== 'done') {
    game.step(1 / 30)
    for (const { name, body } of game.robots) {
      const r = extent(body.half, body.yaw) - slack
      if (!isInside([r, length - r, r, width - r], body)) problems.add(name + ' left the field')
      for (const { name: solid, box } of solids(game.field)) {
        const { ahead, side } = relative(body, nearest(box, body))
        if (Math.max(Math.abs(ahead), Math.abs(side)) < body.half - slack)
          problems.add(`${name} drove into ${solid}`)
      }
    }
    for (const p of game.pieces.list)
      if (!isInside([0, length, 0, width], p)) problems.add(p.kind.name + ' left the field')
  }
  return { game, problems: [...problems] }
}
const useful = (f: Field) =>
  f.pieces.filter((p) => p.starts.length && f.goals.some((g) => p.name in g.points))

test('field.json describes a field that can be played', () => {
  const carpet = (r: number) => [r, field.length - r, r, field.width - r] as const
  for (const side of sides) {
    expect(field.starts[side].length, side + ' starts').toBeGreaterThan(0)
    for (const [x, z, yaw] of field.starts[side]) {
      const r = extent(robot.half, yaw)
      const label = `${side} start ${x}, ${z}`
      expect(isInside([...carpet(r)], { x, z }), label + ' is on the carpet').toBeTrue()
      for (const { name, box } of solids(field))
        expect(isInside(box, { x, z }, r), `${label} touches ${name}`).toBeFalse()
    }
  }
  for (const { name, starts } of field.pieces)
    for (const [x, z] of starts)
      expect(isInside([...carpet(0)], { x, z }), `${name} at ${x}, ${z}`).toBeTrue()
  const names = field.pieces.map((p) => p.name)
  for (const g of field.goals)
    for (const name of Object.keys(g.points)) expect(names, g.name + ' points').toContain(name)
})

test('a full match scores, and every robot stays on open carpet', () => {
  const { game, problems } = play({ seed: 1 })
  expect(problems).toEqual([])
  expect(game.time).toBeCloseTo(field.match.auto + field.match.teleop, 6)
  expect(game.robots).toHaveLength(field.starts.blue.length + field.starts.red.length)
  if (useful(field).length) expect(game.scores.length).toBeGreaterThan(0)
}, 60000)

test('the same seed repeats a match, and another seed changes it', () => {
  const result = (seed: number) => {
    const { game } = play({ seed })
    return JSON.stringify([game.scores, game.robots.map((r) => r.body)])
  }
  const first = result(7)
  expect(result(7)).toBe(first)
  expect(result(8)).not.toBe(first)
}, 60000)

test('an empty field still runs', () => {
  const empty = { ...field, obstacles: [], pieces: [], goals: [] }
  const { game, problems } = play({ field: empty })
  expect(problems).toEqual([])
  expect(game.scores).toEqual([])
}, 60000)

test('a driver alone on the field takes a piece and scores it', () => {
  const { length, width } = field
  const drill: Field = {
    ...field,
    obstacles: [],
    pieces: [{ name: 'ball', shape: 'sphere', diameter: 0.2, mass: 1, starts: [[3, width / 2]] }],
    goals: [
      {
        name: 'goal',
        side: 'blue',
        box: [length - 1, length, 0, width],
        height: 1,
        points: { ball: 4 },
      },
    ],
    starts: { blue: [[1, width / 2, 0]], red: [] },
  }
  const game = new Game__YEAR__({ field: drill, mode: 'manual', traffic: false })
  const [me] = game.robots
  while (game.time < 12 && !game.scores.length)
    game.step(1 / 60, { vx: 3, vz: 0, omega: 0, release: me.body.x > length - 1.6 })
  expect(game.scores).toMatchObject([{ side: 'blue', points: 4, piece: 'ball', by: '1414' }])
})
