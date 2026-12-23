// Turns contact data into a sentence. Every number here is measured from the
// run, and the wording only says what those numbers show.
import {
  dents,
  gravity,
  type BentPose,
  type Dent,
  type Party,
  type PieceSpec,
  type Pose,
  type Vec3,
} from '../../shared/physics/rigid'
import { add, conjugate, dot, length, rotate } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import type { Gap } from './nearest'
import { topHeight } from './rest'
import { rate, type Event, type Reading } from './sim'

export type WheelLoad = { id: string; index: number; force: number; depth: number }
export type Touch = { name: string; force: number; own: boolean }
export type Past = {
  /** The closest a wheel came without touching. */
  closest?: Gap
  /** A wheel was on it just before. */
  touched: boolean
}
export type Tone = 'good' | 'bad' | 'plain'
export type Facts = {
  weight: number
  wheels: WheelLoad[]
  /** Wheel dents in the piece's frame, for drawing. */
  dents: Dent[]
  touches: Touch[]
  /** Pull the grip can stand, N, once friction has set. */
  hold?: number
  /** What it would hold if the wheels stopped, while they still turn. */
  could?: number
  /** 1 when everything pushes one way, 0 when the squeeze is balanced. */
  lopsided: number
  stalled: boolean
  nearest?: Gap
  /** Lying under the chassis, with the room above it, m. */
  under?: number
}
export type Verdict = {
  title: string
  reason: string
  tone: Tone
  /** Something worth trying next. */
  hint?: string
}

const least = 0.0005 // m, a dent worth mentioning
const newtons = (n: number) => (n < 9.95 ? n.toFixed(1) : Math.round(n).toString()) + ' N'
const millimetres = (m: number) => Math.max(1, Math.round(m * 1000)) + ' mm'
const list = (names: readonly string[]) =>
  names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names.at(-1)
const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

export function partyName(party: Party, robot: RobotSpec, pieceName: (id: number) => string) {
  if (party.type === 'piece') return pieceName(party.id)
  if (party.type === 'fixture') return party.id
  return party.link === 'base' ? 'chassis' : party.link
}

// Lowest part of the chassis over a piece that has gone under it.
function underneath(spec: PieceSpec, at: BentPose, robot: RobotSpec, base: Pose) {
  const [x, y, z] = rotate(conjugate(base.rotation), add(at.position, base.position, -1))
  if (Math.abs(x) > robot.half || Math.abs(z) > robot.half || y > 0.25) return
  const top = y + topHeight(spec, at)
  let floor = 0.0635 // the bumper of a robot without colliders
  const parts = robot.colliders.filter((c) => c.link === 'base')
  if (parts.length)
    floor = Math.min(...parts.map((c) => c.at[1] - (c.shape.type === 'box' ? c.shape.half[1] : 0)))
  const room = floor - top
  return room > -0.03 ? room : undefined
}

export function measure(
  spec: PieceSpec,
  at: BentPose,
  robot: RobotSpec,
  links: Readonly<Record<string, Pose>>,
  reading: Reading,
  pieceName: (id: number) => string,
): Facts {
  const found = dents(spec, at, robot, links).filter((d) => d.depth > least)
  const byRoller = new Map<number, WheelLoad>()
  let sum: Vec3 = [0, 0, 0],
    total = 0
  for (const { roller, force = 0, depth, normal } of found) {
    if (roller === undefined) continue
    const load = byRoller.get(roller) ?? {
      id: robot.rollers[roller].id,
      index: roller,
      force: 0,
      depth: 0,
    }
    load.force += force
    load.depth = Math.max(load.depth, depth)
    byRoller.set(roller, load)
    sum = add(sum, normal, force)
    total += force
  }
  // Surfaces, added up by what they belong to.
  const touches = new Map<string, Touch>()
  const name = (party: Party) => partyName(party, robot, pieceName)
  for (const { other, force, normal } of reading.contacts) {
    const own = other.type === 'robot'
    const id = name(other)
    const touch = touches.get(id) ?? { name: id, force: 0, own }
    touch.force += force
    touches.set(id, touch)
    if (!own) continue
    sum = add(sum, rotate(conjugate(at.rotation), normal), force)
    total += force
  }
  const wheels = [...byRoller.values()].sort((a, b) => b.force - a.force)
  return {
    weight: spec.mass * gravity,
    wheels,
    dents: found,
    touches: [...touches.values()].sort((a, b) => b.force - a.force),
    hold: reading.grip?.limit,
    could: reading.could,
    lopsided: total > 0 ? length(...sum) / total : 0,
    stalled: wheels.some(({ index }) => Math.abs(reading.asked[index]) < 0.3),
    nearest: wheels.length ? undefined : reading.near,
    under: underneath(spec, at, robot, links.base),
  }
}

/** What just happened to a piece, if it still matters. */
function recent(events: readonly Event[], time: number, piece: number) {
  const event = events.findLast((e) => e.piece === piece && e.step <= time * rate + 0.5)
  if (!event) return
  return { event, ago: time - event.step / rate }
}

