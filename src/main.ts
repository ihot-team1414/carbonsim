import './style.css'
import { type Continuation, type observedDrive, LiveContact } from './contacts'
import { checkRoute, rejoin, retryThrow } from './rejoin'
import { switchField } from './switching'
import { pendingThrow, trackCube } from './throwTraffic'
import { measuredBrake } from './braking'
import { FloorCubes } from './cubeFloor'
import { alternateAim, draw, nextDelivery, offset, preferredPickup } from './variation'
import { MAX_FEED_ERROR } from './capture'
import { nominalExit } from './pieceMotion'
import { recoverPiece, resumeSource, retryMiss } from './recovery'
import { FrameRate } from './camera'
import { columnGroups, droppedFeed, ReplayFields } from './replayView'
import { GameClock } from './game'
import { Lookahead } from './lookahead'
import { RollingPlan } from './rolling'
import { Traffic, matchLabel } from './traffic'
import type { AllyState } from './alliance'
import { openingTime } from './opening'
import { clearance } from './avoidance'
import { horizon } from './perception'
import { zebraMatches } from './zebra'
import { driveProfile, moveProfile, impactProfile, moveImpact } from './profile'
import {
  autoPickup,
  departure,
  Match,
  nodeInfo,
  idOf,
  fromBase,
  endBase,
  launchTime,
  redirect,
  sameAgreement,
  sameSource,
  type Placement,
} from './match'
import { terrainPose } from './terrain'
import { Driver, INCH, extent } from './drive'
import { weights, gearing, swerve } from './physics'
import {
  brakeTail,
  folded,
  thrown,
  DRIVE_SPEED,
  BUMPER_EXIT_SPEED,
  minReach,
  frontViolation,
  sourcePoint,
  CUBE_GAP,
  FEED,
  HAND,
  CONE_REACH,
  CONE_HEIGHT,
  ROLLER_RADIUS,
  REAR_ROLLER,
  ROLLER_HALF_SPACING,
  GRID,
  BUMPER,
  nearest,
  matches,
  laneZ,
} from './motion'
import { icon, type IconName } from './icons'
import {
  plan,
  defaults,
  clamp,
  blocked,
  fk,
  ik,
  H,
  L1,
  L2,
  limits,
  names,
  pickupSearch,
  type Piece,
  type Pose,
  type Config,
  type Plan,
} from './motion'
import { createScene, colors, type View } from './scene'
const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)]
const input = (s: string) => $<HTMLInputElement>('#' + s)
const html = (s: string, h: string) => {
  const parent = $(s)
  const focus = document.activeElement
  const sliderId = focus instanceof HTMLInputElement && parent.contains(focus) ? focus.id : ''
  parent.innerHTML = h
  if (sliderId) input(sliderId)?.focus({ preventScroll: true })
}
all('[data-icon]').forEach((el) => (el.outerHTML = icon(el.dataset.icon as IconName)))
const cone = (id: string) =>
  `<svg viewBox="0 0 44 44" width="37" height="37" aria-hidden="true"><defs><linearGradient id="c${id}" x2="1" y2="0"><stop stop-color="#da8100"/><stop offset=".35" stop-color="#ffdc46"/><stop offset=".69" stop-color="#ffbe0e"/><stop offset="1" stop-color="#e09000"/></linearGradient></defs><path d="m4 32 18-5 18 4v3l-17 6-19-5Z" fill="#d89005"/><path d="m4 32 17-5 19 4-17 6Z" fill="#ffcb1a"/><path d="m20 5-9 26c0 4 22 4 22 0L24 5Z" fill="url(#c${id})"/><ellipse cx="22" cy="5" rx="2" ry="1" fill="#d59613"/></svg>`
const cube = `<svg viewBox="0 0 44 44" width="37" height="37" aria-hidden="true"><path d="M6 13q0-3 3-4l11-4q2-1 5 0l10 4q3 1 3 4v17q0 3-3 4l-10 5q-3 1-6 0L9 34q-3-1-3-4Z" fill="#8143dc"/><path d="M22 17 37 11q1 1 1 3v16q0 3-3 4l-10 5-3 .6Z" fill="#6426bd"/><path d="M7 10.5 20 5q2-1 5 0l12 5.5-15 7Z" fill="#ab76fe"/><path d="m8 14 1 15q0 2 2 3l8 4" fill="none" stroke="#a464eb" stroke-width="1.4"/></svg>`
const hybrid = icon('SquaresFour')
const rows = ['High', 'Mid', 'Hybrid'],
  sections = ['Left', 'Center', 'Right']
const query = new URLSearchParams(location.search)
const playbackRates = [0.25, 0.5, 0.75, 1, 1.5, 2]
const routeSelect = $<HTMLSelectElement>('#passage')
const follow = $<HTMLSelectElement>('#follow')
const fps = new FrameRate()
const initialRoute = query.get('route') ?? (query.get('bump') === '1' ? 'bump' : 'auto')
const maxFeedCm = Math.round(100 * MAX_FEED_ERROR)
const initialFeed = query.has('feed')
  ? clamp(Number(query.get('feed')) || 0, -maxFeedCm, maxFeedCm) / 100
  : undefined
const seed = query.has('seed')
  ? Number(query.get('seed')) >>> 0
  : crypto.getRandomValues(new Uint32Array(1))[0] || 1
const runLink = new URL(location.href)
runLink.searchParams.set('seed', String(seed))
const repeatRun = $<HTMLAnchorElement>('#repeatRun')
repeatRun.href = runLink.href
repeatRun.textContent = 'Replay seed ' + seed
const moveArmWhileDriving = query.get('arm') !== 'stopped'
const compareRun = $<HTMLAnchorElement>('#compareRun')
const comparison = new URL(runLink)
comparison.searchParams.delete('t')
if (moveArmWhileDriving) comparison.searchParams.set('arm', 'stopped')
else comparison.searchParams.delete('arm')
compareRun.href = comparison.href
compareRun.textContent = moveArmWhileDriving ? 'Try stopping first' : 'Try moving while driving'
runLink.searchParams.delete('seed')
runLink.searchParams.delete('t')
$<HTMLAnchorElement>('#shuffleRun').href = runLink.href
let assist = query.get('assist') !== '0'
input('predictionsOn').checked = query.get('predictions') !== '0'
let bumpers = new LiveContact()
let liveStartedAt = 0
let liveReadyAt = 0
let impacts: ReturnType<typeof observedDrive>
let queuedFeed: number | undefined
let config: Config = {
    ...defaults,
    seed,
    moveArmWhileDriving,
    toss: true,
    feedError: initialFeed,
    passage: ['bump', 'clear', 'station'].includes(initialRoute)
      ? (initialRoute as Config['passage'])
      : 'auto',
    ...nearest(defaults.piece, defaults.row, sourcePoint(defaults)[2]),
  },
  cycle: Plan = plan(config),
  t = 0,
  speed = playbackRates.find((rate) => rate === Number(query.get('speed'))) ?? 1,
  playing = false,
  loop = false,
  tab = 'sim',
  dirty = true
let scene: Awaited<ReturnType<typeof createScene>> | undefined
const q0: Pose = [96, -98, -26, 0, 0]
let lab: Pose = [...q0],
  mode = 'forward'
const num = (v: number) => v.toFixed(2)
const degrees = (v: number) => v.toFixed(1) + '°'
const setRange = (el: HTMLInputElement, v: number) => {
  el.value = String(v)
  el.style.setProperty('--progress', (100 * (+el.value - +el.min)) / (+el.max - +el.min) + '%')
}
html(
  '#pieces',
  `<button data-piece="cone">${cone('big')}Cone</button><button data-piece="cube">${cube}Cube</button>`,
)
const nodeId = (row: number, section: number, col: number) => row * 9 + (section + 1) * 3 + col
function nodeTitle({ row, section, col }: ReturnType<typeof nodeInfo>) {
  return rows[row] + ' · ' + sections[section + 1] + ' ' + (col + 1)
}
html(
  '#nodes',
  '<span></span>' +
    sections.map((s) => '<span class="sectionName">' + s + '</span>').join('') +
    rows
      .map(
        (label, row) =>
          '<button class="rowBtn" data-row="' +
          row +
          '"><kbd>' +
          (3 - row) +
          '</kbd>' +
          label +
          '</button>' +
          Array.from({ length: 9 }, (_, i) => {
            const section = Math.floor(i / 3) - 1,
              col = i % 3
            const name =
              nodeTitle({ row, section, col }) +
              (row === 2 ? ' hybrid' : col === 1 ? ' cube' : ' cone')
            return (
              '<button data-node="' +
              row +
              i +
              '" data-id="' +
              nodeId(row, section, col) +
              '" aria-label="' +
              name +
              '" title="' +
              name +
              '">' +
              (row === 2 ? hybrid : col === 1 ? cube : cone(row + '-' + i)) +
              '</button>'
            )
          }).join(''),
      )
      .join(''),
)
html(
  '#labels',
  names
    .map(
      (n, i) => `<div class="joint" style="--c:${colors[i]}" hidden><b></b><span>${n}</span></div>`,
    )
    .join(''),
)
html(
  '#xyz',
  ['#ef655a', '#22a184', '#0779e1']
    .map(
      (c, i) =>
        `<g><line stroke="${c}" stroke-width="1.8"/><g><circle fill="${c}" r="8"/><text y="3.5" text-anchor="middle" fill="white">${'XYZ'[i]}</text></g></g>`,
    )
    .join(''),
)
html(
  '#values',
  names
    .map(
      (n, i) =>
        `<div><div class="legend" style="--c:${colors[i]}"><b></b>${n}</div><span class="metric"></span></div>`,
    )
    .join(''),
)
const metrics = all('.metric')
const setActive = (selector: string, f: (el: HTMLElement) => boolean) =>
  all(selector).forEach((el) => {
    const active = f(el)
    el.classList.toggle('on', active)
    el.setAttribute('aria-pressed', String(active))
  })
let graphDirty = true
function graph() {
  graphDirty = false
  const xx = (v: number) => 31 + v * 258,
    yy = (v: number) => 54 - v * 0.28
  const samples = Array.from({ length: 241 }, (_, j) => cycle.sample((cycle.total * j) / 240).q)
  const lines = Array.from({ length: 3 }, (_, i) => {
    const data = samples.map((q, j) =>
      [xx(j / 240), yy(q[i])]
        .map((x) => x.toFixed(2))
        .join(','),
    )
    return `<polyline points="${data.join(' ')}" fill="none" stroke="${colors[i]}" stroke-width="1.8" stroke-linejoin="round"/>`
  })
  html(
    '#graph',
    `<svg viewBox="0 0 298 128" aria-label="Joint angle versus time">${[150, 75, 0, -75, -150].map((a) => `<path d="M31 ${yy(a)}H289" stroke="#394447" stroke-dasharray="${a === 0 ? '0' : '3 3'}"/>${a % 150 === 0 ? `<text class="axis" y="${yy(a) + 3}" x="24" text-anchor="end">${a}°</text>` : ''}`).join('')}${lines.join('')}${[0, 0.25, 0.5, 0.75, 1].map((v) => `<text class="axis" y="119" x="${xx(v)}" text-anchor="middle">${+(v * cycle.total).toFixed(1)}s</text>`).join('')}<g id="playhead"><path d="M0 5V101" stroke="#9ca8ab" stroke-width="1.2"/>${colors.map((c) => `<circle r="3.4" fill="${c}" stroke="white" stroke-width="1.3"/>`).join('')}</g></svg>`,
  )
}
$('#graph').onclick = (e) => {
  const r = $('#graph').getBoundingClientRect()
  seek(clamp((((e.clientX - r.left) / r.width) * 298 - 31) / 258, 0, 1) * cycle.total)
}
const match = new Match()
const game = new GameClock()
let gridNumber = 1
let completedGrid = ''
// Keep each inferred drop on the same simulation clock across handoffs.
// A seek can recover the original pose without a second score or animation.
const dropTimes = new WeakMap<Placement, number>()
const previousCycle = $<HTMLButtonElement>('#previousCycle')
const recentCycles: Array<() => void> = []
const gameTime = $('#gameTime')
const gameLabel = $('#gameLabel')
const gamePieces = $('#gamePieces')
const gamePace = $('#gamePace')
const priorMatch = $('#priorMatch')
const priorPieces = $('#priorPieces')
const lastCycle = $('#lastCycle')
const avgCycle = $('#avgCycle')
const secondsText = (s?: number) => (s === undefined ? '—' : s.toFixed(1) + 's')
function showStat(el: HTMLElement, value: string) {
  if (el.textContent !== value) el.textContent = value
}
function updateGame() {
  const stats = game.read(t, landed(), cycle.settled)
  const seconds = Math.ceil(stats.remaining)
  const left = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  showStat(gameLabel, 'Match ' + stats.period)
  showStat(gameTime, left)
  showStat(gamePieces, String(stats.pieces))
  showStat(gamePace, stats.pace?.toFixed(1) ?? '—')
  showStat(avgCycle, secondsText(stats.average))
  showStat(lastCycle, secondsText(stats.last))
  if (priorMatch.hidden !== (stats.previous === undefined)) priorMatch.hidden = stats.previous === undefined
  showStat(priorPieces, String(stats.previous ?? 0))
}
const ahead = new Lookahead()
// An outgoing score and a new drive can coexist for part of a second.
// Keep the current grid authoritative and only reserve the node for Auto.
let outgoing: { plan: Plan; start: number; placement: Placement; finishing?: boolean } | undefined
const landingPending = () =>
  outgoing && game.timeAt(t) < outgoing.start + outgoing.plan.settled
function nextBoard() {
  if (!outgoing || match.scores.has(idOf(outgoing.placement))) return match
  const board = match.copy()
  board.scores.set(idOf(outgoing.placement), outgoing.placement)
  return board
}
// Keep each recording on its measured clock. Vary which match we drive
// against between runs unless the instructor picked a specific replay.
const race =
  zebraMatches.find((m) => m.match === query.get('match')) ??
  zebraMatches[seed && !query.has('replace') ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0]
let traffic = new Traffic(
  query.get('traffic') !== '0',
  race,
  race.teams.find((t) => String(t.team) === query.get('replace'))?.team,
  query.get('allies') !== '0',
)
match.agreement = traffic.agreement
const pendingAgreement = () => !sameAgreement(match.agreement, traffic.agreement)
const replayFields = new ReplayFields()
let shownField: Traffic
const sameRecording = (a: Traffic, b: Traffic) =>
  a.enabled && b.enabled && a.replay.match === b.replay.match && a.replay.replace === b.replay.replace
const pickups = {
  chute: 'Chute',
  'shelf-left': 'Inner shelf',
  'shelf-right': 'Outer shelf',
  field: 'Field',
}
const teamPlays = new Map<number, { play: HTMLElement; count: HTMLElement; last?: string }>()
const matchSelect = $<HTMLSelectElement>('#matchSelect'),
  teamSelect = $<HTMLSelectElement>('#teamSelect')
for (const m of zebraMatches) matchSelect.add(new Option(matchLabel(m), m.match))
function showTraffic() {
  const { match, replace, mirror } = traffic.replay
  matchSelect.value = match.match
  teamSelect.replaceChildren(
    ...match.teams.map(
      (t) => new Option((t.alliance === 'blue' ? 'Blue' : 'Red') + ' ' + t.team, String(t.team)),
    ),
  )
  teamSelect.value = String(replace)
  input('trafficOn').checked = traffic.enabled
  $('#predictionLayer').hidden = tab !== 'sim' || !traffic.enabled
  $('#trafficToggle').classList.toggle('on', traffic.enabled)
  $('#trafficToggle').setAttribute('aria-pressed', String(traffic.enabled))
  $('#allies').classList.toggle('on', traffic.teammateScoring)
  $('#allies').setAttribute('aria-pressed', String(traffic.teammateScoring))
  $('#mirrored').hidden = !mirror
  $<HTMLAnchorElement>('#matchLink').href = match.url
  showRoster(traffic)
}
function showRoster(field: Traffic) {
  if (shownField === field) return false
  shownField = field
  const { teams } = field.replay
  $('#teammates').hidden = !field.roster
  teamPlays.clear()
  $('#teamPlays').replaceChildren()
  for (const { team } of field.roster?.partners ?? []) {
    const row = document.createElement('div')
    row.dataset.team = String(team)
    const number = document.createElement('b')
    number.textContent = String(team)
    const play = document.createElement('span')
    const count = document.createElement('small')
    row.append(number, play, count)
    $('#teamPlays').append(row)
    teamPlays.set(team, { play, count })
  }
  scene?.roster(teams)
  const watching = follow.value
  follow.replaceChildren(
    new Option('Follow 1414', '1414'),
    new Option('Free camera', 'free'),
    new Option('Roam field', 'roam'),
  )
  if (field.enabled)
    for (const team of teams)
      follow.add(
        new Option(
          'Follow ' + team.team + ' · ' + (team.alliance === 'blue' ? 'Blue' : 'Red'),
          String(team.team),
        ),
      )
  follow.value = Array.from(follow.options).some((o) => o.value === watching) ? watching : '1414'
  if (scene && watching && !['1414', 'free', 'roam'].includes(watching)) applyTracking()
  return true
}
showTraffic()
let takeOverWhenFolded = false
let pending: Config | null = null
let pendingAutoScore = false
// Live operators may leave a miss, take a different source and return.
// The landing object is also its identity across plan changes.
const floorCubes = new FloorCubes()
const { dropped } = floorCubes
function nearestDrop() {
  const { x, z } = driver.pose
  let nearest: Config | undefined,
    distance = Infinity
  for (const [pose, c] of dropped) {
    if (floorCubes.lost(pose)) continue
    const d = Math.hypot(x - pose.x, z - pose.z)
    if (d < distance) {
      distance = d
      nearest = c
    }
  }
  return nearest
}
$('#findPiece').onclick = () => {
  const fallen = nearestDrop()
  if (fallen && manual() && !driver.held) command('pickup', { ...fallen, passage: config.passage })
}
const driver = new Driver()
driver.reset(config)
// Select one real, shared window on a fresh field. Changing a target or
// taking over from Auto must never move the other robots to a new epoch.
function openField(first?: typeof cycle) {
  if (!traffic.enabled) return
  const { at, match } = traffic.replay
  // Use the same starting frame for both schedules. Otherwise a longer
  // stationary opening would also shift every opponent in the replay.
  const opening = first && !moveArmWhileDriving
    ? plan({ ...first.c, moveArmWhileDriving: true }, first.req)
    : first
  traffic.now = openingTime(seed, at, match.period, driver.pose, traffic.now, opening)
  traffic.startPrepared()
  traffic.sample(0)
}
const speedLabel = DRIVE_SPEED.toFixed(2) + ' m/s'
$('.speed-scale span:last-child').textContent = speedLabel
const keys = new Set<string>()
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let live = new URLSearchParams(location.search).get('mode') === 'live',
  busy = false,
  autoSnap = true
