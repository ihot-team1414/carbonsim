import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeAssembly } from '../shared/view/assembly'
import { Match2024, MATCH_SECONDS } from '../src/2024/rules'
import { NOTE_RADIUS, SPEAKERS, sides, X } from '../src/2024/field'
import { robot2024 as cad } from '../src/2024/calibration'
import { leaving, sampleError, shotMargin, solveShot } from '../src/2024/notes'
import { capture } from '../src/2024/replay'
import { clear, clearFloor, Game2024, lay, place, skipTo } from './encoreSetup'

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

test('the exit turns about the real sector axis, and a shot has to be lined up to score', () => {
  for (const side of sides) {
    const g = new Game2024({ side, mode: 'manual', traffic: false })
    const at = { x: X(side, 2.2), z: SPEAKERS[side].z + 0.3, yaw: side === 'blue' ? 0 : Math.PI }
    const [x, y] = cad.shooterPivot
    for (const pitch of [0.3, 0.8, 1.8]) {
      const n = leaving({ ...g.robot, ...at }, pitch, 10)
      const px = at.x + x * Math.cos(at.yaw),
        pz = at.z + x * Math.sin(at.yaw)
      expect(Math.hypot(n.x - px, n.z - pz, n.y - y)).toBeCloseTo(
        Math.hypot(x - cad.exit[0], y - cad.exit[1]),
        9,
      )
    }
    place(g, g.home.lead, at)
    const sol = solveShot(g.robot, side)
    expect(sol.reachable).toBeTrue()
    g.step(2.2, { aim: true, shoot: true })
    expect(g.match.counts.autoSpeaker).toBe(1)
    // The same flywheels and elevation, with the robot turned 20° away.
    const wide = new Game2024({ side, mode: 'manual', traffic: false })
    place(wide, wide.home.lead, { ...at, yaw: sol.yaw + 0.35 })
    wide.step(2.2, { shoot: true })
    expect(wide.launches).toHaveLength(1)
    expect(wide.match.counts.autoSpeaker).toBe(0)
  }
}, 30_000)

test('a pass crosses the field, stops near its mark and knocks another Note away', () => {
  const g = new Game2024({ traffic: false, mode: 'manual' })
  skipTo(g, 20)
  clearFloor(g)
  place(g, g.home.lead, { x: 9.4, z: 6.24, yaw: 0.6 })
  for (let i = 0; i < 60 && !g.launches.length; i++)
    g.step(0.1, { target: 'pass', aim: true, shoot: true })
  const mark = { ...g.passTarget }
  const n = g.notes[g.launches[0].id]
  g.step(3.4)
  expect(n.state).toBe('floor')
  expect(Math.hypot(n.vx, n.vz)).toBeLessThan(0.05)
  // An uneven ring leaves a few degrees off, and one that lands on its edge rolls.
  expect(Math.hypot(n.x - mark.x, n.z - mark.z)).toBeLessThan(1.3)
  const other = lay(g, { x: n.x + 0.9, z: n.z }, [-5, 0, 0])
  const before = { x: n.x, z: n.z }
  g.step(1.5)
  expect(Math.hypot(n.x - before.x, n.z - before.z)).toBeGreaterThan(0.03)
  expect(Math.hypot(n.x - other.x, n.z - other.z)).toBeGreaterThan(1.8 * NOTE_RADIUS)
}, 30_000)

test('live drive fires the preload, or launches a pass with no automatic points', () => {
  const shot = new Game2024({ traffic: false, mode: 'manual' })
  shot.step(2, { aim: true, shoot: true })
  expect(shot.match.counts.autoSpeaker).toBe(1)
  const g = new Game2024({ traffic: false, mode: 'manual' })
  skipTo(g, 15.1)
  place(g, g.home.lead, { x: 9.4, z: 6.24 })
  g.step(5, { target: 'pass', aim: true, shoot: true })
  expect(g.passes).toBe(1)
  expect(g.credits).toHaveLength(0)
  expect(g.held).toBeUndefined()
  expect(g.notes[11].state).toBe('floor')
})

