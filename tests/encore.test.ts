import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeAssembly } from '../shared/view/assembly'
import { STEP_SECONDS } from '../shared/sim'
import { Game2024 } from '../src/2024/game'
import { Match2024, MATCH_SECONDS } from '../src/2024/rules'
import { AMPS, NOTE_RADIUS, SPEAKERS, sides, X } from '../src/2024/field'
import { robot2024 as cad } from '../src/2024/calibration'
import {
  floorNote,
  loose,
  release,
  separateNotes,
  solveShot,
  sampleExit,
  shotMargin,
  stagingSpots,
} from '../src/2024/notes'

const robot = { x: 1.4, z: 2.67, half: cad.halfWidth, yaw: 0 }
test('Auto and teleop have distinct credits. Charge persists until explicitly spent or the horn', () => {
  const m = new Match2024()
  expect(m.scoreNote('speaker')).toBe(5)
  expect(m.scoreNote('amp')).toBe(2)
  expect(m.amplify()).toBeFalse()
  m.tick(15, { ...robot, x: 3 })
  expect(m.left).toBeTrue()
  expect(m.scoreNote('speaker')).toBe(5)
  m.tick(0.1, robot)
  expect(m.scoreNote('amp')).toBe(1)
  m.tick(25, robot)
  expect(m.charge).toBe(2)
  expect(m.scoreNote('speaker')).toBe(2)
  expect(m.amplify()).toBeTrue()
  expect(m.amplify()).toBeFalse()
  m.scoreNote('amp')
  expect(m.charge).toBe(0)
  for (let i = 0; i < 4; i++) {
    m.tick(1, robot)
    expect(m.scoreNote('speaker')).toBe(5)
  }
  expect(m.amplified).toBeFalse()
  expect(m.lastWindow?.shots).toEqual([1, 2, 3, 4])
  expect(m.scoreNote('speaker')).toBe(2)
  m.scoreNote('amp')
  m.scoreNote('amp')
  m.amplify()
  m.tick(9.99, robot)
  expect(m.scoreNote('speaker')).toBe(5)
  m.tick(0.01, robot)
  expect(m.scoreNote('speaker')).toBe(2)
  m.tick(140, robot)
  expect(m.phase).toBe('done')
  expect(m.scoreNote('amp')).toBe(0)
})

test('both alliances use the real sector axis, the Note must clear the aperture', () => {
  for (const side of sides) {
    const g = new Game2024({ side, mode: 'manual', traffic: false })
    const b = g.robot
    for (const goal of ['amp', 'speaker'] as const) {
      const p = goal === 'amp' ? AMPS[side] : SPEAKERS[side]
      b.x = goal === 'amp' ? p.x : X(side, 2.3)
      b.z = goal === 'amp' ? 0.605 : p.z
      const sol = solveShot(b, side, goal)
      expect(sol.reachable).toBeTrue()
      if (goal === 'amp') expect(sol.pitch).toBeGreaterThan(Math.PI / 2)
      b.yaw = sol.yaw
      const n = floorNote(0, b)
      release(n, b, sol.pitch, sol.speed)
      const [x, y] = cad.shooterPivot
      const px = b.x + x * Math.cos(b.yaw),
        pz = b.z + x * Math.sin(b.yaw)
      expect(Math.hypot(n.x - px, n.z - pz, n.y - y)).toBeCloseTo(
        Math.hypot(x - cad.exit[0], y - cad.exit[1]),
        9,
      )
      const missed = { ...n }
      if (goal === 'amp') missed.x += 0.2
      else missed.z += 0.46
      let score, miss
      for (let i = 0; i < 100; i++) {
        score ??= loose(n, side, [], STEP_SECONDS)
        miss ??= loose(missed, side, [], STEP_SECONDS)
      }
      expect(score).toBe(goal)
      expect(miss).toBeUndefined()
    }
  }
})

