import { bumperGive } from './calibration'
import { FieldContacts, type Body } from '../../shared/physics'
import { WIDTH, FIELD, X, SPEAKERS, SUBWOOFER, type Alliance, type XZ } from './field'
import { AUTO_SECONDS, ENDGAME_START } from './rules'
import { markingsFor, opponent, overlaps, pocket } from './zones'
import { Sight, Motion } from './vision'
import { segmentDistanceSquared } from '../../shared/planning'
import { Transit, previewStep, type Mark } from './transit'
import type { Command2024 } from './types'

const { hypot, min, max } = Math
const walls = new FieldContacts(FIELD)
const distance = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
type Track = XZ & { vx: number; vz: number; confirmed?: boolean }
const predict = (p: Track, t: number) => ({ x: p.x + p.vx * t, z: p.z + p.vz * t })

// Compare the next part of our drive with the delivered tracks. Limit
// changes of velocity during the preview, especially on a reversal.
function conflict(b: Body, cmd: Command2024, peers: Track[], path: readonly Mark[]) {
  const end = path.at(-1)
  const stop = end && !end.plannedSpeed && path.length === 2 ? distance(b, end) : Infinity
  let { x, z, vx, vz } = b
  for (let i = 1; i <= 6; i++) {
    const dt = previewStep,
      t = i * dt
    const dx = (cmd.vx ?? 0) - vx,
      dz = (cmd.vz ?? 0) - vz
    const k = min(1, (dt * 5.8) / max(0.001, hypot(dx, dz)))
    x += dt * (vx + dx * k * 0.5)
    z += dt * (vz + dz * k * 0.5)
    vx += dx * k
    vz += dz * k
    // A braking pilot will not drive past the pass station. A sequence
    // marker is spatial only, so it must never be treated as a timed knot.
    const q =
      path[i]?.ahead !== undefined
        ? path[i]
        : end && hypot(x - b.x, z - b.z) > stop
          ? end
          : { x, z }
    for (const p of peers) {
      const at = predict(p, t)
      const gap = distance(q, at)
      if (
        gap < 1.04 &&
        gap < distance(b, p) - 0.06 &&
        (distance(b, p) < 1.7 || gap < 0.96) &&
        (q.x - b.x) * (p.x - b.x) + (q.z - b.z) * (p.z - b.z) > 0
      )
        return at
    }
  }
}

// Each pilot gets a private bumper signal and delayed rival observations.
// No opponent identity, pose or intent travels through the contact sensor.
export class Evasion {
  private detour?: { via: XZ; goal: XZ; line: Transit }
  private railExit?: { until: number; line: Transit }
  private retry = 0
  private sight = new Sight()
  private seen: number[] = []
  private motion = [new Motion(), new Motion(), new Motion()]
  private pressure?: XZ & { impulse: number }
  private enabled = false
  private choice?: { point: XZ; until: number; hit: boolean }
  path: Mark[] = []
  action = ''
  observe(time: number, b: Body, rivals: readonly XZ[]) {
    this.sight.record(
      time,
      rivals.map((p) => (this.sight.visible(b, p) ? p : undefined)),
    )
  }
  hit(x: number, z: number, impulse: number) {
    // A glancing corner can be nearly a bumper width from the normal.
    // Remember the dominant force over all solver iterations this tick.
    if (!this.pressure || impulse > this.pressure.impulse) this.pressure = { x, z, impulse }
  }
  // Cancel the inward component of the motor request on the very
  // next physics step, even between two decisions. Keep lateral motion.
  unload(request: { vx: number; vz: number }) {
    const p = this.pressure
    if (!this.enabled || !p) return
    const into = Math.min(0, request.vx * p.x + request.vz * p.z)
    request.vx -= into * p.x
    request.vz -= into * p.z
  }
  // A slow guard can close the entire rail. Treat it as another
  // obstacle and choose the complete side of the Stage in one solve.
  private route(time: number, b: Body, peers: Track[], goal?: XZ) {
    if (!goal || distance(b, goal) < 1.25 || time >= ENDGAME_START - 3) {
      this.detour = undefined
      return
    }
    const last = this.detour
    if (
      last &&
      (distance(goal, last.goal) > 0.55 || !peers.some((p) => distance(p, last.via) < 0.55))
    )
      this.detour = undefined
    if (!this.detour && time >= this.retry && distance(b, goal) > 2.6) {
      const guard = peers.find(
        (p) =>
          p.confirmed &&
          hypot(p.vx, p.vz) < 0.85 &&
          distance(b, p) < 4.35 &&
          distance(p, goal) > 1.35 &&
          segmentDistanceSquared(p.x, p.z, b.x, b.z, goal.x, goal.z) < 1.05 ** 2,
      )
      if (guard) {
        this.detour = { via: predict(guard, 0.28), goal, line: new Transit() }
        this.retry = time + 0.25
      }
    }
    const plan = this.detour
    if (!plan) return
    const leg = plan.line.follow(time, b, [plan.goal], 4.65, 0, plan.via)
    if (leg) {
      const others = peers.filter((p) => distance(p, plan.via) >= 0.55)
      if (!others.length || !conflict(b, leg, others, leg.path)) return leg
    }
    this.detour = undefined
  }
  private tracks(time: number) {
    const frame = this.sight.snapshot(time)
    const peers: Track[] = []
    if (frame && time - frame.time < 0.24)
      frame.centers.forEach((p, i) => {
        const m = this.motion[i]?.sample(p, frame.time)
        if (!m) {
          this.seen[i] = Infinity
          return
        }
        const { vx, vz } = m
        if (this.seen[i] === undefined || this.seen[i] > frame.time) this.seen[i] = frame.time
        peers.push({
          ...predict({ ...m.p, vx, vz }, time - frame.time),
          vx,
          vz,
          confirmed: frame.time > this.seen[i],
        })
      })
    return peers
  }

