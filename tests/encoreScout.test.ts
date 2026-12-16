import { expect, test } from 'bun:test'
import { Match2024 } from '../src/2024/rules'
import { Game2024 } from '../src/2024/game'
import { sides, X, type Alliance } from '../src/2024/field'
import { lockAt, StrategyScout } from '../src/2024/scout'
import { rolesFor, strategies, trained, type Strategy } from '../src/2024/strategy'

// Physical sightings only. Permute the jerseys and use a separate
// teammate's range for the guard on the opposite wing.
function view(side: Alliance, play: Strategy) {
  const xy = (x: number, z: number) => ({ x: X(side, x), z })
  const guard = { body: xy(11, 7) }
  const rail = { body: xy(7.3, 7.4), held: true }
  const stage = { body: xy(3, 5.2), held: true }
  const raid = { body: xy(3, 1.6) }
  const scorer = { body: xy(14, 1) }
  const rivals =
    play === 'double'
      ? [stage, scorer, rail]
      : play === 'steal'
        ? [raid, scorer, guard]
        : [rail, scorer, guard]
  return { team: [xy(3, 2), xy(14, 6)], rivals }
}
function watch(s: StrategyScout, v: ReturnType<typeof view>, start: number, end: number) {
  for (let i = start * 20 + 1; i <= end * 20; i++) {
    s.observe(i / 20, v.team, v.rivals)
    s.update(i / 20 + 0.08)
  }
}
test('scouting sees only delivered Teleop frames, with one vote per exposure and two visible robots', () => {
  const s = new StrategyScout('blue')
  const v = view('blue', 'double')
  watch(s, v, 0, 15)
  s.update(20)
  expect(s.estimate).toBeUndefined()
  for (let i = 0; i < 200; i++) {
    s.observe(20, v.team, v.rivals)
    s.update(20.08)
  }
  expect(s.recommendation(20.08)).toBeUndefined()
  const hidden = view('blue', 'steal')
  hidden.team.pop()
  Object.defineProperty(hidden.rivals[2], 'held', {
    get() {
      throw Error('Read hidden possession')
    },
  })
  watch(s, hidden, 21, 29)
  expect(s.estimate).toBeUndefined()
  const complete = new StrategyScout('blue')
  const report = view('blue', 'steal')
  watch(complete, report, 15, 19)
  for (let i = 381; i <= 400; i++) {
    complete.observe(i / 20, report.team, report.rivals)
    complete.update(i / 20)
  }
  report.rivals[0].body.x = 15
  complete.update(20.079)
  expect(complete.estimate).toBeUndefined()
  complete.update(20.08)
  expect(complete.estimate).toBe('steal')
  complete.update(20.5)
  expect(complete.recommendation(20.5)).toBeUndefined()
  complete.update(26)
  expect(complete.estimate).toBeUndefined()
})

test('either alliance counters two passers with a guard, a lone passer with stealing and cyclers with two passers', () => {
  const expected = { double: 'single', single: 'steal', steal: 'double' } as const
  for (const side of sides)
    for (const strategy of strategies)
      for (const offset of [0, 1, 2]) {
        const s = new StrategyScout(side)
        const v = view(side, strategy)
        v.rivals.push(...v.rivals.splice(0, offset))
        watch(s, v, 15, 23)
        expect(s.estimate).toBe(strategy)
        expect(s.recommendation(23.08)?.plan).toBe(expected[strategy])
      }
})

test('a short supply detour keeps the raid read, a sustained change earns a new counter after cooldown', () => {
  const s = new StrategyScout('red')
  const raid = view('red', 'steal'),
    supply = view('red', 'single')
  watch(s, raid, 15, 24)
  s.switches.push(s.recommendation(24.08)!)
  watch(s, supply, 24, 27)
  expect(s.estimate).toBe('steal')
  watch(s, supply, 27, 35)
  expect(s.estimate).toBe('single')
  expect(s.recommendation(35.08)).toBeUndefined()
  watch(s, supply, 35, 37)
  expect(s.recommendation(37.08, 10)).toBeUndefined()
  expect(s.recommendation(37.08, 9)?.plan).toBe('steal')
  watch(s, raid, 37, 46)
  expect(s.recommendation(46.08)?.plan).toBe('double')
  watch(s, raid, 46, lockAt)
  expect(s.recommendation(lockAt + 0.08)).toBeUndefined()
})

test('a guard chasing past midfield must enter the supply wing before counting as another passer', () => {
  const s = new StrategyScout('blue')
  const v = view('blue', 'single')
  watch(s, v, 15, 23)
  expect(s.estimate).toBe('single')
  v.rivals[2].body.x = 7
  watch(s, v, 23, 25)
  expect(s.estimate).toBe('single')
  v.rivals[2].body.x = 4
  watch(s, v, 25, 27)
  expect(s.estimate).toBe('double')
  const call = s.recommendation(27.08)
  expect(call?.plan).toBe('single')
  // While the team is finishing a feed, the report goes blind. Even
  // with the last estimate displayed, it can no longer authorize a change.
  v.team.length = 0
  watch(s, v, 27, 28)
  expect(s.estimate).toBe('double')
  expect(s.recommendation(28.08)).toBeUndefined()
})

