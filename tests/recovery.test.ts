import { expect, test } from 'bun:test'
import { Match, idOf } from '../src/2023/match'
import { defaults, minReach, plan, startingBase, type Config } from '../src/2023/motion'
import { recoverPiece, resumeSource, retryMiss } from '../src/2023/recovery'
import { checkRoute } from '../src/2023/rejoin'

const alone = () => []
for (const source of ['low', 'high', 'floor'] as const)
  for (const piece of ['cone', 'cube'] as const)
    test(`${source} ${piece} stays at the measured landing until recaptured and scores exactly once`, () => {
      let same = 0
      // At a tray the divider and the rail steer a hand that is a little off back in.
      // From much further aside the hand sweeps a cube off the carpet on its way.
      const aside =
        piece === 'cube' && source === 'high'
          ? [-0.45, 0.45, -0.48, 0.48]
          : piece === 'cube' && source === 'floor'
            ? [-0.29, -0.32, 0.32, 0.35]
            : [-0.32, 0.32, -0.35, 0.35]
      for (const feedError of aside) {
        const c: Config = {
          ...defaults,
          seed: 11,
          source,
          piece,
          feedError,
          col: piece === 'cone' ? 2 : 1,
          distance: minReach(piece),
        }
        // From further back, or the hand would sweep the tray as it slides aside.
        const { x, z, yaw } = startingBase(c)
        const from = { x: source === 'high' ? x + 1 : x, z, yaw }
        const run = checkRoute(plan(c, { mode: 'cycle', ...from }), alone, 0, true)
        const miss = run.plan
        const m = new Match()
        expect(miss.missed).toBeTrue()
        expect(miss.grab).toBe(Infinity)
        expect(miss.drop).toBe(Infinity)
        expect(miss.phases.some((ph) => ph.loaded || ph.name === 'Release')).toBeFalse()
        for (let t = 0; t < miss.total; t += 0.02) {
          const s = miss.sample(t)
          expect(s.held).toBeFalse()
          expect([...s.cargo, ...s.q, s.roll, s.cargoYaw].every(Number.isFinite)).toBeTrue()
        }
        m.record(miss)
        expect(m.points).toBe(0)
        // The attempt ends with the arm home and the piece lying still.
        const landing = miss.sample(miss.total)
        const earlier = miss.sample(miss.total - 0.05)
        for (let i = 0; i < 3; i++) expect(earlier.cargo[i]).toBeCloseTo(landing.cargo[i], 2)
        const goal = recoverPiece(miss)
        expect(goal.loose!.id).toBe(miss.pieces!.piece.id!)
        expect([goal.loose!.x, goal.loose!.z]).toEqual([landing.cargo[0], landing.cargo[2]])
        const command = retryMiss(miss, goal)
        const memory = miss.historyAt!(miss.total)
        const { plan: recovery } = checkRoute(command, alone, 0, true, undefined, memory)
        expect(recovery.missed).toBeFalse()
        for (let i = 0; i < 5; i++) expect(recovery.sample(0).q[i]).toBeCloseTo(landing.q[i], 7)
        // The piece lies where it was until the wheels get to it. If it is out
        // of reach a player feeds another, and nobody touches this one but a bumper.
        const { tape, piece: record } = recovery.pieces!
        const first = tape.track.piece(goal.loose!.id!, record.origin)!.position
        const id = goal.loose!.id!
        const still = record.id === id
        // The hand comes down with its wheels turning in the last bit of the drive,
        // and takes a cube off a tray from the front as it gets there.
        const early = source === 'high' && piece === 'cube' ? 0.45 : 0.2
        const until = still ? recovery.intakeStart - early : 0
        for (const t of [0, until * 0.5, until]) {
          const now = tape.track.piece(id, record.origin + t)!.position
          for (let i = 0; i < 3; i++) expect(now[i]).toBeCloseTo(first[i], 3)
        }
        if (still) same++
        if (command.c.loose) {
          expect(command.c.loose).toBe(goal.loose!)
          expect(still).toBeTrue()
        } else {
          expect(command.c.feedError).toBeFalsy()
          const held = tape.events.filter((e) => e.type === 'held')
          expect(new Set(held.map((e) => e.piece))).toEqual(new Set([record.id!]))
        }
        expect(recovery.sample(recovery.driveStart).held).toBeTrue()
        expect(recovery.sample(recovery.free).held).toBeFalse()
        m.record(recovery)
        m.record(recovery)
        expect([...m.scores.keys()]).toEqual([idOf(c)])
        const next = resumeSource(goal)
        expect(next.loose).toBeUndefined()
        expect(next.feedError).toBe(0)
        expect(next.source).toBe(c.source)
      }
      // A cube can be taken from any side. A piece still on its tray is taken
      // from there.
      if (piece === 'cube' || source === 'high') expect(same).toBe(4)
    })

test('a reduced height limit does not cause a roller impulse at the shelf', () => {
  const p = plan({ ...defaults, source: 'high', limit: 1.7 })
  for (let t = p.intakeStart - 0.18; t < p.grab + 0.01; t += 0.001)
    expect(p.forces(t).roller.usage).toBeLessThan(1)
})
