import { SoloPad } from '../../../shared/ui/gamepad'
import { setRange } from '../../../shared/ui/RangeControl'
import {
  showOwners,
  pickups,
  showPartners,
  updateTeammates,
  showTeammateTotals,
  tracking,
  replacements,
} from './Alliance'
import { setGuide } from './Guide'
import { nodeTitle, showHybrids } from './ScoringGrid'
import { showLesson } from './Lessons'
import { score } from '../../../shared/ui/Scoreboard'
import { stations } from '../renderer/stations'
import { driveController } from '../../../shared/ui/controller'
import {
  cameraMenu,
  cameraTools,
  closeMenus,
  showPanel,
  installChrome,
} from '../../../shared/ui/chrome'
import { runSeed, playbackRates, showStat, seasonLink } from '../../../shared/ui'
import { type Continuation, lineup, LiveContact, pressureOf } from '../contacts'
import type { AllianceWorld } from '../alliance'
import { reference } from '../chassis'
import { attention } from '../opponents'
import { checkRoute, rejoin, retryThrow, type Run } from '../rejoin'
import { switchField } from '../switching'
import { trackCube } from '../search'
import { measuredBrake } from '../braking'
import {
  alternateAim,
  draw,
  MAX_FEED_ERROR,
  nextDelivery,
  offset,
  preferredPickup,
} from '../variation'
import { landings, passAt } from '../handling'
import { pieceAt, turned } from '../practice'
import type { DriverInput } from '../team/controls'
import { nominalExit } from '../rollouts'
import { Solo } from '../solo'
import { onCarpet } from '../team/alignment'
import { fieldView, viewAt } from '../pieceView'
import { lying, recoverPiece, resumeSource, retryMiss } from '../recovery'
import { FrameRate } from '../renderer/camera'
import { missedFeed, ReplayFields } from '../renderer/replayView'
import { GameClock } from '../game'
import { Lookahead } from '../lookahead'
import { Traffic } from '../traffic'
import { openingTime } from '../opening'
import { clearance } from '../avoidance'
import { horizon } from '../perception'
import { zebraMatches } from '../zebra'
import { moveProfile, moveImpact } from './profile'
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
} from '../match'
import { terrainPose } from '../terrain'
import { Driver, INCH, extent } from '../drive'
import { slice, swerve } from '../physics'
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
} from '../motion'
import { playback as playbackState } from '../../../shared/ui/Playback'
import {
  plot,
  feed as feedDisplay,
  grip as gripDisplay,
  liveWheels,
  forces,
  setTimeline,
} from './Instruments'
import {
  bodyOf,
  plan,
  defaults,
  clamp,
  blocked,
  fk,
  ik,
  H,
  pickupSearch,
  type Piece,
  type Pose,
  type Config,
  type Plan,
} from '../motion'
import { createScene, colors, type LiveSample, type View } from '../renderer/scene'

const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)]
const input = (s: string) => $<HTMLInputElement>('#' + s)
const query = new URLSearchParams(location.search)
seasonLink($<HTMLAnchorElement>('#nextSeason'), '2024 Crescendo', './2024/', 'Arm Lab 2024.html')
const routeSelect = $<HTMLSelectElement>('#passage')
const follow = $<HTMLSelectElement>('#follow')
const fps = new FrameRate()
const initialRoute = query.get('route') ?? (query.get('bump') === '1' ? 'bump' : 'auto')
const maxFeedCm = Math.round(100 * MAX_FEED_ERROR)
const initialFeed = query.has('feed')
  ? clamp(Number(query.get('feed')) || 0, -maxFeedCm, maxFeedCm) / 100
  : undefined
const seed = runSeed(query)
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
// Shuffling a seed-only deep link must stay in the simulator.
if (!runLink.search) runLink.searchParams.set('mode', 'auto')
$<HTMLAnchorElement>('#shuffleRun').href = runLink.href
let assist = query.get('assist') !== '0'
input('predictionsOn').checked = query.get('predictions') !== '0'
let bumpers = new LiveContact()
/** The field and the arm while somebody drives. */
let solo: Solo | undefined
let liveStartedAt = 0
let impacts: Run['impacts'] | undefined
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
installChrome(speed, playbackRates, (rate) => (speed = rate))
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
  plot(cycle)
}
$('#graph').onclick = (e) => {
  const r = $('#graph').getBoundingClientRect()
  seek(clamp((((e.clientX - r.left) / r.width) * 298 - 31) / 258, 0, 1) * cycle.total)
}
const match = new Match()
const game = new GameClock()
let gridNumber = 1
let completedGrid = ''
const previousCycle = $<HTMLButtonElement>('#previousCycle')
const recentCycles: Array<() => void> = []

/** Pieces that came to rest in the current command, up to the cursor. */
function fresh() {
  if (tab !== 'sim' || manual()) return []
  const board = match.copy()
  return board.recordLandings(cycle, t).credited
}
function updateGame() {
  const credited = fresh().map(({ time, placement }) => [idOf(placement), time] as const)
  const stats = game.read(t, ...credited)
  score({
    ...stats,
    label: 'Match ' + stats.period,
    total: stats.pieces,
    values: { pace: stats.pace?.toFixed(1), previous: stats.previous },
  })
}
const ahead = new Lookahead()
// `match` holds what the field had counted when this command began. A piece that
// was let go just before may still be on its way to rest, so `reserved` also has
// its node. Auto plans with that one. Everything on screen counts from the first.
let reserved: Match | undefined
/** The release that the current command set off from, while it was still falling. */
let release: { plan: Plan; start: number; finishing?: boolean } | undefined
const landingPending = () =>
  !!reserved && reserved.at(cycle, t).scores.size > match.at(cycle, t).scores.size