test('a counter keeps the roster, Note inventory and match while waiting out feeds and pins', () => {
  for (const [slot, role] of rolesFor('double').entries()) {
    const g = new Game2024({ role, homeDefense: 'adaptive', defense: 'double' })
    const h = g.home,
      m = g.match
    const roster = h.players.map((p) => p.body)
    const guard = h.passers.find((p) => p.player.body.z === 5.4)!.player
    const runner = h.passers.find((p) => p.player !== guard)!.player
    const n = runner.held
    m.elapsed = 38
    m.charge = 1
    expect(h.counter('steal')).toBeFalse()
    guard.held!.state = 'floor'
    guard.held = undefined
    h.cleanup.held!.state = 'feed'
    expect(h.counter('steal')).toBeFalse()
    h.cleanup.held!.state = 'held'
    guard.pinCount = { started: 37, seconds: 0 }
    expect(h.counter('steal')).toBeFalse()
    guard.pinCount = undefined
    h.passers[0].screens = 3
    for (const next of ['steal', 'single', 'double', 'single'] as const) {
      expect(h.counter(next)).toBeTrue()
      expect(h.role).toBe(rolesFor(next)[slot])
      expect(h.designatedDefender).toBe(next === 'double' ? undefined : guard)
      expect(h.policy).toBe(trained[next])
      expect(g.match).toBe(m)
      expect(g.match.charge).toBe(1)
      expect(runner.held).toBe(n)
      expect(g.screens).toBe(3)
      h.players.forEach((p, i) => expect(p.body).toBe(roster[i]))
    }
    const next = g.nextMatch()
    expect(next.homeDefense).toBe('adaptive')
    expect(next.home.tactic).toBe('double')
    expect(next.home.policy).toBe(trained.double)
    expect(next.role).toBe(rolesFor('double')[(slot + 1) % 3])
    expect(next.scout!.estimate).toBeUndefined()
  }
})

test('live drive holds the lineup and releases control to a fresh read', () => {
  const g = new Game2024({
    homeDefense: 'adaptive',
    defense: 'single',
    role: 'stage',
    mode: 'manual',
  })
  // Give the scout evidence different from the configured opponent.
  watch(g.scout!, view('blue', 'double'), 15, 45)
  g.match.elapsed = 45.08
  g.held!.state = 'floor'
  g.home.lead.held = undefined
  g.step(1 / 180, { vx: 1.4 })
  expect(g.home.lead.command.vx).toBe(1.4)
  expect(g.home.tactic).toBe('double')
  g.mode = 'auto'
  g.step(1 / 180)
  expect(g.home.tactic).toBe('single')
  expect(g.home.role).toBe('defender')
  expect(g.scout!.switches).toHaveLength(1)
  expect(new Game2024({ homeDefense: 'adaptive', traffic: false }).scout).toBeUndefined()
  expect(new Game2024({ homeDefense: 'double', defense: 'adaptive' }).scout).toBeUndefined()
})

test('a productive relay earns another cycle, a short burst or a lost race returns to the live read', () => {
  const scout = new StrategyScout('blue')
  const match = new Match2024()
  const frame = view('blue', 'single')
  watch(scout, frame, 15, 32)
  const plan = (elapsed: number, margin = 0) => {
    match.elapsed = elapsed
    scout.checkSupply(match, margin, 'double')
    return scout.plan
  }
  expect(plan(32)).toBe('double')
  match.charge = 2
  match.amplify()
  match.scoreNote('speaker')
  match.scoreNote('speaker')
  expect(plan(36, -30)).toBe('double')
  match.scoreNote('speaker')
  expect(plan(42, -18)).toBe('double')
  expect(plan(43, -19)).toBe('steal')
  expect(plan(57)).toBe('double')
  expect(plan(58)).toBe('steal')
  match.charge = 2
  match.amplify()
  match.scoreNote('speaker')
  expect(plan(68)).toBe('steal')
  expect(scout.recommendation(68)).toBeUndefined()
})

