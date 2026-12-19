import { courseAt } from '../course'
import { constrainField } from '../fieldContact'
import { clearSegment, fieldClear } from '../navigation'
import { interval } from '../passing'
import { decisionPeriod } from '../perception'
import { stations, terrainHeight, terrainPose } from '../terrain'
import * as T from 'three'
import {
  type Piece,
  type Plan,
  type Pose,
  BUMPER,
  CONE_HEIGHT,
  DRIVE_SPEED,
  PATH_ACCEL,
  extent,
  fk,
  inside,
} from '../motion'
type Frame = {
  q: Pose
  cargo: number[]
  roll: number
  yaw: number
  held: boolean
  cargoYaw: number
}
const V = T.Vector3

import {DriveRibbon as Ribbon, Trail as Tube, speedColor as colorFor, spacing,samePoint,maxRings,lifetime,type DrivePoint,type Bookmark,type Projection,type Knot} from '../../../shared/view/trails'
export const speedColor=(speed:number,result?:T.Color)=>colorFor(speed,result,DRIVE_SPEED)
export class DriveRibbon extends Ribbon{
  constructor(parent:T.Scene){super(parent,DRIVE_SPEED,terrainHeight,stations)}
}
class Trail extends Tube{
  constructor(parent:T.Scene){super(parent,DRIVE_SPEED)}
}
const samplePeriod = 0.012
// Four steering decisions ahead, a single change in acceleration can
// already put the chassis a bumper radius off the predicted line.
const previewTime = 4 * decisionPeriod
const dissolve = 0.28
const correctionTime = 0.32
export function objectCenter(f: Frame, p: Piece) {
  const [x, y, z] = f.cargo
  if (f.held) {
    const g = terrainPose(f.q[3], f.q[4], f.yaw)
    if (g.height > 0) {
      const along = (x - f.q[3]) * Math.cos(f.yaw) + (z - f.q[4]) * Math.sin(f.yaw)
      const offset = p === 'cone' ? CONE_HEIGHT * 0.5 : 0
      const v = new V(
        along - offset * Math.sin(f.roll),
        y + (p === 'cube' ? 0.121 : offset * Math.cos(f.roll)),
        0,
      )
      return v
        .applyEuler(new T.Euler(g.roll, -f.yaw, g.pitch, 'YZX'))
        .add(new V(f.q[3], g.height, f.q[4]))
    }
  }
  if (p === 'cube') return new V(x, y + 0.121, z)
  const d = CONE_HEIGHT * 0.5
  const a = f.cargoYaw
  return new V(
    x - d * Math.sin(f.roll) * Math.cos(a),
    y + d * Math.cos(f.roll),
    z - d * Math.sin(f.roll) * Math.sin(a),
  )
}

function handCenter(f: Frame, p: Piece) {
  const { mx, my } = fk(f.q, p)
  const g = terrainPose(f.q[3], f.q[4], f.yaw)
  return new V(mx - f.q[3], my, 0)
    .applyEuler(new T.Euler(g.roll, -f.yaw, g.pitch, 'YZX'))
    .add(new V(f.q[3], g.height, f.q[4]))
}

type Waypoint = DrivePoint & {
  track: DriveRibbon
  mark: Bookmark
  knot: Knot
  change?: { from: number; before: DrivePoint; after: DrivePoint }
}

type View = ReturnType<NonNullable<Plan['observedAt']>>