let onStop: { run: () => void; pickup?: boolean } | undefined
let aim = { row: defaults.row, section: defaults.section, col: defaults.col }
const manual = () => tab === 'sim' && live && !busy
const sourceName = (source: Config) =>
  source.loose
    ? 'loose'
    : source.source === 'floor'
      ? source.side === -1
        ? 'rear'
        : 'front'
      : source.source
function openNode(piece: Piece, row: number, z: number, board = nextBoard()) {
  return board.nearestOpen(piece, row, z) ?? board.nearestOpen(piece, 0, z)
    ?? board.nearestOpen(piece, 1, z) ?? board.nearestOpen(piece, 2, z)
}
function selected() {
  const board = nextBoard()
  if (onStop?.pickup) {
    const target = board.next(config)
    return target ? nodeInfo(idOf(target)) : undefined
  }
  if (!autoSnap && board.canScore(idOf(aim)) && !board.scores.has(idOf(aim)) &&
    matches(config.piece, aim.row, aim.col)) return aim
  return openNode(config.piece, aim.row, driver.pose.z, board)
}
// The permanent board belongs to the start of this command. Preview only
// teammates that have played, including when scrubbing backwards.
const lastTeammate = () => tab === 'sim' && !manual()
  ? cycle.teammateScores?.findLast(event => event.time <= t)
  : undefined
let displayedTeammate: ReturnType<typeof lastTeammate>
let displayedBoard = match
const landed = () =>
  tab === 'sim' &&
  !manual() &&
  cycle.flight.scored &&
  t >= cycle.settled &&
  displayedBoard.canScore(idOf(cycle.c)) &&
  !displayedBoard.scores.has(idOf(cycle.c))
    ? idOf(cycle.c)
    : -1
