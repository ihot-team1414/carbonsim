import type { Plan } from '../motion'
import type { Traffic } from '../traffic'

// A replay may be solved to the end. Neither the camera nor the current
// status should react to an impact that has not happened at the cursor.
export function cameraSpeed(
  plan: { sample(t: number): { speed: number } },
  t: number,
  speed: number,
) {
  return (
    0.5 * speed +
    0.3 * plan.sample(Math.max(0, t - 0.14)).speed +
    0.2 * plan.sample(Math.max(0, t - 0.28)).speed
  )
}

type Offset = { x: number; y: number; z: number }
type Shot = Pick<Plan, 'feedStart' | 'grab' | 'incoming' | 'observedAt' | 'sample'>
const centered: Offset = { x: 0, y: 0, z: 0 }
const hz = 30

// The player can release a pass across the field on the very first tick
// of a new command. Move the camera's focus relative to the chassis so
// the robot can still be followed immediately as it starts to drive.
function throwOffset(plan: Shot, t: number) {
  if (t < plan.feedStart || t >= plan.grab) return centered
  const pass = (plan.observedAt?.(t)?.plan ?? plan).incoming
  if (!pass || t - plan.feedStart >= pass.duration) return centered
  const { q, cargo } = plan.sample(t)
  return { x: (cargo[0] - q[3]) / 2, y: (cargo[1] + 0.121 - 0.74) / 2, z: (cargo[2] - q[4]) / 2 }
}

function followThrow(a: Offset, b: Offset, dt: number) {
  if (a === b || !dt) return a
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z
  const distance = Math.hypot(dx, dy, dz)
  if (!distance) return a
  // Bound travel to 8 m/s, then ease into the shot or back to the robot.
  const u = Math.min((8 * dt) / distance, 1 - Math.exp(-5 * dt))
  return { x: a.x + u * dx, y: a.y + u * dy, z: a.z + u * dz }
}

// Integrate fixed simulation ticks, including the fractional tick under
// the cursor. Only read the start of each interval. Playback rate, skipped
// renders, a future deflection and the direction of a seek cannot move it.
export class ThrowCamera {
  private shots = new WeakMap<Shot, Offset[]>()

  at(plan: Shot, t: number, key = plan): Offset {
    let frames = this.shots.get(key)
    if (!frames) this.shots.set(key, (frames = [centered]))
    const tick = Math.floor(t * hz)
    while (frames.length <= tick) {
      const i = frames.length - 1
      frames.push(followThrow(frames[i], throwOffset(plan, i / hz), 1 / hz))
    }
    const dt = t - tick / hz
    return dt > 0 ? followThrow(frames[tick], throwOffset(plan, tick / hz), dt) : frames[tick]
  }

  handoff(previous: Shot, t: number, next: Shot, key = previous) {
    this.shots.set(next, [this.at(previous, t, key)])
  }
}

/** When a run's piece got away, first touched something low and lay still. It says
 *  nothing before the piece is plainly past the hand. */
export type MissedFeed = { drop: number; impact: number; settled: number }
const misses = new WeakMap<Plan, MissedFeed | undefined>()
function missOf(p: Plan): MissedFeed | undefined {
  const { tape, piece } = p.pieces ?? {}
  if (!p.missed || !tape || piece?.id === undefined) return
  const { id, origin } = piece
  const slips = tape.events.filter((e) => e.piece === id && e.type === 'dropped')
  const at = (t: number) => tape.track.piece(id, origin + t)?.position
  const drop = slips.length ? slips.at(-1)!.time - origin : Math.max(0, p.feedStart)
  const end = at(p.total)
  let impact = drop,
    settled = drop
  while (impact < p.total && (at(impact)?.[1] ?? 0) > 0.2) impact += 1 / 60
  for (let t = p.total; end && t > impact; t -= 1 / 60) {
    const here = at(t)
    if (here && Math.hypot(...here.map((v, i) => v - end[i])) > 0.004) {
      settled = t
      break
    }
  }
  return { drop, impact, settled: Math.max(settled, impact) }
}
export function missedFeed(p: Plan, t: number) {
  if (!p.missed) return
  if (!misses.has(p)) misses.set(p, missOf(p))
  const miss = misses.get(p)
  return miss && t >= miss.impact ? miss : undefined
}

// Label adjacent columns from the actual agreement, in physical order.
export function columnGroups(owners: readonly number[]) {
  const groups: { team: number; start: number; span: number }[] = []
  owners.forEach((team, start) => {
    const last = groups.at(-1)
    if (last?.team === team) last.span++
    else groups.push({ team, start, span: 1 })
  })
  return groups
}

// Field switches keep the executed part of a command. Its contact samples
// belong to the old robots, including when a driver rewinds and edits again.
// Keep this display metadata out of the camera, planner and worker.
type FieldSpan = { field: Traffic; epoch: number; until: number }
export class ReplayFields {
  private history = new WeakMap<Plan, FieldSpan[]>()

  preserve(previous: Plan, next: Plan, field: Traffic, until: number) {
    const spans: FieldSpan[] = []
    for (const span of this.history.get(previous) ?? []) {
      spans.push({ ...span, until: Math.min(span.until, until) })
      if (span.until >= until) break
    }
    if ((spans.at(-1)?.until ?? 0) < until) spans.push({ field, epoch: field.timeAt(0), until })
    this.history.set(next, spans)
  }

  at(plan: Plan, t: number) {
    return this.history.get(plan)?.find((span) => t < span.until)
  }
}