// While a local controller is driving, the old trial no longer describes
// the wheel request. Predict holding only this tick's command, allowing
// for the time the chassis needs to reach the requested velocity.
function localPreview(
  track: DriveRibbon,
  s: ReturnType<Plan['sample']>,
  twist: NonNullable<View['twist']>,
  target: NonNullable<View['wheelRequest']>,
  trust = 0,
  issued?: (dt: number) => { x: number; z: number; r: number; speed: number },
) {
  const n = Math.ceil(previewTime / samplePeriod)
  const dt = previewTime / n
  let p = { ...twist, x: s.q[3], z: s.q[4], yaw: s.yaw, half: BUMPER }
  let x = p.x, z = p.z, r = extent(s.yaw)
  for (let i = 0; i < n; i++) {
    const dx = target.vx - p.vx,
      dz = target.vz - p.vz
    const u = Math.min(1, PATH_ACCEL * dt / Math.max(1e-8, Math.hypot(dx, dz)))
    const vx = p.vx + u * dx,
      vz = p.vz + u * dz
    const next = {
      ...p,
      vx,
      vz,
      x: p.x + 0.5 * (p.vx + vx) * dt,
      z: p.z + 0.5 * (p.vz + vz) * dt,
      yaw: p.yaw + p.omega * dt,
    }
    constrainField(next, p, true)
    const q = issued?.((i + 1) * dt)
    const px = q ? T.MathUtils.lerp(next.x, q.x, trust) : next.x
    const pz = q ? T.MathUtils.lerp(next.z, q.z, trust) : next.z
    const radius = q ? T.MathUtils.lerp(extent(next.yaw), q.r, trust) : extent(next.yaw)
    if (!fieldClear(px, pz, radius) || !clearSegment(x, z, r - 1e-6, px, pz, radius - 1e-6)) break
    const speed = Math.hypot(next.vx, next.vz)
    track.point(px, pz, q ? T.MathUtils.lerp(speed, q.speed, trust) : speed, false)
    // Retain contact corners. Resampling a turn across the tip of a
    // guard could cut straight through it, even when both chords clear.
    if (!clearSegment(x, z, r + spacing, px, pz, radius + spacing)) track.anchor()
    x = px
    z = pz
    r = radius
    p = next
  }
}

