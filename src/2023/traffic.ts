import { trafficRisk, type Forecast, type Robot } from './avoidance'
import type { AllianceWorld, Roster } from './alliance'
import { gridAgreement, type GridAgreement } from './agreement'
import { FIELD_CENTER_X } from './fieldLayout'
import { choosePickup } from './loading'
import { Match, idOf, type AutoTargets } from './match'
import { plan, type Plan } from './motion'
import { Perception, horizon, type CameraMemory, type Estimate } from './perception'
import { zebraMatches } from './zebra'
import { standIns } from './robots/lineup'
import type { RobotSpec } from '../../shared/robot'

export type Recording = (typeof zebraMatches)[number]
export type Team = Recording['teams'][number]
export const matchLabel = (m: Recording) => 'Einstein ' + m.match.split('_sf')[1].split('m')[0]

// Keep 1414 on the teaching field's blue end. For a red substitution,
// reflect the entire recording in the centre line and swap both colours.
// No simulator state can change an individual robot's position or clock.
export function replay(match: Recording, replace: number) {
  const slot = match.teams.findIndex((t) => t.team === replace)
  if (slot < 0) throw Error('Team is not in the selected match.')
  const mirror = match.teams[slot].alliance === 'red'
  const indices = match.teams.map((_, i) => i).filter((i) => i !== slot)
  const teams: Team[] = indices.map((i) => {
    const { team, alliance } = match.teams[i]
    return { team, alliance: mirror ? (alliance === 'blue' ? 'red' : 'blue') : alliance }
  })
  const at: Forecast = (seconds) =>
    indices.map((i) => {
      const p = match.pose(i, seconds)
      return mirror ? { ...p, x: 2 * FIELD_CENTER_X - p.x, vx: -p.vx, yaw: Math.PI - p.yaw } : p
    })
  return { match, replace, teams, mirror, at }
}
// Only the first crossing can be compared at departure. A swerve can
// choose another legal passage if a nearby robot is closing the lane;
// later encounters belong to the controller running on the field.
function departureLine(p: Plan, estimate: Estimate) {
  if (!estimate.tracks.length || (p.c.passage && p.c.passage !== 'auto')) return p
  const leg = p.phases.find((s) => s.name === 'To pickup' || s.name === 'Drive')
  if (!leg || leg.start > horizon - 0.55 || p.req.lanes?.[leg.name] !== undefined) return p
  const samples = Array.from({ length: 20 }, (_, i) => {
    const t = ((i + 1) * horizon) / 20
    return { t, peers: estimate.predict(t) }
  })
  function cost(route: Plan) {
    let risk = 0,
      peak = 0
    for (const { t, peers } of samples) {
      const { q, yaw } = route.robot(t)
      const gap = trafficRisk({ x: q[3], z: q[4], yaw }, peers)
      const danger = Math.max(0, 0.12 - gap) * (1 - (0.42 * t) / horizon)
      peak = Math.max(peak, danger)
      risk += 0.08 * danger
    }
    return peak + risk + 0.23 * (route.total - p.total)
  }
  let best = cost(p),
    chosen = p
  if (best < 0.13) return p
  const cone = p.c.piece === 'cone' && leg.loaded
  for (const lane of cone ? [3, 2] : [3, 4, 2]) {
    try {
      const trial = plan(p.c, { ...p.req, lanes: { ...p.req.lanes, [leg.name]: lane } })
      const score = cost(trial)
      if (score < best - 0.075) {
        best = score
        chosen = trial
      }
      if (best < 0.01) break
    } catch {
      /* This passage may be inaccessible from the measured pose. */
    }
  }
  return chosen
}