let displayedLanding = -1
function teamPlay(c: Placement) {
  return pickups[c.teammate!.source] + ' → ' + nodeTitle(c)
}
let shownOwners: Match['agreement']
function showAgreement() {
  const owners = match.agreement
  const note = $('#agreementNote')
  note.hidden = !owners && !pendingAgreement()
  showStat(note, pendingAgreement()
    ? 'The new column plan starts after this attempt.'
    : 'Each team gets three adjacent columns before play. 1414 scores only in its own section.')
  if (sameAgreement(shownOwners, owners)) return
  shownOwners = owners
  const labels = $('#columnOwners')
  labels.hidden = !owners
  labels.replaceChildren()
  const field = $('#gridOwners')
  field.replaceChildren()
  if (!owners) return
  const plan = document.createElement('span')
  plan.textContent = 'Plan'
  labels.append(plan)
  for (const { team, start, span } of columnGroups(owners)) {
    const label = document.createElement('b')
    label.textContent = String(team)
    label.dataset.owner = String(team)
    label.dataset.start = String(start)
    label.dataset.span = String(span)
    label.style.gridColumn = 'span ' + span
    const range = span === 1 ? 'column ' + (start + 1) : 'columns ' + (start + 1) + '–' + (start + span)
    label.title = 'Team ' + team + ' · ' + range
    label.setAttribute('aria-label', label.title)
    labels.append(label)
    field.append(label.cloneNode(true))
  }
}
function showTeammateTotals(placements: Placement[]) {
  for (const [team, row] of teamPlays) {
    const deliveries = placements.filter(c => c.teammate?.team === team)
    const last = deliveries.at(-1)
    row.last = last && teamPlay(last)
    showStat(row.count, String(deliveries.length))
    row.count.title = deliveries.length + (deliveries.length === 1 ? ' piece' : ' pieces') + ' on this grid'
  }
}
function updateTeammates(states?: AllyState[]) {
  for (const [team, { play, last }] of teamPlays) {
    const possession = states?.find(robot => robot.team === team)?.pickup
    const action = possession
      ? pickups[possession.source] + (possession.piece ? ' · ' + possession.piece : ' · carrying')
      : last ?? 'No pickup seen'
    showStat(play, action)
  }
}
// A user-selected node pins that score, but the pickup remains a
// preference. Live commands and explicit teaching demos keep both fixed.
type AutoMode = 'pickup' | 'both'
let assignment: { plan: Plan; mode: AutoMode } | undefined
const autoMode = () => (!live && assignment?.plan === cycle ? assignment.mode : undefined)
const targets = (mode?: AutoMode) => (mode === 'both' ? nextBoard() : mode)
function assign(mode?: AutoMode) {
  assignment = mode && { plan: cycle, mode }
}
let displayedCommand: Plan | undefined
let displayedMiss = false
let awaitingGrip = false
// A second short move can put us back at the original node. Use the
// command that is playing so seeking never reveals a future decision.
function rerouted(command: Plan) {
  if (autoMode() !== 'both') return false
  const original = cycle.observedAt?.(0).plan ?? cycle
  return (
    idOf(command.c) !== idOf(original.c) ||
    (command.req.mode === 'score' &&
      command.req.brake?.phase.name === 'Redirect' &&
      command.req.brake !== original.req.brake)
  )
}
function updateTarget() {
  const idle = manual()
  const command = cycle.observedAt?.(t).plan ?? cycle
  displayedMiss = !idle && !!droppedFeed(cycle, t)
  awaitingGrip = !idle && t < cycle.grab
  const n = idle ? selected()
    : pending && withdrawing(cycle) ? requestBoard().next(pending)
    : autoMode() ? command.c : config
  const id = n ? idOf(n) : -1
  if (autoMode() && tab === 'sim') {
    // Scrub the actual source and node with the active command. Keep
    // any preference edited during this delivery for the next one.
    const preferred = preferredPickup(config)
    const chosen = command.c
    config = {
      ...config,
      ...nodeInfo(id),
      source: chosen.source,
      pickupVariant: chosen.pickupVariant,
      toss: chosen.preferredPickup ? chosen.toss : preferred.toss,
      preferredPickup: chosen.preferredPickup && {
        ...chosen.preferredPickup,
        toss: preferred.toss,
      },
    }
  }
  displayedCommand = command
  const changedPickup = !live && command.c.preferredPickup && !command.c.loose
  $('#pickupUsed').textContent = changedPickup ? 'Using ' + sourceTitle(command.c) : ''
  $('#destination').textContent = n ? nodeTitle(n) : 'No open target'
  setActive('[data-id]', (b) => Number(b.dataset.id) === id)
  setActive('[data-row]', (b) => Number(b.dataset.row) === n?.row)
  $('#snap').setAttribute('aria-pressed', String(autoSnap))
  $('#snap').classList.toggle('on', autoSnap)
  $('#snap').hidden = !idle
  $('#simNote').textContent = idle
    ? autoSnap
      ? !driver.held && config.source === 'floor'
        ? 'Drive around the ' +
          config.piece +
          ' and press Space. The robot takes the nearest clear approach.'
        : 'Choose a row with 1–3. Space ' +
          (driver.held
            ? 'scores on the nearest matching node.'
            : 'runs the intake. Enter picks up and scores.')
      : 'Aim with the arrow keys. Press Enter to run the selected target, or G to restore auto snap.'
    : !live && tab === 'sim'
      ? `Pick a source to redirect. The robot keeps scoring on open nodes. Space pauses. L toggles the loop.`
      : 'The arm stays tucked through turns and starts reaching as the drivetrain slows.'
  if (n && !live && tab === 'sim') {
    const gain = displayedBoard.gain(n)
    const planned = command.total.toFixed(1)
    $('#simNote').textContent = gain.bonus
      ? `+${gain.total} pts · ${gain.place} for placement and 5 for a new link. ${planned} s planned.`
      : `+${gain.place} pts · ${planned} s planned. Auto compares points per second at open nodes.`
  }
  if (
    tab === 'sim' &&
    thrown(config) &&
    (idle || awaitingGrip) &&
    !displayedMiss &&
    command.req.mode !== 'score' &&
    !driver.held
  )
    $('#simNote').textContent =
      'The player throws as soon as the pass is called. The cube can reach the carpet before 1414 arrives.'
  if (idle && floorCubes.lost(config.loose)) {
    $('#simNote').textContent = 'The cube was pinned. Press Space for another feed.'
  } else if (tab === 'sim' && config.loose && !driver.held) {
    $('#simNote').textContent = idle
      ? 'Loose ' + config.piece + ' located. Press Space to collect it from the carpet.'
      : 'Recovering the fallen ' + config.piece + ' from its landing position.'
  } else if (tab === 'sim' && displayedMiss) {
    $('#simNote').textContent = thrown(command.c)
      ? 'Missed pass. The cube stays on the carpet while the next throw is prepared.'
      : 'Missed feed. The piece stays on the carpet until collected.'
  } else if (changedPickup && tab === 'sim') {
    $('#simNote').textContent =
      'Pickup changed for this delivery. Auto will try your preference again next cycle.'
  }
  if (n && !idle && rerouted(command)) {
    const gain = displayedBoard.gain(n)
    $('#simNote').textContent =
      'Traffic reroute · ' +
      nodeTitle(n) +
      ' · +' +
      gain.total +
      (gain.bonus ? ' pts including a link' : ' pts')
  }
  if (pending)
    $('#simNote').textContent =
      'Next pickup · ' +
      sourceTitle(pending) +
      ' · ' +
      pending.piece +
      (withdrawing(cycle) ? '. Folding the empty arm first.' : '. Finishing this score first.')
  if (idle && !n)
    $('#simNote').textContent = driver.held
      ? 'No open target fits this piece. Press P to unload and choose another piece.'
      : 'No open target fits this piece. Choose another piece.'
  if (displayedBoard.remaining === Number(displayedLanding >= 0) && !(idle && driver.held))
    $('#simNote').textContent = (match.agreement ? '1414’s columns are full.' : 'Grid complete.') +
      (live ? ' Start Auto to open a fresh grid on the same match clock.'
        : loop ? ' The next cycle starts a fresh grid on the same match clock.'
        : ' Turn on Loop and press Play to start a fresh grid.')
  return id
}
function showGrid() {
  showAgreement()
  displayedTeammate = lastTeammate()
  displayedBoard = displayedTeammate ? match.withTeammates(cycle, t) : match
  const placements = [...displayedBoard.scores.values()]
  showTeammateTotals(placements)
  const label = (match.agreement || placements.some(c => c.teammate)
    ? 'Alliance grid ' : 'Practice grid ') + gridNumber
  showStat($('#gridLabel'), label)
  showStat($('#gridHeading'), label)
  $('#gridTotal').setAttribute('aria-label', label)
  $('#completedGrid').hidden = !completedGrid
  showStat($('#completedGrid'), completedGrid)
  const reset = match.agreement ? '1414 fills its section' : 'all 27 positions are filled'
  $('#gridTotal').title = (completedGrid ? completedGrid + '\n' : '') +
    'After ' + reset + ', Auto starts a new practice grid and keeps the 135-second clock and personal totals.'
  displayedLanding = landed()
  const gained = displayedLanding >= 0 ? displayedBoard.gain(cycle.c) : undefined
  const placed = displayedBoard.scores.size + Number(!!gained)
  const links = displayedBoard.links + (gained?.bonus ?? 0) / 5
  const total = gridScore(displayedBoard.points + (gained?.total ?? 0), links)
  const count = $('#scoreCount')
  count.hidden = false
  showStat(count, total)
  count.dataset.scored = String(match.scores.size)
  count.title = label + ' · ' + placed + ' of 27 positions occupied'
  showStat($('#gridPoints'), total)
  scene?.scores(placements, match.agreement)
}
function gridScore(points: number, links: number) {
  return points + ' pts · ' + links + (links === 1 ? ' link' : ' links')
}
function sourceTitle(c: Config) {
  if (c.loose) return 'Loose ' + c.piece
  if (thrown(c)) return c.pickupVariant === 'railPass' ? 'Rail pass' : 'Cube toss'
  if (c.source === 'high' && c.preferredPickup)
    return (c.piece === 'cone') !== (c.pickupVariant === 'otherShelf')
      ? 'Inner shelf'
      : 'Outer shelf'
  return c.source === 'high'
    ? 'Double shelf'
    : c.source === 'low'
      ? 'Low chute'
      : c.side === 1
        ? 'Front floor'
        : 'Rear floor'
}
function clearGrid(resetClock = false) {
  if (!resetClock && (!match.full || landingPending())) return false
  ahead.clear()
  outgoing = undefined
  completedGrid = resetClock ? '' : 'Grid ' + gridNumber + ' complete · ' + gridScore(match.points, match.links)
  match.reset()
  gridNumber = resetClock ? 1 : gridNumber + 1
  if (resetClock) game.reset(t)
  else game.nextGrid()
  return true
}
function updateLanding() {
  if (!outgoing || tab !== 'sim') {
    scene?.landing()
    return
  }
  const { plan: prior, start, placement } = outgoing
  const time = game.timeAt(t) - start
  const id = idOf(placement)
  const seated = !landingPending()
  if (seated ? !match.scores.has(id) : match.scores.get(id) === placement) {
    // Seeking backwards through a rebound also unwinds the score and link.
    if (seated) match.scores.set(id, placement)
    else match.scores.delete(id)
    controls()
  }
  // During a postponed departure the active plan already draws this piece.
  scene?.landing(outgoing.finishing ? undefined : prior, time)
}
function aimAt(row: number, dir = 0) {
  if (!manual()) return
  const old = selected() ?? aim,
    index = (old.section + 1) * 3 + old.col
  if (dir) {
    aim = old
    autoSnap = false
    const board = nextBoard()
    for (let i = index + dir; i >= 0 && i < 9; i += dir) {
      if (board.canScore(row * 9 + i) && !board.scores.has(row * 9 + i) && matches(config.piece, row, i % 3)) {
        aim = nodeInfo(row * 9 + i)
        break
      }
    }
    if (aim.row !== row || !matches(config.piece, row, aim.col)) aim = old
  } else aim = openNode(config.piece, row, laneZ(old.section, old.col)) ?? old
  if (onStop?.pickup) config = { ...config, ...aim }
  refreshPreview()
  dirty = true
}
function snapToggle() {
  if (!manual()) return
  aim = selected() ?? aim
  autoSnap = !autoSnap
  refreshPreview()
  dirty = true
}
function refreshPreview() {
  const target = selected()
  if (target && !driver.moved && !driver.held && !driver.placed) change(target)
}
function action() {
  if (!manual()) return
  const target = selected()
  if (!target) return
  if (driver.held) command('score', target, true)
  else command('pickup', target)
}
$('#snap').onclick = snapToggle
all('[data-row]').forEach(
  (b) =>
    (b.onclick = () => {
      const row = Number(b.dataset.row)
      if (manual()) aimAt(row)
      else {
        const target = displayedBoard.nearestOpen(config.piece, row, laneZ(config.section, config.col))
        if (target) requestChange(target)
      }
    }),
)
function controls() {
  if (tab === 'sim') showGrid()
  previousCycle.hidden = live || tab !== 'sim'
  previousCycle.disabled = !recentCycles.length
  if (tab === 'sim') showFeed()
  const preference = live ? (pending ?? config) : preferredPickup(pending ?? config)
  $('#pickupLabel').textContent = live ? 'Pickup source' : 'Preferred pickup'
  $('#lowSource').textContent = thrown({ ...preference, source: 'low' }) ? 'Cube toss' : 'Low chute'
  $('#trafficNote').hidden = !traffic.enabled
  $('#assist').setAttribute('aria-pressed', String(assist))
  $('#assist').classList.toggle('on', assist)
  routeSelect.value = config.passage ?? 'auto'
  const idle = manual()
  $('#findPiece').hidden = !idle || driver.held || !nearestDrop()
  $('#pilot').hidden = !idle
  $('.transport').hidden = idle || tab === 'kin'
  $('#graph').hidden = idle || tab === 'kin'
  $('#readout').hidden = tab !== 'kin'
  $('#status').hidden = idle || tab === 'kin'
  $('#driveReadout').hidden = !idle
  $('#preload').hidden = !idle
  html('#preload', (driver.held ? 'Unload' : 'Preload') + ' <kbd>P</kbd>')
  $('#loop').hidden = busy
  $('#loop').classList.toggle('on', loop)
  $('#loop').setAttribute('aria-pressed', String(loop))
  input('liveMode').disabled = false
  input('auto').disabled = false
  $('#liveMode').classList.toggle('on', live)
  $('#auto').classList.toggle('on', !live)
  $('#pickup span').textContent = driver.held ? 'Score' : 'Intake'
  const noTarget = updateTarget() < 0 && idle
  input('pickup').disabled = noTarget
  all('[data-piece],[data-source]').forEach((el) => {
    ;(el as HTMLButtonElement).disabled = noTarget && driver.held
  })
  all('[data-node]').forEach((el) => {
    const id = Number(el.dataset.id)
    const node = nodeInfo(id)
    const { row, col } = node
    const placement: Placement | undefined =
      displayedBoard.scores.get(id) ?? (id === displayedLanding ? cycle.c : undefined)
    const occupied = !!placement
    const owner = match.agreement?.[id % 9]
    const partner = !match.canScore(id)
    const teammate = placement?.teammate
    const piece = placement?.piece ?? (row === 2 ? 'hybrid' : col === 1 ? 'cube' : 'cone')
    const credit = teammate ? ' · ' + teammate.team + ' inferred from ' + pickups[teammate.source]
      : occupied ? ' · 1414' : ''
    el.title = nodeTitle(node) + ' ' + piece + (credit || (owner ? ' · Team ' + owner : ''))
    if (owner) el.dataset.owner = String(owner)
    else delete el.dataset.owner
    el.setAttribute('aria-label', el.title)
    if (occupied) el.dataset.scoredBy = String(teammate?.team ?? 1414)
    else delete el.dataset.scoredBy
    if (row === 2 && el.dataset.pieceIcon !== piece) {
      el.innerHTML = piece === 'hybrid' ? hybrid : piece === 'cone' ? cone('hybrid-' + id) : cube
      el.dataset.pieceIcon = piece
    }
    el.classList.toggle('scored', occupied)
    el.classList.toggle('partner', partner)
    el.classList.toggle('teammate', !!teammate)
    ;(el as HTMLButtonElement).disabled =
      partner || occupied || (idle && driver.held && row !== 2 && (col === 1) !== (config.piece === 'cube'))
  })
  setActive('[data-piece]', (b) => b.dataset.piece === (pending ?? config).piece)
  setActive('[data-source]', (b) => b.dataset.source === sourceName(preference))
  all('[data-row]').forEach((b) => ((b as HTMLButtonElement).disabled = false))
}
// Compute contacts once per plan. Scrubbing the result is independent of
// frame rate, and the Zebra measurements remain the bodies' reference path.
let checked: typeof cycle | undefined
let continuation: Continuation | undefined
let steering: RollingPlan | undefined
// Local changes always rejoin the checked route before docking. The
// worker's job still belongs to that lap, even while its drive line moves.
const workerPlan = () => (steering?.current.plan === cycle ? steering.base : cycle)
function resolveBumpers() {
  if (tab !== 'sim' || manual() || checked === cycle) return
  impacts = undefined
  bumpers = new LiveContact()
  // Carry the player clock even through a shelf pickup or an empty field.
  // Selecting a solver by the private deadline would also change steering.
  if (traffic.enabled || continuation) {
    const auto = autoMode()
    const checkedRoute =
      (assist && t <= 0.1 ? ahead.checked(cycle, traffic) : undefined) ??
      checkRoute(
        cycle,
        traffic.enabled ? traffic.world(nextBoard()) : () => [],
        t > 0.1 ? t : 0,
        assist,
        undefined,
        continuation,
        targets(auto),
      )
    impacts = checkedRoute.impacts
    cycle = checkedRoute.plan
    if (auto) assign(auto)
    config = cycle.observedAt?.(t).plan.c ?? cycle.c
  }
  continuation = undefined
  checked = cycle
}
const handoffTime = () => launchTime(cycle)
function canPrefetch() {
  return (
    assist &&
    !outgoing?.finishing &&
    (Number.isFinite(cycle.settled) ||
      (cycle.lostThrow === true && thrown(cycle.c) && !replayFields.at(cycle, cycle.total))) &&
    (!impacts || impacts.aligned) &&
    queuedFeed === undefined &&
    !pending &&
    !pendingAgreement() &&
    !live &&
    loop &&
    config.passage === cycle.c.passage
  )
}
function setup() {
  const changed = checked !== cycle
  resolveBumpers()
  if (tab === 'sim' && !manual())
    for (const { time, placement } of cycle.teammateScores ?? [])
      dropTimes.set(placement, game.timeAt(time))
  if (changed && tab === 'sim') {
    // The traffic controller already follows the cube as observations
    // arrive. When traffic is off, run the lightweight tracker on its own.
    steering =
      manual() || traffic.enabled || cycle.observedAt || !cycle.c.seed
        ? undefined
        : new RollingPlan(cycle, t > 0.1 ? t : 0)
    if (!manual()) {
      // The empty-field tracker can revise the approach as the cube rolls.
      // Use its executed path for contact with other pieces on the carpet.
      const route = steering
      const physical =
        route && dropped.size
          ? { ...cycle, sample: (t: number) => route.current.plan.sample(t) }
          : cycle
      floorCubes.start(physical, impacts, traffic.enabled ? traffic.world() : undefined)
    }
  }
  controls()
  const markers = cycle.phases.filter(
    (s) =>
      Number.isFinite(s.start) &&
      [
        'To pickup',
        'Approach',
        'Intake',
        'Drive',
        'Deploy',
        'Release',
        'Stow',
        'Return',
        'Redirect',
      ].includes(s.name),
  )
  if (!markers.length) return
  const times = markers.map((s) => s.start)
  times[0] = 0
  times.push(cycle.total)
  html(
    '#ticks',
    times
      .slice(1, -1)
      .map((sec) => `<i style="left:${(100 * sec) / cycle.total}%"></i>`)
      .join(''),
  )
  const shortNames: Record<string, string> = {
    'To pickup': 'Pickup',
    Approach: 'Reach',
    Redirect: 'Reroute',
    Intake: 'Grip',
    Release: 'Score',
    Deploy: 'Extend',
  }
  // One seek label per action, even when a new observation splits a
  // continuous drive into several commands.
  const keyPhases = markers
    .filter((s, i) => i === 0 || !['Approach', 'Redirect'].includes(s.name))
    .filter((s, i, phases) => !i || s.name !== phases[i - 1].name)
  html(
    '#captions',
    keyPhases
      .map(
        (s, i) =>
          `<button data-t="${i === 0 ? 0 : s.start}" title="Seek to ${s.name}">${shortNames[s.name] ?? s.name}</button>`,
      )
      .join(''),
  )
  all('[data-t]').forEach((b) => (b.onclick = () => seek(+b.dataset.t!)))
  // Only sample the chart when the driver can see it. Auto can hand off
  // a prepared drive with the whole panel closed.
  graphDirty = true
  dirty = true
}
function pause() {
  playing = false
  html('#play', icon('Play'))
  $('#play').setAttribute('aria-label', 'Play cycle')
}
function toggle() {
  if (!scene) return
  if (manual()) {
    action()
    return
  }
  if (playing) {
    pause()
    return
  }
  if (t >= cycle.total) {
    if (tab === 'sim' && (takeOverWhenFolded || withdrawing(cycle) || droppedFeed(cycle, t))) {
      finish(0)
      return
    }
    if (tab === 'sim' && !live && (loop || pending)) {
      finish(0)
      return
    }
    t = 0
  }
  playing = true
  html('#play', icon('Pause'))
  $('#play').setAttribute('aria-label', 'Pause cycle')
}
function seek(sec: number) {
  pause()
  t = clamp(sec, 0, cycle.total)
  dirty = true
}
function change(partial: Partial<Config>, reset = false, exitSpeed = cycle.req.exitSpeed) {
  onStop = undefined
  const next = { ...config, ...partial }
  if (reset && manual() && autoSnap)
    Object.assign(next, openNode(next.piece, next.row, sourcePoint(next)[2]))
  if (next.piece !== config.piece && !next.loose) next.distance = minReach(next.piece)
  try {
    const autoCycle = tab === 'sim' && !live
    const resume = autoCycle && playing
    const result = autoCycle
      ? fromBase(next, driver.pose, driver.held, driver.printFrame)
      : plan(next, { mode: 'cycle', exitSpeed: tab === 'power' ? exitSpeed : undefined })
    if (config.piece !== next.piece || config.source !== next.source || config.side !== next.side) {
      driver.placed = null
      scene?.resetPiece()
    }
    config = next
    const auto = autoCycle && reset ? 'both' : undefined
    cycle = autoCycle ? traffic.start(result, 0, targets(auto), assist) : result
    if (auto) assign(auto)
    if (tab === 'sim') game.advance(t)
    if (reset) {
      driver.reset(config)
      scene?.resetFlex()
      scene?.resetTracks()
      aim = { row: config.row, section: config.section, col: config.col }
    }
    seek(0)
    setup()
    if (resume) toggle()
    if (tab === 'plan') planning()
    if (tab === 'power') power()
    return true
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    showGuide('No clear route', `<p>${reason} The previous configuration is still active.</p>`)
    if (tab === 'plan') planning()
    return false
  }
}
// A driver can explicitly request another low cube after the empty fold.
// If the last landing leaves no room to turn, try the delivery's other
// static aims. No camera prediction or future contact enters this choice.
function requestedPlan(c: Config, req: Plan['req']) {
  try {
    return live ? plan(c, req) : autoPickup(c, req)
  } catch (error) {
    if (
      !withdrawing(cycle) || !thrown(c) || !c.seed || req.mode === 'score' ||
      !(error instanceof Error) || error.message !== 'The bumper needs room to turn.'
    ) throw error
    for (let i = 0; i < 6; i++) {
      try {
        return plan(c, { ...req, throwSeed: alternateAim(c.seed, i) })
      } catch {
        // The measured stop may block this aim as well.
      }
    }
    throw error
  }
}
function command(
  kind: 'pickup' | 'score' | 'cycle',
  partial: Partial<Config> = {},
  snapAfterStop = false,
) {
  if (!manual() || !scene || onStop) return
  const { x, z, yaw } = driver.pose
  const { vx, vz, omega } = driver.twist
  let next = {
    ...(partial.piece && partial.piece !== config.piece && config.loose
      ? resumeSource(config)
      : config),
    ...partial,
  }
  if (kind !== 'score' && floorCubes.lost(next.loose)) next = resumeSource(next)
  // Keep integrating a struck cube through runout before starting a
  // stationary pickup. Its measured resting face is the new target.
  if (kind !== 'score' && floorCubes.moving(next.loose)) {
    keys.clear()
    onStop = { run: () => command(kind, partial, snapAfterStop) }
    return
  }
  if (kind !== 'score' && !next.loose && queuedFeed !== undefined) next.feedError = queuedFeed
  if (next.piece !== config.piece && !next.loose) next.distance = minReach(next.piece)
  const brake = !omega ? brakeTail(next, x, z, yaw, vx, vz, driver.held) : undefined
  if ((vx || vz || omega) && !brake) {
    keys.clear()
    if (kind !== 'score' && !next.loose) {
      // Keep the driver's choice through braking. Feed, route and node
      // edits update this same request. Recheck the board at launch.
      config = next
      aim = nodeInfo(idOf(next))
      onStop = { pickup: true, run: () => command(kind) }
      controls()
    } else onStop = { run: () => command(kind, partial, snapAfterStop) }
    dirty = true
    return
  }
  const stopX = brake?.final[3] ?? x,
    stopZ = brake?.final[4] ?? z
  if (kind === 'score' && autoSnap && snapAfterStop)
    Object.assign(
      next,
      openNode(next.piece, aim.row, stopZ),
    )
  const setback = GRID - BUMPER - stopX
  const gap = kind === 'score' && setback <= 0.18 ? Math.max(0, setback) : 0
  try {
    const target = nextBoard().next(next)
    if (!target) throw Error('There are no open nodes for this piece. Unload or reset the grid.')
    Object.assign(next, target)
    const result = requestedPlan(
      { ...next, gap, lateral: 0 },
      {
        mode: kind,
        x,
        z,
        yaw,
        brake,
        printFrame: kind === 'score' ? driver.printFrame : undefined,
      },
    )
    if (kind !== 'score') {
      scene.resetPiece()
      if (!next.loose) queuedFeed = undefined
    }
    keys.clear()
    driver.halt()
    busy = true
    aim = { row: next.row, section: next.section, col: next.col }
    config = next
    continuation = liveHistory()
    cycle = traffic.start(result)
    game.advance(t)
    seek(0)
    setup()
    toggle()
  } catch (e) {
    routeFailure(e)
  }
}
function rememberRobot(rolling = false) {
  floorCubes.seek(t)
  const s = cycle.sample(t)
  driver.moved = true
  driver.pose = { x: s.q[3], z: s.q[4], yaw: s.yaw }
  driver.held = s.held
  driver.printFrame = s.held ? cycle.printFrame : undefined
  if (cycle.c.loose && (s.held || t >= cycle.drop)) dropped.delete(cycle.c.loose)
  driver.placed = null
  driver.halt()
  if (!rolling) return
  // An abandoned approach can end at speed, including just after a hit.
  const measured = cycle.observedAt?.(t, true).twist
  if (measured) {
    const { vx, vz, omega } = measured
    driver.twist = { vx, vz, omega }
  } else if (t > 0 && t < cycle.total) {
    const span = Math.min(t, 0.001)
    const a = cycle.sample(t - span)
    driver.twist = {
      vx: (s.q[3] - a.q[3]) / span,
      vz: (s.q[4] - a.q[4]) / span,
      omega: (s.yaw - a.yaw) / span,
    }
  }
  driver.wheels = swerve(driver.twist, s.yaw)
}
// A new lineup starts with no peer readings. The physical player's
// reload continues independently of the recording and the camera.
function fieldHistory(
  memory: Continuation | undefined,
  field: Traffic,
  same: boolean,
): Continuation | undefined {
  if (!memory) return
  if (same) return field.roster ? memory : { ...memory, allies: undefined }
  const ready = memory.cube?.ready
  return {
    camera: { ...memory.camera, frames: [] },
    peers: [],
    cube: ready && ready > 0 ? { knownHits: 0, pending: false, ready } : undefined,
  }
}
function withdrawing(p: Plan) {
  return p.req.mode === 'pickup' && !p.lostThrow && !!p.incoming && p.feedStart === Infinity
}
function callTime(p: Plan) {
  // A delayed or missing pass is still committed once the call is issued.
  return p.queuedAt ?? p.withheld?.cue ?? p.feedStart
}
function historyAtCursor(field = traffic, measured = withdrawing(cycle)) {
  const recorded = replayFields.at(cycle, t)
  const same = sameRecording(recorded?.field ?? traffic, field)
  const memory = fieldHistory(cycle.historyAt?.(t), field, same)
  if (!memory) return
  // A zero-time edit replays that launch. Its own reload belongs to the next pass.
  if (!t && cycle.feedStart === 0 && cycle.incoming && thrown(cycle.c))
    return { ...memory, cube: undefined }
  // A cut can coincide with a bumper impulse. Start the withdrawal at
  // the measured pose and twist even if the driver changes the lineup.
  return measured ? { ...memory, own: impacts?.sample(t)?.own } : memory
}
function startLiveContact(memory?: Continuation) {
  liveStartedAt = game.timeAt(0)
  liveReadyAt = liveStartedAt + (memory?.cube?.ready ?? 0)
  bumpers = new LiveContact(memory)
}
function liveHistory(): Continuation | undefined {
  const memory = bumpers.historyAt(traffic.now)
  if (!memory) return
  const now = game.timeAt(0)
  const ready = liveReadyAt - now
  // No contact steps run with traffic off. Keep the camera's phase on
  // simulation time without manufacturing observations during the gap.
  const camera = traffic.enabled ? memory.camera
    : { ...memory.camera, elapsed: memory.camera.elapsed + (now - liveStartedAt), frames: [] }
  return { ...memory, camera, cube: ready > 0 ? { knownHits: 0, pending: false, ready } : undefined }
}
function driverHistory(next: Plan) {
  if (manual()) return
  const memory = historyAtCursor(traffic, withdrawing(cycle) || withdrawing(next))
  return memory && next.req.throwElapsed !== undefined
    ? { ...memory, cube: pendingThrow(cycle, t) }
    : memory
}
function run(
  result: typeof cycle,
  elapsed = 0,
  play = true,
  automatic?: AutoMode,
  origin: 'cycle' | 'worker' | 'live' = 'cycle',
) {
  const previous = cycle,
    base = workerPlan(),
    from = t
  if (origin !== 'worker' && result.req.mode !== 'pickup') {
    const board = nextBoard()
    if (!board.canScore(idOf(result.c)) || board.scores.has(idOf(result.c))) {
      const target = board.next(result.c)
      if (!target) return holdForDriver()
      result = plan(target, result.req)
    }
  }
  pending = null
  continuation = origin === 'live' ? liveHistory()
    : origin === 'worker' ? undefined : driverHistory(result)
  cycle = origin === 'worker'
    ? result
    : traffic.start(
        result,
        0,
        !result.missed && !result.c.loose ? targets(automatic) : undefined,
        assist,
        continuation?.camera,
      )
  config = cycle.c
  aim = { row: config.row, section: config.section, col: config.col }
  assign(live ? undefined : automatic)
  busy = live
  game.advance(t)
  // Even at 2× playback the frame that crosses a handoff can be as
  // much as 200 ms late. Integrate the new command from its origin
  // before showing the overshoot, including the first camera updates.
  seek(0)
  setup()
  if (elapsed) seek(elapsed)
  scene?.handoff(previous, from, cycle, base)
  if (play) toggle()
}
// A fresh solve could pick another route after a deflection. Keep the
// executed motion, scores, camera and loose bodies together instead.
function rememberCycle() {
  const plan = cycle, contacts = impacts, route = steering, mode = autoMode()
  const { enabled, replay, teammateScoring } = traffic
  const epoch = traffic.timeAt(0)
  const assisted = assist
  const scores = new Map(match.scores)
  const agreement = match.agreement
  const grid = gridNumber
  const previousGrid = completedGrid
  const landing = outgoing && { ...outgoing }
  const clock = game.bookmark()
  const floor = floorCubes.bookmark()
  recentCycles.push(() => {
    ahead.clear()
    pending = null
    queuedFeed = continuation = undefined
    checked = cycle = plan
    steering = route
    impacts = contacts
    assign(mode)
    config = cycle.observedAt?.(0).plan.c ?? cycle.c
    aim = { row: config.row, section: config.section, col: config.col }
    traffic = new Traffic(enabled, replay.match, replay.replace, teammateScoring)
    traffic.now = epoch
    traffic.startPrepared()
    traffic.sample(0)
    assist = assisted
    match.scores = scores
    match.agreement = agreement
    gridNumber = grid
    completedGrid = previousGrid
    showTraffic()
    outgoing = landing
    clock()
    floor()
    seek(0)
    rememberRobot()
    scene?.resetFlex()
    scene?.resetTracks()
    scene?.resetPiece()
    setup()
  })
  // Each solve contains all six robots at 180 Hz. Keep history bounded.
  if (recentCycles.length > 6) recentCycles.shift()
}
function commitDelivery() {
  // A seek and a handoff can both happen before the next rendered frame.
  // Finish a previous rebound on its original clock, even after a redirect.
  if (outgoing && !landingPending()) {
    updateLanding()
    outgoing = undefined
  }
  match.recordTeammates(cycle, t)
  if (!Number.isFinite(cycle.settled)) return
  if (cycle.flight.scored && match.canScore(idOf(cycle.c)) && !match.scores.has(idOf(cycle.c))) {
    game.record(idOf(cycle.c), cycle.settled)
    if (t < cycle.settled) {
      // Validate at release. A deliberate recording change during the
      // rebound must neither revoke this score nor let us reuse the node.
      const placement = match.projected(cycle).scores.get(idOf(cycle.c))!
      outgoing = { plan: cycle, start: game.timeAt(0), placement }
    } else match.record(cycle)
  }
  const placed = cycle.sample(cycle.settled)
  driver.placed = placed.cargo
  driver.placedRoll = placed.roll
  config = nextDelivery(resumeSource(config))
  if (pending) pending = { ...pending, seed: config.seed }
}
function returnToDriver() {
  takeOverWhenFolded = false
  match.agreement = traffic.agreement
  const memory = historyAtCursor(traffic, false)
  game.advance(t)
  t = 0
  startLiveContact(memory)
  busy = false
}
function holdForDriver() {
  pause()
  ahead.clear()
  pending = null
  live = true
  loop = false
  returnToDriver()
  controls()
  dirty = true
}
function canTakeOver() {
  if (cycle.incoming && t >= callTime(cycle) && t < cycle.grab) return false
  return ['Drive', 'To pickup', 'Return', 'Turn', 'Square'].includes(cycle.sample(t).phase.name)
}
function takeOver() {
  traffic.sample(t)
  rememberRobot(true)
  match.recordTeammates(cycle, t)
  returnToDriver()
  pause()
  scene?.resetTracks()
}
function finish(overshoot: number) {
  traffic.sample(t)
  if (!live && (loop || pending) && !outgoing?.finishing) rememberCycle()
  if (busy) scene?.finishTracks(cycle)
  rememberRobot(takeOverWhenFolded || withdrawing(cycle))
  // With looping off the completed delivery is still on the slider.
  // Leave every score reversible until the driver leaves this command.
  if (!live && !loop && !pending && Number.isFinite(cycle.settled) && cycle.flight.scored) {
    controls()
    dirty = true
    return
  }
  commitDelivery()
  // A field change cannot invalidate a release already in progress.
  // The next command starts under the new pre-match agreement.
  match.agreement = traffic.agreement
  try {
    if (!cycle.lostThrow && impacts?.plan === cycle && !impacts.aligned) {
      if (driver.held && !nextBoard().next(cycle.c)) return holdForDriver()
      const queued = pending
      const auto = loop && !queued ? autoMode() : undefined
      run(rejoin(cycle, auto === 'both' ? nextBoard() : undefined), overshoot, true, auto)
      pending = queued
      controls()
      return
    }
    if (cycle.lostThrow) {
      const queued = pending
      const auto = autoMode()
      // Keep the outgoing piece and all cues on the original clock.
      // A late worker must never hold the handoff or replace a live retry.
      const ready = canPrefetch() && t === cycle.total
        ? ahead.take(cycle, traffic, nextBoard(), auto)
        : undefined
      const next = takeOverWhenFolded ? undefined : ready ?? retryThrow(cycle)
      // Only a continued floor pickup still owns the outgoing body.
      if (next?.req.throwElapsed === undefined) {
        const loose = floorCubes.leaveThrow(cycle)
        if (!next && loose && !thrown(cycle.c)) config = dropped.get(loose)!
      }
      if (!next) {
        // A contact can cut a reach short. Finish only the empty withdrawal,
        // with the old cube already moving independently on the carpet.
        const { q } = cycle.sample(t)
        if (folded(q[3], q[4]).every((v, i) => Math.abs(v - q[i]) < 1e-7)) return holdForDriver()
        const brake = measuredBrake(cycle, t, false)
        const stop = trackCube(cycle, { mode: 'pickup', ...driver.pose, brake })
        return run({ ...stop, lostThrow: false }, overshoot)
      }
      run(next, overshoot, true, auto, ready ? 'worker' : 'cycle')
      pending = queued
      controls()
      return
    }
    if (cycle.missed) {
      // A failed feed ends empty. Keep the settled body, including yaw and
      // roll, in the same field frame for the next approach.
      const fallen = recoverPiece(cycle)
      config = { ...fallen, passage: config.passage }
      if (cycle.c.loose) dropped.delete(cycle.c.loose)
      if (fallen.loose) dropped.set(fallen.loose, config)
      if (takeOverWhenFolded) return holdForDriver()
      // A failed floor pickup keeps its identity on the carpet. Auto can
      // call for another piece without moving or crediting the first one.
      if (!live || thrown(resumeSource(cycle.c))) {
        const queued = pending
        run(retryMiss(cycle, config), overshoot, true, autoMode())
        pending = queued?.loose ? resumeSource(queued) : queued
        controls()
        return
      }
      if (cycle.c.loose) throw Error('The grip is still open. Reposition in Live and try again.')
      if (live && !pending) {
        returnToDriver()
        controls()
        dirty = true
        return
      }
      const queued = pending
      run(plan(config, { mode: live ? 'pickup' : 'cycle', ...driver.pose }), overshoot)
      pending = queued
      controls()
      return
    }
    if (driver.held && (pending || !live)) {
      // A pickup was already committed when the request arrived.
      const queued = pending
      const target = nextBoard().next(config)
      if (!target) return holdForDriver()
      run(fromBase(target, driver.pose, true, driver.printFrame), overshoot)
      pending = queued
      controls()
      return
    }
    if (live && pending && withdrawing(cycle)) {
      // A folded arm does not imply a stopped chassis. Follow the same
      // measured run-out as a Live command entered while turning.
      config = pending
      holdForDriver()
      command('pickup')
      return
    }
    if (pending || (!live && loop)) {
      const board = nextBoard()
      if (canPrefetch() && t === handoffTime()) {
        const ready = ahead.take(workerPlan(), traffic, board)
        if (ready) {
          scene?.resetTracks()
          run(ready, overshoot, true, 'both', 'worker')
          return
        }
      }
      const base = endBase(cycle, t)
      // A fold can finish while the chassis is still moving or turning.
      const brake = withdrawing(cycle) ? measuredBrake(cycle, t, false) : departure(cycle, t)
      const upcoming = { ...(pending ?? config), feedError: queuedFeed }
      const next = pending && !pendingAutoScore && board.next(upcoming)
      let result = next
        ? requestedPlan(next, { mode: live ? 'pickup' : 'cycle', ...base, brake })
        : board.auto(upcoming, base, brake)
      if (!result) {
        if (!clearGrid()) return holdForDriver()
        result = match.auto(upcoming, base)!
      }
      scene?.resetTracks()
      queuedFeed = undefined
      run(result, overshoot, true, live ? undefined : next ? 'pickup' : 'both')
      return
    }
  } catch (e) {
    pause()
    routeFailure(e)
    if (manual()) return
  }
  if (live) returnToDriver()
  controls()
  dirty = true
}
function requestBoard() {
  const board = nextBoard()
  // The empty fold has no score of its own. Show the queued pickup under
  // the next assignment, keeping only placements already seen at the cursor.
  if (!manual() && withdrawing(cycle)) {
    const next = board.withTeammates(cycle, t)
    next.agreement = traffic.agreement
    return next
  }
  return lastTeammate() ? board.withTeammates(cycle, t) : board
}
function requestChange(patch: Partial<Config>, pickup = false) {
  ahead.clear()
  takeOverWhenFolded = false
  const intent = pickup ? preferredPickup(pending ?? config) : (pending ?? config)
  const issued = cycle.observedAt?.(t).plan ?? cycle
  const fresh = pickup || (patch.piece && patch.piece !== intent.piece)
  const next = { ...(fresh && intent.loose ? resumeSource(intent) : intent), ...patch }
  if (
    !manual() &&
    (t >= callTime(cycle) || cycle.req.mode === 'score') &&
    !next.loose &&
    !(cycle.incoming && sameSource(issued.c, next))
  )
    next.feedError = queuedFeed
  if (patch.source) {
    next.preferredPickup = undefined
    next.pickupVariant = undefined
  }
  if (next.piece !== intent.piece) next.distance = minReach(next.piece)
  const board = requestBoard()
  const target = board.next(next)
  if (!target) {
    if (!manual() && board.full && t >= cycle.total) {
      pending = next
      pendingAutoScore = true
      finish(0)
    }
    return
  }
  if (manual()) {
    onStop = undefined
    if (driver.held) {
      const current = selected()
      if (!current) return
      pendingAutoScore = false
      pending = target
      command('score', current, true)
    } else if (pickup) {
      onStop = undefined
      command('pickup', target)
    } else change(target)
    return
  }
  if (tab !== 'sim') return
  try {
    const resume = playing || pickup
    const autoScore = pickup && !live && autoMode() === 'both' && (!pending || pendingAutoScore)
    const auto = live ? undefined : autoScore ? 'both' : 'pickup'
    const state = cycle.sample(t)
    if (t >= cycle.total) {
      pending = target
      pendingAutoScore = autoScore
      finish(0)
      if (!resume) pause()
      return
    }
    if (withdrawing(cycle) || pendingAgreement() || droppedFeed(cycle, t) || (issued.c.loose && fresh)) {
      pendingAutoScore = autoScore
      pending = target
      controls()
      if (!playing && resume) toggle()
      return
    }
    if (
      sameSource(issued.c, target) &&
      idOf(target) === idOf(issued.c) &&
      !(pickup && (issued.c.preferredPickup || (live && (state.held || t >= cycle.drop))))
    ) {
      pending = null
      // Clicking the selected node is an explicit instruction too. Pin
      // what is on screen and discard any unplayed automatic change.
      if (!pickup && patch.row !== undefined && autoMode() === 'both') {
        assign('pickup')
        editCommand(issued)
        config = issued.c
        setup()
      } else controls()
      if (!playing && pickup) toggle()
      return
    }
    const result =
      pickup && (state.held || t >= cycle.drop || (t >= callTime(cycle) && t < cycle.grab))
        ? null
        : redirect(
            cycle,
            t,
            target,
            live && (pickup || cycle.req.mode === 'pickup') ? 'pickup' : 'cycle',
            !live,
          )
    if (result) {
      match.recordTeammates(cycle, t)
      run(result, 0, resume, auto)
    } else {
      pendingAutoScore = autoScore
      pending = target
      controls()
      if (!playing && resume) toggle()
    }
    if (state.held && pending) dirty = true
  } catch (e) {
    showGuide('No clear route', '<p>' + String(e) + '</p>')
  }
}
function chooseNode({ row, col, section }: ReturnType<typeof nodeInfo>) {
  const id = idOf({ row, col, section })
  if (!displayedBoard.canScore(id) || displayedBoard.scores.has(id)) return
  const piece = row === 2 ? config.piece : col === 1 ? 'cube' : 'cone'
  if (manual()) {
    if (driver.held && piece !== config.piece) return
    if (onStop?.pickup) onStop = undefined
    command(driver.held ? 'score' : 'cycle', { piece, row, col, section })
  } else requestChange({ piece, row, col, section })
}
all('[data-node]').forEach((b) => (b.onclick = () => chooseNode(nodeInfo(Number(b.dataset.id)))))
all('[data-piece]').forEach(
  (b) =>
    (b.onclick = () => {
      const piece = b.dataset.piece as Piece,
        c = pending ?? config
      requestChange({
        piece,
        col: c.row === 2 ? c.col : piece === 'cube' ? 1 : c.col === 1 ? 0 : c.col,
      })
    }),
)
all('[data-source]').forEach(
  (b) =>
    (b.onclick = () => {
      const src = b.dataset.source!
      requestChange(
        { side: src === 'front' ? 1 : -1, source: src === 'low' || src === 'high' ? src : 'floor' },
        true,
      )
    }),
)
function useLive(value: boolean) {
  keys.clear()
  onStop = undefined
  if (live === value && !busy) {
    if (!live && !playing) toggle()
    return
  }
  try {
    if (value) {
      ahead.clear()
      live = true
      loop = false
      pending = null
      busy = takeOverWhenFolded = true
      if (t >= cycle.total) return finish(0)
      if (canTakeOver()) takeOver()
      else if (!playing) toggle()
      controls()
      dirty = true
    } else {
      takeOverWhenFolded = false
      // Keep integrating live motion until the planner can inherit a
      // bounded stop. Switching mode at speed must not freeze the wheels.
      const { vx, vz, omega } = driver.twist
      const { x, z, yaw } = driver.pose
      const brake = !busy && !omega ? brakeTail(config, x, z, yaw, vx, vz, driver.held) : undefined
      if (!busy && (((vx || vz || omega) && !brake) || floorCubes.moving(config.loose))) {
        onStop = { run: () => useLive(false) }
        dirty = true
        return
      }
      if (!busy && !driver.held && match.full && !clearGrid()) return
      if (!busy && floorCubes.lost(config.loose)) config = resumeSource(config)
      const board = nextBoard()
      const n = board.next({ ...config, ...selected() })
      if (!busy && driver.held && !n) {
        controls()
        return
      }
      const base = brake ? { x: brake.final[3], z: brake.final[4], yaw } : driver.pose
      let next = busy
        ? null
        : driver.held && n
          ? fromBase(n, base, true, driver.printFrame)
          : config.loose && n
            ? fromBase(n, base)
            : board.auto(queuedFeed === undefined ? config : { ...config, feedError: queuedFeed }, base)
      if (next && brake) next = plan(next.c, { ...next.req, ...driver.pose, brake })
      driver.halt()
      live = false
      busy = false
      loop = true
      scene?.resetTracks()
      if (next) {
        const pickup = !driver.held && !config.loose
        if (pickup) queuedFeed = undefined
        run(next, 0, true, pickup ? 'both' : undefined, 'live')
      } else {
        controls()
        if (!playing) toggle()
      }
    }
  } catch (e) {
    showGuide('No clear route', '<p>' + String(e) + '</p>')
  }
}
// Replacing a command before the next maneuver must keep the measured
// prefix, camera queue and odometry just like a change of traffic.
function replaceRemaining(field: Traffic, same: boolean, command?: Plan) {
  const world = field.enabled ? field.world(nextBoard()) : () => []
  const auto = autoMode()
  const changed = switchField(cycle, t, world, assist, same, impacts, command, targets(auto))
  replayFields.preserve(cycle, changed.plan, traffic, t)
  scene?.handoff(cycle, 0, changed.plan, workerPlan())
  steering = undefined
  checked = cycle = changed.plan
  if (auto) assign(auto)
  impacts = changed.impacts
  floorCubes.start(cycle, impacts, field.enabled ? world : undefined, t)
  continuation = undefined
}
function editCommand(command: Plan) {
  ahead.clear()
  if (t > 0 && t < cycle.total && cycle.observedAt) replaceRemaining(traffic, true, command)
  else {
    const auto = autoMode()
    if (!t) continuation = driverHistory(command)
    cycle = command
    if (auto) assign(auto)
  }
}
// Route preferences never change the chosen node or release a held piece.
// Keep a committed pickup intact when the next drive can be changed in place.
routeSelect.onchange = () => {
  const previous = cycle,
    base = workerPlan(),
    from = t
  const passage = routeSelect.value as Config['passage']
  const next = { ...config, passage }
  if (pending) pending = { ...pending, passage }
  if (manual() || withdrawing(cycle) || pendingAgreement()) {
    config = next
    if (manual()) refreshPreview()
  } else {
    const current = cycle.sample(t)
    try {
      const view = cycle.observedAt?.(t)
      const command = view?.plan ?? cycle
      const elapsed = view?.elapsed ?? t
      if (
        t === 0 ||
        (elapsed < command.driveStart && !command.phases.some((s) => s.name === 'To pickup'))
      ) {
        const candidate = plan(next, {
          ...command.req,
          lanes: undefined,
          predict: undefined,
        })
        const pose = candidate.sample(elapsed)
        const before = command.sample(elapsed)
        if (
          pose.q.every((v, i) => Math.abs(v - before.q[i]) < 1e-6) &&
          Math.abs(pose.yaw - before.yaw) < 1e-6
        ) {
          editCommand(candidate)
        }
      } else if (['To pickup', 'Drive', 'Return'].includes(current.phase.name)) {
        const result = redirect(cycle, t, next, command.req.mode)
        if (result) {
          ahead.clear()
          continuation = driverHistory(result)
          traffic.sample(t)
          match.recordTeammates(cycle, t)
          const auto = autoMode()
          cycle = traffic.start(result, 0, targets(auto), assist, continuation?.camera)
          if (auto) assign(auto)
          game.advance(t)
          t = 0
        }
      }
    } catch {
      /* Already inside a passage. Apply the preference on the next drive. */
    }
    config = next
  }
  setup()
  if (t === 0 && cycle !== previous) scene?.handoff(previous, from, cycle, base)
}
$('#liveMode').onclick = () => useLive(true)
$('#auto').onclick = () => useLive(false)
$('#defaults').onclick = () => {
  recentCycles.length = 0
  takeOverWhenFolded = false
  busy = false
  autoSnap = true
  pending = null
  queuedFeed = undefined
  config = preferredPickup(resumeSource(config))
  floorCubes.reset()
  clearGrid(true)
  startLiveContact()
  traffic = new Traffic(traffic.enabled, traffic.replay.match, traffic.replay.replace, traffic.teammateScoring)
  match.agreement = traffic.agreement
  driver.reset(defaults)
  openField()
  change({ ...defaults, seed, moveArmWhileDriving, ...openNode('cone', 0, driver.pose.z) }, true)
}
$('#preload').onclick = () => {
  onStop = undefined
  driver.placed = null
  scene?.resetPiece()
  if (config.loose) config = resumeSource(config)
  driver.held = !driver.held
  driver.printFrame = undefined
  refreshPreview()
  controls()
  dirty = true
}
$('#pickup').onclick = action
all('[data-key]').forEach((b) => {
  const key = b.dataset.key!
  b.onpointerdown = (e) => {
    e.preventDefault()
    b.setPointerCapture(e.pointerId)
    keys.add(key)
    b.classList.add('pressed')
  }
  b.onlostpointercapture = () => {
    keys.delete(key)
    b.classList.remove('pressed')
  }
})
function keyUp(code: string) {
  keys.delete(code)
  $('[data-key="' + code + '"]')?.classList.remove('pressed')
}
window.addEventListener('keyup', (e) => keyUp(e.code))
window.addEventListener('blur', () => {
  keys.clear()
  driver.halt()
  all('.pressed').forEach((b) => b.classList.remove('pressed'))
})
$('#play').onclick = toggle
previousCycle.onclick = () => {
  const replay = recentCycles.pop()
  if (!replay) return
  const resume = playing
  replay()
  if (resume) toggle()
}
$('#reset').onclick = () => seek(0)
$('#loop').onclick = () => {
  $('#loop').classList.toggle('on', (loop = !loop))
  $('#loop').setAttribute('aria-pressed', String(loop))
}
input('time').oninput = () => seek((+input('time').value / 1000) * cycle.total)
function slider(
  id: string,
  label: string,
  min: number,
  max: number,
  v: number,
  unit: string,
  step = 1,
  color?: string,
) {
  return `<label class="slider" style="--c:${color ?? 'var(--accent)'}"><span class="row"><span>${label}</span><output id="${id}Val">${step < 1 ? num(v) : Math.round(v)}${unit}</output></span><input type="range" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${v}" id="${id}" style="--progress:${((v - min) / (max - min)) * 100}%"></label>`
}
// Offset one physical feed. Once intake has started the in-flight body
// cannot be moved by the slider. Stage that change for the next piece.
html('#feedControls', slider('feedOffset', 'Side offset', -maxFeedCm, maxFeedCm, 0, ' cm'))
function feedValue() {
  return queuedFeed ?? offset(config)
}
function showFeed() {
  const cm = Math.round(feedValue() * 100)
  setRange(input('feedOffset'), cm)
  $('#feedOffsetVal').textContent = cm + ' cm'
  $('#feedState').textContent =
    (queuedFeed === undefined ? '' : 'Next · ') + (cm ? cm + ' cm' : 'Centered')
}
function setFeed(cm: number) {
  const feedError = clamp(cm, -maxFeedCm, maxFeedCm) / 100
  ahead.clear()
  if (manual() && !driver.held && !config.loose) {
    config = { ...config, feedError }
    queuedFeed = undefined
    refreshPreview()
  } else if (
    !manual() &&
    !withdrawing(cycle) &&
    !cycle.c.loose &&
    cycle.req.mode !== 'score' &&
    (t === 0 || t < callTime(cycle))
  ) {
    // A completed replay can contain a later deflection. Rebuild the
    // feed from what the driver has actually observed at this instant.
    const command = cycle.observedAt?.(t).plan ?? cycle
    editCommand(plan({ ...command.c, feedError }, command.req))
    config = { ...config, feedError }
    queuedFeed = undefined
    setup()
  } else queuedFeed = feedError
  showFeed()
  dirty = true
}
input('feedOffset').oninput = () => {
  $('#feedOffsetVal').textContent = input('feedOffset').value + ' cm'
  setRange(input('feedOffset'), +input('feedOffset').value)
}
input('feedOffset').onchange = () => setFeed(+input('feedOffset').value)
$('#offCenter').onclick = () => setFeed(32)
$('#centerFeed').onclick = () => setFeed(0)
function kinematics() {
  const f = fk(lab, config.piece),
    forward = mode === 'forward'
  html(
    '#kin',
    `<div class="heading"><h1>Kinematics</h1><button id="resetLab" title="Reset lab">${icon('ArrowCounterClockwise')}</button></div>
 <div class="seg"><button id="forward" class="${forward ? 'on' : ''}">Forward</button><button id="inverse" class="${!forward ? 'on' : ''}">Inverse</button></div>
 <p>${forward ? 'Set three joint angles and watch where the gripper lands. The elbow and wrist angles are relative to the link before them.' : 'Drag the blue target or set a grip point and pitch. The solver subtracts the tool offset, then finds the two angles that put the wrist there.'}</p>
 ${forward ? names.map((n, i) => slider('j' + i, n, limits[i][0], limits[i][1], lab[i], '°', 1, colors[i])).join('') : slider('j0', 'Target X', -2.4, 2.4, f.x, ' m', 0.01) + slider('j1', 'Target Y', 0, 2.5, f.y, ' m', 0.01) + slider('j2', 'Tool pitch', -180, 180, ((f.pitch + 540) % 360) - 180, '°')}
 <div id="labNote" class="tip"></div><div class="formula" id="math"></div>
 <p class="note">${forward ? 'Try rotating only the shoulder. All three links turn together. What stays constant?' : 'Only the front elbow solution is enabled. Move the target toward full extension to investigate the reach limit.'}</p>`,
  )
  $('#resetLab').onclick = () => {
    lab = [...q0]
    kinematics()
  }
  $('#forward').onclick = () => {
    mode = 'forward'
    kinematics()
  }
  $('#inverse').onclick = () => {
    mode = 'inverse'
    kinematics()
  }
  function solve() {
    const vals = [0, 1, 2].map((i) => +input('j' + i).value)
    vals.forEach((v, i) => {
      setRange(input('j' + i), v)
      $('#j' + i + 'Val').textContent = !forward && i !== 2 ? num(v) + ' m' : Math.round(v) + '°'
    })
    const [a, b, w] = vals
    scene?.labTarget(forward ? null : [a, b], (x, y) => {
      setRange(input('j0'), x)
      setRange(input('j1'), y)
      solve()
    })
    const q: Pose | null = forward ? [a, b, w, 0, 0] : ik(a, b, w, -1, config.piece)
    const note = $('#labNote')
    const msg = q ? blocked(q, config, false, false) : 'Beyond reach'
    const locked = q && frontViolation(q)
    if (q && !locked) lab = q
    note.classList.toggle('error', !!msg)
    note.textContent = !q
      ? 'No solution. The wrist must be 0.28–1.90 m from the shoulder. Holding the last pose.'
      : locked
        ? 'Front-side limit. Turn the chassis to reach behind the robot.'
        : msg
          ? msg + '. This pose is for inspection only.'
          : 'Within the joint and clearance limits.'
    const p = fk(lab, config.piece),
      r = Math.hypot(p.wx, p.wy - H)
    $('#math').textContent = forward
      ? 'φ = θ₁ + θ₂ + θ₃ = ' +
        degrees(p.pitch) +
        '\nWrist X = L₁ cos θ₁ + L₂ cos(θ₁ + θ₂)\nWrist Y = H + L₁ sin θ₁ + L₂ sin(θ₁ + θ₂)\nWrist = (' +
        num(p.wx) +
        ', ' +
        num(p.wy) +
        ') m'
      : 'r² = xʷ² + (yʷ − H)²\ncos θ₂ = (r² − L₁² − L₂²) / (2L₁L₂)\n' +
        (q ? 'r = ' + num(r) + ' m  ·  θ₂ = ' + degrees(q[1]) : '|cos θ₂| > 1') +
        '\nθ₃ = φ − θ₁ − θ₂'
    dirty = true
  }
  for (let i = 0; i < 3; i++) input('j' + i).oninput = solve
  solve()
}
function planning() {
  const route = cycle.route
  const direct = !cycle.comparison.some((s) => s.reason)
  const peak = Math.max(
    ...cycle.comparison.map((s) => Math.max(s.f.my + 0.067, s.f.wy + 0.059, s.f.ey + 0.061)),
  )
  const actual = (GRID - BUMPER - cycle.place[3]) / INCH
  const error = cycle.comparison.find((s) => s.reason)?.reason
  const deployment = cycle.phases.find((s) => s.name === 'Deploy')?.approach
  const phases = cycle.phases.filter((s) =>
    ['Grip', 'Drive', 'Strafe', 'Deploy', 'Place', 'Stow'].includes(s.name),
  )
  html(
    '#plan',
    `<div class="heading"><h1>Path planning</h1><button id="resetPlan" title="Reset planner">${icon('ArrowCounterClockwise')}</button></div>
 <p>The arm moves in one plane. Try a 2″ error in each direction and watch which part of the robot corrects it.</p>
 ${slider('back', 'Behind grid', 0, 6, config.gap / INCH, '″', 0.5)}
 ${slider('across', 'Lateral error', -6, 6, config.lateral / INCH, '″', 0.5)}
 <button class="inlineAction" id="offsetDemo">Try 2″ back and 2″ to the side</button>
 <div class="tip">${Math.abs(actual - config.gap / INCH) > 0.01 ? 'Beyond reach. Swerve closes the gap to ' + actual.toFixed(1) + '″.' : 'The bumper stops ' + actual.toFixed(1) + '″ from the grid.'} ${config.lateral ? 'Swerve corrects ' + Math.abs(config.lateral / INCH).toFixed(1) + '″ sideways.' : ''} ${deployment ? 'The arm starts opening ' + deployment.distance.toFixed(2) + ' m before the stop.' : 'The arm waits for a clear approach.'} The arm aims for the predicted stop. Speed and turning limit how far it can reach on the way.</div>
 ${config.source === 'floor' ? slider('distance', 'Floor pickup reach', minReach(config.piece), 1.34, config.distance, ' m', 0.01) + '<button id="optimize" class="inlineAction">Find best pickup distance</button>' : ''}
 ${slider('limit', 'Robot height limit', 1.7, 2.2, config.limit, ' m', 0.01)}
 <p id="plannerNote" class="note">${direct ? 'Direct interpolation clears this deployment.' : '<b style="color:#ff8b6d">Red</b> is direct interpolation. ' + (peak > config.limit ? 'Peak ' + num(peak) + ' m exceeds the limit.' : error + '.') + ' <b style="color:var(--accent-text)">Blue</b> uses A* with ' + (route.length - 2) + ' intermediate poses.'} The curves track the roller envelope during deployment.</p>
 <div class="steps">${phases.map((ph) => `<button data-phase="${cycle.phases.indexOf(ph)}">${ph.name}<span class="mono">${num(ph.start)} s</span></button>`).join('')}</div>
 <p class="note">${cycle.feasible} of ${cycle.tests} sampled pitch options passed the pickup and placement checks.</p>`,
  )
  if (config.source === 'floor')
    input('optimize').onclick = async () => {
      const button = input('optimize')
      button.disabled = true
      const search = pickupSearch(config)
      const first = 100 * minReach(config.piece)
      const count = 135 - first
      let state = search.next()
      while (!state.done) {
        button.textContent = 'Testing ' + (state.value - first + 1) + ' of ' + count + ' distances'
        await new Promise(requestAnimationFrame)
        if (!button.isConnected || tab !== 'plan') return
        state = search.next()
      }
      button.disabled = false
      const distance = state.value
      if (distance === null) {
        button.textContent = 'No direct pickup within the limits'
        return
      }
      if (change({ distance }))
        $('#optimize').textContent = 'Best of ' + count + ' distances · ' + num(distance) + ' m'
    }
  $('#resetPlan').onclick = () =>
    change({ distance: minReach(config.piece), limit: defaults.limit, gap: 0, lateral: 0 })
  $('#offsetDemo').onclick = () => {
    if (change({ gap: 2 * INCH, lateral: 2 * INCH })) seek(cycle.driveStart)
  }
  for (const id of ['distance', 'limit', 'back', 'across']) {
    const el = input(id)
    if (!el) continue
    const inches = id === 'back' || id === 'across'
    el.oninput = () => {
      setRange(el, +el.value)
      $('#' + id + 'Val').textContent = inches
        ? (+el.value).toFixed(1) + '″'
        : num(+el.value) + ' m'
    }
    el.onchange = () => {
      if (
        change(
          id === 'back'
            ? { gap: +el.value * INCH }
            : id === 'across'
              ? { lateral: +el.value * INCH }
              : { [id]: +el.value },
        ) &&
        inches
      )
        seek(cycle.driveStart)
    }
  }
  all('[data-phase]').forEach(
    (b) => (b.onclick = () => seek(cycle.phases[+b.dataset.phase!].start)),
  )
}
function power() {
  const m = weights(config, true)
  html(
    '#power',
    `<div class="heading"><h1>Dynamics</h1><button id="resetPower" title="Reset estimates">${icon('ArrowCounterClockwise')}</button></div>
 <p>Blue marks the center of mass. Orange marks the load on the carpet. The blue planes follow the bumpers.</p>
 <h3>Roller release</h3>
 <div class="seg releases">${(['cone', 'cube'] as const).map((p) => `<button data-release="${p}" class="${config.piece === p ? 'on' : ''}" aria-pressed="${config.piece === p}">${p === 'cone' ? 'Cone' : 'Cube'}</button>`).join('')}</div>
 ${slider('exitSpeed', 'Exit speed', 0.1, 1.5, cycle.flight.exitSpeed, ' m/s', 0.01)}
 <div id="impactPlot">${impactProfile(cycle)}</div>
 <div class="row replayActions"><button class="secondary" id="watchGrip">Intake</button><button class="secondary" id="watchExit">${icon('Play')} Replay release</button></div>
 <p class="note">Drag the chart to inspect each impact. Above the dashed line, the ${config.piece === 'cone' ? 'open rim' : 'cube center'} is moving up. Change speed to repeat the same throw. This experiment leaves your match untouched.</p>
 ${driveProfile(cycle)}
 <div id="load"></div>
 <h3>Arm motors</h3>
 <table><thead><tr><th>Joint</th><th>N·m</th><th>RPM</th><th>A</th><th>V</th></tr></thead><tbody id="motors"></tbody></table>
 <p class="note">Torque is at the output. Speed, current and voltage are per motor. Negative values indicate direction.</p>
 <h3>Mass estimates</h3>
 ${slider('ballast', 'Chassis and belly pan', 20, 58, config.ballast, ' kg')}
 ${slider('massScale', 'Moving mass scale', 0.65, 1.6, config.massScale, '×', 0.05)}
 <div class="steps masslist">${['Upper arm', 'Forearm', 'Wrist and intake', 'Game piece'].map((label, i) => `<div class="row">${label}<span class="mono">${m[i + 1].toFixed(3)} kg</span></div>`).join('')}</div>
 <h3>Swerve modules</h3><div id="moduleData"></div>
 <details><summary>Motor and stability model</summary><p>Two NEOs per shoulder and elbow drive, one NEO 550 for wrist motion and another for the rollers. Estimated reductions are ${gearing.map((x) => x.toFixed(1)).join(', ')} to 1. The rollers use a 40∶6 reduction with assumed feed resistance of 18 N for a cone and 10 N for a cube. The drive model uses <a href="https://www.swervedrivespecialties.com/products/mk5i-swerve-module" target="_blank" rel="noreferrer">SDS MK5 R2</a> gearing (6.03 to 1), 4″ wheels and NEOs. Free speed is 16.9 ft/s (${speedLabel}). Voltage and acceleration limit actual travel. The CAD retains its original REV modules.</p><p>Inverse dynamics sums gravity, inertia and acceleration at each joint. The timing pass slows moves near motor limits or a wheel contact edge. A negative tip margin predicts wheel lift. This is an estimate with rigid links and ideal traction.</p></details>`,
  )
  input('impactSeek').oninput = () => {
    if (activeView !== 'Intake') view('Intake')
    seek(cycle.free + +input('impactSeek').value)
  }
  const exit = input('exitSpeed')
  exit.oninput = () => {
    setRange(exit, +exit.value)
    $('#exitSpeedVal').textContent = num(+exit.value) + ' m/s'
  }
  exit.onchange = () => {
    cycle = plan(config, { mode: 'cycle', exitSpeed: +exit.value })
    setup()
    power()
    view('Intake')
    seek(cycle.free)
  }
  function replay(release: boolean) {
    seek(release ? cycle.drop - 0.1 : cycle.intakeStart - (config.source === 'low' ? 0.42 : 0.15))
    view('Intake')
    if (!reducedMotion.matches) toggle()
  }
  $('#watchGrip').onclick = () => replay(false)
  $('#watchExit').onclick = () => replay(true)
  all('[data-release]').forEach(
    (b) =>
      (b.onclick = () => {
        const piece = b.dataset.release as Piece
        if (config.piece === piece) return
        const next = { ...config, piece, col: piece === 'cube' ? 1 : 2, distance: minReach(piece) }
        try {
          cycle = plan(next, { mode: 'cycle', exitSpeed: nominalExit(piece) })
          config = next
          setup()
          power()
          $('[data-release=' + piece + ']').focus({ preventScroll: true })
          view('Intake')
          seek(cycle.drop)
        } catch (e) {
          showGuide('No clear route', '<p>' + String(e) + '</p>')
        }
      }),
  )
  input('speedSeek').oninput = () => seek(+input('speedSeek').value)
  for (const id of ['ballast', 'massScale']) {
    const el = input(id)
    el.oninput = () => {
      setRange(el, +el.value)
      $('#' + id + 'Val').textContent = el.value + (id === 'ballast' ? ' kg' : '×')
    }
    el.onchange = () => {
      const r = t / cycle.total
      if (change({ [id]: +el.value })) seek(r * cycle.total)
    }
  }
  $('#resetPower').onclick = () =>
    change({ massScale: 1, ballast: 44 }, false, nominalExit(config.piece))
}
function wheelTable(w: ReturnType<typeof swerve>) {
  return (
    '<table><thead><tr><th>Wheel</th><th>Angle</th><th>m/s</th><th>RPM</th></tr></thead><tbody>' +
    w
      .map(
        (v, i) =>
          `<tr><td>${['Rear L', 'Rear R', 'Front L', 'Front R'][i]}</td><td>${Math.round((v.angle * 180) / Math.PI)}°</td><td>${num(v.speed)}</td><td>${Math.round(v.rpm)}</td></tr>`,
      )
      .join('') +
    '</tbody></table>'
  )
}
function powerReadout() {
  moveProfile(cycle, t)
  moveImpact(cycle, t)
  const f = cycle.forces(t)
  html(
    '#motors',
    [...f.arm, f.roller]
      .map(
        (v, i) =>
          `<tr class="${v.usage > 1 ? 'warn' : ''}"><td>${names[i] ?? 'Rollers'}</td><td>${v.torque.toFixed(1)}</td><td>${Math.round(v.rpm)}</td><td>${v.current.toFixed(1)}</td><td>${v.volts.toFixed(1)}</td></tr>`,
      )
      .join(''),
  )
  html('#moduleData', wheelTable(f.wheels))
  html(
    '#load',
    `<div class="row"><span>Mass</span><b>${f.mass.toFixed(1)} kg</b></div><div class="row"><span>Center height</span><b>${num(f.cy)} m</b></div><div class="row"><span>Tip margin</span><b>${(f.tip * 100).toFixed(1)} cm</b></div><div class="balance"><i style="left:${clamp(50 + (f.pressure * 50) / 0.32385, 0, 100)}%"></i></div><div class="row"><span>Rear</span><span>Front</span></div>${f.usage > 1 ? '<b class="warn">Estimated limit exceeded</b>' : ''}`,
  )
}
function layers() {
  document.body.classList.toggle('lab', tab !== 'sim')
  scene?.layers(
    input('labelsOn').checked,
    input('traceOn').checked,
    tab === 'kin',
    tab === 'plan',
    input('driveOn').checked,
  )
  $('#trafficLayer').hidden = tab !== 'sim'
  $('#predictionLayer').hidden = tab !== 'sim' || !traffic.enabled
  $('#predictions').classList.toggle('on', input('predictionsOn').checked)
  $('#predictions').setAttribute('aria-pressed', String(input('predictionsOn').checked))
  $('#director').hidden = tab !== 'sim'
  $('#traceLabel').textContent = tab === 'plan' ? 'Roller comparison' : 'Game piece path'
  $('.speed-scale').hidden = tab === 'kin' || !input('driveOn').checked
  dirty = true
}
// The teaching workspaces have their own time slider. A detour into
// the equations should not reset the robot or lose a queued pickup.
let suspended:
  | {
      cycle: typeof cycle
      config: Config
      t: number
      playing: boolean
      busy: boolean
      loop: boolean
      pending: Config | null
    }
  | undefined
