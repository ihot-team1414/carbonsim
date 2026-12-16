import { simulationDetails } from './details'
import { stations } from './stations'
import { driveController } from '../../shared/ui/controller'
import { FrameRate } from '../../shared/view/camera'
import { defaultLimits } from '../../shared/physics'
import './style.css'
import './details.css'
import {
  cycleTimes,
  scoreBug,
  clockText,
  secondsText,
  playbackRates,
  runSeed,
  seasonLink,
  showStat,
} from '../../shared/ui'
import {
  cameraMenu,
  cameraTools,
  closeMenus,
  installChrome,
  mountTools,
  showPanel,
} from '../../shared/ui/chrome'
import { icon } from '../../shared/ui/icons'
import {
  acrossCenter,
  fieldZone,
  transferRule,
  pocket,
  onPodium,
  overlaps,
  markingsFor,
  opponent,
} from './zones'
import {
  roleNames,
  roleName,
  isStrategy,
  rolesFor,
  roleFor,
  strategies,
  strategyNames,
  defaultHome,
  openingStrategy,
  defaultRival,
} from './strategy'
import { Game2024, type Aim, type Comms, type Defense, type Role } from './game'
import { createScene, views, type View } from './scene'
import { supplyExit } from './press'
import { lockAt } from './scout'
import { capture, Recording, interval } from './replay'
import { statistics } from './stats'

mountTools()
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const stat = (id: string, value: string | number) => showStat(el(id), String(value))
const pressed = (id: string, on: boolean) => {
  const button = el(id)
  button.classList.toggle('on', on)
  if (button.getAttribute('aria-pressed') !== String(on))
    button.setAttribute('aria-pressed', String(on))
}
const query = new URLSearchParams(location.search)
const rates = [...playbackRates, 4]
let rate = rates.find((r) => r === Number(query.get('speed'))) ?? 1
const guide = el<HTMLDialogElement>('simulationGuide')
const showFrame = simulationDetails(guide)
installChrome(rate, rates, (r) => (rate = r))
seasonLink(el('nextSeason'), '2023 Charged Up', '../', 'Arm Lab.html')
const traffic = input('trafficOn'),
  role = el<HTMLSelectElement>('role'),
  defense = el<HTMLSelectElement>('defense'),
  comms = el<HTMLSelectElement>('comms'),
  difficulty = el<HTMLSelectElement>('difficulty'),
  passVision = el<HTMLSelectElement>('passVision'),
  homeDefense = el<HTMLSelectElement>('homeDefense'),
  alliance = el<HTMLSelectElement>('alliance')
const play = el<HTMLButtonElement>('play'),
  boost = el<HTMLButtonElement>('boost'),
  setup = el<HTMLDialogElement>('setup')
alliance.value = query.get('side') === 'red' ? 'red' : 'blue'
traffic.checked = query.get('traffic') !== '0'
comms.value = query.get('comms') ?? 'noisy'
if (!comms.value) comms.value = 'noisy'
passVision.value = query.get('passVision') === 'previous' ? 'previous' : 'area'
difficulty.value = query.get('difficulty') === 'overpowered' ? 'overpowered' : 'standard'
const requestedRole = query.get('role') as Role | null
for (const mode of strategies) el('matchStrategies').append(new Option(strategyNames[mode], mode))

for (const group of defense.children) {
  const copy = group.cloneNode(true) as HTMLElement
  copy.removeAttribute('id')
  homeDefense.append(copy)
}
homeDefense.querySelector('optgroup')!.prepend(new Option('Adaptive', 'adaptive'))
el('matchStrategies').prepend(new Option('Random · fixed', 'random'))
defense.value = query.get('defense') ?? defaultRival
if (!defense.value) defense.value = defaultRival
const rivalChoice = () => defense.value as Defense | 'random'
const rival = rivalChoice()
homeDefense.value =
  query.get('homeDefense') ??
  (rival !== 'random' && !isStrategy(rival)
    ? rival
    : requestedRole === 'cycler' || requestedRole === 'defender' || !traffic.checked
      ? defaultHome(requestedRole ?? 'cleanup')
      : 'adaptive')
if (!homeDefense.value) homeDefense.value = 'adaptive'
// Legacy Defender links against a non-defending drill still assign 1414
// to Full pressure while keeping the requested opponent.
const homeChoice = () => homeDefense.value as Defense | 'adaptive'
if (requestedRole === 'defender' && rolesFor(openingStrategy(homeChoice())).length === 2)
  homeDefense.value = 'press'
function setRoles(choice: Defense | 'adaptive', preferred: string) {
  const mode = openingStrategy(choice)
  const jobs = rolesFor(mode)
  role.replaceChildren(...jobs.map((job) => new Option(roleName(mode, job), job)))
  role.value = roleFor(mode, preferred)
}
setRoles(homeChoice(), requestedRole ?? 'cleanup')
stat('speedLimit', defaultLimits.maxSpeed + ' m/s')
const makeGame = (seed: number) =>
  new Game2024({
    seed,
    defense: rivalChoice(),
    homeDefense: homeChoice(),
    comms: comms.value as Comms,
    passVision: passVision.value === 'previous' ? 'previous' : 'area',
    difficulty: difficulty.value === 'overpowered' ? 'overpowered' : 'standard',
    role: role.value as keyof typeof roleNames,
    side: alliance.value === 'red' ? 'red' : 'blue',
    mode: query.get('mode') === 'manual' ? 'manual' : 'auto',
    traffic: traffic.checked,
  })