  private shoulder(
    time: number,
    side: Alliance,
    b: Body,
    peers: Track[],
    { x: ux, z: uz }: XZ,
    { x: ax, z: az }: XZ,
    hit: boolean,
    prior?: XZ,
  ) {
    const enemy = opponent(side)
    // Under sustained pressure it takes longer to shed speed. A
    // clear shoulder can still carry us into the protected Source.
    const coast = hit ? hypot(b.vx, b.vz) / (2 * 3.2) : 0
    // Only the outside shoulder is available beside a protected
    // Stage. The opponent can be on the tape even if we are clear.
    // Budget for braking before protection starts. A late inside dodge
    // can leave the passer and its mark on the tape at the changeover.
    const rail = time >= ENDGAME_START - 1 && b.z > 6.5 && X(side, b.x) > 7.8 && X(side, b.x) < 14.5
    let best = -Infinity,
      point: XZ | undefined
    // On contact separate first. With warning, keep some down-lane
    // velocity while cutting to the less occupied shoulder.
    for (const length of [hit ? 0.75 : 1.16, 0.36]) {
      for (const forward of hit
        ? [0.11, 0.55, 1, ...(length < 0.5 ? [0] : [])]
        : [-0.8, -0.48, 0.05, 0.55, 1]) {
        const lateral = Math.sqrt(1 - forward * forward)
        for (const s of [1, -1]) {
          const x = b.x + length * (ux * forward - uz * lateral * s)
          const z = b.z + length * (uz * forward + ux * lateral * s)
          const p = { x, z, yaw: b.yaw, half: b.half }
          if (
            z < min(0.665, b.z) ||
            z > max(WIDTH - 0.665, b.z) ||
            (rail && z < min(b.z, 7.32)) ||
            pocket(enemy, p) ||
            (time >= ENDGAME_START && overlaps(p, markingsFor[enemy].stage)) ||
            !walls.clearExit(b, x, z, b.half - bumperGive)
          )
            continue
          const sourceRisk =
            coast &&
            z > b.z &&
            pocket(enemy, {
              x: x + b.vx * coast,
              z: z + b.vz * coast,
              yaw: 0,
              half: b.half * Math.SQRT2 + 0.15,
            }) === 'Source'
          // A glancing blow on the way to the Source can carry us
          // behind the Amp scorer. Leave a bumper's turning clearance
          // in front of the sloped kick plate, including stopping travel.
          const ampTrap =
            z < SPEAKERS[enemy].z &&
            X(enemy, x) < X(enemy, b.x) &&
            X(enemy, x + b.vx * coast) < SUBWOOFER.depth + b.half * Math.SQRT2
          let gap = 1.6
          for (const peer of peers) gap = min(gap, distance(p, predict(peer, 0.35)))
          const score =
            ((x - b.x) * ax + (z - b.z) * az) / length +
            (0.13 * ((x - b.x) * b.vx + (z - b.z) * b.vz)) / length +
            2.2 * min(1.24, gap) +
            (this.railExit ? (1.5 * (X(side, x) - X(side, b.x))) / length : 0) -
            (sourceRisk || ampTrap ? 5 : 0) -
            (prior ? 0.5 * distance(prior, p) : 0)
          if (score > best) {
            point = { x, z }
            best = score
          }
        }
      }
      if (point) break
    }
    return point ?? { x: b.x, z: b.z }
  }