function nextBoard() {
  const board = reserved ?? match
  return !manual() && t ? board.at(cycle, t) : board
}
/** Move the score up to the cursor before leaving this command. */
function commit(reserve = false) {
  const board = nextBoard()
  reserved = reserve ? board.projected(cycle, t) : board
  match.recordTeammates(cycle, t)
  const { credited, lost } = match.recordLandings(cycle, t)
  for (const { time, placement } of credited) game.record(idOf(placement), time)
  for (const placement of lost) game.forget(idOf(placement))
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
adopt(traffic.agreement)
const pendingAgreement = () => !sameAgreement(match.agreement, traffic.agreement)
const replayFields = new ReplayFields()
let shownField: Traffic
const sameRecording = (a: Traffic, b: Traffic) =>
  a.enabled &&
  b.enabled &&
  a.replay.match === b.replay.match &&
  a.replay.replace === b.replay.replace
const matchSelect = $<HTMLSelectElement>('#matchSelect'),
  teamSelect = $<HTMLSelectElement>('#teamSelect')
function showTraffic() {
  const { match, replace, mirror } = traffic.replay
  matchSelect.value = match.match
  replacements.replace(
    match.teams.map((t) => ({
      label: (t.alliance === 'blue' ? 'Blue' : 'Red') + ' ' + t.team,
      value: t.team,
    })),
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
  showPartners(field)
  scene?.roster(teams)
  const watching = follow.value
  tracking.replace(
    field.enabled
      ? teams.map(({ team, alliance }) => ({
          label: 'Follow ' + team + ' · ' + (alliance === 'blue' ? 'Blue' : 'Red'),
          value: team,
        }))
      : [],
  )
  follow.value = Array.from(follow.options).some((o) => o.value === watching) ? watching : '1414'
  if (scene && watching && !['1414', 'free', 'roam'].includes(watching)) applyTracking()
  return true
}
showTraffic()
let takeOverWhenFolded = false
let pending: Config | null = null
let pendingAutoScore = false
/** The six pieces that start on the carpet are always there to take. Point out only
 *  what was thrown in or lost during the run. */
const staged = 8
/** A loose piece as something to plan a pickup for. */
function looseConfig(id: number): Config | undefined {
  const state = solo?.field.world.get(id)
  if (!state) return
  const piece = state.kind as Piece
  return lying({ ...resumeSource(config), piece }, bodyOf(piece, state), id)
}
function nearestDrop() {
  if (!solo) return
  const { x, z } = driver.pose
  let nearest: number | undefined,
    distance = Infinity
  for (const item of onCarpet(solo.field.world.pieces)) {
    if (item.id <= staged || x < -13.4) continue
    const d = Math.hypot(x - item.x, z - item.z)
    if (d < distance) {
      distance = d
      nearest = item.id
    }
  }
  return nearest === undefined ? undefined : looseConfig(nearest)
}
/** Whether a piece that a plan is meant to fetch has gone, or still rolls. */
const taken = (c: Config) => c.loose?.id !== undefined && !stateOf(c)
const rolling = (c: Config) => Math.hypot(...(stateOf(c)?.velocity ?? [0])) > 0.05
function stateOf({ loose }: Config) {
  const state = loose?.id === undefined ? undefined : solo?.field.world.get(loose.id)
  return state?.holder === undefined ? state : undefined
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
  const opening =
    first && !moveArmWhileDriving
      ? plan({ ...first.c, moveArmWhileDriving: true }, first.req)
      : first
  traffic.now = openingTime(seed, at, match.period, driver.pose, traffic.now, opening)
  traffic.startPrepared()
  traffic.sample(0)
}
const speedLabel = DRIVE_SPEED.toFixed(2) + ' m/s'
$('.speed-scale span:last-child').textContent = speedLabel
const gamepad = new SoloPad()
const controller = driveController('pressed')
const { keys } = controller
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
  return (
    board.nearestOpen(piece, row, z) ??
    board.nearestOpen(piece, 0, z) ??
    board.nearestOpen(piece, 1, z) ??
    board.nearestOpen(piece, 2, z)
  )
}
function selected() {
  const board = nextBoard()
  if (onStop?.pickup) {
    const target = board.next(config)
    return target ? nodeInfo(idOf(target)) : undefined
  }
  if (
    !autoSnap &&
    board.canScore(idOf(aim)) &&
    !board.scores.has(idOf(aim)) &&
    matches(config.piece, aim.row, aim.col)
  )
    return aim
  return openNode(config.piece, aim.row, driver.pose.z, board)
}
// The permanent board belongs to the start of this command. Preview only
// teammates that have played, including when scrubbing backwards.
const lastTeammate = () =>
  tab === 'sim' && !manual()
    ? cycle.teammateScores?.findLast((event) => event.time <= t)
    : undefined
let displayedTeammate: ReturnType<typeof lastTeammate>
let displayedBoard = match
// The board changes only when a piece comes to rest or falls off.
const boardKey = () =>
  tab === 'sim' && !manual()
    ? landings(cycle, t).length + ':' + (lastTeammate()?.time ?? '')
    : 'live'
let displayedKey = ''
function showAgreement() {
  const owners = match.agreement
  const note = $('#agreementNote')
  note.hidden = !owners && !pendingAgreement()
  showStat(
    note,
    pendingAgreement()
      ? 'The new column plan starts after this attempt.'
      : 'Each team gets three adjacent columns before play. 1414 scores only in its own section.',
  )
  showOwners(owners)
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
  displayedMiss = !idle && !!missedFeed(cycle, t)
  awaitingGrip = !idle && t < cycle.grab
  const n = idle
    ? selected()
    : pending && withdrawing(cycle)
      ? requestBoard().next(pending)
      : autoMode()
        ? command.c
        : config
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
  const prompt = $('#drivePrompt')
  prompt.hidden = !idle || !n
  if (idle && n) {
    prompt.dataset.cargo = config.piece
    $('#soloTask').textContent = (driver.held ? 'Score ' : 'Intake ') + config.piece
    $('#soloTarget').textContent = driver.held ? nodeTitle(n) : sourceTitle(config)
  }
  setActive('[data-id]', (b) => Number(b.dataset.id) === id)
  setActive('[data-row]', (b) => Number(b.dataset.row) === n?.row)
  $('#snap').setAttribute('aria-pressed', String(autoSnap))
  $('#snap').classList.toggle('on', autoSnap)
  $('#snap').hidden = !idle
  $('#simNote').textContent = idle
    ? autoSnap
      ? !driver.held && config.source === 'floor'
        ? 'Press Space and drive the hand onto a ' +
          config.piece +
          '. Hold Shift near it to line up.'
        : driver.held
          ? 'Choose a row with 1–3. Space raises the arm, then lets go. Hold Shift at the grid to line up. Enter drives there and scores.'
          : 'Space reaches for a piece. Hold Shift near it to line up. Enter picks up and scores.'
      : 'Aim with the arrow keys. Press Enter to run the selected target, or G to restore auto snap.'
    : !live && tab === 'sim'
      ? `Pick a source to redirect. The robot keeps scoring on open nodes. Space pauses. L toggles the loop.`
      : 'The arm stays tucked through turns and starts reaching as the drivetrain slows.'
  if (n && !live && tab === 'sim') {
    // Once it has landed, keep showing what this delivery was worth.
    const gain = (displayedBoard.scores.has(id) ? match : displayedBoard).gain(n)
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
  if (idle && !driver.held && taken(config)) {
    $('#simNote').textContent = 'That piece is gone. Press Space for another feed.'
  } else if (tab === 'sim' && config.loose && !driver.held) {
    $('#simNote').textContent = idle
      ? 'Loose ' +
        config.piece +
        ' located. Press Intake and the robot collects it, or drive onto it.'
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
  if (displayedBoard.full && !(idle && driver.held))
    $('#simNote').textContent =
      (match.agreement ? '1414’s columns are full.' : 'Grid complete.') +
      (live
        ? ' Start Auto to open a fresh grid on the same match clock.'
        : loop
          ? ' The next cycle starts a fresh grid on the same match clock.'
          : ' Turn on Loop and press Play to start a fresh grid.')
  return id
}
function showGrid() {
  showAgreement()
  displayedTeammate = lastTeammate()
  displayedKey = boardKey()
  displayedBoard = displayedKey === 'live' ? match : match.at(cycle, t)
  const placements = [...displayedBoard.scores.values()]
  showTeammateTotals(placements)
  const label =
    (match.agreement || placements.some((c) => c.teammate) ? 'Alliance grid ' : 'Practice grid ') +
    gridNumber
  showStat($('#gridLabel'), label)
  showStat($('#gridHeading'), label)
  $('#gridTotal').setAttribute('aria-label', label)
  $('#completedGrid').hidden = !completedGrid
  showStat($('#completedGrid'), completedGrid)
  const reset = match.agreement ? '1414 fills its section' : 'all 27 positions are filled'
  $('#gridTotal').title =
    (completedGrid ? completedGrid + '\n' : '') +
    'After ' +
    reset +
    ', Auto starts a new practice grid and keeps the 135-second clock and personal totals.'
  const placed = displayedBoard.scores.size
  const total = gridScore(displayedBoard.points, displayedBoard.links)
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
/** A volunteer has emptied the grid. Tell the field with the next command. */
let emptied = false
function clearGrid(resetClock = false) {
  if (!resetClock && !match.full) return false
  ahead.clear()
  reserved = release = undefined
  emptied = !resetClock
  solo?.pieces.clearGrid()
  completedGrid = resetClock
    ? ''
    : 'Grid ' + gridNumber + ' complete · ' + gridScore(match.points, match.links)
  match.reset()
  gridNumber = resetClock ? 1 : gridNumber + 1
  if (resetClock) game.reset(t)
  else game.nextGrid()
  return true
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
      if (
        board.canScore(row * 9 + i) &&
        !board.scores.has(row * 9 + i) &&
        matches(config.piece, row, i % 3)
      ) {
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
  if (target && !driver.moved && !driver.held && solo?.tucked) change(target)
}
function action() {
  if (!manual()) return
  const target = selected()
  if (!target) return
  if (driver.held) command('score', target, true)
  else command('pickup', target)
}
/** Work the arm yourself, as in a match: reach, raise and let go. */
function press() {
  const target = selected()
  if (!manual() || !solo || !target || onStop) return
  solo.press(config, target.row)
  scored = false
  dirty = true
}
$('#snap').onclick = snapToggle
all('[data-row]').forEach(
  (b) =>
    (b.onclick = () => {
      const row = Number(b.dataset.row)
      if (manual()) aimAt(row)
      else {
        const target = displayedBoard.nearestOpen(
          config.piece,
          row,
          laneZ(config.section, config.col),
        )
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
  $('#preload span').textContent = driver.held ? 'Unload' : 'Preload'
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
  const hybrids: (Piece | 'hybrid')[] = []
  all('[data-node]').forEach((el) => {
    const id = Number(el.dataset.id)
    const node = nodeInfo(id)
    const { row, col } = node
    const placement: Placement | undefined = displayedBoard.scores.get(id)
    const occupied = !!placement
    const owner = match.agreement?.[id % 9]
    const partner = !match.canScore(id)
    const teammate = placement?.teammate
    const piece = placement?.piece ?? (row === 2 ? 'hybrid' : col === 1 ? 'cube' : 'cone')
    const credit = teammate
      ? ' · ' + teammate.team + ' inferred from ' + pickups[teammate.source]
      : occupied
        ? ' · 1414'
        : ''
    el.title = nodeTitle(node) + ' ' + piece + (credit || (owner ? ' · Team ' + owner : ''))
    if (owner) el.dataset.owner = String(owner)
    else delete el.dataset.owner
    el.setAttribute('aria-label', el.title)
    if (occupied) el.dataset.scoredBy = String(teammate?.team ?? 1414)
    else delete el.dataset.scoredBy
    if (row === 2) hybrids.push(piece)
    el.classList.toggle('scored', occupied)
    el.classList.toggle('partner', partner)
    el.classList.toggle('teammate', !!teammate)
    ;(el as HTMLButtonElement).disabled =
      partner ||
      occupied ||
      (idle && driver.held && row !== 2 && (col === 1) !== (config.piece === 'cube'))
  })
  showHybrids(hybrids)
  setActive('[data-piece]', (b) => b.dataset.piece === (pending ?? config).piece)
  setActive('[data-source]', (b) => b.dataset.source === sourceName(preference))
  all('[data-row]').forEach((b) => ((b as HTMLButtonElement).disabled = false))
}
// Compute contacts once per plan. Scrubbing the result is independent of
// frame rate, and the Zebra measurements remain the bodies' reference path.
let checked: typeof cycle | undefined
let continuation: Continuation | undefined
function resolveBumpers() {
  if (tab !== 'sim' || manual() || checked === cycle) return
  impacts = undefined
  bumpers = new LiveContact()
  const auto = autoMode()
  const route =
    (assist && t <= 0.1 ? ahead.checked(cycle, traffic) : undefined) ??
    checkRoute(
      cycle,
      traffic.world(nextBoard()),
      t > 0.1 ? t : 0,
      assist,
      undefined,
      continuation,
      targets(auto),
    )
  impacts = route.impacts
  cycle = route.plan
  if (auto) assign(auto)
  config = cycle.observedAt?.(t).plan.c ?? cycle.c
  continuation = undefined
  checked = cycle
}
const handoffTime = () => launchTime(cycle)
function canPrefetch() {
  return (
    assist &&
    !release?.finishing &&
    (Number.isFinite(cycle.free) ||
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
  resolveBumpers()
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
  // One seek label per action, even when a new observation splits a
  // continuous drive into several commands.
  const keyPhases = markers
    .filter((s, i) => i === 0 || !['Approach', 'Redirect'].includes(s.name))
    .filter((s, i, phases) => !i || s.name !== phases[i - 1].name)
  setTimeline(
    times.slice(1, -1).map((t) => (100 * t) / cycle.total),
    keyPhases,
    seek,
  )
  // Only sample the chart when the driver can see it. Auto can hand off
  // a prepared drive with the whole panel closed.
  graphDirty = true
  dirty = true
}
function pause() {
  playing = false
  playbackState.publish(false)
  $('#play').setAttribute('aria-label', 'Play cycle')
}
function toggle() {
  if (!scene) return
  if (manual()) {
    press()
    return
  }
  if (playing) {
    pause()
    return
  }
  if (t >= cycle.total) {
    if (tab === 'sim' && (takeOverWhenFolded || withdrawing(cycle) || missedFeed(cycle, t))) {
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
  playbackState.publish(true)
  $('#play').setAttribute('aria-label', 'Pause cycle')
}
function seek(sec: number) {
  pause()
  t = clamp(sec, 0, cycle.total)
  dirty = true
}
function change(partial: Partial<Config>, reset = false, exitSpeed = cycle.req.exitSpeed) {
  onStop = undefined
  scored = false
  const next = { ...config, ...partial }
  if (reset && manual() && autoSnap)
    Object.assign(next, openNode(next.piece, next.row, sourcePoint(next)[2]))
  if (next.piece !== config.piece && !next.loose) next.distance = minReach(next.piece)
  try {
    const autoCycle = tab === 'sim' && !live
    const resume = autoCycle && playing
    const result = autoCycle
      ? fromBase(next, driver.pose, driver.held, driver.across)
      : plan(next, { mode: 'cycle', exitSpeed: tab === 'power' ? exitSpeed : undefined })
    if (config.piece !== next.piece || config.source !== next.source || config.side !== next.side)
      scene?.resetPiece()
    config = next
    const auto = autoCycle && reset ? 'both' : undefined
    cycle = autoCycle ? traffic.start(result, 0, targets(auto), assist) : result
    if (auto) assign(auto)
    if (tab === 'sim') game.advance(t)
    if (reset) {
      driver.reset(config)
      if (live) startLive()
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
    showGuide('No clear route', `${reason} The previous configuration is still active.`)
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
      !withdrawing(cycle) ||
      !thrown(c) ||
      !c.seed ||
      req.mode === 'score' ||
      !(error instanceof Error) ||
      error.message !== 'The bumper needs room to turn.'
    )
      throw error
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
  if (kind !== 'score' && taken(next)) next = resumeSource(next)
  if (kind !== 'score' && next.loose?.id !== undefined)
    next = { ...next, ...looseConfig(next.loose.id) }
  if (kind !== 'score' && !next.loose && queuedFeed !== undefined) next.feedError = queuedFeed
  if (next.piece !== config.piece && !next.loose) next.distance = minReach(next.piece)
  const brake = !omega ? brakeTail(next, x, z, yaw, vx, vz, driver.held) : undefined
  // A planned run sets off with the arm folded, and to a piece that lies still.
  // Its resting face is the new target.
  const settling = !solo?.tucked || (kind !== 'score' && rolling(next))
  if (settling || ((vx || vz || omega) && !brake)) {
    solo?.fold()
    controller.clear()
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
    Object.assign(next, openNode(next.piece, aim.row, stopZ))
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
        across: kind === 'score' ? driver.across : undefined,
      },
    )
    if (kind !== 'score') {
      scene.resetPiece()
      if (!next.loose) queuedFeed = undefined
    }
    controller.clear()
    driver.halt()
    busy = true
    aim = { row: next.row, section: next.section, col: next.col }
    config = next
    continuation = liveHistory()
    takeField()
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
  const s = cycle.sample(t)
  driver.moved = true
  driver.pose = { x: s.q[3], z: s.q[4], yaw: s.yaw }
  driver.held = s.held
  driver.across = s.grasp?.position[2] ?? 0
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
// A new lineup starts with no peer readings. The field, its pieces and the player
// carry on whatever recording the other robots come from.
function fieldHistory(
  memory: Continuation | undefined,
  field: Traffic,
  same: boolean,
): Continuation | undefined {
  if (!memory) return
  if (same && field.roster) return memory
  if (same) return { ...memory, allies: undefined }
  return { camera: { ...memory.camera, frames: [] }, peers: [], field: memory.field }
}
function withdrawing(p: Plan) {
  return p.req.mode === 'pickup' && !p.lostThrow && !!p.incoming && p.feedStart === Infinity
}
function callTime(p: Plan) {
  // A delayed or missing pass is still committed once the call is issued.
  return p.cue ?? p.feedStart
}
function historyAtCursor(field = traffic, measured = withdrawing(cycle)) {
  const recorded = replayFields.at(cycle, t)
  const same = sameRecording(recorded?.field ?? traffic, field)
  const memory = fieldHistory(cycle.historyAt?.(t), field, same)
  if (!memory) return
  // A cut can coincide with a bumper impulse. Start the withdrawal at
  // the measured pose and twist even if the driver changes the lineup.
  return measured ? { ...memory, own: impacts?.sample(t)?.own } : memory
}
/** Put the robot on the field under the driver's hands, where it now stands. */
function startLive(memory?: Continuation) {
  liveStartedAt = game.timeAt(0)
  bumpers = new LiveContact(memory)
  solo?.free()
  // A recording that has just been chosen brings its robots along. Otherwise they
  // carry on from where they are.
  const { replay, robots, now } = traffic
  const at: AllianceWorld = (t) => (traffic.enabled ? replay.at(now + t) : [])
  at.robots = robots
  const own = { ...driver.pose, ...driver.twist, mass: 0, half: BUMPER }
  const peers = memory?.field && memory.peers.length ? undefined : lineup(at, 0, own)
  solo = new Solo(config, driver.pose, memory?.field, peers)
  driver.read(solo.body)
  driver.moved = !!memory
  if (emptied) solo.pieces.clearGrid()
  emptied = false
  driver.held = !!solo.held
}
function liveHistory(): Continuation | undefined {
  if (!solo) return
  const memory = bumpers.historyAt(traffic.now)
  // No contact steps run with traffic off. Keep the camera's phase on
  // simulation time without manufacturing observations during the gap.
  const elapsed = (memory?.camera.elapsed ?? 0) + (game.timeAt(0) - liveStartedAt)
  const camera = traffic.enabled && memory ? memory.camera : { seed: 0, frames: [], elapsed }
  return { peers: [], ...memory, camera, field: solo.memory() }
}
function driverHistory(next: Plan) {
  if (manual()) return
  return historyAtCursor(traffic, withdrawing(cycle) || withdrawing(next))
}
function run(
  result: typeof cycle,
  elapsed = 0,
  play = true,
  automatic?: AutoMode,
  origin: 'cycle' | 'worker' | 'live' = 'cycle',
) {
  const previous = cycle,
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
  continuation =
    origin === 'live' ? liveHistory() : origin === 'worker' ? undefined : driverHistory(result)
  takeField()
  cycle =
    origin === 'worker'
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
  scene?.handoff(previous, from, cycle)
  if (play) toggle()
}
// A fresh solve could pick another route after a deflection. Keep the
// executed motion, scores, camera and loose bodies together instead.
function rememberCycle() {
  const plan = cycle,
    contacts = impacts,
    mode = autoMode()
  const { enabled, replay, teammateScoring } = traffic
  const epoch = traffic.timeAt(0)
  const assisted = assist
  const scores = new Map(match.scores)
  const agreement = match.agreement
  const grid = gridNumber
  const previousGrid = completedGrid
  const landing = release && { ...release }
  const ahead_ = reserved
  const clock = game.bookmark()
  recentCycles.push(() => {
    ahead.clear()
    pending = null
    queuedFeed = continuation = undefined
    checked = cycle = plan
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
    release = landing
    reserved = ahead_
    clock()
    seek(0)
    rememberRobot()
    scene?.resetTracks()
    scene?.resetPiece()
    setup()
  })
  // Each solve contains all six robots at 180 Hz. Keep history bounded.
  if (recentCycles.length > 6) recentCycles.shift()
}
function commitDelivery() {
  const failed = cycle.lostThrow || cycle.missed || impacts?.aligned === false
  // Whatever was just let go has its node to itself until it settles.
  commit(!failed)
  release = undefined
  if (failed || !(t >= cycle.free)) return
  if (landingPending()) release = { plan: cycle, start: game.timeAt(0) }
  config = nextDelivery(resumeSource(config))
  if (pending) pending = { ...pending, seed: config.seed }
}
function returnToDriver() {
  takeOverWhenFolded = false
  adopt(traffic.agreement)
  scored = t >= cycle.free && !cycle.fell
  const memory = historyAtCursor(traffic, false)
  game.advance(t)
  t = 0
  startLive(memory)
  busy = false
}
function leaveField() {
  solo?.free()
  solo = undefined
}
/** A planned run takes the field over from the driver's hands. */
function takeField() {
  if (emptied) continuation = continuation && { ...continuation, clearGrid: true }
  emptied = false
  leaveField()
}
/** The next command starts under the new pre-match agreement. */
function adopt(agreement: Traffic['agreement']) {
  match.agreement = agreement
  if (reserved) reserved.agreement = agreement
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
  commit()
  returnToDriver()
  pause()
  scene?.resetTracks()
}
function finish(overshoot: number) {
  traffic.sample(t)
  if (!live && (loop || pending) && !release?.finishing) rememberCycle()
  if (busy) scene?.finishTracks(cycle)
  rememberRobot(takeOverWhenFolded || withdrawing(cycle))
  // With looping off the completed delivery is still on the slider.
  // Leave every score reversible until the driver leaves this command.
  if (!live && !loop && !pending && t >= cycle.free) {
    controls()
    dirty = true
    return
  }
  commitDelivery()
  // A field change cannot invalidate a release already in progress.
  // The next command starts under the new pre-match agreement.
  adopt(traffic.agreement)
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
      // A late worker must never hold the handoff or replace a live retry.
      const ready =
        canPrefetch() && t === cycle.total
          ? ahead.take(cycle, traffic, nextBoard(), auto)
          : undefined
      const next = takeOverWhenFolded ? undefined : (ready ?? retryThrow(cycle))
      if (!next) {
        // A contact can cut a reach short. Finish only the empty withdrawal.
        const { q } = cycle.robot(t)
        if (folded(q[3], q[4]).every((v, i) => Math.abs(v - q[i]) < 1e-7)) return holdForDriver()
        const stop = trackCube(cycle)
        return run({ ...stop, req: { ...stop.req, mode: 'pickup' }, lostThrow: false }, overshoot)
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
      run(fromBase(target, driver.pose, true, driver.across), overshoot)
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
        const ready = ahead.take(cycle, traffic, board)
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
      if (!result && match.full) {
        clearGrid()
        result = match.auto(upcoming, base)
      }
      // With every node taken but the last not counted yet, aim for that one again.
      result ??= match.auto(upcoming, base, brake)
      if (!result) return holdForDriver()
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
    if (
      withdrawing(cycle) ||
      pendingAgreement() ||
      missedFeed(cycle, t) ||
      (issued.c.loose && fresh)
    ) {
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
      commit()
      run(result, 0, resume, auto)
    } else {
      pendingAutoScore = autoScore
      pending = target
      controls()
      if (!playing && resume) toggle()
    }
    if (state.held && pending) dirty = true
  } catch (e) {
    showGuide('No clear route', String(e))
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
  controller.clear()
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
      const waiting = ((vx || vz || omega) && !brake) || !solo?.tucked || rolling(config)
      if (!busy && waiting) {
        solo?.fold()
        onStop = { run: () => useLive(false) }
        dirty = true
        return
      }
      if (!busy && !driver.held && match.full && !clearGrid()) return
      if (!busy && taken(config)) config = resumeSource(config)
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
          ? fromBase(n, base, true, driver.across)
          : config.loose && n
            ? fromBase(n, base)
            : board.auto(
                queuedFeed === undefined ? config : { ...config, feedError: queuedFeed },
                base,
              )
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
    showGuide('No clear route', String(e))
  }
}
// Replacing a command before the next maneuver must keep the measured
// prefix, camera queue and odometry just like a change of traffic.
function replaceRemaining(field: Traffic, same: boolean, command?: Plan) {
  const world = field.world(nextBoard())
  const auto = autoMode()
  const changed = switchField(cycle, t, world, assist, same, impacts, command, targets(auto))
  replayFields.preserve(cycle, changed.plan, traffic, t)
  scene?.handoff(cycle, 0, changed.plan)
  checked = cycle = changed.plan
  if (auto) assign(auto)
  impacts = changed.impacts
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
          commit()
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
  if (t === 0 && cycle !== previous) scene?.handoff(previous, from, cycle)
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
  clearGrid(true)
  traffic = new Traffic(
    traffic.enabled,
    traffic.replay.match,
    traffic.replay.replace,
    traffic.teammateScoring,
  )
  adopt(traffic.agreement)
  driver.reset(defaults)
  openField()
  leaveField()
  change({ ...defaults, seed, moveArmWhileDriving, ...openNode('cone', 0, driver.pose.z) }, true)
}
$('#preload').onclick = () => {
  if (!solo) return
  onStop = undefined
  scene?.resetPiece()
  if (config.loose) config = resumeSource(config)
  solo.load(config.piece)
  scored = false
  driver.held = !driver.held
  refreshPreview()
  controls()
  dirty = true
}
$('#pickup').onclick = action
// Without a keyboard or a pad there is no way to drive there, so the robot does.
$('#soloAction').onclick = () => (matchMedia('(pointer: coarse)').matches ? action() : press())
$('#soloInput').onclick = () => {
  panel(true)
  const controller = $<HTMLDetailsElement>('#soloController')
  controller.open = true
  controller.querySelector('summary')?.focus()
}
window.addEventListener('blur', () => {
  controller.clear()
  driver.halt()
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
  const forward = mode === 'forward'
  showLesson({ tab: 'kin', forward, lab, piece: config.piece, colors })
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
  showLesson({ tab: 'plan', cycle, config })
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
  showLesson({ tab: 'power', cycle, config })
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
          showGuide('No clear route', String(e))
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
function powerReadout() {
  moveProfile(cycle, t)
  moveImpact(cycle, t)
  forces.publish(cycle.forces(t))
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
  $('#stationWrap').hidden = $('#director').hidden = tab !== 'sim'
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
      controller.clear()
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
let activeView: View = 'Perspective'
function applyTracking() {
  const subject = follow.value
  const index = shownField.replay.teams.findIndex((r) => String(r.team) === subject)
  if (subject !== 'free') activeView = 'Perspective'
  menu.active(subject === 'roam' || subject === 'free' ? undefined : activeView)
  scene?.watch(subject === 'free' || subject === 'roam' ? subject : index)
  dirty = true
}
follow.onchange = applyTracking
function view(v: View) {
  follow.value = v === 'Top' || v === 'Grid' ? 'free' : '1414'
  scene?.setView(v)
  dirty = true
  activeView = v
  menu.active(v)
  closeMenus()
}
const menu = cameraMenu<View>(
  ['Perspective', 'Side', 'Front', 'Top', 'Intake', 'Grid'],
  stations,
  view,
  (where) => {
    scene?.pin(where)
    dirty = true
  },
)
input('labelsOn').onchange = layers
input('traceOn').onchange = layers
input('driveOn').onchange = layers
input('predictionsOn').onchange = layers
$('#predictions').onclick = () => input('predictionsOn').click()
// A new assignment can leave the previous release as our last open node.
// Cancel the unplayed departure, then finish the original stow and rebound
// on the new field. No second pickup, release or score is needed.
function finishLanding(field: Traffic, same: boolean, last: NonNullable<typeof release>) {
  const { plan: prior, start } = last
  const from = game.timeAt(0) - start
  adopt(prior.agreement)
  field.start(prior, from)
  const tail = switchField(prior, from, field.world(nextBoard()), assist, same).stages[1]
  field.startPrepared()
  release = { ...last, finishing: true }
  checked = cycle = tail.plan
  impacts = tail.response
  continuation = undefined
  config = cycle.c
  assign()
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
    adopt(next.agreement)
    next.advance(0)
    const memory = fieldHistory(liveHistory(), next, same)
    traffic = next
    startLive(memory)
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
    adopt(next.agreement)
    if (release && landingPending() && (release.finishing || nextBoard().full)) {
      finishLanding(next, same, release)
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
    cycle = next.start(
      raw,
      0,
      !raw.missed && !raw.c.loose ? targets(auto) : undefined,
      assist,
      continuation?.camera,
    )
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
  showPanel(open)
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
cameraTools((factor) => scene?.zoom(factor))
const dialog = $<HTMLDialogElement>('#manual')
function routeFailure(error: unknown) {
  const afterFold = withdrawing(cycle)
  if (afterFold && !manual()) holdForDriver()
  const advice = afterFold ? ' Reposition in Live and try again.' : ''
  showGuide('No clear route', `${String(error)}${advice}`, afterFold)
}
function showGuide(title: string, body = '', preserveMotion = false) {
  if ($('#viewMenu').contains(document.activeElement)) $('#view').focus()
  closeMenus()
  controller.clear()
  if (!preserveMotion) driver.halt()
  pause()
  setGuide(title, body)
  dialog.showModal()
  dialog.scrollTop = 0
}
$('#guide').onclick = () => showGuide('Using Arm Lab')
$('#keyboard').onclick = () => showGuide('Keyboard shortcuts')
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
  const slider = target.matches('input[type=range],[role=slider]')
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
    controller.press(k)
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
    } else if (k === 'KeyC') cycleButton('[data-piece]', active)
    else if (k === 'KeyX') cycleButton('[data-source]', active)
    else if (/^Digit[123]$/.test(k)) fire('[data-row="' + (3 - Number(k.at(-1))) + '"]')
    else return
  } else return
  e.preventDefault()
}
function update() {
  if (tab === 'sim' && !manual() && displayedKey !== boardKey()) controls()
  // The teaching tabs pause the game and leave its last readings in view.
  if (tab === 'sim') updateGame()
  const kin = tab === 'kin'
  const idle = manual() ? liveSample() : undefined
  const replayed = idle ? undefined : cycle.sample(t)
  const sample = idle ?? replayed!,
    q = kin ? lab : sample.q
  const observed = idle ? undefined : cycle.observedAt?.(t)
  const command = observed?.plan ?? cycle
  const miss = missedFeed(cycle, t)
  if (
    tab === 'sim' &&
    !idle &&
    (displayedCommand !== command || displayedMiss !== !!miss || awaitingGrip !== t < cycle.grab)
  )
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
    feedDisplay.publish({
      title: 'Cube toss',
      value: Math.round((t - cycle.feedStart) * 1000) + ' ms',
      detail: 'Center height · ' + num(sample.cargo[1] + 0.121) + ' m',
    })
  } else if (intake && !idle && miss) {
    feedDisplay.publish({
      title: 'Missed feed',
      value: t >= miss.settled ? 'Located' : 'Impact',
      detail: Math.round((t - miss.drop) * 1000) + ' ms since drop',
    })
  } else if (intake && !idle && t >= cycle.free) {
    const state = cycle.flight.at(t - cycle.free)
    feedDisplay.publish({
      title: t >= cycle.settled ? 'Scored' : cycle.fell && t >= cycle.total ? 'Missed' : 'Released',
      value: Math.round(1000 * Math.min(t - cycle.free, cycle.flight.duration)) + ' ms',
      detail: 'Vertical speed · ' + num(state.vy) + ' m/s',
    })
  } else if (intake && config.piece === 'cube') {
    const percent = (idle ?? sample).insertion * 100
    feedDisplay.publish({
      title: 'Side grip',
      value: Math.round(percent) + '%',
      percent,
      cube: true,
      detail: 'Roller gap · ' + (CUBE_GAP * 1000).toFixed(1) + ' mm',
    })
  } else if (intake) {
    const depth = (idle ?? sample).insertion
    const tip = CONE_REACH + FEED * (1 - depth) - CONE_HEIGHT
    const mm = Math.round(Math.max(0, HAND - tip) * 1000)
    const front = 2000 * (ROLLER_HALF_SPACING - ROLLER_RADIUS)
    feedDisplay.publish({
      title: 'Cone feed',
      value: mm + ' / ' + Math.round(1000 * (HAND - REAR_ROLLER)) + ' mm',
      percent: (100 * mm) / 220,
      detail: 'Front gap ' + front.toFixed(1) + ' mm · Rear 19.1 mm',
    })
  }
  const played = tab === 'sim' && !idle ? replayFields.at(cycle, t) : undefined
  const field = played?.field ?? traffic
  if (tab === 'sim' && showRoster(field)) showTeammateTotals([...displayedBoard.scores.values()])
  if (tab === 'sim' && !idle) traffic.sample(t)
  const view3d = idle && solo ? viewAt(solo.field.tape, solo.displayTime) : fieldView(cycle, t)
  const physical = idle ? bumpers : impacts?.sample(t)
  const others =
    tab === 'sim' && field.enabled && view3d.robots.length > 1
      ? view3d.robots.slice(1).map(({ chassis }) => chassis)
      : undefined
  const allies =
    field.roster && others
      ? idle
        ? bumpers.alliesAt(traffic.now)
        : cycle.alliesAt?.(t)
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
    !!others,
    estimate,
    view3d,
  )
  if (tab === 'sim') scene?.teammates(allies)
  if (idle) {
    const pos = driver.pose
    metrics.forEach((m, i) => (m.textContent = degrees(actual?.[i] ?? idle.q[i])))
    $('#driving').textContent = onStop
      ? 'Braking…'
      : solo?.hand.stuck && !solo.hand.exit
        ? 'Back up · no room for the arm'
        : driver.held
          ? 'Holding ' + config.piece
          : solo && !solo.tucked
            ? solo.hand.exit
              ? 'Letting go'
              : solo.hand.task === 'stow'
                ? 'Folding'
                : 'Reaching for ' + config.piece
            : scored
              ? 'Scored · Stowed'
              : 'Ready to intake'
    const ground = terrainPose(pos.x, pos.z, pos.yaw)
    if (ground.surface !== 'carpet')
      $('#driving').textContent =
        ground.surface === 'charge station'
          ? 'Charge station · ' + degrees(((view3d.robots[0].chassis.pitch ?? 0) * 180) / Math.PI)
          : 'Cable bump'
    $('#driveSpeed').textContent = idle.speed.toFixed(2) + ' m/s'
    const dist = Math.max(0, GRID - pos.x - extent(pos.yaw))
    const [px, , pz] = sourcePoint(config)
    $('#gap').textContent =
      (!driver.held && config.source === 'floor'
        ? Math.hypot(pos.x - px, pos.z - pz).toFixed(2) + ' m to ' + config.piece
        : dist > 2
          ? dist.toFixed(2) + ' m to grid'
          : (dist / INCH).toFixed(1) + '″ gap') +
      '  ·  ' +
      (pos.z / INCH).toFixed(1) +
      '″ lateral  ·  ' +
      Math.round((pos.yaw * 180) / Math.PI) +
      '°'
    liveWheels.publish(driver.wheels.slice())
    dirty = false
    return
  }
  if (!kin) {
    const gap = Math.max(0, (GRID - q[3] - extent(sample.yaw)) / INCH)
    const pickup = t < cycle.driveStart || (!!cycle.req.roundTrip && t >= cycle.stowed)
    const toss = command.incoming
    const age = t - cycle.feedStart
    // Something has moved the cube off its line, as the camera has just shown.
    const seen = toss && t < cycle.grab ? passAt(cycle, t)?.seen : undefined
    const deflection = seen && t - seen.time < 0.85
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
                : replayed!.phase.name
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
    const pass = observed?.intent
    const guarding =
      observed?.arm !== undefined &&
      observed.drive !== undefined &&
      observed.drive - observed.arm > 0.065 &&
      ['Deploy', 'Approach', 'Intake', 'Place', 'Yield'].includes(replayed!.phase.name)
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
            : deflection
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
    gripDisplay.publish(f)
  } else {
    const r = t / cycle.total
    setRange(input('time'), 1000 * r)
    showStat($('#clock b'), t.toFixed(1) + 's')
    showStat($('#clock span'), ' / ' + cycle.total.toFixed(1) + 's')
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
      b.classList.toggle('on', cycle.phases[+b.dataset.phase!] === replayed!.phase),
    )
  }
  dirty = false
}
/** What multiplayer's alignment looks at. Shift asks for it, and slows down. */
function driverInput(pad: ReturnType<SoloPad['poll']>): DriverInput {
  const key = (on: string, off: string) => Number(keys.has(on)) - Number(keys.has(off))
  return {
    forward: key('KeyW', 'KeyS') || pad?.forward || 0,
    right: key('KeyD', 'KeyA') || pad?.right || 0,
    turn: key('KeyE', 'KeyQ') || pad?.turn || 0,
    align:
      !onStop && (keys.has('ShiftLeft') || keys.has('ShiftRight') || (!!pad && gamepad.down(6))),
    lock: !!pad && gamepad.down(4),
    zero: false,
    balance: false,
    drop: false,
  }
}
function liveSample(): LiveSample {
  const { x, z } = driver.pose
  const held = solo?.hand.held
  const piece = held && pieceAt(solo!.field.tape, held.kind as Piece, held.id, solo!.displayTime)
  return {
    ...driver.sample(solo?.joints),
    // Between two slices, like everything else on the screen.
    ...solo?.shown,
    cargo: piece?.cargo ?? [x, 0, z],
    roll: piece?.roll ?? 0,
    cargoYaw: piece?.cargoYaw ?? 0,
    insertion: piece?.insertion ?? 0,
    rollerAngle: solo ? turned(solo.field.tape, solo.displayTime) : 0,
  }
}
let stirred = false
/** The last thing the robot did was to score. */
let scored = false
/** Credit what the field has counted. Says whether anything on it still moves. */
function fieldNews() {
  if (!solo) return false
  emptied = false
  for (const { type, node, kind } of solo.news()) {
    if (type === 'held') config = { ...resumeSource(config), piece: kind }
    if (node === undefined) continue
    const mine = match.scores.get(node)
    if (type === 'lost' && mine && !mine.teammate) {
      match.scores.delete(node)
      game.forget(node)
    }
    if (type !== 'scored' || mine || !match.canScore(node)) continue
    match.scores.set(node, { ...config, piece: kind, ...nodeInfo(node) })
    game.record(node, 0)
    scored = true
    config = nextDelivery(resumeSource(config))
  }
  const moves = solo.field.world.pieces.some(
    (p) => !p.asleep && p.holder === undefined && p.gate === undefined,
  )
  if (!moves) reserved = undefined
  return moves || !solo.tucked
}
let last = 0
function frame(now: number) {
  const pad = gamepad.poll(manual() && !dialog.open && !onStop)
  if (pad) {
    if (gamepad.pressed(12)) aimAt(clamp(aim.row - 1, 0, 2))
    if (gamepad.pressed(13)) aimAt(clamp(aim.row + 1, 0, 2))
    if (gamepad.pressed(14)) aimAt(aim.row, -1)
    if (gamepad.pressed(15)) aimAt(aim.row, 1)
    if (gamepad.pressed(3)) aimAt(0)
    if (gamepad.pressed(2)) aimAt(1)
    if (gamepad.pressed(1)) aimAt(2)
    if (gamepad.pressed(8) && !driver.held) {
      const other = config.piece === 'cone' ? 'cube' : 'cone'
      document.querySelector<HTMLButtonElement>('[data-piece="' + other + '"]')?.click()
    }
    if (gamepad.pressed(0) || gamepad.pressed(5)) press()
  }
  if (manual() && !dialog.open) {
    if (onStop) controller.clear()
    const dt = last ? Math.min(0.06, (now - last) / 1000) : 0
    const previous = config
    const occupied = match.scores.size
    const { held } = driver
    const prediction = traffic.enabled ? bumpers.prediction(traffic.now) : undefined
    const drive = driverInput(pad)
    const target = drive.align ? selected() : undefined
    const end = traffic.now + dt
    const before = { ...driver.pose }
    let prior = solo?.body
    solo?.advance(
      dt,
      (own) => {
        prior = { ...own }
        return driver.ask(config, keys, {
          traffic: assist ? prediction : undefined,
          pad:
            pad && !onStop ? { ...pad, lock: gamepad.down(4), fine: gamepad.down(6) } : undefined,
          aid: drive.align ? solo!.assist(own, drive, target && idOf(target)) : undefined,
          ease: (goal) => solo!.easeIn(own, goal),
        })
      },
      traffic.enabled
        ? (ago) =>
            reference(
              traffic.replay.at,
              end - ago,
              solo!.field.tape.orders.length % attention === 1,
            )
        : undefined,
      (ago) => {
        driver.read(solo!.body, solo!.field.modules)
        driver.held = !!solo!.held
        driver.across = solo!.across
        driver.out = solo!.hand.overhang > BUMPER
        if (!traffic.enabled) return
        const now = end - ago
        bumpers.see(solo!.field, now)
        driver.roll?.record(slice, pressureOf(prior!, solo!.field.bumps))
        for (const c of bumpers.observeTeammates(traffic, now, match, idOf(config)))
          solo!.pieces.deliver(idOf(c), c.piece)
      },
    )
    const moving = Math.hypot(before.x - driver.pose.x, before.z - driver.pose.z) > 1e-5
    const stirring = fieldNews()
    if (
      config !== previous ||
      held !== driver.held ||
      occupied !== match.scores.size ||
      stirred !== stirring
    )
      controls()
    stirred = stirring
    if (moving || driver.twist.omega || stirring) dirty = true
    if (traffic.enabled) dirty = true
    traffic.advance(dt)
    if (driver.moved || traffic.enabled) {
      game.advance(dt)
      if (!dirty) updateGame()
    }
    if (
      onStop &&
      solo?.tucked &&
      !rolling(config) &&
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
    if (tab === 'sim' && t < handoffTime() && canPrefetch())
      ahead.prefetch(cycle, traffic, nextBoard(), handoffTime(), autoMode())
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
  startLive()
  setup()
} else {
  loop = true
  const toss = query.get('start') === 'toss'
  if (toss) driver.pose = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
  const first = toss
    ? fromBase(
        {
          ...config,
          toss: true,
          piece: 'cube',
          ...openNode('cube', 0, laneZ(1, 1)),
          distance: minReach('cube'),
        },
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
createScene($('#scene'))
  .then((s) => {
    scene = s
    s.roster(traffic.replay.teams)
    if (tab === 'sim') showGrid()
    s.onFree(() => {
      follow.value = 'free'
      menu.active()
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
    if (tab === 'sim' && !menu.activate(query.get('station')) && query.get('view') === 'top')
      view('Top')
    if (tab === 'sim' && !live && !reducedMotion.matches && !playing) toggle()
    update()
    scene.draw()
    $('#loading').hidden = true
    if (query.get('mode') === 'lab') $('[data-tab=kin]').click()
    requestAnimationFrame(frame)
  })
  .catch((e) => {
    console.error(e)
    $('#loading').textContent = 'Could not load the 3D view. Check WebGL 2 support and reload.'
  })