function steeringPreview(
  track: DriveRibbon,
  view: View,
  s: ReturnType<Plan['sample']>,
) {
  const { plan, intent, since = 0, drive = view.elapsed } = view
  const knots = intent?.knots
  const stop =
    plan.req.mode === 'cycle' && plan.req.x !== undefined && drive < plan.grab
      ? Math.min(plan.grab, plan.total)
      : plan.req.roundTrip && drive < plan.stowed
        ? plan.stowed
        : plan.total
  // A scoring redirect or a selected station passage replaces the route.
  // Local steering trials can change sides again on the very next tick.
  const redirect =
    plan.req.mode === 'score' &&
    (plan.req.lanes?.Drive !== undefined || plan.req.brake?.phase.name === 'Redirect')
  const short = intent?.passage === undefined && !redirect
  const step = knots ? interval : samplePeriod
  const offset = knots ? since / step : 0
  let end = short ? offset + previewTime / step : Infinity
  const last = knots ? knots.length - 1 : 0
  const tail = knots?.[last]
  // A knot is fixed in the issuing decision's clock. Sliding the whole
  // sequence by a fractional tick makes it snap back every 50 ms.
  function at(i: number) {
    const k = knots?.[i]
    const t = Math.min(stop, k?.t ?? (tail?.t ?? drive) + (i - last) * samplePeriod)
    const phase = plan.phases.find((p) => p.end > t) ?? plan.phases.at(-1)!
    const q = phase.at(t)
    const yaw = phase.yaw(t)
    return { x: q[3] + (k?.x ?? 0), z: q[4] + (k?.z ?? 0), r: extent(yaw), t, yaw, phase, q }
  }
  const first = Math.floor(offset)
  const { wheelRequest: request, twist } = view
  if (short && request && twist) {
    // A brief encoder correction can track an already issued curve.
    // Check both velocities against that trial, not just one another.
    // Between ticks, half the separation of the two velocities
    // is a lower bound on their maximum error against any trial.
    const error = Math.max(
      view.trackingError ?? Infinity,
      Math.hypot(request.vx - twist.vx, request.vz - twist.vz) / 2,
    )
    if (error * decisionPeriod >= spacing) {
      localPreview(track, s, twist, request)
      return true
    }
    const a = at(first), b = at(first + 1)
    const gap = Math.hypot(
      T.MathUtils.lerp(a.x, b.x, offset - first) - s.q[3],
      T.MathUtils.lerp(a.z, b.z, offset - first) - s.q[4],
    )
    // One steering decision can correct this error. Projecting it
    // over the entire forecast makes a short tracking correction flash.
    const drift = Math.max(gap, error * decisionPeriod)
    const trust = 1 - T.MathUtils.smoothstep(drift, spacing / 2, spacing)
    if (trust < 1) {
      // Correct only at equal times within this same issued packet.
      // No interpolation across a change of controller or decision.
      const issued = (dt: number) => {
        const t = offset + dt / step
        const i = Math.floor(t)
        const a = at(knots ? Math.min(i, last) : i)
        const b = at(knots ? Math.min(i + 1, last) : i + 1)
        return {
          x: T.MathUtils.lerp(a.x, b.x, t - i),
          z: T.MathUtils.lerp(a.z, b.z, t - i),
          r: T.MathUtils.lerp(a.r, b.r, t - i),
          speed: Math.hypot(b.x - a.x, b.z - a.z) / step,
        }
      }
      localPreview(track, s, twist, request, trust, trust ? issued : undefined)
      return true
    }
  }
  let prev = at(first)
  let x = s.q[3],
    z = s.q[4],
    r = extent(s.yaw)
  for (let i = first + 1; i - 1 < end && prev.t < stop; i++) {
    // A clear-lane packet can end before the assigned crossing. Continue
    // on the same issued spline only if the offset actually rejoined it.
    if (tail && i > last && (short || Math.hypot(tail.x, tail.z) > 1e-7)) return true
    const next = at(i)
    if (i === first + 1) {
      const u = offset - first
      const dx = T.MathUtils.lerp(prev.x, next.x, u) - x
      const dz = T.MathUtils.lerp(prev.z, next.z, u) - z
      // Older recordings have no local request. Taper a trial as it
      // loses the wheels, instead of blinking by a full preview at one row.
      const gap = Math.hypot(dx, dz)
      if (gap >= spacing) return false
      if (short) end -= (previewTime / step) * T.MathUtils.smoothstep(gap, spacing / 2, spacing)
    }
    // A shortened preview can end inside the first partial interval.
    const start = Math.max(offset, i - 1)
    const u = Math.min(1, (end - start) / (i - start))
    const px = T.MathUtils.lerp(x, next.x, u)
    const pz = T.MathUtils.lerp(z, next.z, u)
    const radius = T.MathUtils.lerp(r, next.r, u)
    if (!fieldClear(px, pz, radius) || !clearSegment(x, z, r, px, pz, radius)) {
      // A throw correction can move the square turning envelope over a
      // guard tip while the rotated bumper still clears it. Only retry
      // issued, folded pickup chords, never a reach or a wheel correction.
      if (
        intent?.passage === undefined || request || i > last || s.held ||
        next.phase !== prev.phase || next.phase.name !== 'To pickup' || next.phase.loaded ||
        !inside(s.q, plan.c.piece, false) ||
        s.q.slice(0, 3).some((joint, j) => joint !== prev.q[j] || joint !== next.q[j])
      ) return true
      const yaw = i === first + 1 ? s.yaw : prev.yaw
      // Keep the minimum chassis width plus one row for resampling.
      const half = BUMPER + spacing
      if (!clearSegment(x, z, half, px, pz, half)) return true
      // Test a copy. Any wall response invalidates the issued chord.
      const probe = { x: px, z: pz, yaw: next.yaw, half, vx: 0, vz: 0, omega: 0 }
      constrainField(probe, { x, z, yaw })
      if (probe.x !== px || probe.z !== pz || probe.yaw !== next.yaw) return true
    }
    const dt = i <= last ? step : next.t - prev.t
    track.point(px, pz, Math.hypot(next.x - prev.x, next.z - prev.z) / dt, false)
    prev = next
    x = px
    z = pz
    r = radius
  }
  return short
}

function pieceKnot(plan: Plan, t: number, s: Frame): Knot {
  // Never bridge the gap from the empty rollers to a waiting piece,
  // or from the settled piece back to the retracting arm.
  const cargo = s.held || (t >= plan.feedStart && t <= plan.settled)
  const point = cargo ? objectCenter(s, plan.c.piece) : handCenter(s, plan.c.piece)
  return { t, point, cargo }
}

