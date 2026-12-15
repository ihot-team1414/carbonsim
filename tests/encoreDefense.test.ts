import { expect, test } from 'bun:test'
import { FieldContacts, bumperClearance } from '../shared/physics'
import { Game2024 } from '../src/2024/game'
import { FIELD, SUBWOOFER, TRUSS_FEET, X, sides } from '../src/2024/field'
import { ENDGAME_START } from '../src/2024/rules'
import { Press } from '../src/2024/press'

test('physical Stage feet have local contact normals and empty bounding-box corners', () => {
  const walls = new FieldContacts(FIELD)
  const b = new Game2024().robot
  for (const f of TRUSS_FEET) {
    const range = f.half + b.half
    Object.assign(b, { x: f.x + f.c * range, z: f.z + f.s * range, yaw: f.yaw })
    expect(walls.backed(b, -f.c, -f.s, 1e-5, 0.5)).toBeTrue()
    expect(walls.backed(b, -f.s, f.c, 1e-5, 0.5)).toBeFalse()
    b.x += 0.05 * f.c
    b.z += 0.05 * f.s
    expect(walls.backed(b, -f.c, -f.s, 0.02, 0.5)).toBeFalse()
  }
})

test('press waits for the delivered frame before reacting to possession and respects Amp cover', () => {
  const g = new Game2024({ role: 'defender' })
  const pilot = new Press(17),
    player = g.home.lead,
    scorer = g.away!.cleanup
  player.held = undefined
  Object.assign(player.body, { x: X('red', 2.8), z: 3.7 })
  Object.assign(scorer.body, { x: X('red', 2), z: 2.1 })
  const act = (t: number) => {
    let action = ''
    pilot.command(t, player, (label) => {
      action = label
      return { vx: 0, vz: 0, omega: 0 }
    })
    return action
  }
  pilot.observe(16, player.body, scorer)
  expect(act(16.07)).toBe('Guard Speaker')
  expect(act(16.09)).toBe('Pressure shot')
  scorer.body.z = 0.61
  pilot.observe(16.1, player.body, scorer)
  expect(act(16.17)).toBe('Pressure shot')
  expect(act(16.19)).toBe('Block Amp exit')
})

test('a real kick-plate pin counts, releases for six feet and five seconds, then re-engages', () => {
  for (const side of sides) {
    const g = new Game2024({ side, mode: 'manual' })
    g.home.match.elapsed = g.away!.match.elapsed = 30
    const b = g.robot,
      p = g.away!.designatedDefender!,
      d = p.body
    p.held!.state = 'scored'
    p.held = undefined
    b.x = X(side, SUBWOOFER.depth + b.half)
    d.x = X(side, 2.8)
    d.z = b.z
    g.step(2, { aim: true })
    expect(g.away!.actions[1]).toBe('Pin at Speaker')
    expect(g.referee.pinSeconds(p)).toBeGreaterThan(1)
    expect(g.away!.aimContact).toBeGreaterThan(1)
    g.step(2, { aim: true })
    expect(g.away!.actions[1]).toBe('Release pin')
    expect(bumperClearance(d, b, d.half, b.half)).toBeGreaterThan(1.8288)
    expect(g.referee.pinSignal(p)?.seconds).toBe(0)
    g.step(4.5, { aim: true })
    expect(g.referee.pinSignal(p)?.seconds).toBe(0)
    g.step(0.5, { aim: true })
    expect(g.referee.pinSignal(p)).toBeUndefined()
    expect(g.away!.actions[1]).toBe('Pin at Speaker')
    expect(g.referee.calls).toHaveLength(0)
  }
})

test('1414 can play either color on defense, contest live releases and leave a functioning offense', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'defender', seed: side === 'blue' ? 1414 : 902 })
    const rival = g.away!
    expect(g.home.designatedDefender).toBe(g.home.lead)
    expect(g.nextMatch().role).toBe('defender')
    expect(g.defense).toBe('press')
    const actions = new Set<string>()
    let multi = false,
      premature = false,
      late = false
    for (let i = 0; i < 4500; i++) {
      g.step(1 / 30)
      if (g.time <= 15) premature ||= !!g.home.defender
      if (g.time > ENDGAME_START + 1) late ||= !!g.home.defender
      for (const t of [g.home, rival]) multi ||= t.defense.filter((p) => p.active).length > 1
      if (g.home.defender === '1414') actions.add(g.action)
    }
    expect(multi).toBeFalse()
    expect(premature).toBeFalse()
    expect(late).toBeFalse()
    expect(actions.has('Cut off pickup')).toBeTrue()
    expect(actions.has('Pressure shot')).toBeTrue()
    expect(g.home.aimContact).toBeGreaterThan(5)
    expect(g.home.feedsContested).toBeGreaterThan(0)
    expect(g.supplyPasses).toBeGreaterThan(15)
    expect(
      g.launches.some((l) => l.player === 'P1' && l.scored === 'speaker' && l.time > 15),
    ).toBeTrue()
    expect(rival.match.counts.amplified).toBeGreaterThan(0)
    expect(g.match.phase).toBe('done')
  }
}, 45000)

test('manual drive takes the defensive slot away from the pilot and the opponent setting is independent', () => {
  const g = new Game2024({ role: 'defender', defense: 'off' })
  g.step(22)
  expect(g.home.defender).toBe('1414')
  expect(g.away!.defender).toBeUndefined()
  g.mode = 'manual'
  g.step(0.1, { vx: 1 })
  expect(g.home.defender).toBeUndefined()
  expect(g.home.lead.command.vx).toBe(1)
  g.mode = 'auto'
  g.step(0.1)
  expect(g.home.defender).toBe('1414')
})

test('mixed defense shares one assignment across Source pressure, raids and screens', () => {
  const game = new Game2024({ seed: 1414, defense: 'mixed' })
  const jobs = new Set<string>()
  let most = 0
  for (let i = 0; i < 4500; i++) {
    game.step(1 / 30)
    for (const team of [game.home, game.away!]) {
      const n = team.defense.filter((d) => d.active).length
      const screens = team.actions.filter((a) => a === 'Screen defender').length
      most = Math.max(most, n + screens)
      if (team.defender) jobs.add(team.defender)
    }
  }
  expect(most).toBe(1)
  expect(jobs.has('1414')).toBeTrue()
  expect(jobs.has('P1') || jobs.has('P2')).toBeTrue()
}, 25000)