// Start each recording in a clear feeding window. Every robot shares one
// epoch. The mirrored SF6 loading zone is occupied at the blue opening.
const openings: Record<string, number> = {
  '2023cmptx_sf4m1': 60.5,
  '2023cmptx_sf5m1': 49.25,
  '2023cmptx_sf8m1': 51,
  '2023cmptx_sf9m1': 77.25,
  '2023cmptx_sf10m1': 67.25,
  '2023cmptx_sf12m1': 71,
  '2023cmptx_sf13m1': 43.75,
}
export class Traffic {
  now: number
  private epoch: number
  private peers?: Robot[]
  readonly replay: ReturnType<typeof replay>
  readonly roster?: Roster
  readonly robots: readonly RobotSpec[]
  readonly agreement?: GridAgreement
  constructor(
    readonly enabled = false,
    match = zebraMatches[0],
    replace = match.teams[0].team,
    readonly teammateScoring = false,
  ) {
    this.replay = replay(match, replace)
    this.robots = standIns(this.replay.teams.map((t) => t.team))
    if (enabled && teammateScoring) {
      this.agreement = gridAgreement(match.match, replace)
      this.roster = {
        key: match.match + ':' + replace,
        mirror: this.replay.mirror,
        partners: this.replay.teams.flatMap(({ team, alliance }, index) =>
          alliance === 'blue' ? [{ team, index }] : [],
        ),
      }
    }
    this.epoch = this.now = openings[match.match] ?? (this.replay.mirror ? 25.75 : 7.5)
  }
  // The world owns the recording. The route search gets a frozen camera
  // estimate at the instant of the request, including on a mid-drive edit.
  observe(p: Plan, cursor = 0) {
    const epoch = this.now - cursor
    return new Perception(p.c.seed).snapshot(cursor, (t) => {
      const { q, yaw } = p.robot(Math.max(0, t))
      return { own: { x: q[3], z: q[4], yaw }, peers: this.replay.at(epoch + t) }
    })
  }
  start(p: Plan, cursor = 0, auto?: AutoTargets, assist = true, camera?: CameraMemory) {
    // Keep the recording synchronized across an off/on switch without
    // handing any poses to the driver while traffic is disabled.
    this.epoch = this.now - cursor
    if (!cursor && p.agreement && !this.agreement) p = { ...p, agreement: undefined }
    if (!this.enabled) return p
    if (this.agreement && !cursor) {
      const board = auto && auto !== 'pickup' ? auto.copy() : new Match()
      board.agreement = this.agreement
      if (p.req.mode !== 'pickup' && (!board.canScore(idOf(p.c)) || board.scores.has(idOf(p.c)))) {
        const legal = board.next(p.c)
        if (!legal) throw Error('No open node in 1414’s columns fits this piece.')
        p = plan(legal, p.req)
      }
      p = { ...p, agreement: this.agreement }
    }
    if (!auto || !assist || cursor || p.req.throwElapsed !== undefined) return p
    const view = camera
      ? new Perception(p.c.seed, camera).snapshot(cursor)
      : this.observe(p, cursor)
    const next = departureLine(choosePickup(p, view), view)
    return this.agreement ? { ...next, agreement: this.agreement } : next
  }
  timeAt(t: number) {
    return this.epoch + t
  }
  // Called only after verifying the prepared plan starts at this replay time.
  startPrepared() {
    this.epoch = this.now
  }
  sample(t: number) {
    this.now = this.timeAt(t)
    if (!this.enabled) return
    return (this.peers = this.replay.at(this.now))
  }
  // Exact states exist only in the simulator (collision response, camera
  // exposures and replay). Capture this lap's origin before advancing it.
  world(board?: Match): AllianceWorld {
    const epoch = this.epoch
    const at: AllianceWorld = this.enabled ? (t) => this.replay.at(epoch + t) : () => []
    if (!this.enabled) return at
    at.robots = this.robots
    if (this.roster) at.alliance = { roster: this.roster, board, agreement: this.agreement }
    return at
  }
  advance(dt: number) {
    this.now += dt
    if (!this.enabled) return
    return (this.peers = this.replay.at(this.now))
  }
  get poses() {
    return this.enabled ? this.peers : undefined
  }
}

export function pathGap(p: Plan, at: Forecast, epoch: number) {
  let min = 1,
    time = 0
  for (
    let t = 0;
    t <= Math.max(p.total, Number.isFinite(p.settled) ? p.settled + 1.28 : 0);
    t += 0.02
  ) {
    const { q, yaw } = p.robot(t)
    const g = trafficRisk({ x: q[3], z: q[4], yaw }, at(epoch + t))
    if (g < min) {
      min = g
      time = t
    }
  }
  return { min, time }
}
