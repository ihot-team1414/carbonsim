import { expect, test } from 'bun:test'
import { checkSeason, MatchSession, neutral } from '../shared/game'
import { loadPhysics } from '../shared/physics/rigid'
import { varyRobot } from '../shared/physics/rigid/tolerances'
import { approach } from '../src/2019/drive'
import { ScoreFeed } from '../src/2019/feedback'
import { bucket } from '../src/2019/field'
import { DeepSpace, season } from '../src/2019/game'
import { habLevel } from '../src/2019/hab'
import {
  bays,
  inch,
  length,
  offset,
  rocketId,
  sides,
  stations,
  width,
  wings,
  type Bay,
} from '../src/2019/layout'
import { duration, endgame, storm } from '../src/2019/referee'
import { panelReach } from '../src/2019/robot'
import { hookId, panelSeat } from '../src/2019/spacecraft'

await loadPhysics()

test('2019 field, fixture poses, supply and nine operator presets agree with the match', () => {
  expect(season.autoSeconds).toBeUndefined()
  expect(season.duration).toBe(155)
  expect(season.duration - season.assessmentSeconds!).toBe(150)
  expect(season.assessmentSeconds).toBe(5)
  expect(season.field.walls.bounds).toEqual([0, 648 * inch, 0, 324 * inch])
  expect(bays.filter((b) => b.craft === 'rocket')).toHaveLength(24)
  expect(bays.filter((b) => b.craft === 'ship')).toHaveLength(16)
  expect(bays.filter((b) => b.blank)).toHaveLength(8)
  expect(checkSeason(season)).toEqual([])
  expect(season.poses).toHaveLength(9)
  for (const name of season.poses) expect(season.robot.poses[name]).toBeDefined()
  const session = new MatchSession(season, { seed: 5, auto: false })
  const { match } = session
  try {
    const { world } = match.simulation
    expect(match.sides).toEqual(['blue', 'blue', 'blue', 'red', 'red', 'red'])
    expect(world.robots).toHaveLength(6)
    for (const r of world.robots)
      expect(r.spec).toEqual(varyRobot(season.robot, r.id, world.spec.tolerances))
    expect(new Set(world.robots.map((r) => r.spec.mass)).size).toBe(6)
    expect(world.robots.map((r) => habLevel(match.sides[r.id], r))).toEqual([2, 2, 1, 2, 2, 1])
    expect(world.pieces.filter((p) => p.kind === 'hatch')).toHaveLength(10)
    expect(world.pieces.filter((p) => p.kind === 'cargo2019')).toHaveLength(32)
    for (const f of season.field.fixtures)
      if (f.moving)
        expect(match.score().fixtures![f.id]).toEqual({ position: f.at!, rotation: f.rotation! })
    for (const s of stations) expect(world.waiting(s.id)).toBeDefined()
    for (const side of sides)
      for (const wing of wings) expect(match.score().lights![rocketId(side, wing)]).toBe(0)
    expect(match.score().phase).toBe('Sandstorm')
    expect(match.score().blue).toBe(0)
    expect(session.frame().remaining).toBe(150)
    const initial = session.frame().robots[0].links.plunger.position[0]
    session.advance(Math.round(world.rate * 0.35), { ...neutral, vx: 1.8 })
    const driver = world.robots[0]
    expect(driver.chassis.x).toBeGreaterThan(0.77)
    expect(driver.held[0].kind).toBe('hatch')
    const panel = driver.held[0].id
    session.advance(Math.round(world.rate * 0.68), { ...neutral, pose: 'Hatch 2' })
    const earlier = session.frame(0.2)
    expect(earlier.robots[0].links.plunger.position[0]).toBeGreaterThan(initial)
    expect(earlier.pieces.find((p) => p.id === panel)?.holder).toBe(0)
    expect(session.frame(0).robots[0].links.plunger.position[0]).toBe(initial)
    expect(driver.joints[0]).toBeGreaterThan(1)
    session.advance(1, { ...neutral, eject: true })
    expect(world.get(panel)!.holder).toBeUndefined()
    expect(match.score().stats![0].value).toBe(0)
  } finally {
    session.dispose()
  }
}, 600000)