test('manual timing banks a charge and the human can start the boost during Auto cycle', () => {
  const g = new Game2024({ traffic: false, seed: 1414 })
  g.autoAmplify = false
  skipTo(g, 20)
  g.match.scoreNote('amp')
  g.match.scoreNote('amp')
  // The pilot lines up and then waits for the button.
  g.step(4)
  expect(g.match.charge).toBe(2)
  expect(g.match.windows).toHaveLength(0)
  expect(g.held?.state).toBe('held')
  g.step(0.1, { amplify: true })
  expect(g.match.amplified).toBeTrue()
  g.step(10)
  expect(g.match.amplified).toBeFalse()
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(2)
}, 60_000)

test('how a run is split into frames changes nothing', () => {
  const run = (step: number) => {
    const g = new Game2024({ seed: 23, defense: 'off', comms: 'noisy' })
    for (let t = 0; t < 4 - 1e-9; t += step) g.step(step)
    return [g.time, g.launches, g.away!.launches, g.robot, g.peers, g.notes, g.home.radio]
  }
  expect(run(0.05)).toEqual(run(4))
}, 120_000)

test('a whole match adds up, and every side feeds, scores and finishes', () => {
  const g = new Game2024({ traffic: true, seed: 23, defense: 'off' })
  g.step(MATCH_SECONDS)
  const away = g.away!
  expect(g.time).toBe(150)
  expect(away.time).toBe(150)
  expect(g.players.filter((p) => p.fallen)).toHaveLength(0)
  const all = [...g.launches, ...away.launches]
  expect(
    all.every((l) =>
      l.time <= 15 ? l.zone === 'Home wing' : l.zone !== 'Opponent wing' || l.target === 'pass',
    ),
  ).toBeTrue()
  for (const team of [g.home, away]) {
    const m = team.match
    expect(m.foulPoints).toBe(
      g.referee.calls.filter((c) => c.awarded === team.side).reduce((sum, c) => sum + c.points, 0),
    )
    const goals = Object.values(m.counts).reduce((sum, n) => sum + n, 0)
    expect(team.credits).toHaveLength(goals)
    expect(team.launches.filter((l) => l.scored).length).toBeGreaterThan(goals - 2)
    expect(m.leaves).toBe(3)
    expect(m.windows.length).toBeGreaterThan(0)
    expect(m.windows.every((w) => w.shots.length <= 4 && w.shots.every((t) => t < 10))).toBeTrue()
    expect(m.counts.autoSpeaker).toBeGreaterThan(2)
    expect(m.counts.amplified).toBeGreaterThan(2)
    expect(m.score).toBeGreaterThan(45)
    expect(team.launches.some((l) => l.player === team.names[0] && l.scored === 'amp')).toBeTrue()
    // Notes that the passers sent came back as goals of the cleanup robot.
    const passes = team.launches.filter((l) => l.target === 'pass')
    expect(passes.length).toBeGreaterThan(12)
    expect(passes.some((l) => l.time > 100)).toBeTrue()
    expect(
      passes.some(
        (l) =>
          l.receivedBy === team.names[0] &&
          team.launches.some((s) => s.id === l.id && s.time > l.time && s.scored),
      ),
    ).toBeTrue()
  }
  expect([g.match.endgame, away.match.endgame]).toContain('climb')
  // Nobody made a Note out of nothing. Every one is a staged Note, a preload or
  // came down a chute.
  const returned = [...g.credits, ...away.credits].length
  expect(g.notes.length).toBeLessThanOrEqual(17 + 2 * 45 + returned)
}, 900_000)

test('solo Auto builds a cache through its own passes', () => {
  const g = new Game2024({ traffic: false, seed: 1414 })
  g.step(MATCH_SECONDS)
  expect(g.supplyPasses).toBe(0)
  expect(g.passes).toBeGreaterThanOrEqual(3)
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(3)
  expect(g.match.endgame).toBe('climb')
}, 400_000)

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