/** A sentence about the piece, and a suggestion if the wheels are the trouble. */
export function explain(
  facts: Facts,
  reading: Reading,
  names: { piece: string; kind: string; robot: RobotSpec },
  time: number,
  events: readonly Event[],
  past?: Past,
): Verdict {
  const verdict = judge(facts, reading, names, time, events, past)
  const { rollers } = names.robot
  const known = [...new Set(rollers.flatMap((r) => Object.keys(r.strokes ?? {})))]
  const lost = verdict.tone !== 'good' && (facts.wheels.length > 0 || past?.touched)
  // Without a program of its own, a piece gets every shaft pulling inward.
  if (!lost || reading.wheels !== 'in' || reading.program || known.includes(names.kind))
    return verdict
  const others = known.filter((p) => names.robot.handles[p])
  if (others.length < 2) return verdict
  return {
    ...verdict,
    hint: `This robot turns its wheels differently for a ${others.join(' and a ')}. Try one of those programs under Joints.`,
  }
}

function judge(
  facts: Facts,
  reading: Reading,
  names: { piece: string; robot: RobotSpec },
  time: number,
  events: readonly Event[],
  /** The last few seconds of it. */
  { closest, touched }: Past = { touched: false },
): Verdict {
  const { piece: it, robot } = names
  const { weight, wheels, touches, hold, could, nearest, lopsided, stalled } = facts
  const last = reading.piece === undefined ? undefined : recent(events, time, reading.piece)
  const pressing = list(wheels.slice(0, 2).map((w) => w.id))
  const squeeze = wheels.reduce((n, w) => n + w.force, 0)

  if (last?.event.type === 'scored' && hold === undefined)
    return { title: 'Scored', reason: `It came to rest in ${last.event.region}.`, tone: 'good' }
  if (hold !== undefined) {
    const ratio = hold / weight
    const margin =
      ratio < 2
        ? 'A bump or a hard stop will shake it loose.'
        : ratio < 5
          ? 'Enough to carry it gently.'
          : `That is ${Math.round(ratio)} times its weight.`
    return {
      title: 'Held',
      reason: `The grip can stand ${newtons(hold)} and the ${it} weighs ${newtons(weight)}. ${margin}`,
      tone: ratio < 2 ? 'bad' : 'good',
    }
  }
  if (last && last.ago < 2.5) {
    const { event } = last
    if (event.type === 'struck')
      return {
        title: 'Knocked loose',
        reason: `The ${event.by.type === 'fixture' ? event.by.id : 'other piece'} hit it with ${newtons(event.force)}. The grip could stand ${newtons(event.limit)}.`,
        tone: 'bad',
      }
    if (event.type === 'slipped')
      return {
        title: 'Slipped out',
        reason: `The robot moved it harder than friction could follow${squeeze ? `. The wheels now press with ${newtons(squeeze)}` : ''}.`,
        tone: 'bad',
      }
  }
  // Until something else gets hold of it.
  if (last?.event.type === 'released' && !wheels.length && !touches.some((t) => t.own)) {
    const { speed } = last.event
    return speed > 1.5
      ? { title: 'Thrown', reason: `It left at ${speed.toFixed(1)} m/s.`, tone: 'plain' }
      : {
          title: 'Let go',
          reason: `The wheels pushed it out at ${speed.toFixed(1)} m/s.`,
          tone: 'plain',
        }
  }
  if (wheels.length) {
    const most = Math.max(...wheels.map((w) => w.depth))
    if (reading.wheels === 'out')
      return {
        title: 'Pushing out',
        reason: `${capital(pressing)} ${wheels.length > 1 ? 'press' : 'presses'} with ${newtons(squeeze)}.`,
        tone: 'plain',
      }
    if (could !== undefined && could > weight)
      return {
        title: 'Taking hold',
        reason: `If the wheels stopped now they would hold ${newtons(could)} against a weight of ${newtons(weight)}.`,
        tone: 'good',
      }
    const stop = touches.find((t) => !t.own)
    if (lopsided > 0.8 && stop && stop.force > 0.5 * squeeze)
      return {
        title: 'Pinned, not gripped',
        reason: `${capital(pressing)} ${wheels.length > 1 ? 'press' : 'presses'} it against the ${stop.name} with ${newtons(squeeze)}. No wheel is on the far side of it yet.`,
        tone: 'bad',
      }
    if (lopsided > 0.8)
      return {
        title: 'Pushed, not gripped',
        reason: `${capital(pressing)} ${wheels.length > 1 ? 'press' : 'presses'} from one side with ${newtons(squeeze)}. Nothing on the robot pushes back from the other side, so the ${it} moves away.`,
        tone: 'bad',
      }
    if (reading.wheels === 'stop')
      return {
        title: 'Touching the wheels',
        reason: `The wheels are off. They dent it by ${millimetres(most)}, too little to hold it.`,
        tone: 'plain',
      }
    if (stalled)
      return {
        title: 'Jammed',
        reason: `The wheels have stalled. They dent the ${it} by ${millimetres(most)} and press with ${newtons(squeeze)}, but cannot pull it further in.`,
        tone: 'bad',
      }
    return {
      title: 'Not held yet',
      reason: `The wheels press with ${newtons(squeeze)} and dent it by ${millimetres(most)}. If they stopped now it would fall out.`,
      tone: 'plain',
    }
  }
  if (reading.pressed)
    return {
      title: 'Pushed, not gripped',
      reason: `A wheel only brushes the ${it}, which is too little to pull it in.`,
      tone: 'bad',
    }
  const own = touches.filter((t) => t.own)
  const reach = nearest
    ? `The nearest wheel, ${nearest.roller}, is ${millimetres(nearest.distance)} ${nearest.direction}.`
    : 'This robot has no wheels.'
  if (own.length)
    return {
      title: 'Pushed by the robot',
      reason: `The ${list(own.slice(0, 2).map((t) => t.name))} ${own.length > 1 ? 'are' : 'is'} touching it and no wheel is. ${reach}`,
      tone: 'bad',
    }
  if (facts.under !== undefined)
    return {
      title: 'Under the robot',
      reason: `The chassis clears the ${it} by ${millimetres(Math.max(0, facts.under))}, so the robot drives over it. ${closest ? `The nearest wheel, ${closest.roller}, passed ${millimetres(closest.distance)} ${closest.direction}.` : ''}`,
      tone: 'bad',
    }
  if (touched && nearest)
    return {
      title: 'Pushed, not gripped',
      reason: `The wheels touched the ${it} but did not pull it in. The nearest, ${nearest.roller}, is now ${millimetres(nearest.distance)} ${nearest.direction}.`,
      tone: 'bad',
    }
  if (closest && nearest && nearest.distance > closest.distance + 0.06)
    return {
      title: 'Missed',
      reason: `The nearest wheel, ${closest.roller}, came within ${millimetres(closest.distance)} and was ${closest.direction}.`,
      tone: 'bad',
    }
  return {
    title: 'Not touching',
    reason:
      nearest && nearest.distance < 0.25
        ? reach
        : reading.wheels === 'in'
          ? `Drive the wheels onto the ${it}.`
          : `Start the intake, then drive the wheels onto the ${it}.`,
    tone: 'plain',
  }
}