test('a pass traverses the field, settles on carpet and can displace another Note', () => {
  const g = new Game2024({ traffic: false, mode: 'manual' })
  Object.assign(g.robot, { x: 9.4, z: 6.24 })
  const target = stagingSpots(g.side)[0]
  const sol = solveShot(g.robot, g.side, 'pass', target)
  const n = floorNote(100, g.robot)
  g.robot.yaw = sol.yaw
  release(n, g.robot, sol.pitch, sol.speed)
  for (let i = 0; i < 540; i++) expect(loose(n, g.side, [], STEP_SECONDS)).toBeUndefined()
  expect(n.state).toBe('floor')
  expect(Math.hypot(n.x - target.x, n.z - target.z)).toBeLessThan(0.12)
  const other = floorNote(101, target)
  separateNotes([n, other])
  expect(Math.hypot(n.x - other.x, n.z - other.z)).toBeCloseTo(2 * NOTE_RADIUS, 6)
})

test('live drive fires the preload, or launches a pass with no automatic points', () => {
  const shot = new Game2024({ traffic: false, mode: 'manual' })
  shot.step(1.4, { aim: true, shoot: true })
  expect(shot.match.counts.autoSpeaker).toBe(1)
  const g = new Game2024({ traffic: false, mode: 'manual' })
  Object.assign(g.robot, { x: 9.4, z: 6.24 })
  g.match.tick(15.1, g.robot)
  g.step(4, { target: 'pass', aim: true, shoot: true })
  expect(g.passes).toBe(1)
  expect(g.credits).toHaveLength(0)
  expect(g.held).toBeUndefined()
  expect(g.notes[11].state).toBe('floor')
})

test('manual timing banks a pair and the human can start the boost during Auto cycle', () => {
  const g = new Game2024({ traffic: true, seed: 1414, defense: 'off' })
  g.autoAmplify = false
  // Choose an actual loaded scoring opportunity after both sides bank.
  while (
    g.time < 60 &&
    (g.match.charge < 2 || !g.away!.match.windows.length || g.held?.state !== 'held')
  )
    g.step(0.1)
  expect(g.match.charge).toBe(2)
  expect(g.match.windows).toHaveLength(0)
  expect(g.away!.match.windows.length).toBeGreaterThan(0)
  expect(g.held?.state).toBe('held')
  g.step(0.1, { amplify: true })
  expect(g.match.amplified).toBeTrue()
  g.step(10)
  expect(g.match.amplified).toBeFalse()
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(2)
}, 15000)

test('two passers supply the scorer. Frame partitioning preserves results and both sides finish', () => {
  const run = (side: 'blue' | 'red', step: number) => {
    const g = new Game2024({ traffic: true, side, seed: 23, defense: 'off' })
    expect(g.peers).toHaveLength(5)
    for (let t = 0; t < MATCH_SECONDS; t += step) g.step(step)
    expect(g.time).toBe(150)
    expect(g.supplyPasses).toBeGreaterThan(12)
    expect(g.passes).toBe(0)
    expect(g.match.windows.some((w) => w.shots.length === 4)).toBeTrue()
    expect(g.match.windows.every((w) => w.shots.every((t) => t < 10))).toBeTrue()
    expect(g.match.counts.amplified).toBeGreaterThan(6)
    expect(g.match.endgame).toBe('climb')
    expect(g.match.score).toBeGreaterThan(40)
    const away = g.away!
    expect(away.time).toBe(g.time)
    expect(g.peers.every((b) => b.half === g.robot.half && b.mass === g.robot.mass)).toBeTrue()
    const all = [...g.launches, ...away.launches]
    expect(
      all.every((l) => (l.time <= 15 ? l.zone === 'Home wing' : l.zone !== 'Opponent wing')),
    ).toBeTrue()
    for (const team of [g.home, away]) {
      expect(team.match.foulPoints).toBe(
        g.referee.calls
          .filter((c) => c.awarded === team.side)
          .reduce((sum, c) => sum + c.points, 0),
      )
    }
    const scored = g.notes.filter((n) => n.state === 'scored')
    expect(scored).toHaveLength(g.credits.length + away.credits.length)
    expect(new Set(all.filter((l) => l.scored).map((l) => l.id)).size).toBe(scored.length)
    for (const team of [g.home, away]) {
      expect(scored.filter((n) => n.scoredFor === team.side)).toHaveLength(team.credits.length)
      expect(team.match.counts.amplified).toBeGreaterThan(0)
      expect(team.match.leaves).toBe(3)
      expect(team.launches.some((l) => l.player === team.names[0] && l.scored === 'amp')).toBeTrue()
      for (const p of team.names.slice(1)) {
        const passes = team.launches.filter((l) => l.player === p && l.target === 'pass')
        expect(passes.some((l) => l.time > 120)).toBeTrue()
        expect(
          passes.some(
            (l) =>
              l.receivedBy === team.names[0] &&
              team.launches.some((s) => s.id === l.id && s.time > l.time && s.scored === 'speaker'),
          ),
        ).toBeTrue()
      }
    }
    return [
      g.referee.calls,
      g.credits,
      g.match.windows,
      g.robot,
      g.match.score,
      away.credits,
      away.match.windows,
      g.peers,
    ]
  }
  expect(run('blue', 0.25)).toEqual(run('blue', 150))
  run('red', 3)
}, 60000)