test('the rear shooter leads a moving chassis close in, and holds a shot it cannot make', () => {
  for (const side of sides) {
    let scored = 0
    const runs = [
      [1.9, 0.3, 0.9, 0],
      [2.5, -0.4, -0.9, 0],
      [2.1, -0.9, 0, 1],
    ]
    for (const [x, dz, vx, vz] of runs) {
      const g = new Game2024({ side, mode: 'manual', traffic: false })
      const way = side === 'blue' ? 1 : -1
      place(g, g.home.lead, { x: X(side, x - vx * 0.6), z: SPEAKERS[side].z + dz - vz * 0.6 })
      g.step(2.4, { aim: true, shoot: true, vx: vx * way, vz })
      expect(g.launches.length).toBeLessThanOrEqual(1)
      if (g.launches[0]?.scored) {
        scored++
        expect(g.launches[0].driveSpeed).toBeGreaterThan(0.4)
      }
    }
    expect(scored).toBeGreaterThanOrEqual(2)
    // A robot that drifts sideways has to point away from where it is going.
    const b = { ...new Game2024({ side }).robot, x: X(side, 2.2), z: SPEAKERS[side].z }
    const still = solveShot(b, side),
      drifting = solveShot({ ...b, vz: 1.2 }, side)
    expect(drifting.reachable).toBeTrue()
    expect(Math.sin(drifting.yaw - still.yaw) * (side === 'blue' ? 1 : -1)).toBeGreaterThan(0.05)
    // Flywheels this size cannot reach the Speaker from out here.
    const far = new Game2024({ side, mode: 'manual', traffic: false })
    place(far, far.home.lead, { x: X(side, 5), z: 1.5 })
    far.step(1.5, { aim: true, shoot: true })
    expect(far.solution.reachable).toBeFalse()
    expect(far.held?.state).toBe('held')
    expect(far.launches).toHaveLength(0)
  }
}, 60_000)

test('Auto shoots on the move and stages midfield passes without dispensing Source Notes', () => {
  const g = new Game2024({ seed: 51, homeDefense: 'double', defense: 'steal', equalRobots: true })
  g.step(15)
  expect(g.notes).toHaveLength(11 + 6)
  expect(
    g.launches.some((l) => l.player === '1414' && l.driveSpeed > 1 && l.scored === 'speaker'),
  ).toBeTrue()
  expect(g.supplyPasses).toBeGreaterThanOrEqual(4)
  expect(g.received).toBeGreaterThan(0)
  expect(g.match.counts.autoSpeaker).toBeGreaterThan(4)
})

test('the far Source feeds 1414 repeatedly as P1 cleans up', () => {
  const g = new Game2024({ side: 'red', role: 'passer', seed: 51, defense: 'off' })
  skipTo(g, 15.2)
  let toStation = 0,
    atStation = false
  for (let i = 0; i < 200; i++) {
    g.step(0.25)
    const near = X(g.side, g.robot.x) > 13 && g.robot.z > 5.3
    if (near && !atStation) toStation++
    atStation = near
  }
  expect(toStation).toBeGreaterThan(3)
  expect(g.passes).toBeGreaterThan(3)
  expect(g.supplyPasses).toBeGreaterThan(3)
  expect(g.received).toBeGreaterThan(1)
  expect(g.launches.some((l) => l.player === 'P1' && l.scored)).toBeTrue()
}, 400_000)

test('match rotation resets the world and varies traffic reproducibly while keeping driver choices', () => {
  const g = new Game2024({ seed: 0, side: 'red', mode: 'manual', defense: 'flex' })
  g.autoAmplify = false
  g.step(1)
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
  third.step(2)
  repeat.step(2)
  expect(third.peers.slice(2)).not.toEqual(g.peers.slice(2))
  expect(third.peers).toEqual(repeat.peers)
  expect(new Game2024({ traffic: false }).nextMatch().role).toBe('cleanup')
}, 60_000)