  private roundStage(time: number, side: Alliance, b: Body, peers: Track[]) {
    if (!this.railExit) return
    const gates = [
      { x: X(side, 6.86), z: 1.5 },
      { x: X(side, 4.55), z: 1.42 },
    ]
    if (b.z > 5.6 && X(side, b.x) < 6.3) gates.unshift({ x: X(side, 6.6), z: 6.84 })
    const leg = this.railExit.line.follow(time, b, gates, 4.8, 2)
    if (leg && !conflict(b, leg, peers, leg.path)) return leg
  }

  apply(
    time: number,
    side: Alliance,
    b: Body,
    cmd: Command2024,
    path: readonly Mark[],
    enabled: boolean,
    bypass = false,
  ) {
    this.enabled = enabled
    const hit = this.pressure
    this.pressure = undefined
    this.action = ''
    this.path = []
    if (hit || !enabled || bypass || cmd.shoot) this.detour = undefined
    const scoring = cmd.target === 'amp' || cmd.target === 'speaker'
    if (
      !enabled ||
      !scoring ||
      bypass ||
      cmd.shoot ||
      b.z < 2.1 ||
      time >= (this.railExit?.until ?? 0)
    )
      this.railExit = undefined
    if (!enabled || (time <= AUTO_SECONDS && !hit && !this.choice?.hit)) {
      this.choice = undefined
      return cmd
    }
    const peers = this.tracks(time)
    const vx = cmd.vx ?? 0,
      vz = cmd.vz ?? 0
    const speed = hypot(vx, vz)
    if (!hit && (bypass || (cmd.shoot && cmd.aim))) {
      this.choice = undefined
      return cmd
    }
    // With a scorer pressed against our rail the far Stage foot
    // blocks the immediate return. Carry the cut beyond the post
    // before turning back in, unless another robot closes the exit.
    // Keep an exit already moving off the rail.
    if (
      scoring &&
      hit &&
      b.z > 6.25 &&
      b.vz >= 0 &&
      X(side, b.x) < 5.8 &&
      peers.some((p) => p.z < b.z && distance(b, p) < 1.65)
    )
      this.railExit ??= { until: time + 3.8, line: new Transit() }
    if (!hit) {
      // Only the current leg belongs to the driver. Later pickup and
      // release markers in the ribbon are tentative.
      const goal = path.find((p, i) => i > 0 && p.ahead === undefined)
      const leg =
        this.roundStage(time, side, b, peers) ??
        (!this.choice?.hit && this.route(time, b, peers, goal))
      if (leg) {
        this.choice = undefined
        this.action = 'Dodge defender'
        this.path = leg.path
        return { ...cmd, vx: leg.vx, vz: leg.vz }
      }
    }
    const prior = this.choice
    const reuse = prior && time < prior.until && distance(b, prior.point) > 0.21
    if (!reuse) this.choice = undefined
    // Recheck fresh pressure even mid-detour. Never lean back into a
    // bumper just because we have time remaining on the last escape.
    if (hit || !reuse) {
      const threat = hit ? undefined : conflict(b, cmd, peers, path)
      if (!hit && !threat) return cmd
      const away = hit ?? { x: b.x - threat!.x, z: b.z - threat!.z }
      const norm = max(0.001, hypot(away.x, away.z))
      const ux = away.x / norm,
        uz = away.z / norm
      // Reward progress along the intended approach, including a
      // previously selected cut. Do not undo a successful escape.
      const aim = path[1] ?? b
      const ax = speed > 0.6 ? vx / speed : (aim.x - b.x) / max(0.01, distance(b, aim))
      const az = speed > 0.6 ? vz / speed : (aim.z - b.z) / max(0.01, distance(b, aim))
      // A velocity already separating from a glancing blow is a valid exit.
      if (hit && speed > 1 && ax * ux + az * uz > 0.32) {
        this.choice = undefined
        this.action = 'Break contact'
        this.path = [
          { x: b.x, z: b.z },
          { x: b.x + vx * 0.16, z: b.z + vz * 0.16 },
        ]
        return cmd
      }
      this.choice = {
        point: this.shoulder(
          time,
          side,
          b,
          peers,
          { x: ux, z: uz },
          { x: ax, z: az },
          !!hit,
          reuse ? prior.point : undefined,
        ),
        until: time + (hit ? 0.16 : 0.18),
        hit: !!hit,
      }
    }
    const { point, hit: contact } = this.choice!
    const k = min(5, (contact ? 3.85 : min(4.8, max(2.4, speed))) / max(0.01, distance(point, b)))
    this.path = [{ x: b.x, z: b.z }, point]
    this.action = contact ? 'Break contact' : 'Dodge defender'
    return {
      vx: (point.x - b.x) * k,
      vz: (point.z - b.z) * k,
      omega: contact ? 0 : cmd.omega,
      aim: cmd.aim,
      preparePass: cmd.preparePass,
      intake: cmd.intake,
      target: cmd.target,
    }
  }
}