test('driving and one release pulse can seal a rocket during Sandstorm without assist', () => {
  const match = new DeepSpace({ seed: 2019, auto: false })
  try {
    const { world } = match.simulation
    const driver = world.robots[0]
    const exit = { x: 3.32, z: driver.chassis.z, yaw: 0 }
    const bay = bays.find((b) => b.id === 'blue-rocket-north-home-0')!
    const aim = (out: number) => ({ ...offset(bay, out), yaw: bay.yaw + Math.PI })
    const releaseTick = Math.round(4.55 * world.rate)
    let carried: number | undefined
    for (let i = 0; i < 6 * world.rate; i++) {
      // Send ordinary stick velocities. Only the referee can attach the panel.
      const t = world.time
      const target =
        t < 1.7
          ? exit
          : t < 3.45
            ? aim(1.03)
            : t < 4.78
              ? aim(panelReach + panelSeat - 0.008)
              : aim(1.39)
      if (i === releaseTick) {
        carried = driver.held[0]?.id
        expect(carried).toBeDefined()
        expect(match.referee.panels.has(bay)).toBeFalse()
      }
      match.step({
        ...neutral,
        ...approach(driver.chassis, target, t < 3.45 ? 2.5 : 0.5),
        eject: i === releaseTick,
      })
    }
    expect(match.score().phase).toBe('Sandstorm')
    expect(match.referee.crossings.has(driver.id)).toBeTrue()
    expect(match.referee.panels.get(bay)).toBe(carried)
    expect(world.waiting(hookId(bay))).toBe(carried)
    expect(driver.held).toHaveLength(0)
  } finally {
    match.dispose()
  }
}, 600000)

test('a report contains only delivered bay and crossing indications', () => {
  const feed = new ScoreFeed()
  const score = {
    panels: new Map<Bay, number>(),
    cargo: new Map<Bay, number>(),
    left: new Set<number>(),
  }
  feed.read(0, score)
  score.panels.set(bays[0], 7)
  score.left.add(2)
  feed.read(0.1, score)
  score.panels.delete(bays[0])
  score.left.clear()
  expect(feed.read(0.2, score).panels.size).toBe(0)
  const old = feed.read(0.24, score)
  expect(old.panels.has(bays[0])).toBeTrue()
  expect(old.left.has(2)).toBeTrue()
  expect(feed.read(0.35, score).panels.size).toBe(0)
  expect(old.panels.has(bays[0])).toBeTrue()
})

