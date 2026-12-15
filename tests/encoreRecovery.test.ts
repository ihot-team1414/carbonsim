import { expect, test } from 'bun:test'
import { Game2024 } from '../src/2024/game'
import { sides, sign, X, POST_HALF, STAGES } from '../src/2024/field'
import { sampleExit } from '../src/2024/notes'
import { defaultLimits, DriveWorld } from '../shared/physics'
import { STEP_SECONDS } from '../shared/sim'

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

test('robot handicap follows the chassis through switches, scales real drive dynamics and release spread', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'adaptive', defense: 'double' })
    const players = [...g.home.players, ...g.away!.players]
    const lineup = players.map((p) => p.performance)
    g.home.players.forEach((p) => (p.held = undefined))
    expect(g.home.counter('steal')).toBeTrue()
    expect(players.map((p) => p.performance)).toEqual(lineup)
    expect(lineup.map((p) => p.pace)).toEqual([1, 1, 0.8, 1.12, 1.12, 1.12])
    for (const p of players) {
      const world = new DriveWorld({ bounds: [-50, 50, -50, 50] })
      world.setDrive(p.body, p.performance)
      p.command = { vx: defaultLimits.maxSpeed }
      const step = (dt: number) => world.step([p.body], [p.request()], dt)
      step(STEP_SECONDS)
      expect(p.body.vx / STEP_SECONDS).toBeCloseTo(
        defaultLimits.acceleration * p.performance.pace,
        6,
      )
      step(2.5)
      expect(p.body.vx).toBeGreaterThan(4.8 * p.performance.pace)
      expect(p.body.vx).toBeLessThanOrEqual(defaultLimits.maxSpeed * p.performance.pace + 1e-6)
      for (const aim of ['pass', 'speaker', 'amp'] as const) {
        const q = sampleExit(51, 103, p.body, aim, 10, p.performance.precision)
        const base = sampleExit(51, 103, p.body, aim, 10)
        for (const axis of ['yaw', 'pitch', 'speed'] as const)
          expect(q[axis] / base[axis]).toBeCloseTo(
            p === players[2] ? 1.25 : p.side !== side ? 0.75 : 1,
            9,
          )
      }
    }
  }
})

test('a sustained push into a real Stage foot triggers one latched retreat without a rival hit', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'single' })
    const runner = game.home.passers[0],
      p = runner.player,
      b = p.body
    const post = STAGES[game.away!.side].posts[0]
    const dir = sign(side)
    const start = post.x + dir * (POST_HALF + b.half)
    Object.assign(b, { x: start, z: post.z, yaw: side === 'blue' ? 0 : Math.PI })
    const push = { vx: -3 * dir, vz: 0, omega: 0 }
    const run = (ticks: number, manual = false) => {
      for (let i = 0; i < ticks; i++) {
        game.world.step(
          [b],
          [p.request()],
          STEP_SECONDS,
          () => {
            throw Error('unexpected robot hit')
          },
          (_, wheels) => p.load.sample(wheels),
        )
        p.advance(STEP_SECONDS, game.notes, manual, false, false)
      }
    }
    p.command = push
    run(72, true)
    expect(p.load.seconds).toBe(0)
    run(18)
    expect(p.load.torque).toBeGreaterThan(3)
    expect(p.load.current).toBeGreaterThan(20)
    expect(p.load.pullback(30.1, side, b)).toBeUndefined()
    run(48)
    expect(b.x).toBeCloseTo(start, 4)
    expect(p.load.seconds).toBeGreaterThan(0.34)
    p.command = runner.command(30.37, true, false, 'shared')
    expect(runner.action).toBe('Back off · drive load')
    expect(dir * p.command.vx!).toBeGreaterThan(1.5)
    expect(p.command.shoot).toBeFalsy()
    const goal = runner.path.at(-1)
    run(45)
    p.command = runner.command(30.62, true, false, 'shared')
    expect(runner.path.at(-1)).toEqual(goal)
    run(68)
    expect((b.x - start) * dir).toBeGreaterThan(0.55)
    expect(p.load.seconds).toBe(0)
    runner.command(31.01, true, false, 'shared')
    expect(runner.action).not.toBe('Back off · drive load')
  }
})

test('normal launch current, braking and short pushes do not cause a pullback', () => {
  const game = new Game2024({ role: 'passer', homeDefense: 'double' })
  for (const p of [game.home.lead, game.home.players[2], game.away!.lead]) {
    const b = p.body,
      world = new DriveWorld({ bounds: [-10, 10, -10, 10] })
    world.setDrive(b, p.performance)
    Object.assign(b, { x: 6, z: 6, yaw: 0 })
    let peak = 0
    for (let i = 0; i < 250; i++) {
      p.command = { vx: i < 100 ? 4 : -4 }
      world.step([b], [p.request()], STEP_SECONDS, undefined, (_, wheels) => p.load.sample(wheels))
      p.advance(STEP_SECONDS, game.notes, false, false, false)
      peak = Math.max(peak, p.load.torque)
      expect(p.load.pullback(45 + i * STEP_SECONDS, p.side, b)).toBeUndefined()
    }
    expect(peak).toBeGreaterThan(3)
    expect(p.load.seconds).toBe(0)
  }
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

test('two-pass opening stages both outer pairs from legal release positions on both colors', () => {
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
    g.step(15)
    const passes = g.launches.filter((l) => l.target === 'pass')
    expect(passes.every((l) => l.zone === 'Home wing')).toBeTrue()
    expect(passes.slice(0, 2).every((l) => l.time < 2 && l.driveSpeed > 0.5)).toBeTrue()
    expect(passes.filter((l) => l.player === 'P1').map((l) => l.id)).toEqual([12, 10, 9])
    expect(passes.filter((l) => l.player === 'P2').map((l) => l.id)).toEqual([13, 6, 7])
    expect(g.referee.calls.filter((c) => c.side === side)).toHaveLength(0)
    expect(
      g.away!.launches.some((l) => l.target === 'pass' && [6, 7, 9, 10].includes(l.id)),
    ).toBeFalse()
    expect(g.notes).toHaveLength(17)
  }
}, 15000)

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