test('solo Auto builds a cache through its own passes', () => {
  const g = new Game2024({ traffic: false, seed: 1414 })
  g.step(MATCH_SECONDS)
  expect(g.supplyPasses).toBe(0)
  expect(g.passes).toBeGreaterThanOrEqual(3)
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(3)
}, 10000)

test('the portable mesh retains the separate moving bodies and both deck surfaces', () => {
  const bytes = gunzipSync(readFileSync(new URL('../public/2024/robot.bin', import.meta.url)))
  const parts = Array.from(decodeAssembly(Uint8Array.from(bytes).buffer))
  const ids = new Set(parts.map((p) => p.body))
  for (const key of [
    'base',
    'shooter',
    'pinions',
    'hook',
    'roller',
    'fly0',
    'fly1',
    'fly2',
    'fly3',
  ])
    expect(ids.has(key)).toBeTrue()
  for (const name of ['deck', 'rear']) expect(parts.some((p) => p.surface === name)).toBeTrue()
  const count = parts.reduce((n, p) => n + p.geometry.index!.count / 3, 0)
  expect(count).toBeLessThan(600000)
  expect(count).toBeGreaterThan(100000)
})

test('a crossing before the horn survives a physics step ending at the horn', () => {
  const m = new Match2024()
  m.tick(MATCH_SECONDS - 9, robot)
  m.scoreNote('amp')
  m.scoreNote('amp')
  m.amplify()
  m.tick(9, robot)
  expect(m.scoreNote('speaker', MATCH_SECONDS - 0.002)).toBe(5)
  expect(m.scoreNote('speaker')).toBe(0)
})

test('the rear shooter leads a moving chassis, from the wing to the far end', () => {
  for (const side of sides) {
    for (const [x, z, vx, vz] of [
      [4, 1, 0, 3],
      [9.3, 2, 0, -1],
      [10, 1, 3, 0],
      [15.3, 1.2, 0, 0],
    ]) {
      const g = new Game2024({ side, mode: 'manual', traffic: false })
      Object.assign(g.robot, { x: X(side, x), z })
      if (x > 6) g.match.tick(15.1, g.robot)
      const start = { ...g.robot }
      g.step(2, { aim: true, shoot: true, vx: side === 'blue' ? vx : -vx, vz })
      const legal = x < 10
      expect(g.launches).toHaveLength(legal ? 1 : 0)
      const shot = g.launches[0]
      if (legal) expect(shot.driveSpeed).toBeCloseTo(Math.hypot(vx, vz), 1)
      else expect(g.held?.state).toBe('held')
      // The mechanism still works at far range even when match rules
      // prevent the aim assist from sending that Note all the way home.
      const b = {
        ...start,
        x: shot?.x ?? start.x,
        z: shot?.z ?? start.z,
        vx: side === 'blue' ? vx : -vx,
        vz,
        omega: 0,
      }
      const sol = solveShot(b, side)
      expect(sol.reachable).toBeTrue()
      b.yaw = sol.yaw
      const ring = floorNote(99, b)
      release(ring, b, sol.pitch, sol.speed)
      let score
      for (let i = 0; i < 140; i++) score ??= loose(ring, side, [], STEP_SECONDS)
      expect(score).toBe('speaker')
      expect(g.match.counts.autoSpeaker + g.match.counts.speaker).toBe(
        shot?.scored === 'speaker' ? 1 : 0,
      )
    }
    const blocked = new Game2024({ side, mode: 'manual', traffic: false })
    blocked.robot.x = X(side, 6.95)
    blocked.step(2, { aim: true, shoot: true })
    expect(blocked.solution.reachable).toBeFalse()
    expect(blocked.held?.state).toBe('held')
    expect(blocked.match.score).toBeLessThan(5)
  }
})

