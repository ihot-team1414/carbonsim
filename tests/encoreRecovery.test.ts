import { expect, test } from 'bun:test'
import { sides, sign, X, POST_HALF, STAGES } from '../src/2024/field'
import { defaultLimits } from '../shared/physics'
import { sampleError } from '../src/2024/notes'
import { clearFloor, Game2024, place, run } from './encoreSetup'

test('a double passer sees a block before contact, respects a loaded teammate and commits to the clear lane', () => {
  for (const side of sides)
    for (const reserved of [false, true]) {
      const g = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'steal' })
      const [runner, mate] = g.home.passers,
        guard = g.away!.designatedDefender!
      Object.assign(g.robot, { x: X(side, 13.72), z: 7.32 })
      Object.assign(guard.body, { x: X(side, 10.76), z: 7.41 })
      Object.assign(mate.player.body, { x: X(side, reserved ? 12.25 : 9.85), z: 4.22 })
      runner.observe(27, mate.player, [guard])
      guard.body.z = 1.6
      const cmd = (t: number) => runner.command(t, true, false, 'shared')
      cmd(27.07)
      expect(runner.path.at(-1)!.z).toBeGreaterThan(7)
      cmd(27.09)
      expect(g.home.lead.impact).toBe(0)
      expect(runner.action === 'Cut under Stage').toBe(!reserved)
      expect(runner.path.at(-1)!.z).toBeLessThan(6.5)
      const chosen = runner.path.at(-1)
      runner.observe(27.1, mate.player, [guard])
      cmd(27.21)
      expect(runner.path.at(-1)).toEqual(chosen)
      expect(g.insight.options.some((p) => p.chosen)).toBeTrue()
      expect(g.insight.options.some((p) => !p.chosen)).toBeTrue()
    }
})

test('a stalled loaded passer backs away from the measured guard and gets a turn window on both colors', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'steal' })
    const [runner, partner] = game.home.passers,
      guard = game.away!.designatedDefender!
    Object.assign(game.robot, { x: X(side, 9.35), z: 7.47, yaw: side === 'blue' ? 2.58 : 0.56 })
    Object.assign(guard.body, { x: X(side, 10.44), z: 7.44 })
    runner.player.impact = 89
    const tick = (t: number) => {
      runner.observe(t, partner.player, [guard])
      return runner.command(t, true, false, 'shared')
    }
    expect(tick(30).aim).toBeTrue()
    tick(30.4)
    const away = tick(30.59)
    expect(runner.action).toBe('Make room to turn')
    expect(away.vx! * sign(side)).toBeLessThan(-1.5)
    expect(tick(30.9).vz!).toBeLessThan(-1)
    tick(31.18)
    // Still blocked, even the next guard observation cannot extend the escape.
    expect(tick(31.31).aim).toBeTrue()
    expect(tick(31.89).shoot).toBeTrue()
    expect(runner.action).toBe('Pass to wing')
  }
})

test('a loaded mark cannot bypass the open-floor reset in coordinated rail defense', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'defender', homeDefense: 'steal', defense: 'double' })
    const guard = game.home.defense[1],
      rivals = game.away!.players
    game.home.lead.held = undefined
    Object.assign(game.robot, { x: X(side, 6.1), z: 7.44 })
    Object.assign(rivals[2].body, { x: X(side, 7.19), z: 7.47 })
    const tick = (time: number) => {
      guard.observe(time, rivals)
      return guard.command(time, true)
    }
    tick(30)
    tick(30.1)
    expect(guard.action).toBe('Cut off pass')
    tick(32.8)
    expect(guard.action).toBe('Reset passing lane')
    tick(34)
    expect(guard.action).toBe('Cut off pass')
  }
})

test('an empty hunter leaves rather than orbiting, even after interruptions or repeated Amp yields', () => {
  for (const side of sides)
    for (const start of [30, 118, 132]) {
      const game = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
      const [runner] = game.home.passers
      runner.player.held = undefined
      Object.assign(game.robot, { x: X(side, 13.1), z: 1.42 })
      const tick = (t: number) =>
        runner.command(t, false, true, 'solo', game.match, false, false, undefined, 5)
      tick(start)
      const target = runner.path.at(-1)
      game.robot.z = 2.14
      tick(start + 0.2)
      expect(runner.path.at(-1)).toEqual(target)
      runner.resumeAfterDefense()
      tick(start + 1.8)
      expect(runner.wantsSource).toBeTrue()
      expect(runner.action).toBe('Cross for supply')
      const stuck = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
      const [p, partner] = stuck.home.passers
      const scorer = stuck.away!.lead
      Object.assign(scorer.body, { x: X(side, 14.53), z: 0.92 })
      p.player.held = undefined
      Object.assign(p.player.body, { x: X(side, 13.05), z: 1.42 })
      for (let i = 0; i <= 52; i++) {
        const t = start + i / 10
        p.observe(t, partner.player, [scorer])
        p.command(t, false, true, 'solo', stuck.match, false, false, undefined, 5)
      }
      expect(p.wantsSource).toBeTrue()
      expect(p.action).not.toBe('Give Amp room')
    }
})