test('the Stage passer finishes the opening relay, then rotates against passing lineups if no window starts', () => {
  for (const [defense, plan] of [
    ['double', 'single'],
    ['single', 'steal'],
    ['steal', 'double'],
  ] as const) {
    // This control isolates the scout's opening timer with uninterrupted
    // passing lanes. A detour to steal can temporarily hide a passer.
    // Keep the hunter visible through the decision at 44 s. In 1414's
    // steal opening it visits the Source and the read changes at 42 s.
    const seed = defense === 'steal' ? 1415 : 1414
    const options = { role: 'stage', defense, seed, passPolicy: 'original' } as const
    const g = new Game2024({ ...options, homeDefense: 'adaptive' })
    // Leave the charge unspent so the opening trial expires without a burst.
    g.autoAmplify = false
    const fixed = new Game2024({ ...options, homeDefense: 'double' })
    for (const game of [g, fixed]) game.step(19)
    expect(g.robot).toEqual(fixed.robot)
    expect(g.launches).toEqual(fixed.launches)
    expect(g.scout!.estimate).toBeUndefined()
    g.step(14)
    expect(g.scout!.estimate).toBe(defense)
    expect(g.home.tactic).toBe('double')
    expect(g.home.designatedDefender).toBeUndefined()
    expect(g.scout!.switches).toHaveLength(0)
    g.step(13)
    expect(g.match.windows).toHaveLength(0)
    expect(g.home.tactic).toBe(plan)
    expect(g.away!.tactic).toBe(defense)
    expect(g.home.designatedDefender).toBe(plan === 'double' ? undefined : g.home.lead)
    expect(g.role).toBe('stage')
    expect(g.home.role).toBe(plan === 'double' ? 'stage' : 'defender')
    expect(g.scout!.switches).toHaveLength(plan === 'double' ? 0 : 1)
  }
}, 30000)

test('a two-passer race tolerates a short deficit and a lost window while ahead', () => {
  const s = new StrategyScout('blue')
  const v = view('blue', 'steal')
  watch(s, v, 15, 23)
  s.assess(23.08, 'double', 30, 31, -1)
  watch(s, v, 23, 42)
  s.assess(42.08, 'double', 31, 48, -17)
  expect(s.plan).toBe('double')
  watch(s, v, 42, 54)
  s.assess(54.08, 'double', 56, 65, -9)
  expect(s.plan).toBe('double')
  watch(s, v, 54, 85)
  s.assess(85.08, 'double', 58, 88, 1)
  expect(s.plan).toBe('double')
  watch(s, v, 85, 116)
  s.assess(116.08, 'double', 82, 128, -15)
  expect(s.plan).toBe('single')
  expect(s.reason).toContain('scoring race')
})

test('a hunt survives a small deficit and reconsiders a sustained loss after two rotations', () => {
  for (const margin of [-1, 1]) {
    const s = new StrategyScout('red')
    const v = view('red', 'single')
    watch(s, v, 15, 23)
    s.assess(23.08, 'steal', 37, 32, 5)
    watch(s, v, 23, 34)
    s.assess(34.08, 'steal', 40, 42, margin)
    expect(s.plan).toBe('steal')
    watch(s, v, 34, 36)
    s.assess(36.08, 'steal', 45, 46, margin)
    expect(s.plan).toBe('steal')
    watch(s, v, 36, 54)
    s.assess(54.08, 'steal', 48, 63, margin * 15)
    expect(s.plan).toBe('steal')
    watch(s, v, 54, 56)
    s.assess(56.08, 'steal', 49, 64, margin * 15)
    expect(s.plan).toBe(margin < 0 ? 'double' : 'steal')
  }
})

test('a stalled guard lineup restores two suppliers, then resets when the read changes', () => {
  for (const read of ['double', 'single'] as const) {
    const s = new StrategyScout('blue')
    const v = view('blue', read)
    watch(s, v, 15, 23)
    const initial = read === 'double' ? 'single' : 'steal'
    expect(s.plan).toBe(initial)
    s.assess(23.08, initial, 31, 33, -2)
    watch(s, v, 23, 42)
    s.assess(42.08, initial, 36, 48, -12)
    expect(s.plan).toBe('double')
    expect(s.reason).toContain('Supply')
    watch(s, view('blue', read === 'double' ? 'single' : 'double'), 42, 55)
    s.assess(55.08, 'double', 42, 60, -18)
    expect(s.plan).toBe(read === 'double' ? 'steal' : 'single')
    watch(s, v, 55, 68)
    s.assess(68.08, 'double', 50, 64, -14)
    expect(s.plan).toBe(initial)
  }
})

test('a confirmed read can change the call after a losing run, then hold the best observed play', () => {
  const s = new StrategyScout('blue')
  const v = view('blue', 'steal')
  watch(s, v, 15, 23)
  expect(s.plan).toBe('double')
  s.assess(23.08, 'double', 30, 31, -1)
  watch(s, v, 23, 54)
  s.assess(54.08, 'double', 49, 64, -15)
  expect(s.plan).toBe('single')
  s.assess(54.09, 'single', 49, 64, -15)
  watch(s, v, 54, 71)
  s.assess(71.08, 'single', 50, 82, -32)
  expect(s.plan).toBe('single')
  watch(s, v, 71, 73)
  s.assess(73.08, 'single', 50, 83, -33)
  expect(s.plan).toBe('steal')
  s.assess(73.09, 'steal', 50, 83, -33)
  watch(s, v, 73, 93)
  s.assess(93.08, 'steal', 52, 102, -50)
  expect(s.plan).toBe('double')
  watch(s, v, 93, 120)
  s.assess(120.08, 'double', 53, 131, -78)
  expect(s.plan).toBe('double')
})