let game = makeGame(runSeed(query)),
  playing = query.get('paused') !== '1',
  matchNumber = 1,
  lastResult = '—',
  goal: Aim = 'speaker',
  amplify = false
game.autoAmplify = query.get('timing') !== 'manual'
const aims: Aim[] = ['speaker', 'amp', 'pass']
const controller = driveController('active')
const { held, axis } = controller
const stick = el('stick')
let horizontal = 0,
  vertical = 0
function releaseStick() {
  horizontal = vertical = 0
  stick.children[0].removeAttribute('style')
}
function moveStick(e: PointerEvent) {
  if (!stick.hasPointerCapture(e.pointerId)) return
  const r = stick.getBoundingClientRect()
  const x = e.clientX - r.left - r.width / 2,
    y = e.clientY - r.top - r.height / 2
  const scale = Math.max(r.width * 0.33, Math.hypot(x, y))
  horizontal = x / scale
  vertical = -y / scale
  stick.querySelector('i')!.style.transform =
    'translate(' + horizontal * r.width * 0.31 + 'px,' + -vertical * r.width * 0.31 + 'px)'
}
stick.onpointerdown = (e) => {
  stick.setPointerCapture(e.pointerId)
  moveStick(e)
}
stick.onpointermove = moveStick
stick.onlostpointercapture = releaseStick
function releaseKeys() {
  controller.clear()
  releaseStick()
}
const shortcuts = [
  [
    'Live drive',
    [
      ['W A S D', 'Move relative to camera'],
      ['Q E', 'Turn'],
      ['F', 'Intake'],
      ['T', 'Cycle Speaker, Amp, Pass'],
      ['Z', 'Aim'],
      ['X', 'Aim and shoot or pass'],
      ['C', 'Climb'],
    ],
  ],
  [
    'Match',
    [
      ['Space', 'Play or pause'],
      ['← →', 'Review five seconds back or ahead'],
      ['End', 'Return to current match'],
      ['J', '1414 thoughts'],
      ['R', 'Restart'],
      ['M', 'Manual amp timing'],
      ['B', 'Amplify'],
      ['5', 'Practice traffic'],
      ['Dbl-click', 'Play or pause'],
      ['\\', 'Driver station'],
    ],
  ],
  [
    'Camera',
    [
      ['6', 'Next view'],
      ['I', 'Intake camera'],
      ['H', 'Follow 1414'],
      ['+ −', 'Zoom'],
      ['L', 'Mechanism labels'],
      ['N P', 'Planned drive and Note paths'],
      ['0', 'Traffic predictions'],
      ['V', 'Match bumpers'],
      ['G', 'Rule zones'],
      ['Shift F', 'Fullscreen'],
    ],
  ],
] as const
el('article').innerHTML = shortcuts
  .map(
    ([title, items]) =>
      '<div class="shortcutGroup"><h3>' +
      title +
      '</h3>' +
      items
        .map(([key, label]) => '<div class="shortcut">' + label + '<kbd>' + key + '</kbd></div>')
        .join('') +
      '</div>',
  )
  .join('')
