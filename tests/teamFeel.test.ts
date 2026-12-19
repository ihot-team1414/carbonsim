import { expect, test } from 'bun:test'
import { collide, FieldContacts, stop, type Body } from '../shared/physics'
import { FIELD_CENTER_X, FIELD_MIN_Z, FIELD_MAX_Z } from '../src/fieldLayout'
import { GRID } from '../src/motion'
import { cue } from '../src/team/coachView'
import { idle, readControls } from '../src/team/controls'
import { bumperRebound, dock, duration, names, side, TeamGame, type Crew } from '../src/team/game'
import { impactRumble } from '../src/team/haptics'

function practice() {
  const game = new TeamGame()
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  function tick(n: number) {
    for (let j = 0; j < n; j++) game.step(1 / 60, seats)
  }
  return { game, seats, tick }
}

test('AI places from the actual stop on either side and leaves occupied operator seats alone', () => {
  const { game, seats, tick } = practice()
  for (const i of [0, 1, 3, 4]) {
    seats[i].operator = undefined
    game.robots[i].x -= side(i) * 0.08
  }
  tick(150)
  expect(game.frame().scores).toEqual([10, 10])
  expect(game.robots.map((b) => b.held)).toEqual([null, null, 'cone', null, null, 'cone'])
})

test('driver inputs alone can run a full floor cycle and score mid under the preload', () => {
  const { game, seats, tick } = practice()
  seats[1].operator = undefined
  const b = game.robots[1]
  const d = seats[1].driver!
  const f = game.floor.find((p) => p.piece === 'cube' && p.x > FIELD_CENTER_X)!
  tick(150)
  expect(game.grids[0].scores.get(4)?.piece).toBe('cube')
  // Simulate the driver's three axes, including the turns across the ramp.
  const axis = (v: number) => Math.max(-1, Math.min(1, v))
  let acquired = false
  for (let j = 0; j < 600 && !game.grids[0].scores.has(13); j++) {
    if (b.held) acquired = true
    const x = acquired ? dock - 0.08 : f.x + 0.85
    const z = acquired ? 0 : f.z
    const angle = (acquired ? 0 : Math.PI) - b.yaw
    d.forward = axis((b.x - x) * 0.7 + b.vx * 0.15)
    d.right = axis((b.z - z) * 0.7 + b.vz * 0.15)
    d.turn = axis(Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.68 - b.omega * 0.22)
    tick(1)
  }
  expect(acquired).toBe(true)
  expect(game.floor.includes(f)).toBe(false)
  expect(game.grids[0].scores.get(13)?.piece).toBe('cube')
})

test('a cone whose projected tip misses the post is held until the driver corrects the slide', () => {
  const { game, seats, tick } = practice()
  seats[0].operator = undefined
  const b = game.robots[0]
  const z = b.z
  b.x -= 0.06
  b.yaw = 0.08
  b.z += 0.085
  tick(150)
  expect(b.held).toBe('cone')
  const hint = () => cue(b, 0, game.frame().coach[0].calls[0]!, false)
  expect(hint()).toContain('Slide right')
  b.z = z - 0.08
  b.x = dock - 0.4
  tick(90)
  expect(hint()).toContain('closer')
  expect(b.held).toBe('cone')
  b.x = dock - 0.1
  tick(150)
  expect(game.grids[0].scores.get(8)?.piece).toBe('cone')
})

test('both single substations throw airborne cubes all match, even when nobody collects', () => {
  const { game, tick } = practice()
  const seen = [0, 0]
  const times: number[][] = [[], []]
  let prior = game.floor.length
  for (let t = 0; t < duration * 10; t++) {
    tick(6)
    for (const p of game.frame().pieces) {
      if (p.source !== undefined && p.y > 0.5) seen[p.source]++
    }
    for (; prior < game.floor.length; prior++) {
      const p = game.floor[prior]
      if (p.source !== undefined) times[p.source].push(game.time)
    }
  }
  for (const i of [0, 1]) {
    expect(seen[i]).toBeGreaterThan(20)
    expect(times[i].length).toBeGreaterThanOrEqual(19)
    expect(times[i][0]).toBeLessThan(5)
    expect(times[i].at(-1)!).toBeGreaterThan(duration - 8)
    for (const p of game.floor.filter((p) => p.source === i)) {
      expect(p.piece).toBe('cube')
      expect(Math.hypot(...p.orientation!)).toBeCloseTo(1)
      expect(p.z).toBeLessThan(FIELD_MAX_Z)
      expect(p.z).toBeGreaterThan(FIELD_MIN_Z)
      expect((FIELD_CENTER_X - p.x) * side(3 * i)).toBeGreaterThan(0)
    }
  }
}, 15000)