test('Auto shoots on the move and stages midfield passes without dispensing Source Notes', () => {
  const g = new Game2024({ seed: 51, homeDefense: 'double', defense: 'steal', equalRobots: true })
  g.step(15)
  expect(g.notes).toHaveLength(11 + 6)
  expect(
    g.launches.some((l) => l.player === '1414' && l.driveSpeed > 1 && l.scored === 'speaker'),
  ).toBeTrue()
  expect(g.launches.some((l) => l.target === 'speaker' && !l.scored)).toBeTrue()
  expect(g.supplyPasses).toBeGreaterThanOrEqual(4)
  expect(g.received).toBeGreaterThan(0)
  expect(g.match.counts.autoSpeaker).toBeGreaterThan(4)
})

test('the far Source feeds 1414 repeatedly as P1 cleans up through the horn', () => {
  const g = new Game2024({ side: 'red', role: 'passer', seed: 51, defense: 'off' })
  let toStation = 0,
    atStation = false
  for (let i = 0; i < 600; i++) {
    g.step(0.25)
    const near = X(g.side, g.robot.x) > 13 && g.robot.z > 5.3
    if (near && !atStation) toStation++
    atStation = near
  }
  expect(toStation).toBeGreaterThan(12)
  expect(g.passes).toBeGreaterThan(15)
  expect(g.supplyPasses).toBeGreaterThan(15)
  expect(g.received).toBeGreaterThan(8)
  expect(
    g.launches.some((l) => l.player === '1414' && l.time > 130 && l.target === 'pass'),
  ).toBeTrue()
  expect(g.launches.some((l) => l.player === 'P1' && l.scored === 'speaker')).toBeTrue()
  expect(g.match.counts.amplified).toBeGreaterThan(8)
  expect(g.launches.filter((l) => l.scored)).toHaveLength(g.credits.length)
  expect(g.notes.length).toBeLessThanOrEqual(
    17 + 2 * 45 + [...g.credits, ...g.away!.credits].filter((t) => t + 12 <= g.time).length,
  )
}, 20000)

test('match rotation resets the world and varies traffic reproducibly while keeping driver choices', () => {
  const g = new Game2024({ seed: 0, side: 'red', mode: 'manual', defense: 'flex' })
  g.autoAmplify = false
  g.step(4)
  const second = g.nextMatch()
  expect(second.role).toBe('passer')
  expect(second.time).toBe(0)
  expect(second.seed).not.toBe(g.seed)
  expect(second.side).toBe('red')
  expect(second.mode).toBe('manual')
  expect(second.autoAmplify).toBeFalse()
  expect(second.match.score).toBe(0)
  expect(second.launches).toHaveLength(0)
  expect(second.held).not.toBe(g.held)
  const third = second.nextMatch()
  expect(third.role).toBe('cleanup')
  const repeat = new Game2024({ seed: third.seed, mode: 'manual', side: 'red', defense: 'flex' })
  third.step(4)
  repeat.step(4)
  expect(third.peers.slice(2)).not.toEqual(g.peers.slice(2))
  expect(third.peers).toEqual(repeat.peers)
  expect(new Game2024({ traffic: false }).nextMatch().role).toBe('cleanup')
})

test('shot dispersion is repeatable and rewards a close look without contact', () => {
  function series(x: number, z: number, impact = 0) {
    const b = { ...robot, x, z, mass: 52, omega: 0, vx: 0, vz: 0 }
    const sol = solveShot(b, 'blue')
    b.yaw = sol.yaw
    const results = []
    for (let seed = 0; seed < 100; seed++) {
      const n = floorNote(0, b)
      const noise = sampleExit(seed, 100000, b, 'speaker', impact)
      release(n, b, sol.pitch, sol.speed, noise)
      let goal
      for (let i = 0; i < 125; i++) goal ??= loose(n, 'blue', [], STEP_SECONDS)
      results.push(goal === 'speaker')
    }
    return {
      results,
      goals: results.filter(Boolean).length,
      margin: shotMargin(b, 'blue', sol, impact),
    }
  }
  const near = series(2.1, 2.66),
    bumped = series(2.1, 2.66, 40),
    far = series(7, 1)
  expect(series(7, 1)).toEqual(far)
  expect(near.goals).toBeGreaterThan(90)
  expect(near.goals).toBeGreaterThan(bumped.goals)
  expect(bumped.goals).toBeGreaterThan(far.goals)
  expect(far.goals).toBeGreaterThan(0)
  expect(far.margin).toBeLessThan(near.margin)
})