const metricRows = (id: string, labels: string[]) => {
  el(id).innerHTML = labels
    .map((label) => '<div class="row"><span>' + label + '</span><b></b></div>')
    .join('')
  const values = el(id).querySelectorAll('b')
  return (...data: (string | number)[]) =>
    data.forEach((value, i) => showStat(values[i], String(value)))
}
const wheelLoad = metricRows('allWheels', ['1414', 'P1', 'P2', 'R1', 'R2', 'R3'])
const metrics = metricRows('metrics', [
  'Match',
  'Last result',
  'Score margin',
  'Points earned',
  'Foul points conceded',
  'Foul points received',
  'Defender',
  'Contact during aim',
  'Feeds contested',
  'Alliance Notes',
  'Boosted Speaker',
  'Amplified runs',
  'Last run · shot times',
  '1414 passes',
  'Teammate passes',
  '1414 handoffs',
  'Moving goals',
  'Missed shots',
  'Notes stolen',
  '1414 steals',
  'Screen attempts',
  'Notes staged',
  'Last cycle',
  'Average cycle',
  'Endgame',
])
const rivalStats = metricRows('rivalStats', [
  'Speaker',
  'Boosted Speaker',
  'Amp',
  'Amplification',
  'Passes',
  'Notes stolen',
  'R1 · Cleanup',
  'R2',
  'R3',
  'Foul points received',
  'Defender',
  'Contact during aim',
  'Feeds contested',
])
const readings = metricRows('readings', [
  'Drivetrain',
  'Yaw rate',
  'Mean wheel torque',
  'Mean motor current',
  'Pushing without progress',
  'Shooter pitch',
  'Exit speed',
  'Flight time',
  'Speaker look',
  'Note',
])
const score = scoreBug()
const follow = el<HTMLSelectElement>('follow')
const targets = document.querySelectorAll<HTMLButtonElement>('[data-aim]')
const snapshot = () => capture(game, goal, matchNumber, lastResult)
let current = new Recording(snapshot())
let previous: Recording | undefined
let review: Recording | undefined
let cursor = 0
const displayed = () => (review ? review.at(cursor) : current.head)
const seek = input('seek')
const previousMatch = el<HTMLButtonElement>('previousMatch')
const partners = metricRows('partners', ['P1', 'P2'])
let lastCall: ReturnType<typeof snapshot>['calls'][number] | undefined
const showStatistics = statistics((time) => jump(time))
let jump: (time: number, tape?: Recording) => void
const driveControls = document.querySelectorAll<HTMLButtonElement | HTMLSelectElement>(
  '#controlMode button, #lineup button, #lineup select, #trafficOn',
)
function update() {
  const game = displayed()
  const { goal, matchNumber, lastResult } = game
  const tape = review ?? current
  const reviewing = !!review
  document.body.classList.toggle('reviewing', reviewing)
  el('replayTag').hidden = !reviewing
  for (const control of driveControls)
    if (control.disabled !== reviewing) control.disabled = reviewing
  seek.max = String(tape.head.time)
  seek.value = String(review ? cursor : game.time)
  seek.style.setProperty('--progress', (100 * Number(seek.value)) / (tape.head.time || 1) + '%')
  const stamp = clockText(Math.floor((review ? cursor : game.time) + 1e-8))
  stat('elapsed', stamp)
  seek.setAttribute('aria-valuetext', stamp + ' of ' + clockText(Math.floor(tape.head.time)))
  stat('goLive', reviewing ? 'Go live' : 'Live')
  el<HTMLButtonElement>('goLive').disabled = !reviewing
  el<HTMLButtonElement>('ahead5').disabled = !reviewing || cursor >= tape.head.time
  el<HTMLButtonElement>('back5').disabled = game.time <= 0
  previousMatch.hidden = !previous
  if (previous)
    stat(
      'previousMatch',
      review === previous
        ? 'Return to current match'
        : 'Review match ' + previous.head.matchNumber + ' · ' + current.head.lastResult,
    )
  if (!el('telemetry').hidden) showStatistics(game, tape)
  stat('decisionAction', game.liveDrive ? game.action : game.insight.action || game.action)
  const choices = game.liveDrive ? [] : game.insight.options
  stat(
    'selectedOption',
    choices
      .filter((o) => o.chosen)
      .map((o) => '● ' + o.label)
      .join(' · '),
  )
  stat(
    'otherOptions',
    choices
      .filter((o) => !o.chosen)
      .map((o) => '○ ' + o.label)
      .join('   '),
  )
  el('partners').hidden = !game.traffic
  if (game.traffic) partners(...game.home.actions.slice(1))

  const m = game.match,
    c = m.counts,
    live = game.liveDrive,
    locked = game.mode === 'manual' && !live,
    done = m.phase === 'done'
  const look = game.look
  const speed = Math.hypot(game.robot.vx, game.robot.vz).toFixed(1)
  const times = game.credits,
    n = times.length
  const { average: avg, last } = cycleTimes(times)
  const rival = game.away
  score({
    label: { auto: 'Auto', teleop: 'Teleop', endgame: 'Endgame', done: 'Final' }[m.phase],
    remaining: m.remaining,
    total: m.score,
    average: avg,
    last,
    values: {
      away: rival?.match.score,
      speaker: c.speaker + c.autoSpeaker + c.amplified,
      amp: c.amp + c.autoAmp,
      charge: m.charge + ' / 2',
    },
  })
  el('wheelLoad').hidden = !rival
  if (rival && !el('telemetry').hidden)
    wheelLoad(
      ...[...game.home.players, ...rival.players].map(
        (p) =>
          p.torque.toFixed(2) +
          ' N·m · ' +
          p.current.toFixed(1) +
          ' A · ' +
          p.strain.toFixed(2) +
          ' s',
      ),
    )
  const pressure = (team: typeof game.home) => [
    team.defender ?? '—',
    team.aimContact.toFixed(1) + ' s',
    team.feedsContested,
  ]
  if (rival) {
    const r = rival.match,
      counts = r.counts
    const radio = game.home.radio
    const calls = radio
      ? radio.received
        ? 'Our calls average ' +
          Math.round((1000 * radio.delay) / radio.received) +
          ' ms · ' +
          radio.lost +
          ' of ' +
          radio.sent +
          ' lost.'
        : 'Our calls take 180–480 ms. About 1 in 10 is lost.'
      : game.comms === 'instant'
        ? 'Our calls arrive instantly.'
        : 'Original team coordination.'
    stat(
      'passDetail',
      game.passVision === 'area'
        ? 'Only 1414 predicts the landing point and time. The other five cover a roughly 2 m square until they see the Note on the floor.'
        : 'Both teams can predict landing points and time interceptions. This restores the earlier pass model.',
    )
    stat(
      'radioDetail',
      calls +
        ' ' +
        (rival.perfect
          ? 'Rivals see the whole field and call instantly.'
          : 'Rivals use our call setting.'),
    )
    rivalStats(
      counts.autoSpeaker + counts.speaker + counts.amplified,
      counts.amplified,
      counts.autoAmp + counts.amp,
      r.amplified
        ? r.ampRemaining.toFixed(1) + 's · ' + r.ampShotsLeft + ' left'
        : r.charge + ' / 2',
      rival.passes,
      rival.steals,
      ...rival.actions,
      r.foulPoints,
      ...pressure(rival),
    )
  }
  const { tactic, role: jobSlot } = game.home
  const job = roleName(tactic, jobSlot)
  stat('gridLabel', '1414 · ' + job)
  const third =
    jobSlot === 'cleanup' ? 'P1' : jobSlot === 'passer' || jobSlot === 'cycler' ? 'P2' : '1414'
  const feed =
    jobSlot === 'passer' ? '1414 feeds P1' : jobSlot === 'cleanup' ? 'P2 feeds 1414' : 'P2 feeds P1'
  let plan =
    jobSlot === 'passer' ? '1414 and P2 supply P1 at the Speaker.' : 'P1 and P2 send Notes to 1414.'
  const guardJob = (team: typeof game.home) => {
    if (team === game.home && live && team.lead.designated) return ' is under driver control.'
    if (team.guardSupplying) return ' left the open rail for a Source run.'
    if (m.phase !== 'auto' && !done && team.players.some((p) => p.designated && p.held))
      return ' is bringing a Note back to pass.'
  }
  if (isStrategy(tactic)) {
    if (tactic === 'double') plan = feed + ' from the rail. ' + third + ' passes through the Stage.'
    if (tactic === 'steal') {
      const hunter = game.home.hunter ?? (jobSlot === 'cycler' ? '1414' : 'P2')
      const cleanup = game.home.names.find((n) => n !== third && n !== hunter)
      plan =
        cleanup +
        ' cycles from cleanup. ' +
        hunter +
        ' hunts loose Notes. ' +
        third +
        (guardJob(game.home) ??
          (game.singleRunner
            ? ' guards the rail and follows their passer through the Stage.'
            : ' guards the rail.'))
      if (game.home.ampOwner) plan += ' ' + game.home.ampOwner + ' takes the Amp.'
      if (game.home.contester) plan += ' ' + game.home.contester + ' contests the shot or pickup.'
    }
    if (tactic === 'single')
      plan = feed + '. ' + third + (guardJob(game.home) ?? ' guards the rail passer.')
  } else if (game.home.designatedDefender) {
    let action = 'defends against R1.'
    if (tactic === 'contain') action = 'cuts off passes outside the Source.'
    if (game.home.shift) {
      if (game.time >= supplyExit) action = 'clears the climb lane.'
      else if (game.home.rotating) action = 'joins the relay through the Stage.'
      else if (game.time >= game.home.shift.finish) action = 'returns to pass defense.'
      else action = 'rotates from defense to passing and back.'
    }
    plan = feed + '. ' + third + ' ' + action
  }
  const scout = game.scout
  let opponentPlan = ''
  if (scout && rival && isStrategy(tactic)) {
    const read = scout.estimate
    const change = scout.change
    const label = read ? strategyNames[read] : m.phase === 'auto' ? 'Starts in Teleop' : 'Watching…'
    stat('opponentRead', label)
    stat('livePlan', strategyNames[tactic])
    stat('nextPlan', scout.plan ? strategyNames[scout.plan] : 'Watching…')
    const evidence = {
      double: 'Two robots running the supply lanes.',
      single: 'A loaded runner and a rail guard.',
      steal: 'A rail guard with a roaming cycler.',
    }
    const reason = read ? evidence[read] : 'Watching the Source, rail and receiving lane.'
    let call = change ? 'Switched at ' + secondsText(change) + ' elapsed.' : ''
    if (live) call = 'Live drive holds the lineup.'
    else if (game.time >= lockAt) call = 'Lineup locked for endgame.'
    else if (scout.plan && scout.plan !== tactic)
      call = scout.hold ?? 'Preparing ' + strategyNames[scout.plan] + '.'
    stat('readDetail', [reason, scout.reason, call].filter(Boolean).join(' '))
  } else {
    if (game.defense === 'random' && rival && isStrategy(rival.tactic))
      opponentPlan = ' Rival · ' + strategyNames[rival.tactic] + ' (fixed).'
    if (game.defense === 'double') opponentPlan = ' R2 and R3 feed R1.'
    if (game.defense === 'steal' && rival)
      opponentPlan = ' R1 and R3 cycle. R2' + (guardJob(rival) ?? ' guards the rail.')
    if (game.defense === 'single' && rival)
      opponentPlan = ' R2' + (guardJob(rival) ?? ' marks our rail passer.')
    if (game.defense === 'press') opponentPlan = ' R2 pressures our scorer.'
    if (game.defense === 'contain') opponentPlan = ' R2 challenges our passer.'
    if (rival?.shift && game.time < supplyExit) {
      opponentPlan = rival.rotating ? ' R2 helps R3 pass.' : ' R2 challenges our passer.'
    }
  }
  stat(
    'teamPlan',
    game.traffic
      ? plan + opponentPlan
      : 'Solo practice. Collect at the Source and stage your own passes.',
  )
  stat(
    'gridPoints',
    m.amplified
      ? m.ampRemaining.toFixed(1) + 's · ' + m.ampShotsLeft + ' left'
      : done
        ? 'Final score'
        : m.charge === 2
          ? 'Amp ready'
          : game.autoAmplify
            ? 'Auto timing'
            : 'Manual timing',
  )
  el('gridTotal').classList.toggle('boosted', m.amplified)
  const peerIndex = Number(follow.value)
  const watching = game.peerPlayers[peerIndex]
  const subject = watching ?? game.home.lead
  const owner = subject.side === game.side ? game.home : game.away!
  const slot = owner.players.indexOf(subject)
  const b = subject.body,
    side = subject.side
  const zone = fieldZone(side, b)
  const restriction = transferRule(side, b, m.phase === 'auto')
  const safe =
    pocket(side, b) ??
    (m.phase === 'endgame' || (owner.climb > 0 && subject.climber)
      ? overlaps(b, markingsFor[side].stage)
        ? 'Stage'
        : undefined
      : onPodium(side, b)
        ? 'Podium'
        : undefined)
  const avoid =
    pocket(opponent(side), b) ??
    (m.phase === 'endgame' && overlaps(b, markingsFor[opponent(side)].stage) ? 'Stage' : undefined)
  const pin = subject.pin
  const beyond = m.phase === 'auto' && acrossCenter(side, b)
  const defending = owner.defender === owner.names[slot] && !subject.held
  let hint = 'Pass or shoot'
  if (restriction === 'G414')
    hint = live && !watching ? 'Pass short or carry out' : 'Carry to midfield'
  if (restriction === 'G404') hint = 'Return to your Wing'
  if (defending && subject.designated)
    hint = owner.tactic === 'press' ? 'Guard scorer' : 'Deny passes'
  if ((defending || owner.contester === owner.names[slot]) && owner.tactic === 'steal')
    hint = owner.actions[slot]
  if (subject.designated && owner.guardSupplying && !subject.held) hint = 'Collect at Source'
  if (locked && !watching) hint = 'Controls at Teleop'
  stat('zoneName', zone)
  stat(
    'zoneHint',
    pin
      ? pin.seconds > 0
        ? 'Pin ' + pin.seconds.toFixed(1) + 's · Back away'
        : 'Pin paused · Stay clear'
      : beyond
        ? 'Auto · Avoid opponents'
        : avoid
          ? 'Avoid contact · ' + avoid
          : safe
            ? safe + ' protected · ' + hint
            : hint,
  )
  el('zoneStrip').style.setProperty(
    '--zone-color',
    zone === 'Midfield'
      ? 'var(--mist-200)'
      : (zone === 'Home wing') === (side === 'blue')
        ? '#74bcff'
        : '#ff9caa',
  )
  el('zoneStrip').classList.toggle('hold', !!restriction || !!avoid || !!pin)
  el('zoneStrip').hidden = !input('zonesOn').checked
  const calls = game.calls,
    latest = calls.at(-1)
  el('foulBanner').hidden = !latest || game.time - latest.time > 3
  if (latest)
    stat(
      'foulBanner',
      latest.player +
        ' · ' +
        latest.rule +
        ' ' +
        latest.detail +
        ' · +' +
        latest.points +
        ' ' +
        latest.awarded,
    )
  const log = el('callLog')
  if (lastCall !== latest || log.childElementCount !== calls.length) {
    lastCall = latest
    log.replaceChildren()
    if (!calls.length) log.textContent = 'No penalties'
    for (const c of calls.slice().reverse()) {
      const row = document.createElement('div'),
        points = document.createElement('b')
      row.className = 'row'
      row.textContent =
        c.time.toFixed(1) +
        's · ' +
        c.player +
        (c.other ? ' / ' + c.other : '') +
        ' · ' +
        c.rule +
        ' ' +
        c.detail
      points.textContent = '+' + c.points + ' ' + c.awarded
      row.append(points)
      log.append(row)
    }
  }
  const action = watching
    ? owner.names[slot] + ' · ' + owner.actions[slot]
    : !game.time
      ? live
        ? 'Live drive'
        : 'Auto cycle'
      : game.action
  stat('action', done ? 'Match complete' : action)
  stat(
    'detail',
    done
      ? 'Play again'
      : !watching && live && game.held && game.target === 'speaker' && goal === 'speaker'
        ? look + ' · ' + (game.ready ? 'Ready' : 'Speaker')
        : subject.ready
          ? 'Ready · ' + subject.target
          : subject.speed > 0.1
            ? Math.round((subject.pitch * 180) / Math.PI) +
              '° · ' +
              subject.speed.toFixed(1) +
              ' m/s'
            : subject.held
              ? 'Note aboard'
              : Math.hypot(subject.body.vx, subject.body.vz).toFixed(1) + ' m/s',
  )
  const title = playing ? 'Pause match' : done ? 'Replay match' : 'Play match'
  if (play.ariaLabel !== title) {
    play.ariaLabel = title
    play.innerHTML = icon(playing ? 'Pause' : 'Play')
  }
  if (el('hands').hidden !== (done || reviewing || !live))
    el('hands').hidden = done || reviewing || !live
  const unavailable = reviewing || m.charge < 2 || m.phase === 'auto' || done || m.amplified
  if (boost.disabled !== unavailable) boost.disabled = unavailable
  const target = live ? goal : game.target
  stat('target', goal[0].toUpperCase() + goal.slice(1))
  stat(
    'shoot',
    goal === 'pass'
      ? fieldZone(game.side, game.robot) === 'Opponent wing' && m.phase !== 'auto'
        ? 'Relay'
        : 'Pass'
      : 'Shoot',
  )
  stat('intent', locked ? 'Live at Teleop' : live ? 'Live · T' : 'Auto')
  targets.forEach((btn) => btn.classList.toggle('on', btn.dataset.aim === target))
  pressed('liveMode', live || locked)
  pressed('auto', !live && !locked)
  pressed('timing', !game.autoAmplify)
  pressed('trafficToggle', game.traffic)
  stat(
    'simNote',
    live
      ? 'Hold F to collect. Hold X to ' +
          (goal === 'pass'
            ? 'pass to the marker. In the opposing Wing, relay to midfield or drive out for a longer pass.'
            : goal === 'speaker'
              ? 'lead a Speaker shot while driving.'
              : 'aim and score in the Amp.')
      : locked
        ? 'Live drive starts at Teleop. Switch traffic off for immediate solo control.'
        : jobSlot === 'cycler'
          ? 'Steal a delivery, relay from midfield or score. The quicker loaded cycler takes the Amp.'
          : jobSlot === 'stage'
            ? 'Take the inner Source pickup and pass through the Stage gap. Switch to the outside lane before endgame.'
            : jobSlot === 'defender'
              ? tactic === 'steal'
                ? 'Mark a loaded passer. When the rail stays clear, take a Source trip and pass home.'
                : tactic === 'single'
                  ? 'Mark one passer between the Stage and the rail. If nobody crosses, collect at the Source and pass home.'
                  : tactic === 'flex'
                    ? 'Guard the Source exit. In midmatch, join P2 as a second passer, then return to defense.'
                    : tactic === 'contain'
                      ? 'Challenge passes outside the protected Source. Back off during a pin and park clear of the climber.'
                      : 'After Auto, cut off pickups, challenge the shooter and release pins. The pilot leaves before Stage protection begins.'
              : tactic === 'steal'
                ? 'Share the Amp with your partner. Meet a relay, steal a pass or cycle from the Source.'
                : game.autoAmplify
                  ? jobSlot === 'passer'
                    ? 'Return to the far Source for each Note. P1 collects your passes and times the boost.'
                    : 'Score twice in the Amp. Auto waits for nearby Notes, then starts a 10-second boost for up to four Speaker shots.'
                  : 'After two Amp scores, press B anytime in Teleop. Aim for four Speaker shots in 10 seconds.',
  )
  metrics(
    matchNumber + ' · ' + job,
    lastResult,
    rival ? (m.score > rival.match.score ? '+' : '') + (m.score - rival.match.score) : '—',
    m.score - m.foulPoints,
    rival?.match.foulPoints ?? '—',
    m.foulPoints,
    ...pressure(game.home),
    n,
    c.amplified,
    m.windows.map((w) => w.shots.length).join(' · ') || '—',
    m.lastWindow?.shots.map((t) => t.toFixed(1) + 's').join('  ') || '—',
    game.passes,
    game.supplyPasses,
    game.received,
    game.movingGoals,
    game.misses,
    game.home.steals,
    game.home.takeaways[0],
    game.screens,
    game.staged,
    secondsText(last),
    secondsText(avg),
    m.parks ? m.parks + ' parked' + (m.endgame === 'climb' ? ' · 1 climb' : '') : m.endgame,
  )
  readings(
    speed + ' / ' + defaultLimits.maxSpeed + ' m/s',
    (Math.round(game.robot.omega * 10) / 10).toFixed(1) + ' / ' + defaultLimits.maxOmega + ' rad/s',
    game.home.lead.torque.toFixed(2) + ' N·m',
    game.home.lead.current.toFixed(1) + ' A',
    game.home.lead.strain.toFixed(2) + ' s',
    Math.round((game.pitch * 180) / Math.PI) + '°',
    game.speed.toFixed(1) + ' m/s',
    game.solution.time.toFixed(2) + 's',
    look,
    game.held?.state ?? 'Empty',
  )
}
// Freeze the exact displayed frame, including a previous match under review.
// The guide also works while the WebGL assembly is loading.
function openDialog(dialog: HTMLDialogElement) {
  if (setup.open || guide.open) return
  const resume = playing
  playing = false
  releaseKeys()
  closeMenus()
  if (dialog === guide) showFrame(displayed(), !!review)
  if (!play.disabled) update()
  dialog.onclose = () => {
    playing = resume
    if (!play.disabled) update()
  }
  dialog.showModal()
}
el('details').onclick = () => openDialog(guide)
el('help').onclick = el('keyboard').onclick = () => openDialog(setup)
el('close').onclick = () => setup.close()

