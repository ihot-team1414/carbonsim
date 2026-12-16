import { expect, test } from 'bun:test'
import { FlightCamera, passArea } from '../src/2024/flights'
import { LENGTH, WIDTH, X, sides, sign } from '../src/2024/field'
import { Game2024 } from '../src/2024/game'
import { Interception } from '../src/2024/interception'
import { floorNote } from '../src/2024/notes'
import { capture } from '../src/2024/replay'

test('only 1414 keeps precise flight estimates across jobs, colors, rotations and rival vision settings', () => {
  for (const side of sides)
    for (const difficulty of ['standard', 'overpowered'] as const) {
      let game = new Game2024({ side, difficulty, homeDefense: 'adaptive', defense: 'steal' })
      for (let i = 0; i < 3; i++) {
        expect(game.passVision).toBe('area')
        expect(capture(game, 'speaker', 1, '').passVision).toBe('area')
        for (const p of [game.home.lead, ...game.peerPlayers]) {
          const at = (x: number) => ({ x: X(side, x), z: 1.4 })
          Object.assign(p.body, at(7))
          const ring = floorNote(0, at(8))
          Object.assign(ring, { state: 'flight', y: 1, vx: sign(side) * 3 })
          p.observe(35, [ring])
          expect(p.flights.areas(35)).toHaveLength(p.perfect ? 1 : 0)
          Object.assign(ring, at(8.15), { y: 1 - (9.80665 * 0.05 ** 2) / 2, vy: -9.80665 * 0.05 })
          p.observe(35.05, [ring])
          const t = p.perfect ? 35.05 : 35.14
          const lead = p === game.home.lead
          expect(p.flights.snapshot(t)).toHaveLength(lead ? 1 : 0)
          if (lead) {
            expect(p.flights.snapshot(t)[0].at).toBeGreaterThan(35.2)
            expect(p.flights.areas(t)).toEqual([])
          } else {
            expect(p.flights.areas(t)).toEqual([
              {
                id: 0,
                x: X(side, (LENGTH * 4.5) / 8),
                z: WIDTH / 8,
                toward: side === 'blue' ? 'red' : 'blue',
              },
            ])
          }
          expect(p.flights.areas(35.5)).toEqual([])
        }
        game = game.nextMatch()
      }
    }
})

test('a second trajectory in the same patch and an exact radio call cannot reveal a finer target', () => {
  for (const side of sides) {
    const own = { x: X(side, 2), z: 2 }
    const predict = (z: number) => {
      const camera = new FlightCamera(true, true)
      const n = floorNote(0, { x: X(side, 5), z })
      Object.assign(n, { state: 'flight', y: 1, vx: -sign(side) * 3 })
      camera.record(40, own, [n])
      const hint = camera.receive(40, side, own)
      expect(hint?.standby).toBeTrue()
      expect(camera.snapshot(40)).toEqual([])
      expect(camera.receive(41, side, own, { x: X(side, 3.22), z })).toEqual(hint)
      return [hint, camera.areas(40)]
    }
    expect(predict(0.8)).toEqual(predict(1.83))
    expect(predict(1.8)).not.toEqual(predict(2.4))
  }
})

test('a peer covers the area, then switches to the measured floor Note after camera delivery', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'passer', homeDefense: 'single', defense: 'single' })
    const p = g.home.cleanup
    const at = (x: number, z: number) => ({ x: X(side, x), z })
    Object.assign(p.body, at(8.1, 1.4))
    p.held = undefined
    const intercept = new Interception(p)
    const n = floorNote(0, at(8.23, 1.6))
    const expose = (t: number) => {
      p.observe(t, [n])
      intercept.observe(t, g.home.players, g.away!.players, g.away!.match)
    }
    const run = (t: number) => {
      g.match.elapsed = t
      return intercept.command(g.match, 'passer')
    }
    Object.assign(n, { state: 'flight', y: 1 })
    expose(35)
    Object.assign(n, at(8.38, 1.6), { y: 1 - (9.80665 * 0.05 ** 2) / 2 })
    expose(35.05)
    expect(run(35.12)).toBeUndefined()
    expect(run(35.14)?.intake).toBeTrue()
    expect(intercept.action).toBe('Cover pass area 1')
    expect(intercept.options[0]).toMatchObject(passArea(at(9.6, 1.6)))
    const actual = at(9.22, 1.73)
    Object.assign(n, actual, { state: 'floor' })
    expose(35.15)
    run(35.21)
    expect(intercept.action).toBe('Cover pass area 1')
    run(35.24)
    expect(intercept.action).toBe('Steal Note 1')
    expect(intercept.options[0]).toMatchObject(actual)
  }
})

test('the previous model preserves exact calls, role-specific predictions and loop settings', () => {
  const game = new Game2024({ passVision: 'previous', difficulty: 'overpowered', role: 'stage' })
  const next = game.nextMatch()
  expect(next.passVision).toBe('previous')
  expect(next.home.cleanup.flights.areaOnly).toBeFalse()
  expect(next.away!.lead.flights.areaOnly).toBeFalse()
  const radio = { x: 3.14, z: 1.72 }
  expect(game.home.cleanup.flights.receive(40, game.side, game.robot, radio)).toEqual(radio)
})

test('area-only cleanup still receives midfield feeds under pressure through the final supply run', () => {
  const g = new Game2024({
    seed: 1414,
    homeDefense: 'contain',
    defense: 'press',
    equalRobots: true,
  })
  g.step(150)
  const feeds = g.home.launches.filter((l) => l.target === 'pass' && l.time > 15 && l.time < 126)
  expect(feeds.length).toBeGreaterThanOrEqual(25)
  expect(feeds.every((l) => l.player === 'P2' && l.zone === 'Midfield')).toBeTrue()
  expect(feeds.some((l) => l.time > 110 && l.receivedBy === '1414')).toBeTrue()
  expect(g.match.score - g.match.foulPoints).toBeGreaterThan(120)
  expect(g.match.parks).toBeGreaterThan(0)
  expect(g.away!.match.foulPoints).toBe(0)
}, 45000)