all('[data-tab]').forEach(
  (b) =>
    (b.onclick = () => {
      const next = b.dataset.tab!
      if (tab === next) return
      keys.clear()
      if (tab === 'sim') {
        suspended = { cycle, config, t, playing, busy, loop, pending }
        config = resumeSource(config)
        busy = false
        pending = null
      }
      onStop = undefined
      driver.halt()
      tab = next
      panel(next !== 'sim' || simulatorPanel)
      pause()
      loop = false
      let resume = false
      if (tab === 'sim' && suspended) {
        const saved = suspended
        suspended = undefined
        busy = saved.busy
        loop = saved.loop
        pending = saved.pending
        config = saved.config
        cycle = saved.cycle
        t = saved.t
        resume = saved.playing
        setup()
      } else if (
        tab === 'power' ||
        cycle.missed ||
        cycle.lostThrow ||
        cycle.c.feedError ||
        cycle.c.loose ||
        cycle.req.mode !== 'cycle' ||
        cycle.req.x !== undefined ||
        cycle.req.exitSpeed !== undefined
      ) {
        cycle = plan(config, {
          mode: 'cycle',
          exitSpeed: tab === 'power' ? nominalExit(config.piece) : undefined,
        })
        t = 0
        setup()
      }
      all('[data-tab]').forEach((el) => {
        el.classList.toggle('active', el === b)
        if (el === b) el.setAttribute('aria-current', 'page')
        else el.removeAttribute('aria-current')
      })
      for (const id of ['sim', 'kin', 'plan', 'power']) $('#' + id).hidden = id !== tab
      $('.transport').hidden = $('#graph').hidden = tab === 'kin'
      all('#options label')
        .slice(1)
        .forEach((el) => (el.hidden = tab === 'kin'))
      $('#readout').hidden = tab !== 'kin'
      if (tab === 'kin') kinematics()
      if (tab === 'power') power()
      controls()
      if (tab === 'plan') planning()
      view(tab === 'sim' || tab === 'power' ? 'Perspective' : 'Side')
      $('.panelBody').scrollTop = 0
      layers()
      if (resume) toggle()
    }),
)
function closeMenus() {
  all('.menu').forEach((m) => (m.hidden = true))
  all('.popover [aria-controls]').forEach((b) => b.setAttribute('aria-expanded', 'false'))
}
document.addEventListener('click', (e) => {
  if (!(e.target as Element).closest('.popover')) closeMenus()
})
for (const [btn, menu] of [
  ['view', 'viewMenu'],
  ['rate', 'speeds'],
]) {
  $('#' + btn).onclick = () => {
    const m = $('#' + menu),
      closed = m.hidden
    closeMenus()
    m.hidden = !closed
    $('#' + btn).setAttribute('aria-expanded', String(closed))
  }
}
let activeView: View = 'Perspective'
function applyTracking() {
  const subject = follow.value
  const index = shownField.replay.teams.findIndex((r) => String(r.team) === subject)
  if (subject !== 'free') activeView = 'Perspective'
  setActive(
    '#views button',
    (b) => subject !== 'roam' && subject !== 'free' && b.textContent === activeView,
  )
  scene?.watch(subject === 'free' || subject === 'roam' ? subject : index)
  dirty = true
}
follow.onchange = applyTracking
function view(v: View) {
  follow.value = v === 'Top' || v === 'Grid' ? 'free' : '1414'
  scene?.setView(v)
  dirty = true
  activeView = v
  $('#view').title = v + ' · Camera, layers and help'
  setActive('#views button', (b) => b.textContent === v)
  closeMenus()
}
html(
  '#views',
  ['Perspective', 'Side', 'Front', 'Top', 'Intake', 'Grid']
    .map((v) => `<button>${v}</button>`)
    .join(''),
)
setActive('#views button', (b) => b.textContent === 'Perspective')
all('#views button').forEach(
  (b) =>
    (b.onclick = () => {
      const open = !$('#viewMenu').hidden
      view(b.textContent as View)
      if (open) $('#view').focus()
    }),
)
html('#speeds', playbackRates.map((v) => `<button>${v}×</button>`).join(''))
$('#rate span').textContent = speed + '×'
all('#speeds button').forEach(
  (b) =>
    (b.onclick = () => {
      speed = parseFloat(b.textContent!)
      $('#rate span').textContent = speed + '×'
      closeMenus()
    }),
)
input('labelsOn').onchange = layers
input('traceOn').onchange = layers
input('driveOn').onchange = layers
input('predictionsOn').onchange = layers
$('#predictions').onclick = () => input('predictionsOn').click()
// A new assignment can leave the previous release as our last open node.
// Cancel the unplayed departure, then finish the original stow and rebound
// on the new field. No second pickup, release or score is needed.
function finishLanding(field: Traffic, same: boolean, release: NonNullable<typeof outgoing>) {
  const { plan: prior, start } = release
  const from = game.timeAt(0) - start
  match.agreement = prior.agreement
  field.start(prior, from)
  const world = field.enabled ? field.world(nextBoard()) : () => []
  const tail = switchField(prior, from, world, assist, same).stages[1]
  field.startPrepared()
  release.finishing = true
  const remaining = start + prior.settled - game.timeAt(0)
  checked = cycle = { ...tail.plan, settled: remaining, total: Math.max(remaining, tail.plan.total) }
  impacts = tail.response
  steering = continuation = undefined
  config = cycle.c
  assign()
  floorCubes.start(cycle, impacts, field.enabled ? field.world() : undefined)
}
function setTraffic(enabled: boolean, scoring = traffic.teammateScoring) {
  const recording = zebraMatches.find((m) => m.match === matchSelect.value)!
  const team =
    recording.teams.find((t) => t.team === Number(teamSelect.value)) ?? recording.teams[0]
  const next = new Traffic(enabled, recording, team.team, scoring)
  const ended = tab === 'sim' && !manual() && t >= cycle.total
  ahead.clear()
  const played = !manual() && replayFields.at(cycle, t)
  const priorField = played ? played.field : traffic
  const same = sameRecording(next, priorField)
  if (recording === priorField.replay.match && next.replay.mirror === priorField.replay.mirror)
    next.now = played ? played.epoch + t : manual() ? traffic.now : traffic.timeAt(t)
  else if (!manual()) next.now += t
  if (manual()) {
    match.agreement = next.agreement
    next.advance(0)
    startLiveContact(fieldHistory(liveHistory(), next, same))
  } else if (ended) {
    // All events have played. A change here applies to the next delivery.
    replayFields.preserve(cycle, cycle, traffic, Infinity)
    next.start(cycle, t)
  } else if (t > 0 && t < cycle.total && tab === 'sim') {
    // Drop the old, unplayed simulation. A newly selected recording
    // starts with an empty camera history, while a switch of assist can
    // keep both the measurements and the post-contact velocities.
    next.start(cycle, t)
    replaceRemaining(next, same)
  } else if (tab === 'sim') {
    match.agreement = next.agreement
    if (outgoing && landingPending() && (outgoing.finishing || nextBoard().full)) {
      finishLanding(next, same, outgoing)
      traffic = next
      showTraffic()
      setup()
      return
    }
    const auto = autoMode()
    const first = cycle.observedAt?.(0).plan ?? cycle
    continuation = historyAtCursor(next)
    const request = {
      ...first.req,
      predict: undefined,
      lanes: undefined,
      parked: undefined,
    }
    // At the opening there is no played prefix. A bay the old recording
    // closed may be open again, so let the new camera choose afresh.
    let raw = first
    if (
      auto &&
      first.c.preferredPickup &&
      !first.c.loose &&
      request.mode === 'cycle' &&
      request.throwSeed === undefined &&
      request.throwElapsed === undefined
    ) {
      try {
        raw = plan(preferredPickup(first.c), request)
      } catch {
        // The mechanism itself can still require the alternate feed.
      }
    }
    // An empty withdrawal has no pickup to replan.
    if (withdrawing(first)) raw = { ...first, c: { ...first.c, passage: config.passage } }
    else if (raw === first) raw = plan(first.c, request)
    if (request.mode !== 'pickup') {
      if (match.full && request.mode !== 'score' && loop) clearGrid()
      const target = nextBoard().next(raw.c)
      if (!target) {
        traffic = next
        showTraffic()
        rememberRobot()
        return holdForDriver()
      }
      if (target !== raw.c) raw = plan(target, request)
    }
    cycle = next.start(raw, 0, !raw.missed && !raw.c.loose ? targets(auto) : undefined, assist, continuation?.camera)
    config = cycle.c
    if (auto) assign(auto)
    checked = undefined
  }
  traffic = next
  showTraffic()
  if (pending && !manual() && withdrawing(cycle)) pending = requestBoard().next(pending) ?? pending
  if (manual() && !onStop?.pickup) {
    const target = selected()
    if (target) {
      aim = target
      config = { ...config, ...target }
    }
    refreshPreview()
  }
  setup()
}
input('trafficOn').onchange = () => setTraffic(input('trafficOn').checked)
$('#trafficToggle').onclick = () => setTraffic(!traffic.enabled)
$('#allies').onclick = () => setTraffic(traffic.enabled, !traffic.teammateScoring)
$('#assist').onclick = () => {
  assist = !assist
  if (!manual() && traffic.enabled) setTraffic(true)
  else controls()
}
matchSelect.onchange = teamSelect.onchange = () => setTraffic(true)
let simulatorPanel = false
function panel(open: boolean) {
  if (tab === 'sim') simulatorPanel = open
  const button = $('#panelToggle')
  const aside = $('aside')
  if (!open && aside.contains(document.activeElement)) button.focus({ preventScroll: true })
  closeMenus()
  document.body.classList.toggle('quiet', !open)
  button.setAttribute('aria-expanded', String(open))
  button.title = (open ? 'Hide' : 'Show') + ' controls (backslash)'
  aside.inert = !open
  scene?.panel(open, reducedMotion.matches)
  dirty = true
}
panel(false)
$('#panelToggle').onclick = () => panel(document.body.classList.contains('quiet'))
function playback() {
  if (tab === 'kin') return
  const feedback = !manual() && tab === 'sim' && document.body.classList.contains('quiet')
  toggle()
  if (!feedback) return
  const cue = $('#cue')
  html('#cue', icon(playing ? 'Play' : 'Pause'))
  cue.hidden = false
  cue.getAnimations().forEach((a) => a.cancel())
  const animation = cue.animate(
    [
      { opacity: 0, scale: reducedMotion.matches ? '1' : '.8' },
      { opacity: 0.95, scale: '1', offset: 0.16 },
      { opacity: 0.95, scale: '1', offset: 0.44 },
      { opacity: 0, scale: reducedMotion.matches ? '1' : '1.15' },
    ],
    { duration: 530, easing: 'ease-out' },
  )
  animation.onfinish = () => {
    cue.hidden = true
  }
}
$('#home').onclick = () => view(tab === 'sim' || tab === 'power' ? 'Perspective' : 'Side')
$('#plus').onclick = () => scene?.zoom(0.82)
$('#minus').onclick = () => scene?.zoom(1 / 0.82)
$('#fullscreen').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}
if (!document.fullscreenEnabled) $('#fullscreen').hidden = true
const dialog = $<HTMLDialogElement>('#manual')
function routeFailure(error: unknown) {
  const afterFold = withdrawing(cycle)
  if (afterFold && !manual()) holdForDriver()
  const advice = afterFold ? ' Reposition in Live and try again.' : ''
  showGuide('No clear route', `<p>${String(error)}${advice}</p>`, afterFold)
}
function showGuide(title: string, body: string, preserveMotion = false) {
  if ($('#viewMenu').contains(document.activeElement)) $('#view').focus()
  closeMenus()
  keys.clear()
  if (!preserveMotion) driver.halt()
  pause()
  $('#manual h1').textContent = title
  html('#article', body)
  dialog.showModal()
  dialog.scrollTop = 0
}
$('#guide').onclick = () =>
  showGuide(
    'Using Arm Lab',
    `
 <p>Auto cycle opens with a slow orbit. Click the sidebar icon or press <b>Backslash</b> for playback, scoring and driver controls. Tap the field or press <b>Space</b> to pause or play and <b>M</b> to take the controls in Live drive. Adjusting the camera suspends the orbit. Press <b>H</b> to follow the robot again. With reduced motion enabled, the demo starts paused and the camera stays steady.</p>
 <p>Drive with <b>WASD</b>, turn with <b>Q/E</b>, and hold Shift for fine adjustments. Choose Intake for a guided pickup, then drive with the piece folded inside the bumpers. Select a scoring location in the scene or the sidebar. If empty, selecting a node runs pickup and scoring together. Auto cycle starts from the current pose and works through the nodes available to 1414, choosing a new target after each score. Choose a preferred pickup with <b>X</b> or the source buttons. Auto ranks open nodes by points per estimated second, including travel, pickup and placement. Using TELEOP values, high, middle and hybrid score 5, 3 and 2 points. Three consecutive nodes on a row make a 5-point link. Each piece can count once. A piece in the rollers is scored before changing sources. Press L to stop repeating after a lap.</p>
 <p>Auto tries your preferred pickup first. Passing assist can choose another approach to a blocked station. <b>Using</b> shows a temporary change. A low cube call always requests a throw. Picking a grid node fixes the destination and leaves the pickup open. In Live, you choose the pickup.</p>
 <h3>Read the scoreboard</h3>
 <p>With Match traffic and <b>Teammate scoring</b> both on, each team gets all three rows in three adjacent columns before play. Visits in earlier semifinals guide the assignment, with a fixed order to break ties. Press <b>Y</b> to see the team numbers above the grid. Only 1414’s columns are selectable in Auto and Live. If you change Replay, Replace or either switch during a delivery, the next attempt uses the new plan. Scored pieces stay put.</p>
 <p><b>Alliance grid</b> combines all three robots’ points and links. Partner scores are estimates. After a pickup and a sustained stop in the partner’s own column, the field chooses the compatible open node worth the most points, including any new link. Tracking data cannot confirm the piece or the score. This estimate can appear while a partner is outside 1414’s view. The driver still steers with delayed camera observations. Turn off Teammate scoring to use any column.</p>
 <p><b>1414 scored</b> counts only our settled pieces in the current 135-second period. Avg and Last measure time between our scores, including retries. After two scores, Pace predicts our period total. When all nine nodes now assigned to 1414 hold settled pieces, the next Auto loop clears the grid. Without assignments, all 27 must be full. The clock and our count carry over. After the horn, a new period starts on the same grid. In Live or with Loop off, a full grid stays in place. Use <b>Shift + R</b> or Previous cycle to step back through up to six recent Auto plans, including retries. Reset setup clears the grid and restarts the clock.</p>
 <p>Drag to orbit, scroll to zoom, and right-drag to pan. The far end has a double substation with a cone and cube on separate shelves. The low chute is on the long side wall. In Live drive, approach either charge station end-on to climb. The black cable protector beside it lifts each axle in turn. Press <b>4</b> to cycle through Auto, Bump side, Clear side and Over station. The chosen route applies to trips across the blue community. Traffic can still force a detour. Choose a piece with <b>C</b>. The shoulder can unfold on a clear approach. It waits until the rear wheels leave the charge station. If another robot closes in, the arm can pull back while the chassis keeps steering. Overhead arm transfers are locked out.</p>
 <p>Match traffic starts on. Press <b>5</b> to toggle it. Open Camera to follow a team, park the camera or roam across the field. Press <b>6</b> to cycle through those options or <b>H</b> to return to 1414. Choose a 2023 championship match and a team to replace in the driver station. Selecting a red team mirrors the field so 1414 keeps its familiar controls. The other robots have estimated headings and representative mechanisms. Their tracks run forward and backward in a loop. Passing assist estimates positions and velocities from delayed, noisy camera frames. It checks possible paths and speeds every tenth of a second. With the route set to Auto, a blocked lane can send 1414 through a different passage. Press <b>0</b> to toggle the glowing cones showing where nearby robots may travel over the next 1.6 seconds. Turns, blind spots and unexpected stops can fool it. The five replay robots follow their recorded routes. Bumper contact can push both robots off course and make them spin. With the arm tucked, the driver can roll away from sustained side contact. The wheels can keep driving while the robot corrects its heading. In Live, <b>Q/E</b> overrides that correction. The robot checks alignment before gripping or scoring. Press <b>9</b> to turn off passing assist. In Live this gives you direct control. Auto finishes the current maneuver from its measured position and still responds to physical impacts. The nearest bumper gap appears below the grid.</p>
 <h3>1. Pick a target</h3><p>The high and middle rows have cone poles on both sides and a cube shelf in the center. Either piece fits a hybrid bay. When traffic blocks a scoring route in Auto, 1414 can change its destination while carrying the piece. It weighs the drive, clearance, link bonus and the next trip out. A node you select stays fixed.</p>
 <p>In Auto with traffic, the ribbon behind the wheels shows where 1414 drove. The fading tip previews up to 0.4 seconds of steering. A change of passage or scoring node can redraw a longer stretch ahead. The 3D trail follows the piece from feed to settlement and the empty intake between feeds. Both use color to show speed, from cyan at rest toward red at ${speedLabel}. Press N for the drivetrain path and T for the game piece path.</p>
 <p>In Auto cycle, open Camera and select Top. Press <b>0</b> to toggle traffic predictions. Each cone widens toward where 1414 expects a moving robot to be in 1.6 seconds. The glow fades as the robot slows or leaves view. Blind spots can hide a robot entirely. Pause and scrub to compare a prediction with what happened next.</p>
 <p>There are 27 scoring locations across the three sections. G toggles automatic selection of the closest compatible lane. Press 3 for high, 2 for mid or 1 for hybrid. P preloads a piece. I follows the intake, Y frames all nine columns and H restores the camera. Press ? for all shortcuts.</p>
 <h3>2. Try the equations</h3><p>In Kinematics, start with forward kinematics. Add up the joint angles to find tool pitch. Then switch to inverse kinematics and ask for a grip point. What would happen to stability if we took the other elbow solution?</p>
 <p>Lengths from the STEP assembly are ${num(L1)} m and ${num(L2)} m. The shoulder sits ${H.toFixed(3)} m above the carpet. X runs toward the grid, Y is up and Z crosses the lanes. Positive angles turn counterclockwise in side view.</p>
 <h3>3. Plan a route</h3><p>Swerve follows a continuous spline. The planner rounds the route around the field barriers and minimizes acceleration between samples. It tests different timings for the chassis turn while driving. A wide bend can keep full speed. A tight bend needs sideways acceleration equal to speed squared divided by radius, so the robot can use less acceleration to speed up. Inspect the speed chart in Dynamics and compare it with real match tracking. The planner slows the drive to respect speed, acceleration and motor limits. A pure sideways correction stays straight. The shoulder can start opening several metres before the stop. As the chassis turns and slows, the wrist can reach farther beyond the bumpers. The arm waits for all four wheels to clear the ramps. The controller checks the projected path of the gripper and piece against the field and nearby robots. It can brake and fold back if the gap closes. It also checks motor loads and wheel support. The base stops for pickup contact and scoring. Small setbacks are preserved. If the pose is unreachable the chassis moves closer. Planning compares different wrist pitches and checks between poses. If a transfer is blocked, weighted A* searches nearby joint angles. The planner trims extra turns and rounds clear corners with cubic splines. Direct arm moves use smooth acceleration and braking ramps with a steady speed in between. It compares the time and joint travel needed to reach, place, release and fold. Once the rollers clear, the base can leave while the arm finishes folding. Points count when the piece settles. For floor pickups, drive around the piece and press Space. The closest point on the pickup circle gives the approach heading. Swerve turns on the way and makes space if a corner would hit the piece. Find best pickup distance compares reaches at 1 cm intervals. It estimates arm time under load and adds a small penalty for total joint travel. This is a local search over candidate poses.</p>
 <h3>4. Follow the throw</h3><p>Cones arrive tip-first at the low chute. For a low cube pickup, the player throws downfield as soon as the pass is called. The cube can bounce and settle before 1414 gets there. The robot adjusts its approach as it observes the landing. If a pass is blocked or missed and cannot be recovered, the player throws a fresh cube. Earlier cubes that stayed in bounds remain on the carpet. Any robot can knock them away, even after they stop. In Live, nudge a floor cube with the bumper. Let it settle and press Space to collect it. Open Feed alignment and use Replay seed to repeat the run or Shuffle run to start a new one.</p><p>Press 7 to offset a feed by 32 cm. Once contact begins, this applies to the next piece. Use Feed alignment for smaller offsets. The roller model checks overlap, compression and traction. If a cone falls to the carpet, Auto can replan from its resting position. In Live, press Space to retrieve it.</p>
 <p>Try a loaded reversal in Live drive. Press <b>P</b> to preload, drive sideways, then brake. Watch the elbow keep moving and swing back. Compare this with a cable crossing. In Auto, slow the replay to ¼× and watch the joint angles as the chassis stops.</p>
 <h3>5. Follow a release</h3><p>In Dynamics, select Cone or Cube, then Replay release. Change exit speed while keeping the arm motion fixed. A cube can bounce and roll along a shelf. A cone can catch one edge of the pole, spin around the cap, or miss it. Drag the vertical speed chart to step through the collision. Look for a change of sign when the cube rebounds.</p>
 <h3>6. Take it to code</h3><p>Ask your coding agent to implement forward kinematics with SI units, then test the inverse by sending its answer back through the forward function. Include both elbow solutions and unreachable targets. On hardware, use measured encoder offsets, closed-loop control and tested velocity, acceleration and current limits.</p>
 <h3>Model limits</h3><p>Five damped springs respond to drive acceleration, steering, bumps and payload. Each joint can flex up to 2°. The mount can sway up to 1.45° and twist up to 1.05°. Flex fades during pickup and release. The spring rates, friction, roller slip, masses and gear reductions are estimates.</p>
 <p>Incoming cubes tumble in three dimensions and can hit the guardrail and simplified replay robots. The light cube has no effect on their paths. Seed zero keeps the fixed overhead launch for classroom comparisons. A missed throw can keep bouncing. Drops from the shelf, missed chute cones and scoring releases use planar contacts. The simulator assumes no wheel slip and omits contact between neighboring pieces, electrical transients, motion after wheel lift and full game rules. The height setting applies to the robot. The lab can show invalid poses for discussion. Never send these samples directly to motors.</p>
 <p>Based on the supplied Final Robot Assembly and FIRST’s <a href="https://www.firstinspires.org/resource-library/frc/archived-game-documentation#2023" target="_blank" rel="noreferrer">2023 field CAD</a> and <a href="https://firstfrc.blob.core.windows.net/frc2023/Manual/2023FRCGameManual.pdf#page=26" target="_blank" rel="noreferrer">game manual</a>. Each grid has nine columns at a 22″ pitch. The charge stations tilt with the position of the wheels using an estimated restoring force. The low chute feeds the cone down a 35° ramp into a waiting intake. On a shelf or the floor, the intake moves over the upright cone. The cone enters tip-first, flattens between the rollers and turns with the wrist. A cube feeds into the side pocket between a front roller and a rear roller. The chassis turns to keep the same intake face toward the piece. Intake view follows compression and release. The elastic response is illustrative.</p>`,
  )