async function start() {
  const scene = await createScene(el('scene'))
  el('loading').hidden = true
  play.disabled = false
  let camera: View = views.find((v) => v.toLowerCase() === query.get('view')) ?? 'Follow'
  for (const [i, name] of scene.subjects.entries())
    follow.add(new Option('Follow ' + name, String(i)))
  function setView(view: View, watch = view === 'Orbit' ? 'free' : '1414') {
    follow.value = watch
    camera = view
    scene.setView(view, watch)
    update()
    menu.active(watch === 'roam' ? undefined : view)
  }
  const menu = cameraMenu(views, stations, setView, (where) => {
    scene.pin(where)
    update()
  })
  follow.onchange = () => {
    setView(follow.value === 'free' ? 'Orbit' : 'Follow', follow.value)
    follow.blur()
  }
  const followSlot = scene.subjects.indexOf(query.get('follow') ?? '')
  if (game.traffic && followSlot >= 0) setView('Follow', String(followSlot))
  else setView(camera)
  menu.activate(query.get('station'))
  scene.controls.addEventListener('start', () => {
    if (camera !== 'Orbit') setView('Orbit')
  })
  el('home').onclick = () => setView('Follow')
  cameraTools(scene.zoom)
  el('fullscreen').title = 'Fullscreen (Shift + F)'
  function panel(open: boolean, section = 'sim') {
    el('sim').hidden = section !== 'sim'
    el('telemetry').hidden = section !== 'telemetry'
    update()
    showPanel(open)
    scene.panel(open, matchMedia('(prefers-reduced-motion:reduce)').matches)
    document
      .querySelectorAll('nav button')
      .forEach((b) =>
        b.classList.toggle(
          'active',
          b.id === (open ? (section === 'sim' ? 'strategy' : 'stats') : 'simulator'),
        ),
      )
    el('controls').querySelector('.panelBody')!.scrollTop = 0
  }
  el('telemetry').hidden = true
  el('panelToggle').onclick = () => panel(document.body.classList.contains('quiet'))
  el('strategy').onclick = () => panel(true)
  el('stats').onclick = () => panel(true, 'telemetry')
  for (const [i, row] of Array.from(el('partners').children).entries()) {
    const button = document.createElement('button')
    button.textContent = 'P' + (i + 1)
    button.title = 'Follow P' + (i + 1)
    button.onclick = () => setView('Follow', String(i))
    row.firstElementChild!.replaceWith(button)
  }
  el('simulator').onclick = () => panel(false)
  input('decisionsOn').checked = query.get('decisions') !== '0'
  input('zonesOn').checked = query.get('zones') !== '0'
  input('bumpersOn').checked = query.get('bumpers') !== '0'
  for (const key of Object.keys(scene.layers) as (keyof typeof scene.layers)[]) {
    const control = input(key + 'On')
    const sync = () => {
      scene.layers[key] = control.checked
      if (key === 'zones') el('zoneStrip').hidden = !control.checked
      el('labels').hidden = !scene.layers.labels
      document.body.classList.toggle('lab', scene.layers.labels)
      scene.refresh()
    }
    control.onchange = sync
    sync()
  }
  const setupLinks = () => {
    const url = new URL(location.href)
    url.searchParams.set('seed', String(game.seed))
    url.searchParams.set('role', game.role)
    url.searchParams.set('defense', game.defense)
    url.searchParams.set('comms', game.comms)
    url.searchParams.set('difficulty', game.difficulty)
    url.searchParams.set('passVision', game.passVision)
    url.searchParams.set('homeDefense', game.homeDefense)
    url.searchParams.set('side', game.side)
    url.searchParams.set('mode', game.mode)
    url.searchParams.set('traffic', String(Number(game.traffic)))
    url.searchParams.set('timing', game.autoAmplify ? 'auto' : 'manual')
    el<HTMLAnchorElement>('repeatRun').href = url.href
    url.searchParams.delete('seed')
    el<HTMLAnchorElement>('shuffleRun').href = url.href
  }
  const startMatch = (next: Game2024, loop = false) => {
    previous = loop ? current : undefined
    review = undefined
    game = next
    amplify = false
    releaseKeys()
    homeDefense.value = game.homeDefense
    defense.value = game.defense
    comms.value = game.comms
    difficulty.value = game.difficulty
    passVision.value = game.passVision
    setRoles(game.homeDefense, game.role)
    el('scouting').hidden = !game.scout
    stat('roleLabel', game.scout ? '1414 start' : '1414 role')
    for (const id of ['roleRow', 'homeDefenseRow', 'defenseRow', 'information'])
      el(id).hidden = !game.traffic
    goal = game.role === 'passer' || game.role === 'stage' ? 'pass' : 'speaker'
    current = new Recording(snapshot())
    const red = game.side === 'red'
    document.body.classList.toggle('red', red)
    stat('ourSide', red ? 'Red' : 'Blue')
    stat('theirSide', red ? 'Blue' : 'Red')
    stat('rivalLabel', red ? 'Blue alliance' : 'Red alliance')
    el('rivals').hidden = !game.away
    for (const o of follow.options)
      if (Number.isInteger(Number(o.value)) && o.value !== '1414') o.hidden = !game.traffic
    if (!game.traffic && follow.selectedOptions[0]?.hidden) setView('Follow')
    setupLinks()
    scene.reset()
    update()
  }
  const reset = () =>
    startMatch(
      Object.assign(makeGame(game.seed), {
        mode: game.mode,
        autoAmplify: game.autoAmplify,
      }),
    )
  for (const select of [role, homeDefense, defense, comms, difficulty, passVision])
    select.onchange = () => {
      if (select === homeDefense) setRoles(homeChoice(), role.value)
      if (select === role && role.value === 'defender') game.mode = 'auto'
      reset()
      select.blur()
    }
  traffic.onchange = reset
  alliance.onchange = () => {
    reset()
    alliance.blur()
  }
  el('trafficToggle').onclick = () => traffic.click()
  el('reset').onclick = reset
  const refresh = () => {
    current.record(snapshot())
    scene.refresh()
    update()
  }
  const mode = (live: boolean) => {
    if (review) return
    game.mode = live ? 'manual' : 'auto'
    releaseKeys()
    setupLinks()
    refresh()
    if (live && follow.value !== '1414' && follow.value !== 'free') setView('Follow')
    if (live && innerWidth <= 800) panel(false)
  }
  el('liveMode').onclick = () => mode(true)
  el('auto').onclick = () => mode(false)
  targets.forEach(
    (btn) =>
      (btn.onclick = () => {
        goal = btn.dataset.aim as Aim
        mode(true)
      }),
  )
  jump = (time, tape = review ?? current) => {
    playing = false
    releaseKeys()
    amplify = false
    cursor = Math.max(0, Math.min(tape.head.time, time))
    review = tape === current && cursor >= tape.head.time ? undefined : tape
    scene.reset()
    update()
  }
  const returnLive = () => jump(current.head.time, current)
  seek.onpointerdown = () => {
    playing = false
    releaseKeys()
    update()
  }
  seek.oninput = () => jump(Number(seek.value))
  el('back5').onclick = () => jump((review ? cursor : current.head.time) - 5)
  el('ahead5').onclick = () => jump(cursor + 5)
  el('goLive').onclick = returnLive
  previousMatch.onclick = () => {
    if (previous && review !== previous) jump(previous.head.time, previous)
    else returnLive()
  }
  const toggle = () => {
    if (review && cursor >= review.head.time) jump(0)
    playing = !playing
    update()
  }
  play.onclick = toggle
  el('scene').ondblclick = toggle
  el('target').onclick = () => {
    if (review) return
    const live = game.mode === 'manual'
    goal = aims[(aims.indexOf(live ? goal : game.target) + 1) % aims.length]
    if (!live) mode(true)
    else {
      refresh()
    }
  }
  el('timing').onclick = () => {
    game.autoAmplify = !game.autoAmplify
    setupLinks()
    refresh()
  }
  boost.onclick = () => {
    amplify = true
    if (!playing) toggle()
  }
  window.addEventListener('blur', releaseKeys)
  const actions: Record<string, string> = {
    Space: 'play',
    KeyR: 'reset',
    ArrowLeft: 'back5',
    ArrowRight: 'ahead5',
    End: 'goLive',
    KeyJ: 'decisionsOn',
    KeyT: 'target',
    KeyB: 'boost',
    KeyM: 'timing',
    Backslash: 'panelToggle',
    KeyH: 'home',
    KeyL: 'labelsOn',
    KeyP: 'traceOn',
    KeyN: 'driveOn',
    KeyV: 'bumpersOn',
    KeyG: 'zonesOn',
    Digit5: 'trafficOn',
    Digit0: 'predictionsOn',
    Equal: 'plus',
    Minus: 'minus',
    Slash: 'keyboard',
  }
  window.addEventListener('keydown', (e) => {
    if (
      setup.open ||
      guide.open ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.target instanceof HTMLSelectElement
    )
      return
    if (e.target === seek && e.code === 'Home') return
    if (e.target === el('details') && e.code === 'Space' && el('details').matches(':focus-visible'))
      return
    if (['Space', 'ArrowLeft', 'ArrowRight', 'End'].includes(e.code)) e.preventDefault()
    if (e.repeat) return
    if (e.code === 'Escape') {
      closeMenus()
      panel(false)
      return
    }
    if (e.code === 'KeyI') setView('Intake')
    if (e.code === 'Digit6') setView(views[(views.indexOf(camera) + 1) % views.length])
    if (e.code === 'KeyF' && e.shiftKey) {
      el('fullscreen').click()
      return
    }
    if (actions[e.code]) el(actions[e.code]).click()
    if (!review) controller.press(e.code)
  })
  let last = performance.now()
  const fps = new FrameRate()
  function frame(now: number) {
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.12))
    last = now
    if (playing && review) {
      cursor = Math.min(cursor + dt * rate, review.head.time)
      if (cursor >= review.head.time) {
        playing = false
        if (review === current) review = undefined
      }
      update()
    } else if (playing) {
      const u = axis('W', 'S') + vertical,
        w = axis('D', 'A') + horizontal
      const { x, z } = scene.forward()
      const speed = defaultLimits.maxSpeed / Math.max(1, Math.hypot(u, w))
      const command = {
        vx: (u * x - w * z) * speed,
        vz: (u * z + w * x) * speed,
        omega: axis('E', 'Q') * defaultLimits.maxOmega,
        aim: held('Z') || held('X'),
        shoot: held('X'),
        target: goal,
        intake: held('F'),
        amplify,
        climb: held('C'),
      }
      for (let remaining = dt * rate; remaining > 1e-9; remaining -= interval) {
        const before = game.time
        game.step(Math.min(interval, remaining), command)
        if (game.time > before) {
          amplify = command.amplify = false
          current.record(snapshot())
        }
        if (game.match.phase === 'done') break
      }
      if (game.match.phase === 'done') {
        lastResult =
          roleName(game.home.tactic, game.home.role) +
          ' · ' +
          game.match.score +
          (game.away ? '–' + game.away.match.score : ' pts')
        matchNumber++
        startMatch(game.nextMatch(), true)
      } else update()
    }
    const visible = displayed()
    const rateText = fps.sample(now, scene.draw(visible, dt, visible.goal))
    if (rateText) stat('fps', rateText)
    requestAnimationFrame(frame)
  }
  startMatch(game)
  requestAnimationFrame(frame)
}
start().catch((e) => {
  stat('loading', 'Unable to load the simulator · ' + e.message)
  console.error(e)
})