test('each drive package stays with its chassis through switches and reaches its own speed', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'adaptive', defense: 'double' })
    const { players } = g
    const lineup = players.map((p) => p.performance)
    g.home.players.forEach((p) => (p.held = undefined))
    expect(g.home.counter('steal')).toBeTrue()
    expect(players.map((p) => p.performance)).toEqual(lineup)
    expect(lineup.map((p) => p.pace)).toEqual([1, 1, 0.8, 1.12, 1.12, 1.12])
    clearFloor(g)
    const tests = [players[1], players[2], players[3]]
    // Three clear lanes down the field, all driven at full stick.
    const way = sign(side)
    for (const [i, p] of players.entries())
      if (!tests.includes(p)) place(g, p, { x: X(side, 15.4), z: 1 + 1.2 * i }, false)
    for (const [i, p] of tests.entries()) {
      place(
        g,
        p,
        { x: X(side, 3.9), z: [1, 2.1, 6.8][i], yaw: side === 'blue' ? 0 : Math.PI },
        false,
      )
      p.command = { vx: defaultLimits.maxSpeed * way }
    }
    const early: number[] = []
    run(g, 0.5, tests)
    for (const p of tests) early.push(p.body.vx * way)
    run(g, 1.1, tests)
    const late = tests.map((p) => p.body.vx * way)
    for (const [i, p] of tests.entries()) {
      const { pace, limits } = p.performance
      expect(early[i]).toBeGreaterThan(2.1 * pace)
      expect(late[i]).toBeLessThanOrEqual(limits.maxSpeed + 0.05)
      expect(late[i]).toBeGreaterThan(0.9 * limits.maxSpeed)
    }
    expect(late[1]).toBeLessThan(late[0])
    expect(late[2]).toBeGreaterThan(late[0])
  }
  // The same draw is a smaller error for a team with a better tuned robot.
  const [regular, , partner, rival] = new Game2024().players.map((p) => p.performance.precision)
  const base = sampleError(51, 103, regular)
  for (const axis of ['yaw', 'pitch', 'speed'] as const) {
    expect(sampleError(51, 103, partner)[axis] / base[axis]).toBeCloseTo(1.25, 9)
    expect(sampleError(51, 103, rival)[axis] / base[axis]).toBeCloseTo(0.75, 9)
  }
}, 30_000)

test('a sustained push into a real Stage foot triggers one latched retreat without a rival hit', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'single' })
    const runner = game.home.passers[0],
      p = runner.player,
      b = p.body
    const post = STAGES[game.away!.side].posts[0]
    const dir = sign(side)
    const start = post.x + dir * (POST_HALF + b.half)
    clearFloor(game)
    place(game, p, { x: start + 0.01 * dir, z: post.z, yaw: side === 'blue' ? Math.PI : 0 })
    const push = (seconds: number, manual = false) =>
      run(game, seconds, [p], {
        manual,
        impact: () => {
          throw Error('unexpected robot hit')
        },
      })
    p.command = { vx: -3 * dir, vz: 0, omega: 0 }
    push(0.4, true)
    expect(p.load.seconds).toBe(0)
    push(0.15)
    expect(p.load.torque).toBeGreaterThan(1.9)
    expect(p.load.current).toBeGreaterThan(20)
    expect(p.load.pullback(30.1, side, b)).toBeUndefined()
    push(0.3)
    // Encore's nose is 4 cm shorter than its square, and the post does not move.
    expect(Math.abs(b.x - start)).toBeLessThan(0.05)
    expect(p.load.seconds).toBeGreaterThan(0.34)
    p.command = runner.command(30.37, true, false, 'shared')
    expect(runner.action).toBe('Back off · drive load')
    expect(dir * p.command.vx!).toBeGreaterThan(1.5)
    expect(p.command.shoot).toBeFalsy()
    const goal = runner.path.at(-1)
    push(0.25)
    p.command = runner.command(30.62, true, false, 'shared')
    expect(runner.path.at(-1)).toEqual(goal)
    push(0.7)
    expect((b.x - start) * dir).toBeGreaterThan(0.3)
    expect(p.load.seconds).toBe(0)
    runner.command(31.34, true, false, 'shared')
    expect(runner.action).not.toBe('Back off · drive load')
  }
})

test('normal launch current, braking and short pushes do not cause a pullback', () => {
  const game = new Game2024({ role: 'passer', homeDefense: 'double' })
  clearFloor(game)
  const tests = [game.home.lead, game.home.players[2], game.away!.lead]
  for (const [i, p] of game.players.entries())
    if (!tests.includes(p)) place(game, p, { x: 15.4, z: 1 + 1.2 * i }, false)
  for (const [i, p] of tests.entries()) place(game, p, { x: 6, z: [1, 2.1, 6.8][i], yaw: 0 }, false)
  let peak = 0
  for (const vx of [4, -4]) {
    for (const p of tests) p.command = { vx }
    run(game, vx > 0 ? 0.55 : 0.85, tests, {
      each: (time) => {
        for (const p of tests) {
          peak = Math.max(peak, p.load.torque)
          expect(p.load.pullback(45 + time, p.side, p.body)).toBeUndefined()
        }
      },
    })
  }
  expect(peak).toBeGreaterThan(1.9)
  for (const p of tests) expect(p.load.seconds).toBe(0)
})