export class Trails {
  private returning: DriveRibbon
  private ground: DriveRibbon
  private previous: DriveRibbon
  private active?: DriveRibbon
  private activeTime = 0
  private previousTime = 0
  private handoff = Infinity
  private piece: Trail
  private driven: DriveRibbon
  private planned: Knot[] = []
  private path: Waypoint[] = []
  private revision?: { at: number; until: number; first: number; last: number }
  private live: Knot[] = []
  private current?: Plan
  private comparison = false
  private planTime = 0
  private projected?: Projection
  private liveTime = 0
  private liveTilts = [0, 0]
  private liveVisible = false
  private finished = false
  constructor(parent: T.Scene) {
    this.returning = new DriveRibbon(parent)
    this.ground = new DriveRibbon(parent)
    this.piece = new Trail(parent)
    this.driven = new DriveRibbon(parent)
    this.previous = new DriveRibbon(parent)
  }
  reset() {
    this.driven.reset()
    this.resetPiece()
  }
  resetPiece() {
    this.live = []
    this.finished = false
    this.liveVisible = false
    this.piece.mesh.geometry.setDrawRange(0, 0)
  }
  record(f: Frame & { speed: number }, p: Piece, now: number) {
    this.driven.point(f.q[3], f.q[4], f.speed)
    this.liveTilts = terrainPose(f.q[3], f.q[4], f.yaw).tilts
    if (this.finished) {
      for (const knot of this.live) knot.t += now - this.liveTime
      this.finished = false
    }
    this.liveTime = now
    if (this.live.length && now - this.live.at(-1)!.t > lifetime) this.live = []
    while (this.live.length > 1 && this.live[1].t < now - lifetime) this.live.shift()
    const point = f.held ? objectCenter(f, p) : handCenter(f, p)
    const last = this.live.at(-1)
    if (
      last &&
      last.cargo === f.held &&
      last.point.equals(point) &&
      this.live.at(-2)?.point.equals(point)
    )
      last.t = now
    else this.live.push({ point, t: now, cargo: f.held })
    if (this.live.length > maxRings) this.live.shift()
  }
  finish(plan: Plan) {
    if (this.current !== plan || this.comparison) this.plan(plan, false)
    this.restoreMeasured()
    this.ease(Infinity)
    this.driven.continueFrom(this.ground)
    this.live = this.planned.filter((k) => k.t >= plan.total - lifetime).map((k) => ({ ...k }))
    this.liveTime = plan.total
    this.finished = true
  }
  plan(plan: Plan, comparison: boolean) {
    const split = plan.req.x !== undefined && plan.req.mode === 'cycle'
    this.handoff = split ? plan.grab : plan.req.roundTrip ? plan.stowed : Infinity
    // Reuse the outgoing buffers and freeze a redirect at its last visible
    // distance. Seeking within the new plan can replay the dissolve.
    if (this.active) {
      if (this.projected) this.active.rewind(this.projected.progress)
      if (this.active === this.ground) this.ground = this.previous
      else this.returning = this.previous
      this.previous = this.active
      this.previousTime = this.activeTime
      this.active = undefined
    } else this.previous.reset()
    this.ground.reset()
    this.returning.reset()
    const start = plan.sample(0)
    if (plan.req.x !== undefined)
      (split ? this.returning : this.ground).continueFrom(this.driven, start.q)
    const redirect = plan.req.brake?.phase.name === 'Redirect'
    const previous = redirect ? this.planned : this.live
    const cutoff = redirect ? this.planTime : this.liveTime
    this.current = plan
    this.planTime = 0
    this.projected = undefined
    this.comparison = comparison
    this.planned = []
    this.path = []
    this.revision = undefined
    const stop = plan.phases.find((p) => p.name === 'Place')?.start ?? plan.total
    const feed = plan.feedStart
    // A later stop or redirect must never move an earlier sample. Sample
    // from time zero and append the exact endpoint, including short legs.
    const times = [plan.total]
    for (let i = 0; i * samplePeriod < plan.total; i++) times.push(i * samplePeriod)
    // Include phase boundaries so neither the chute nor the final fall
    // loses its last few millimetres to a sample straddling a handoff.
    for (const t of [feed, plan.grab, plan.deploy, stop, plan.drop, plan.settled, plan.stowed])
      if (t > 0 && t < plan.total) times.push(t)
    for (const t of new Set(times.sort((a, b) => a - b))) {
      const s = plan.sample(t)
      const track =
        (plan.req.roundTrip && t >= plan.stowed) || (split && t < plan.grab)
          ? this.returning
          : this.ground
      if (comparison) {
        if (t >= plan.deploy && t <= stop)
          this.planned.push({ t, point: new V(s.f.mx, s.f.my + 0.067, s.f.z), cargo: false })
      } else {
        const knot = pieceKnot(plan, t, s)
        this.planned.push(knot)
        this.path.push({
          track,
          mark: track.bookmark(),
          knot,
          x: s.q[3],
          z: s.q[4],
          speed: s.speed,
        })
      }
      track.point(s.q[3], s.q[4], s.speed, false)
    }
    if (comparison) this.piece.show(this.planned, 0, true)
    else if (plan.req.x !== undefined && previous.length) {
      // Rebase only the visible past. A redirected plan must never show the
      // cancelled future or draw a connector from an unrelated live pose.
      const prefix = previous
        .filter((k) => k.t >= cutoff - lifetime && k.t <= cutoff)
        .map((k) => ({ ...k, t: k.t - cutoff }))
      const last = prefix.at(-1)
      if (last && last.point.distanceTo(this.planned[0].point) < 0.1)
        this.planned = prefix.concat(this.planned)
    }
  }
  revise(plan: Plan, from: number) {
    if (this.current === plan) return
    if (!this.current || this.comparison) return this.plan(plan, this.comparison)
    // Another correction can arrive mid-blend. Start it at the curve on
    // screen at this instant, even if a frame was skipped.
    this.ease(from)
    this.current = plan
    this.planTime = from
    this.revision = undefined
    // A correction need not land on a cached knot. Anchor the moving end
    // here so the first corrected segment never cuts through the old tail.
    const seam = this.planned.findIndex((k) => k.t >= from)
    if (seam >= 0 && this.planned[seam].t > from)
      this.planned.splice(seam, 0, pieceKnot(plan, from, plan.sample(from)))
    for (let i = 0; i < this.path.length; i++) {
      const p = this.path[i]
      const t = p.knot.t
      if (t < from) continue
      const s = plan.sample(t)
      // The tail follows the real pose immediately on the same time grid.
      Object.assign(p.knot, pieceKnot(plan, t, s))
      const x = s.q[3],
        z = s.q[4],
        speed = s.speed
      if (samePoint(p, x, z, speed)) {
        p.change = undefined
        continue
      }
      // A replan can leave part of a previous correction unchanged. Let
      // those points finish on their original clock.
      if (!p.change || !samePoint(p.change.after, x, z, speed))
        p.change = { from, before: { x: p.x, z: p.z, speed: p.speed }, after: { x, z, speed } }
      this.revision ??= { at: from, until: from, first: i, last: i }
      this.revision.until = Math.max(this.revision.until, p.change.from + correctionTime)
      this.revision.last = i
    }
  }
  // The measured knots and their bookmarks never contain a forecast. Restore
  // only the newly driven interval, or the rest of a leg before it fades.
  private restoreMeasured(end = this.path.length) {
    if (!this.projected) return
    const { index } = this.projected
    this.projected = undefined
    const { track, mark } = this.path[index]
    if (this.path[end]?.track !== track) end = this.path.length
    if (end <= index) return
    track.rewind(mark)
    for (let i = index; i < end && this.path[i].track === track; i++) {
      const p = this.path[i]
      track.point(p.x, p.z, p.speed, false)
    }
  }
  private project(t: number, s: ReturnType<Plan['sample']>) {
    if (this.projected?.t === t) return
    const index = Math.max(
      0,
      this.path.findLastIndex((p) => p.knot.t <= t),
    )
    this.restoreMeasured(index)
    const p = this.path[index]
    const track = p.track
    track.rewind(p.mark)
    track.point(p.x, p.z, p.speed, false)
    track.point(s.q[3], s.q[4], s.speed, false)
    this.projected = { t, index, progress: track.anchor(), short: false }
    // Use the current command's own clock. Blending across commands draws
    // lanes the driver abandoned and makes a seek depend on frame cadence.
    const plan = this.current!
    if (t >= plan.total) return
    const view = plan.observedAt!(t, true)
    if (view.intent || view.drive !== undefined) {
      this.projected.short = steeringPreview(track, view, s)
      return
    }
    const course = courseAt(plan, t)
    if (!course) return
    const n = Math.ceil(course.duration / samplePeriod)
    for (let i = 1; i <= n; i++) {
      const { x, z, speed } = course.at(course.duration * (i / n))
      track.point(x, z, speed, false)
    }
  }
  private ease(time: number) {
    const r = this.revision
    if (!r) return
    const at = Math.min(time, r.until)
    if (r.at === at) return
    r.at = at
    // Interpolate at equal simulation times, then space the strip by distance.
    // A changed length or landing point needs neither a second mesh nor a fade.
    let track: DriveRibbon | undefined
    for (let i = r.first; i < this.path.length; i++) {
      const p = this.path[i]
      if (track !== p.track) {
        if (i > r.last) break
        track = p.track
        track.rewind(p.mark)
      }
      track.bookmark(p.mark)
      if (p.change) {
        const { from, before, after } = p.change
        // Finish each correction by the time the wheels reach it.
        const u = T.MathUtils.smoothstep(at, from, Math.min(from + correctionTime, p.knot.t))
        p.x = T.MathUtils.lerp(before.x, after.x, u)
        p.z = T.MathUtils.lerp(before.z, after.z, u)
        p.speed = T.MathUtils.lerp(before.speed, after.speed, u)
      }
      track.point(p.x, p.z, p.speed, false)
    }
  }
  show(
    ground: boolean,
    piece: boolean,
    planned: boolean,
    history: boolean,
    returning: boolean,
    t: number,
    animate = false,
  ) {
    if (planned) this.planTime = t
    const s = planned && (ground || piece) && this.current?.sample(t)
    if (ground && s && !this.comparison && this.current?.observedAt) this.project(t, s)
    else if (ground && planned) this.ease(animate ? t : Infinity)
    const tilts = s ? terrainPose(s.q[3], s.q[4], s.yaw).tilts : this.liveTilts
    const route = returning ? this.returning : this.ground
    const other = returning ? this.ground : this.returning
    const second = t >= this.handoff
    const elapsed = second ? t - this.handoff : t
    const drawing = ground && planned && animate && !this.comparison
    this.active = drawing ? route : undefined
    this.activeTime = drawing ? elapsed : Infinity
    route.show(ground && planned, tilts, this.activeTime, 1, this.projected)
    const fading = drawing && elapsed < dissolve
    const fade = 1 - T.MathUtils.smoothstep(elapsed, 0, dissolve)
    other.show(fading && second && other.hasPath, tilts, this.handoff, fade)
    this.previous.show(fading && !second && this.previous.hasPath, tilts, this.previousTime, fade)
    // After a redirect or pickup the live path may be disconnected from
    // the new start. Keep it separately, without bridging the gap.
    const detached = drawing && !route.includesHistory && this.driven.hasPath
    const outgoing = second ? other : this.previous
    this.driven.show(
      ground && history && (!planned || detached),
      tilts,
      Infinity,
      fading && outgoing.includesHistory ? 1 - fade : 1,
    )
    this.liveVisible = piece && history && !planned
    this.piece.mesh.visible = piece && (planned || history)
    if (this.liveVisible) this.piece.show(this.live, this.liveTime, false)
    else if (piece && s && !this.comparison)
      this.piece.show(this.planned, t, false, pieceKnot(this.current!, t, s))
  }
  tickLive(now: number) {
    if (
      !this.liveVisible ||
      !this.piece.mesh.geometry.drawRange.count ||
      now - this.liveTime < 0.004
    )
      return false
    this.piece.show(this.live, now, false)
    this.liveTime = now
    return true
  }
}