test('empty-wing search leaves the sideline, then breaks off for a newly visible pickup', () => {
  // Solo keeps a teammate's inbound preload from ending the empty search.
  const g = new Game2024({ traffic: false })
  for (const n of g.notes) if (n.state === 'floor') n.state = 'scored'
  // Start from a real empty mechanism after firing the preload.
  g.mode = 'manual'
  g.step(0.9, { aim: true, shoot: true })
  g.mode = 'auto'
  expect(g.held).toBeUndefined()
  g.step(0.5)
  expect(g.action).toBe('Search for Notes')
  expect(Math.hypot(g.robot.vx, g.robot.vz)).toBeGreaterThan(0.8)
  const n = floorNote(g.notes.length, { x: 4.8, z: 1.5 })
  g.notes.push(n)
  g.step(0.2)
  expect(g.action).toBe('Collect Note ' + (n.id + 1))
})

test('wing raids return the same Note, Source pressure draws screens, offense still plays without defense', () => {
  // A recovered relay can charge the Amp or finish at the Speaker.
  // Require both finishes with an unbroken chain of possession.
  for (const [defense, seed, finish] of [
    ['raid', 908, 'speaker'],
    ['raid', 902, 'amp'],
    ['source', 1414],
    ['off', 1414],
  ] as const) {
    const g = new Game2024({ seed, defense, equalRobots: true })
    const actions = new Set<string>()
    for (let i = 0; i < MATCH_SECONDS * 5; i++) {
      g.step(0.2)
      g.away!.actions.forEach((a) => actions.add(a))
      for (const team of [g.home, g.away!])
        expect(team.defense.filter((d) => d.active).length).toBeLessThanOrEqual(1)
    }
    expect(actions.has('Block Source')).toBe(defense === 'source')
    if (defense === 'source') expect(g.screens).toBeGreaterThan(0)
    if (defense === 'raid') {
      expect(g.away!.steals).toBeGreaterThan(0)
      expect(actions.has('Extract')).toBeTrue()
      expect(
        g.launches.some(
          (l) =>
            l.intercepted &&
            l.receivedBy?.startsWith('R') &&
            g.away!.launches.some(
              (r) =>
                r.id === l.id &&
                r.player === l.receivedBy &&
                r.time > l.time &&
                r.target === 'pass' &&
                r.receivedBy === 'R1' &&
                g.away!.launches.some(
                  (shot) =>
                    shot.id === r.id &&
                    shot.player === 'R1' &&
                    shot.time > r.time &&
                    shot.scored === finish,
                ) &&
                g.notes[l.id].scoredFor === g.away!.side,
            ),
        ),
      ).toBeTrue()
    } else {
      expect(actions.has('Steal')).toBeFalse()
      expect(actions.has('Shadow')).toBeFalse()
    }
    expect(g.away!.passes).toBeGreaterThan(5)
    expect(g.away!.match.counts.autoSpeaker).toBeGreaterThan(0)
    expect(g.nextMatch().defense).toBe(defense)
  }
}, 30000)

test('each traffic shooter follows its own mechanism on either alliance', async () => {
  const { Scene, Group } = await import('three')
  const { createTraffic } = await import('../src/2024/renderer/arena')
  const scene = new Scene()
  const traffic = createTraffic(scene)
  const robots = scene.getObjectByName('Match traffic')!.children
  for (const side of sides) {
    const g = new Game2024({ seed: 51, side })
    g.step(1.1)
    traffic.update(g)
    expect(robots.length).toBe(5)
    for (const [i, p] of g.peerPlayers.entries()) {
      const model = robots[i]
      const arm = model.children.find((o) => o instanceof Group)!
      expect(model.name).toContain(p.side)
      expect(arm.position.toArray()).toEqual([...cad.shooterPivot])
      expect(arm.rotation.z).toBeCloseTo(cad.pitch - p.pitch, 8)
    }
  }
})