test('split lanes reserve the return trip through the truss even with no loaded teammate in view', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'passer', homeDefense: 'adaptive', defense: 'single' })
    const [rail, stage] = game.home.passers
    const guard = game.away!.designatedDefender!
    Object.assign(rail.player.body, { x: X(side, 13.72), z: 7.32 })
    Object.assign(stage.player.body, { x: X(side, 9.85), z: 4.22 })
    stage.player.held = undefined
    Object.assign(guard.body, { x: X(side, 10.76), z: 7.41 })
    rail.observe(27, stage.player, [guard])
    rail.command(27.07, true, false, 'split')
    expect(rail.candidates).toHaveLength(0)
    rail.command(27.09, true, false, 'split')
    expect(rail.candidates[0]?.label).toBe('Stage reserved')
    expect(rail.path.at(-1)!.z).toBeGreaterThan(7)
    // Once past the turn the rail passer can still dodge a guard.
    rail.player.body.x = X(side, 12)
    rail.command(27.11, true, false, 'split')
    expect(rail.path.at(-1)!.z).toBeLessThan(6.5)
  }
})

test('the opening passes leave from legal spots on both colors', () => {
  for (const side of sides) {
    const g = new Game2024({
      side,
      seed: 1271,
      role: 'cleanup',
      homeDefense: 'adaptive',
      defense: 'double',
      difficulty: 'overpowered',
      comms: 'noisy',
    })
    g.step(side === 'blue' ? 12 : 3)
    const passes = g.launches.filter((l) => l.target === 'pass')
    expect(passes.every((l) => l.zone === 'Home wing')).toBeTrue()
    const by = (name: string) => passes.filter((l) => l.player === name).map((l) => l.id)
    expect(by('P1')[0]).toBe(12)
    expect(by('P2')[0]).toBe(13)
    if (side === 'blue') {
      // Each lane owns an outer center Note.
      expect(by('P1')[1]).toBe(10)
      expect(by('P2')[1]).toBe(6)
      expect(g.notes).toHaveLength(17)
    }
    expect(g.referee.calls.filter((c) => c.side === side)).toHaveLength(0)
  }
}, 200_000)

test('a rail-side guard can push us into the protected Stage even if the guard is outside it', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'single' })
    const [runner, mate] = g.home.passers
    const guard = g.away!.designatedDefender!
    Object.assign(g.robot, { x: X(side, 11.2), z: 6.84, vz: -1.5 })
    Object.assign(guard.body, { x: X(side, 10.28), z: 7.32 })
    runner.observe(129.1, mate.player, [guard])
    const command = (t: number) => runner.command(t, true, false, 'split')
    command(129.17)
    expect(runner.action).not.toBe('Yield at Stage')
    const yieldNow = command(129.19)
    expect(runner.action).toBe('Yield at Stage')
    expect(yieldNow.vx! * sign(side)).toBeGreaterThan(0)
    expect(yieldNow.vz!).toBeGreaterThan(0)
    expect(yieldNow.shoot).toBeFalsy()
  }
})

test('late suppliers preserve a feed, stop asking for deliveries and leave separate routes to Park', () => {
  for (const side of sides) {
    const game = new Game2024({ side, homeDefense: 'double', role: 'cleanup' })
    const [stage, rail] = game.home.passers
    Object.assign(stage.player.body, { x: X(side, 10), z: 7.45 })
    Object.assign(rail.player.body, { x: X(side, 13), z: 7.32 })
    const tick = (time: number) => {
      for (const passer of [stage, rail]) passer.command(time, true, false, 'split')
    }
    stage.player.held = undefined
    tick(139)
    expect(stage.action).toBe('Return for Park')
    expect(stage.wantsSource).toBeFalse()
    expect(rail.action).not.toBe('Return for Park')
    rail.player.held!.state = 'feed'
    tick(142)
    expect(rail.action).not.toBe('Return for Park')
    rail.player.held = undefined
    tick(142.2)
    expect(rail.action).toBe('Return for Park')
    for (const p of [stage, rail]) Object.assign(p.player.body, p.path.at(-1))
    tick(146)
    for (const p of [stage, rail]) {
      expect(p.action).toBe('Clear climb lane')
      Object.assign(p.player.body, p.path.at(-1))
    }
    tick(149)
    for (const p of [stage, rail]) {
      expect(p.action).toBe('Park at Stage')
      Object.assign(p.player.body, p.path.at(-1))
    }
    game.match.elapsed = 149
    game.match.tick(1, game.robot, [stage.player.body, rail.player.body])
    expect(game.match.parks).toBe(2)
  }
})