export type Opening = { between: [string, string]; gap: number; middle: Vec3 }
/** Openings between two shafts whose treads pull the same way, narrowest first. */
export function openings(robot: RobotSpec, links: Readonly<Record<string, Pose>>) {
  const shafts = robot.rollers.map((r) => {
    const link = links[r.link]
    const own = r.rotation ?? [0, 0, 0, 1]
    const axis = rotate(link.rotation, rotate(own as Pose['rotation'], r.axis))
    return {
      ...r,
      world: axis,
      hub: add(link.position, rotate(link.rotation, r.at)),
      reach: Math.max(...r.wheels.map(Math.abs)),
    }
  })
  // Two shafts work as a pair if some program turns both of them.
  const programs = ['any', ...new Set(robot.rollers.flatMap((r) => Object.keys(r.strokes ?? {})))]
  const together = (a: (typeof shafts)[number], b: (typeof shafts)[number]) =>
    programs.some(
      (p) => (a.strokes ? (a.strokes[p] ?? 0) : 1) * (b.strokes ? (b.strokes[p] ?? 0) : 1) > 0,
    )
  const found: Opening[] = []
  shafts.forEach((a, i) => {
    for (const b of shafts.slice(i + 1)) {
      const along = dot(a.world, b.world)
      if (Math.abs(along) < 0.95 || !together(a, b)) continue
      const off = add(b.hub, a.hub, -1)
      const across = add(off, a.world, -dot(off, a.world))
      if (Math.abs(dot(off, a.world)) > a.reach + b.reach) continue
      // Treads that face each other travel the same way when their shafts turn
      // against each other.
      if (a.inward * b.inward * along > 0) continue
      const gap = length(...across) - a.radius - b.radius
      const middle = add(a.hub, off, 0.5)
      if (gap > 0 && gap < 0.6) found.push({ between: [a.id, b.id], gap, middle })
    }
  })
  return found.sort((a, b) => a.gap - b.gap)
}
/** The opening a piece at this point would meet, once it is near one. */
export function openingNear(robot: RobotSpec, links: Readonly<Record<string, Pose>>, at?: Vec3) {
  if (!at) return
  const all = openings(robot, links)
  const away = ({ middle }: Opening) => length(...add(middle, at, -1))
  // Several pairs stand close together in a hand. The narrow one decides.
  const nearest = Math.min(...all.map(away))
  if (nearest > 0.5) return
  return all.filter((o) => away(o) < nearest + 0.03).sort((a, b) => a.gap - b.gap)[0]
}
/** Where a point fixed to a piece is now. */
export const onPiece = (at: Pose, local: Vec3) => add(at.position, rotate(at.rotation, local))