test('errors repeat for a seed, and a pilot trusts a close look without contact most', () => {
  const look = (x: number, z: number, impact = 0) => {
    const b = { ...robot, x, z, mass: 52, omega: 0, vx: 0, vz: 0 }
    return shotMargin(b, 'blue', solveShot(b, 'blue'), impact)
  }
  expect(look(1.9, 2.7)).toBe(8)
  expect(look(3, 1.5)).toBeLessThan(8)
  expect(look(2.8, 1.6, 40)).toBeLessThanOrEqual(look(2.8, 1.6))
  expect(look(7, 1)).toBe(0)
  expect(sampleError(3, 100)).toEqual(sampleError(3, 100))
  const draws = Array.from({ length: 200 }, (_, seed) => sampleError(seed, 100))
  for (const axis of ['yaw', 'pitch', 'speed'] as const) {
    const mean = draws.reduce((sum, e) => sum + e[axis], 0) / draws.length
    const spread = Math.sqrt(draws.reduce((sum, e) => sum + e[axis] ** 2, 0) / draws.length)
    expect(Math.abs(mean)).toBeLessThan(0.3 * spread)
    expect(spread).toBeLessThan(0.02)
  }
})

test('empty-wing search leaves the sideline, then breaks off for a newly visible pickup', () => {
  // Solo keeps a teammate's inbound preload from ending the empty search.
  const g = new Game2024({ traffic: false })
  clearFloor(g)
  clear(g, g.held!)
  g.step(1)
  expect(g.action).toBe('Search for Notes')
  expect(Math.hypot(g.robot.vx, g.robot.vz)).toBeGreaterThan(0.8)
  const n = lay(g, { x: 4.8, z: 1.5 })
  g.step(0.25)
  expect(g.action).toBe('Collect Note ' + (n.id + 1))
})

test('a raid leaves the Source, Source pressure waits at it, and offense still plays without defense', () => {
  for (const defense of ['raid', 'source', 'off'] as const) {
    const g = new Game2024({ seed: 1414, defense, equalRobots: true })
    skipTo(g, 15.2)
    const actions = new Set<string>()
    for (let i = 0; i < 150; i++) {
      g.step(0.2)
      g.away!.actions.forEach((a) => actions.add(a))
      for (const team of [g.home, g.away!])
        expect(team.defense.filter((d) => d.active).length).toBeLessThanOrEqual(1)
    }
    expect(actions.has('Block Source')).toBe(defense === 'source')
    expect(actions.has('Enter wing') || actions.has('Steal') || actions.has('Shadow')).toBe(
      defense === 'raid',
    )
    expect(g.away!.passes).toBeGreaterThan(1)
    expect(g.nextMatch().defense).toBe(defense)
  }
}, 600_000)

test('each traffic shooter follows its own mechanism on either alliance', async () => {
  const { Scene, Group } = await import('three')
  const { createTraffic } = await import('../src/2024/renderer/arena')
  const scene = new Scene()
  const traffic = createTraffic(scene)
  const robots = scene.getObjectByName('Match traffic')!.children
  for (const side of sides) {
    const g = new Game2024({ seed: 51, side })
    g.step(1.1)
    traffic.update(capture(g, 'speaker', 1, ''))
    expect(robots.length).toBe(5)
    for (const [i, p] of g.peerPlayers.entries()) {
      const model = robots[i]
      const arm = model.children.find((o) => o instanceof Group)!
      expect(model.name).toContain(p.side)
      expect(arm.position.toArray()).toEqual([...cad.shooterPivot])
      expect(arm.rotation.z).toBeCloseTo(cad.pitch - p.pitch, 8)
      // It stands where the engine has it, lean and all.
      const { position } = p.robot.link('base')
      position.forEach((v, k) => expect(model.position.getComponent(k)).toBeCloseTo(v, 8))
    }
  }
})