test('delivered cubes are real pickup targets for the AI operator on each alliance', () => {
  const { game, seats, tick } = practice()
  tick(300)
  for (const i of [1, 4]) {
    const cube = game.floor.find((p) => p.source === Math.floor(i / 3))!
    seats[i].operator = undefined
    Object.assign(game.robots[i], { held: null, x: cube.x, z: cube.z - 0.85, yaw: Math.PI / 2 })
  }
  tick(120)
  for (const i of [1, 4]) expect(game.robots[i].held).toBe('cube')
  expect(game.floor.some((p) => p.source !== undefined)).toBe(false)
})

test('progressive controls preserve direction, soften aim, swap sticks and still hit full scale', () => {
  const read = (axes: number[], translation: 'right' | 'left' = 'right') =>
    readControls(new Set(), { axes, buttons: [] }, undefined, { translation, curve: 'progressive' })
      .drive
  const right = read([0.55, 0.99, 0.33, -0.44])
  expect(right.right / right.forward).toBeCloseTo(0.75)
  expect(Math.hypot(right.forward, right.right)).toBeCloseTo(0.2825)
  expect(right.turn).toBeCloseTo(0.2375)
  expect(read([0.33, -0.44, 0.55, -0.9], 'left')).toEqual(right)
  const full = read([-1, 0, 1, -1])
  expect(Math.hypot(full.forward, full.right)).toBeCloseTo(1)
  expect(full.turn).toBe(-1)
  const center = read([-0.1, 0, 0.05, -0.06])
  expect(Math.hypot(center.forward, center.right, center.turn)).toBe(0)
})

const body = (x: number, vx: number): Body => ({
  ...stop,
  x,
  z: 0,
  yaw: 0,
  vx,
  half: 0.45,
  mass: 52,
})
const energy = (b: Body) =>
  0.5 * b.mass * (b.vx * b.vx + b.vz * b.vz + (2 / 3) * b.half * b.half * b.omega * b.omega)
test('fast bumpers separate with conserved momentum, sustained slow pushes do not bounce', () => {
  for (const v of [0.15, 2.5]) {
    const a = body(0, v),
      b = body(0.9, -v)
    const incoming = energy(a) + energy(b)
    const hit = collide(a, b, bumperRebound)!
    expect(hit.closing).toBeCloseTo(2 * v)
    expect(a.vx + b.vx).toBeCloseTo(0)
    expect(b.vx - a.vx).toBeCloseTo(v === 0.15 ? 0 : 2 * v * 0.28)
    expect(energy(a) + energy(b)).toBeLessThan(incoming)
  }
})
test('a rail reverses the normal, keeps the tangent, and a corner hit turns the chassis', () => {
  const wall = new FieldContacts({ bounds: [0, 10, -5, 5] }, undefined, undefined, bumperRebound)
  for (const yaw of [0, 0.22, -0.22]) {
    const b = { ...body(0, -4), yaw, vz: 1 }
    b.x = b.half * (Math.cos(yaw) + Math.abs(Math.sin(yaw)))
    const before = energy(b)
    wall.constrain(b)
    expect(b.vz).toBe(1)
    expect(energy(b)).toBeLessThan(before)
    if (!yaw) expect(b.vx).toBeCloseTo(4 * 0.28)
    else expect(Math.abs(b.omega)).toBeGreaterThan(1)
  }
})
test('host reports peer and grid impacts only on the affected robots', () => {
  const { game, tick } = practice()
  const [a, b, c] = game.robots
  Object.assign(a, { x: -5, z: 0, vx: 3 })
  Object.assign(b, { x: a.x + 2 * a.half + 0.01, z: 0, vx: -3 })
  Object.assign(c, { x: GRID - c.half - 0.01, vx: 3 })
  tick(1)
  const { robots } = game.frame()
  expect(robots.slice(0, 3).every((r) => r.hit && r.hit.strength > 0.5)).toBe(true)
  expect(robots.slice(3).every((r) => !r.hit)).toBe(true)
  expect(c.vx).toBeLessThan(0)
  expect(a.vx).toBeLessThan(0)
  expect(b.vx).toBeGreaterThan(0)
})
test('rumble uses the seat, ignores replays, muted hits and late joins, and re-arms on reset', () => {
  const feedback = impactRumble()
  const effects: number[] = []
  const pad = {
    index: 0,
    id: 'test',
    hapticActuators: [
      {
        async pulse(s: number) {
          effects.push(s)
        },
      },
    ],
  }
  const frame = new TeamGame().frame()
  const tick = (time: number, seat = 2, enabled = true) => {
    frame.time = time
    feedback(frame, seat, pad, enabled)
  }
  tick(0)
  frame.robots[1].hit = { time: 0.2, strength: 0.6 }
  tick(0.15)
  tick(0.22)
  tick(0.22)
  tick(0.25)
  frame.robots[1].hit = { time: 0.3, strength: 0.5 }
  tick(0.35, 2, false)
  tick(0.36)
  tick(0.37, -1)
  frame.robots[1].hit = { time: 0.4, strength: 1 }
  tick(0.4)
  tick(0)
  frame.robots[1].hit = { time: 0.1, strength: 0.25 }
  tick(0.12)
  expect(effects).toEqual([0.6, 0.25])
})