// No synthetic scoring events or saved starts. Every wheel, free piece,
// station handoff, step of the climb and post-horn bounce is simulated.
for (const [seed, auto] of [
  [137, true],
  [1, false],
] as const) {
  test(
    '3v3, 150 s and assessment · ' + (auto ? 'automatic' : 'manual opening, assist and climb'),
    () => {
      const match = new DeepSpace({ seed, auto })
      try {
        const { simulation, referee } = match
        const { world } = simulation
        const depot = new Set(
          world.pieces
            .filter((p) => p.kind === 'cargo2019' && p.position[1] < 0.2)
            .map((p) => p.id),
        )
        const preloaded = world.pieces.find((p) => p.kind === 'hatch' && p.gate === undefined)!.id
        const collected = new Set<number>()
        let lift = 0,
          front = 0,
          shutter = 0,
          defended = false,
          returned = false
        const seconds = season.duration
        for (let i = 0; i < seconds * world.rate; i++) {
          const t = world.time
          const input =
            t < 1.58
              ? { ...neutral, vx: 1.88 }
              : t < endgame
                ? { ...neutral, assist: true }
                : { ...neutral, special: true }
          match.step(auto ? neutral : input)
          if (i === 0) shutter = match.score().fixtures!['blue-shutter-5'].position[1]
          if (i + 1 === storm * world.rate) {
            expect(match.score().phase).toBe('Teleop')
            expect(referee.crossings.size).toBe(6)
            expect([...referee.panels.values()]).toContain(preloaded)
          }
          if (i + 1 === (storm + 2) * world.rate)
            expect(match.score().fixtures!['blue-shutter-5'].position[1] - shutter).toBeGreaterThan(
              1,
            )
          if (i + 1 === endgame * world.rate) expect(match.score().phase).toBe('Endgame')
          if (i + 1 === duration * world.rate) expect(match.score().phase).toBe('Settling')
          if (!auto) {
            const visitor = world.robots[5]
            if (visitor.chassis.x < length / 2 - 1.1) {
              defended = true
              if (visitor.held.length) throw new Error('Defender carried a piece at ' + world.time)
            }
            if (defended && visitor.chassis.x > length / 2 + 1.2 && visitor.held.length)
              returned = true
          }
          const r = world.robots[0]
          lift = Math.max(lift, r.joints[3])
          front = Math.max(front, r.joints[4])
          for (const p of world.pieces) {
            if (p.holder !== undefined) collected.add(p.id)
            const [x, y, z] = p.position
            if (
              !Number.isFinite(x + y + z) ||
              y < -0.1 ||
              Math.abs(x - length / 2) > length ||
              Math.abs(z - width / 2) > width + 3 ||
              !p.velocity.every(Number.isFinite) ||
              !p.spin.every(Number.isFinite) ||
              !p.rotation.every(Number.isFinite)
            )
              throw new Error('Piece ' + p.id + ' left the arena at ' + world.time)
          }
          if (i % world.rate === 0) {
            expect(Number.isFinite(world.energy())).toBeTrue()
            for (const r of world.robots) {
              const { x, y, z, yaw, pitch, roll } = r.chassis
              if (![x, y, z, yaw, pitch, roll, ...r.joints, ...r.treads].every(Number.isFinite))
                throw new Error('Robot ' + r.id + ' is nonfinite at ' + world.time)
            }
          }
        }
        if (!auto) expect(defended && returned).toBeTrue()
        expect(world.time).toBe(seconds)
        expect(match.score().phase).toBe('Final')
        expect(match.score().status).toContain('RP')
        expect(lift).toBeGreaterThan(0.45)
        expect(front).toBeGreaterThan(0.45)
        expect(
          [...referee.cargo.values()].some((id) => depot.has(id) && collected.has(id)),
        ).toBeTrue()
        expect(new Set(referee.cargo.values()).size).toBe(referee.cargo.size)
        for (const [b, id] of referee.panels) {
          expect(b.blank).toBeFalse()
          expect(world.waiting(hookId(b))).toBe(id)
          expect(collected.has(id)).toBeTrue()
        }
        for (const [b, id] of referee.cargo) {
          expect(referee.sealed(b)).toBeTrue()
          expect(world.settled(bucket(b))).toContain(id)
        }
        for (const side of sides) {
          const score = referee.scores[side]
          expect(score.crossing).toBe(15)
          expect(score.panels).toBeGreaterThanOrEqual(8)
          expect(score.cargo).toBeGreaterThanOrEqual(7)
          expect(score.climb).toBeGreaterThanOrEqual(15)
          expect(match.score()[side]).toBe(
            score.crossing + 2 * score.panels + 3 * score.cargo + score.climb,
          )
          const levels = world.robots
            .filter((r) => match.sides[r.id] === side)
            .map((r) => habLevel(side, r))
          expect(score.climb).toBe(
            levels.reduce<number>((total, level) => total + [0, 3, 6, 12][level], 0),
          )
          let fullRocket = false
          for (const wing of wings) {
            const goals = bays.filter(
              (b) => b.craft === 'rocket' && b.side === side && b.wing === wing,
            )
            const complete = goals.every((b) => referee.panels.has(b) && referee.cargo.has(b))
            fullRocket ||= complete
            expect(Boolean(match.score().lights![rocketId(side, wing)])).toBe(complete)
          }
          const opponent = side === 'blue' ? 'red' : 'blue'
          const result = 1 + Math.sign(score.points - referee.scores[opponent].points)
          expect(referee.ranking(side)).toEqual({
            rocket: fullRocket,
            docking: true,
            total: result + 1 + Number(fullRocket),
          })
        }
        const hash = world.hash()
        match.step({ ...neutral, eject: true, vx: 4 })
        expect(world.hash()).toBe(hash)
      } finally {
        match.dispose()
      }
    },
    600000,
  )
}