$('#close').onclick = () => dialog.close()
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close()
}
const shortcuts: [string, IconName, [string, string][]][] = [
  [
    'Live drive',
    'GameController',
    [
      ['Drive relative to the field', 'W A S D'],
      ['Rotate', 'Q E'],
      ['Hold for precision', 'Shift'],
      ['Preload or unload', 'P'],
      ['Change game piece', 'C'],
      ['Change pickup source', 'X'],
      ['Intake or score', 'Space'],
      ['Hybrid, middle or high', '1 2 3'],
      ['Toggle auto snap', 'G'],
      ['Cycle preferred routes', '4'],
      ['Toggle match traffic', '5'],
      ['Toggle passing assist', '9'],
      ['Toggle traffic predictions', '0'],
      ['Offset one feed or center it', '7'],
      ['Collect nearest dropped piece in Live', '8'],
      ['Aim at a node', '← ↑ ↓ →'],
      ['Run pickup and scoring', 'Enter'],
      ['Switch live drive and auto cycle', 'M'],
      ['Reset setup', 'R'],
      ['Cycle workspaces', 'Z'],
      ['Show or hide controls', '\\'],
      ['Move focus forward or back', 'Tab Shift+Tab'],
      ['Use a focused control', 'Enter'],
    ],
  ],
  [
    'Playback',
    'Play',
    [
      ['Play or pause', 'Space'],
      ['Step 0.1 seconds', '← →'],
      ['Step one second', '↓ ↑'],
      ['Slower or faster', '[ ]'],
      ['Loop auto cycle', 'L'],
      ['Rewind', 'R'],
      ['Previous Auto cycle', 'Shift+R'],
    ],
  ],
  [
    'Camera and layers',
    'Camera',
    [
      ['Cycle camera tracking', '6'],
      ['Cycle cameras', 'V'],
      ['Intake or grid view', 'I Y'],
      ['Reset view', 'H'],
      ['Zoom', '+ −'],
      ['Orbit, hold Shift to pan', 'J K U O'],
      ['Toggle joint labels', 'B'],
      ['Toggle game piece path', 'T'],
      ['Toggle drivetrain path', 'N'],
      ['Fullscreen', 'F'],
      ['Shortcuts or close', '? Esc'],
    ],
  ],
]
$('#keyboard').onclick = () =>
  showGuide(
    'Keyboard shortcuts',
    shortcuts
      .map(
        ([title, symbol, rows]) =>
          `<div class="shortcutGroup"><h3>${icon(symbol)}${title}</h3>` +
          rows
            .map(
              ([text, keys]) =>
                `<div class="shortcut"><span>${text}</span><div class="keys">${keys
                  .split(' ')
                  .map((k) => '<kbd>' + k + '</kbd>')
                  .join('')}</div></div>`,
            )
            .join('') +
          '</div>',
      )
      .join(''),
  )
document.onkeydown = (e) => {
  const k = e.code
  if (e.key === 'Escape') {
    if (dialog.open) return
    const popup = document.querySelector<HTMLElement>('.menu:not([hidden])')
    if (!popup && !document.body.classList.contains('quiet')) panel(false)
    if (popup) document.querySelector<HTMLElement>('[aria-controls="' + popup.id + '"]')?.focus()
    onStop = undefined
    dirty = true
    closeMenus()
    return
  }
  if (dialog.open || e.ctrlKey || e.metaKey || e.altKey) return
  const target = e.target as HTMLElement
  if (target.matches('select')) return
  const slider = target.matches('input[type=range]')
  const focused = target.matches(
    'button:focus-visible,summary:focus-visible,input:focus-visible,a:focus-visible',
  )
  if (
    (slider && k.startsWith('Arrow')) ||
    (focused && k === 'Enter') ||
    (k === 'Space' && target.matches('input[type=checkbox],summary'))
  )
    return
  if (
    manual() &&
    ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(k)
  ) {
    keys.add(k)
    $('[data-key="' + k + '"]')?.classList.add('pressed')
    if (!k.startsWith('Shift')) e.preventDefault()
    return
  }
  const orbit: Record<string, [number, number]> = {
    KeyJ: [-0.135, 0],
    KeyK: [0.135, 0],
    KeyU: [0, -0.1],
    KeyO: [0, 0.1],
  }
  const fire = (selector: string) => {
    const b = $(selector)
    if (b && !b.hidden) b.click()
  }
  const cycleButton = (
    selector: string,
    current: (b: HTMLElement) => boolean,
    dir = 1,
    wrap = true,
  ) => {
    const list = all(selector),
      n = list.findIndex(current) + dir
    list[wrap ? (n + list.length) % list.length : clamp(n, 0, list.length - 1)]?.click()
  }
  const active = (b: HTMLElement) => b.classList.contains('on')
  if (orbit[k]) scene?.orbit(...orbit[k], e.shiftKey)
  else if (k === 'Equal' || k === 'NumpadAdd') fire('#plus')
  else if (k === 'Minus' || k === 'NumpadSubtract') fire('#minus')
  else if (k.startsWith('Arrow') && !slider) {
    if (manual()) {
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        aimAt(aim.row, k === 'ArrowLeft' ? -1 : 1)
      } else aimAt(clamp(aim.row + (k === 'ArrowUp' ? -1 : 1), 0, 2))
    } else if (tab !== 'kin')
      seek(t + ({ ArrowRight: 0.1, ArrowLeft: -0.1, ArrowUp: 1, ArrowDown: -1 }[k] ?? 0))
    else return
  } else if (e.repeat) {
    if (k === 'Space') e.preventDefault()
    return
  } else if (k === 'Slash') fire('#keyboard')
  else if (k === 'Backslash') fire('#panelToggle')
  else if (k === 'KeyZ') cycleButton('[data-tab]', (b) => b.classList.contains('active'))
  else if (k === 'KeyH') fire('#home')
  else if (k === 'KeyI' || k === 'KeyY') view(k === 'KeyI' ? 'Intake' : 'Grid')
  else if (k === 'KeyV') cycleButton('#views button', (b) => b.textContent === activeView)
  else if (k === 'KeyF') fire('#fullscreen')
  else if ((k === 'Digit4' || k === 'Digit6') && tab === 'sim') {
    const menu = k === 'Digit4' ? routeSelect : follow
    menu.selectedIndex = (menu.selectedIndex + 1) % menu.length
    menu.dispatchEvent(new Event('change'))
  } else if (k === 'Digit7' && tab === 'sim') setFeed(Math.abs(feedValue()) >= 0.17 ? 0 : 32)
  else if (k === 'Digit9' && tab === 'sim' && traffic.enabled) fire('#assist')
  else if (k === 'Digit0' && tab === 'sim' && traffic.enabled) fire('#predictionsOn')
  else if (k === 'Digit5' && tab === 'sim') fire('#trafficOn')
  else if (k === 'KeyN') fire('#driveOn')
  else if (k === 'KeyB' || k === 'KeyT') fire(k === 'KeyB' ? '#labelsOn' : '#traceOn')
  else if (k === 'Space' && tab !== 'kin') playback()
  else if (k === 'KeyR' && e.shiftKey) fire('#previousCycle')
  else if (k === 'KeyR') fire(manual() ? '#defaults' : tab === 'kin' ? '#resetLab' : '#reset')
  else if (k === 'KeyM' && tab === 'sim') fire(live ? '#auto' : '#liveMode')
  else if (k === 'KeyL' && !busy) fire('#loop')
  else if (k === 'BracketLeft' || k === 'BracketRight')
    cycleButton(
      '#speeds button',
      (b) => parseFloat(b.textContent!) === speed,
      k === 'BracketLeft' ? -1 : 1,
      false,
    )
  else if (tab === 'sim') {
    if (k === 'Digit8' && manual()) fire('#findPiece')
    else if (k === 'KeyP' && manual()) fire('#preload')
    else if (k === 'KeyG') snapToggle()
    else if (k === 'Enter' && manual()) {
      const target = selected()
      if (target) chooseNode(target)
    }
    else if (k === 'KeyC') cycleButton('[data-piece]', active)
    else if (k === 'KeyX') cycleButton('[data-source]', active)
    else if (/^Digit[123]$/.test(k)) fire('[data-row="' + (3 - Number(k.at(-1))) + '"]')
    else return
  } else return
  e.preventDefault()
}
function update() {
  const followRoute =
    tab === 'sim' && !manual() && steering?.current.plan === cycle ? steering : undefined
  if (followRoute) {
    const auto = autoMode()
    checked = cycle = followRoute.at(t).plan
    if (auto) assign(auto)
  }
  updateLanding()
  if (tab === 'sim' && (displayedLanding !== landed() || displayedTeammate !== lastTeammate()))
    controls()
  // The teaching tabs pause the game and leave its last readings in view.
  if (tab === 'sim') updateGame()
  const kin = tab === 'kin',
    sample = cycle.sample(t),
    q = kin ? lab : sample.q
  const idle = manual() ? driver.sample(config, floorCubes.lost(config.loose)) : undefined
  if (tab === 'sim' && !idle) floorCubes.seek(t)
  const active = idle ? (driver.held ? undefined : config.loose) : cycle.c.loose
  scene?.dropped(
    [...dropped.values()].filter((c) => c.loose !== active && !floorCubes.lost(c.loose)),
  )
  const observed = idle ? undefined : cycle.observedAt?.(t)
  const command = observed?.plan ?? cycle
  const miss = droppedFeed(cycle, t)
  if (tab === 'sim' && !idle && (displayedCommand !== command || displayedMiss !== !!miss ||
    awaitingGrip !== (t < cycle.grab)))
    updateTarget()
  const id = idle ? updateTarget() : -1
  const intake = activeView === 'Intake' && !kin
  $('#nip').hidden = !intake
  if (
    intake &&
    !idle &&
    command.incoming &&
    t >= cycle.feedStart &&
    t < cycle.feedStart + command.incoming.duration
  ) {
    html(
      '#nip',
      `<div class="row">Cube toss <b>${Math.round((t - cycle.feedStart) * 1000)} ms</b></div><span>Center height · ${num(sample.cargo[1] + 0.121)} m</span>`,
    )
  } else if (intake && !idle && miss) {
    const body = miss
    html(
      '#nip',
      `<div class="row">Missed feed <b>${t >= body.settled ? 'Located' : t >= body.impact ? 'Impact' : 'Falling'}</b></div><span>${Math.round((t - body.drop) * 1000)} ms since drop</span>`,
    )
  } else if (intake && !idle && t >= cycle.free) {
    const state = cycle.flight.at(t - cycle.free)
    html(
      '#nip',
      `<div class="row">${t >= cycle.settled ? (cycle.flight.scored ? 'Scored' : 'Missed') : 'Released'}<b>${Math.round(1000 * Math.min(t - cycle.free, cycle.flight.duration))} ms</b></div><span>Vertical speed · ${num(state.vy)} m/s</span>`,
    )
  } else if (intake && config.piece === 'cube') {
    const load = (idle ?? sample).insertion
    html(
      '#nip',
      '<div class="row">Side grip <b>' +
        Math.round(load * 100) +
        '%</b></div><div class="bar cubeMeter"><div style="background:#b591ec;width:' +
        load * 100 +
        '%"></div></div><span>Roller gap · ' +
        (CUBE_GAP * 1000).toFixed(1) +
        ' mm</span>',
    )
  } else if (intake) {
    const depth = (idle ?? sample).insertion
    const tip = CONE_REACH + FEED * (1 - depth) - CONE_HEIGHT
    const mm = Math.round(Math.max(0, HAND - tip) * 1000)
    const front = 2000 * (ROLLER_HALF_SPACING - ROLLER_RADIUS)
    html(
      '#nip',
      '<div class="row">Cone feed <b>' +
        mm +
        ' / ' +
        Math.round(1000 * (HAND - REAR_ROLLER)) +
        ' mm</b></div><div class="bar"><div style="width:' +
        (100 * mm) / 220 +
        '%"></div></div><span>Front gap ' +
        front.toFixed(1) +
        ' mm · Rear 19.1 mm</span>',
    )
  }
  const played = tab === 'sim' && !idle ? replayFields.at(cycle, t) : undefined
  const field = played?.field ?? traffic
  if (tab === 'sim' && showRoster(field)) showTeammateTotals([...displayedBoard.scores.values()])
  const recorded = tab === 'sim' ? (idle ? traffic.poses : traffic.sample(t)) : undefined
  const physical = idle ? bumpers : impacts?.sample(t)
  const others = tab === 'sim' && field.enabled
    ? physical?.peers ?? (played ? field.replay.at(played.epoch + t) : recorded)
    : undefined
  const allies = field.roster && others
    ? idle ? bumpers.alliesAt(traffic.now) : cycle.alliesAt?.(t)
    : undefined
  if (tab === 'sim' && field.roster) updateTeammates(allies)
  const showPredictions = others && input('predictionsOn').checked
  const estimate = showPredictions
    ? idle
      ? bumpers.estimate
      : cycle.estimateAt?.(t, true)
    : undefined
  if (others) {
    $('#predictionState').textContent = showPredictions
      ? (estimate?.tracks.length ?? 0) + ' tracked · ' + horizon + ' s'
      : ''
    const chassis = idle ?? sample
    const base = { x: chassis.q[3], z: chassis.q[4], yaw: chassis.yaw }
    const gaps = others.map((b) => clearance(base, b)),
      gap = Math.min(...gaps)
    const near = field.replay.teams[gaps.indexOf(gap)]
    const hit = physical?.last
    $('#trafficState').textContent =
      hit && (idle ? traffic.now : t) - hit.time < 0.8
        ? field.replay.teams[hit.index].team + ' · ' + Math.round(hit.impulse) + ' N·s impact'
        : near.team + ' · ' + (gap < 0 ? 'Contact' : gap.toFixed(2) + ' m gap')
  } else if (tab === 'sim') {
    showStat($('#trafficState'), '')
    showStat($('#predictionState'), '')
  }
  const actual = scene?.update(
    cycle,
    t,
    kin ? lab : undefined,
    idle,
    tab === 'power',
    id,
    tab === 'sim' && !idle && !reducedMotion.matches,
    others,
    followRoute,
    estimate,
  )
  if (tab === 'sim') scene?.teammates(allies, game.timeAt(t), dropTimes)
  if (idle) {
    const pos = driver.pose
    metrics.forEach((m, i) => (m.textContent = degrees(actual?.[i] ?? idle.q[i])))
    $('#driving').textContent = onStop
      ? 'Braking…'
      : driver.held
        ? 'Holding ' + config.piece
        : driver.placed
          ? 'Scored · Stowed'
          : 'Ready to intake'
    const ground = terrainPose(pos.x, pos.z, pos.yaw)
    if (ground.surface !== 'carpet')
      $('#driving').textContent =
        ground.surface === 'charge station'
          ? 'Charge station · ' + degrees((ground.pitch * 180) / Math.PI)
          : 'Cable bump'
    $('#driveSpeed').textContent = idle.speed.toFixed(2) + ' m/s'
    const dist = Math.max(0, GRID - pos.x - extent(pos.yaw))
    const [px, , pz] = sourcePoint(config)
    $('#gap').textContent =
      (!driver.held && config.source === 'floor' && !driver.placed
        ? Math.hypot(pos.x - px, pos.z - pz).toFixed(2) + ' m to ' + config.piece
        : dist > 2
          ? dist.toFixed(2) + ' m to grid'
          : (dist / INCH).toFixed(1) + '″ gap') +
      '  ·  ' +
      (pos.z / INCH).toFixed(1) +
      '″ lateral  ·  ' +
      Math.round((pos.yaw * 180) / Math.PI) +
      '°'
    html('#driveReadout', '<h3>Swerve modules</h3>' + wheelTable(driver.wheels))
    dirty = false
    return
  }
  if (!kin) {
    const gap = Math.max(0, (GRID - q[3] - extent(sample.yaw)) / INCH)
    const pickup = t < cycle.driveStart || (!!cycle.req.roundTrip && t >= cycle.stowed)
    const toss = command.incoming
    const age = t - cycle.feedStart
    const deflection =
      t < cycle.grab &&
      command.req.deflection?.hits.findLast((hit) => hit.time <= age && age - hit.time < 0.85)
    const status =
      toss && age >= 0 && age < toss.duration
        ? age < toss.impact
          ? 'Cube in flight'
          : 'Cube bouncing'
        : miss
          ? 'Missed feed'
          : config.loose && t < cycle.grab
            ? 'Recovering ' + config.piece
            : t >= cycle.total && !cycle.req.roundTrip
              ? 'Stowed'
              : terrainPose(q[3], q[4], sample.yaw).surface === 'cable bump'
                ? 'Cable bump'
                : sample.phase.name
    const location =
      pickup &&
      config.source !== 'floor' &&
      Math.hypot(q[3] - command.pick[3], q[4] - command.pick[4]) < 0.8
        ? sourceTitle(command.c)
        : !pickup && gap < 80
          ? gap.toFixed(1) +
            '″ gap  ·  ' +
            ((q[4] - command.goal.z) / INCH).toFixed(1) +
            '″ off lane'
          : pickup
            ? Math.hypot(q[3] - command.pick[3], q[4] - command.pick[4]).toFixed(2) + ' m to pickup'
            : (gap * INCH).toFixed(2) + ' m to grid'
    const adjustment = followRoute?.current.change
    const pass = observed?.intent
    const guarding =
      observed?.arm !== undefined &&
      observed.drive !== undefined &&
      observed.drive - observed.arm > 0.065 &&
      ['Deploy', 'Approach', 'Intake', 'Place', 'Yield'].includes(sample.phase.name)
    const changedTarget = sample.held && observed && observed.elapsed < 0.95 && rerouted(command)
    const route = changedTarget
      ? nodeTitle(command.c)
      : pass?.passage
        ? 'Changing lane'
        : pass && pass.goal < 0.15 && sample.speed < 0.35
          ? 'Yielding'
          : pass &&
              (pass.goal < 0.96 ||
                pass.knots.slice(0, 17).some((k) => Math.hypot(k.x, k.z) > 0.045))
            ? 'Adjusting pass'
            : deflection || (adjustment && t - adjustment.from < 0.66)
              ? 'Tracking throw'
              : location
    const event = deflection
      ? 'Cube deflected'
      : guarding
        ? 'Guarding arm'
        : changedTarget
          ? 'New target'
          : status
    $('#status').textContent = event + '  ·  ' + route + '  ·  ' + sample.speed.toFixed(2) + ' m/s'
  }
  if (tab === 'power') powerReadout()
  metrics.forEach((m, i) => (m.textContent = degrees(actual?.[i] ?? q[i])))
  if (kin) {
    const f = fk(lab, config.piece)
    html(
      '#readout',
      `<span>Grip X<b>${num(f.x)} m</b></span><span>Y<b>${num(f.y)} m</b></span><span>Pitch<b>${degrees(f.pitch)}</b></span>`,
    )
  } else {
    const r = t / cycle.total
    setRange(input('time'), 1000 * r)
    html('#clock', '<b>' + t.toFixed(1) + 's</b><span> / ' + cycle.total.toFixed(1) + 's</span>')
    const buttons = all('[data-t]')
    buttons.forEach((b, i) =>
      b.classList.toggle(
        'on',
        t >= +b.dataset.t! && (!buttons[i + 1] || t < +buttons[i + 1].dataset.t!),
      ),
    )
    if (!$('aside').inert && !$('#graph').hidden) {
      if (graphDirty) graph()
      $('#playhead').setAttribute('transform', 'translate(' + (31 + r * 258) + ',0)')
      all('#playhead circle').forEach((b, i) => b.setAttribute('cy', String(54 - 0.28 * q[i])))
    }
    all('[data-phase]').forEach((b) =>
      b.classList.toggle('on', cycle.phases[+b.dataset.phase!] === sample.phase),
    )
  }
  dirty = false
}
let last = 0
function frame(now: number) {
  if (manual() && !dialog.open) {
    if (onStop) keys.clear()
    const dt = last ? Math.min(0.06, (now - last) / 1000) : 0
    const { vx, vz, omega } = driver.twist
    // Keep the arm ringing after the last wheel stops, even on an empty
    // field. A settled Live scene returns to idle rendering.
    const settling = scene?.settling
    const rolling = floorCubes.rolling
    const previous = config
    const occupied = match.scores.size
    const prediction = traffic.enabled ? bumpers.prediction(traffic.now) : undefined
    const moving = driver.step(
      config,
      keys,
      dt,
      assist ? prediction : undefined,
      traffic.enabled || settling || rolling || keys.size || vx || vz || omega
        ? (elapsed, h) => {
            if (traffic.enabled) {
              bumpers.advance(driver, config, traffic.replay.at, traffic.now + elapsed, h)
              const placed = bumpers.observeTeammates(traffic, traffic.now + elapsed, match, idOf(config))
              for (const c of placed) dropTimes.set(c, game.timeAt(elapsed))
            }
            config = floorCubes.live(driver, config, h, traffic.enabled ? bumpers.peers : undefined)
            scene?.driveArm(driver, config, h)
          }
        : undefined,
    )
    if (config !== previous || occupied !== match.scores.size || (rolling && !floorCubes.rolling)) controls()
    if (moving || settling || rolling || scene?.settling) dirty = true
    if (traffic.advance(dt)) dirty = true
    if (driver.moved || traffic.enabled) {
      game.advance(dt)
      if (!dirty) updateGame()
    }
    if (
      onStop &&
      !driver.twist.omega &&
      Math.hypot(driver.twist.vx, driver.twist.vz) <= BUMPER_EXIT_SPEED
    ) {
      const next = onStop
      onStop = undefined
      next.run()
    }
  } else if (playing) {
    // A Live brake can start the next command above. Its first frame is
    // at zero because Live already integrated this interval.
    if (tab === 'sim' && canPrefetch() && traffic.enabled && t < cycle.settled)
      ahead.prefetch(workerPlan(), traffic, nextBoard(), handoffTime(), autoMode())
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    if (tab === 'sim' && !live && !reducedMotion.matches) scene?.advanceOrbit(dt)
    const prev = t
    t += dt * speed
    // Back away once clear of the rollers. A replay with looping off
    // can still inspect the entire original stow on a stationary chassis.
    const handoff = handoffTime()
    if (
      tab === 'sim' &&
      !live &&
      (loop || pending) &&
      handoff < cycle.total &&
      t >= handoff &&
      prev < handoff &&
      !pendingAgreement() &&
      nextBoard().withTeammates(cycle, handoff).remaining > 1
    ) {
      const extra = t - handoff
      t = handoff
      pause()
      finish(extra)
    } else if (
      tab === 'sim' &&
      pending &&
      cycle.sample(prev).phase.name === 'Retract' &&
      cycle.sample(t).phase.name !== 'Retract'
    ) {
      traffic.sample(t)
      requestChange(pending, true)
    } else if (tab === 'sim' && takeOverWhenFolded && t < cycle.total && canTakeOver()) {
      takeOver()
      controls()
    } else if (t >= cycle.total) {
      const overshoot = t - cycle.total
      t = cycle.total
      pause()
      if (tab === 'sim') finish(overshoot)
      else if (loop) {
        t = overshoot
        toggle()
      }
    }
    dirty = true
  }
  if (dirty) update()
  if (tab === 'sim' && (playing || (manual() && !dialog.open)))
    scene?.advanceTour(last ? Math.min(0.1, (now - last) / 1000) : 0)
  const rate = fps.sample(now, scene?.draw() ?? false)
  if (rate) $('#fps').textContent = rate
  last = now
  requestAnimationFrame(frame)
}
if (live) {
  const target = selected()
  if (target) {
    aim = target
    config = { ...config, ...target }
    cycle = plan(config)
  }
  openField()
  setup()
} else {
  loop = true
  const toss = query.get('start') === 'toss'
  if (toss) driver.pose = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
  const first = toss
    ? fromBase(
        { ...config, toss: true, piece: 'cube', ...openNode('cube', 0, laneZ(1, 1)), distance: minReach('cube') },
        driver.pose,
      )
    : match.auto(config, driver.pose)!
  openField(first)
  run(first, 0, false, toss ? undefined : 'both')
  // Resolve collisions from the start of the lap before seeking. Opening
  // a slow-motion link must show the same spring state as playing to it.
  const start = Number(query.get('t'))
  if (start > 0 && start < cycle.total) seek(start)
}
pause()
update()
createScene($('#scene'), seed)
  .then((s) => {
    scene = s
    s.roster(traffic.replay.teams)
    if (tab === 'sim') showGrid()
    s.onFree(() => {
      follow.value = 'free'
      setActive('#views button', () => false)
    })
    if (follow.value !== '1414') applyTracking()
    s.setSelect((id) => chooseNode(nodeInfo(id)))
    s.onTap(() => {
      if (
        tab === 'sim' &&
        !manual() &&
        document.body.classList.contains('quiet') &&
        !document.querySelector('.menu:not([hidden])')
      )
        playback()
    })
    layers()
    if (tab === 'kin') kinematics()
    if (tab === 'sim' && query.get('view') === 'top') view('Top')
    if (tab === 'sim' && !live && !reducedMotion.matches && !playing) toggle()
    update()
    scene.draw()
    $('#loading').hidden = true
    requestAnimationFrame(frame)
  })
  .catch((e) => {
    console.error(e)
    $('#loading').textContent = 'Could not load the 3D view. Check WebGL 2 support and reload.'
  })
