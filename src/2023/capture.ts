import {
  clamp,
  FEED,
  feedLength,
  fk,
  grip,
  objectRoll,
  RAD,
  smooth,
  thrown,
  type Config,
  type Pose,
} from './kinematics'
import { rollerContact, type IncomingBody } from './intake'
import { rollerDraw } from './rollerDraw'
import { weights } from './physics'
import { coneContact } from './coneContact'
import { cubeContact } from './cubeContact'
import { GRID } from './fieldLayout'

export const MAX_FEED_ERROR = 0.35
// Travel along the chute axis from the unsupported lip to the seated rim.
export const CHUTE_OVERHANG = 0.078
type Body = IncomingBody & { insertion: number; drawForce?: number }
type Sample = (
  t: number,
) => Body & { q: Pose; yaw: number; held: boolean; phase?: { start: number } }
type Flight = { at: (t: number) => IncomingBody; settled: number }
type Capture = {
  caught: boolean
  contact: number
  drop: number
  impact: number
  settled: number
  at: (t: number, q?: Pose, yaw?: number, touch?: number) => Body
}
const { abs, sin, cos, min, max, sqrt, hypot, atan2 } = Math
const g = 9.80665
const turn = (a: number) => atan2(sin(a), cos(a))

function shift(s: Body, transverse: number, forward = 0, vertical = 0, axis = s.cargoYaw): Body {
  const [x, y, z] = s.cargo,
    { roll, cargoYaw, insertion, bank = 0, face = 0 } = s
  const u = cos(axis),
    v = sin(axis)
  return {
    cargo: [x + forward * u - transverse * v, y + vertical, z + forward * v + transverse * u],
    roll,
    cargoYaw,
    insertion,
    bank,
    face,
  }
}

// Locate the *first* bite. Testing only the final pose loses a rolling
// cube that crosses the hand, or pulls in a piece the wheels never touched.
function firstContact(start: number, stop: number, touches: (t: number) => boolean) {
  if (touches(start)) return start
  const steps = Math.ceil((stop - start) * 250)
  let a = start
  for (let i = 1; i <= steps; i++) {
    let b = start + (stop - start) * (i / steps)
    if (touches(b)) {
      for (let j = 0; j < 17; j++) {
        const mid = (a + b) / 2
        if (touches(mid)) b = mid
        else a = mid
      }
      return b
    }
    a = b
  }
  return Infinity
}

export function createCapture(
  c: Config,
  sample: Sample,
  grab: number,
  offset: number,
  tossed: boolean | Flight = thrown(c),
  rollers = true,
): Capture {
  offset = clamp(offset, -MAX_FEED_ERROR, MAX_FEED_ERROR)
  const stop = max(0, grab - 1e-7),
    end = sample(stop),
    start = end.phase?.start ?? 0
  const { piece } = c,
    cone = piece === 'cone',
    h = grip(piece),
    tipFirst = c.source === 'low' && cone,
    fallen = cone && abs(c.loose?.roll ?? 0) > 0.6,
    vertical = !tipFirst && !fallen
  const { yaw, cargoYaw } = end
  const flightIn = typeof tossed === 'object' ? tossed : undefined
  const supply = (t: number, command?: Body) => {
    const free = flightIn
      ? { ...flightIn.at(t), insertion: 0 }
      : (command ?? sample(clamp(t, 0, stop)))
    return shift(free, offset, 0, 0, yaw)
  }
  const contact = rollers
    ? firstContact(start, stop, (t) => {
        const s = sample(t)
        return !s.held && !!rollerContact(piece, s.q, s.yaw, supply(t, s))
      })
    : Infinity
  if (contact < stop) {
    const first = supply(contact)
    const rising = first.cargo[1] <= fk(sample(contact).q, piece).y - h
    const dt = min(0.001, contact)
    const previous = dt ? supply(contact - dt) : first
    const velocity = first.cargo.map((x, i) => (dt ? (x - previous.cargo[i]) / dt : 0))
    const hand = fk(end.q, piece)
    const bx = end.q[3] + cos(yaw) * (hand.x - end.q[3]),
      bz = end.q[4] + sin(yaw) * (hand.x - end.q[3])
    // The chute supplies the component along its slope. Only the error
    // perpendicular to that line needs to be removed by the guides.
    const error = tipFirst
      ? abs((first.cargo[2] - bz) * cos(yaw) - (first.cargo[0] - bx) * sin(yaw))
      : hypot(first.cargo[0] - bx, first.cargo[2] - bz)
    const seconds = grab - contact

    function guided(t: number, q: Pose, heading: number, lift: number, centered: number, touch = contact) {
      const f = fk(q, piece)
      const u = smooth(clamp((t - touch) / (grab - touch), 0, 1))
      const body = tipFirst ? supply(t) : shift(first, 0)
      const [x, y, z] = body.cargo
      const pitch = f.pitch * RAD
      const reach = f.x - q[3]
      const run = tipFirst ? (x - bx) * cos(yaw) + (z - bz) * sin(yaw) : 0
      const tx = q[3] + cos(heading) * (reach + run)
      const tz = q[4] + sin(heading) * (reach + run)
      // The rim of a fallen cone pivots on the carpet as the rollers lift
      // its tip. The chute and all free arrivals retain their own paths
      // until contact. A moving cube initially retains its measured speed.
      const coast = tossed ? (t - contact) * max(0, 1 - (t - contact) / min(0.06, seconds)) ** 2 : 0
      body.cargo[0] += ((fallen ? bx : tx) - x) * centered + velocity[0] * coast
      body.cargo[2] += ((fallen ? bz : tz) - z) * centered + velocity[2] * coast
      if (vertical) body.cargo[1] = rising ? min(y + lift, f.y - h) : y + lift
      else if (fallen) body.cargo[1] += (hand.y - y) * u
      const remaining = cone
        ? ((body.cargo[0] - q[3]) * cos(heading) + (body.cargo[2] - q[4]) * sin(heading) - reach) *
            cos(pitch) +
          (body.cargo[1] - f.y) * sin(pitch)
        : f.y - h - body.cargo[1]
      body.insertion = clamp(1 - remaining / feedLength(piece), 0, 1)
      body.roll += turn(objectRoll(piece, f.pitch) - body.roll) * u
      body.cargoYaw += turn(heading - body.cargoYaw) * u
      body.bank = (body.bank ?? 0) * (1 - u)
      return body
    }

    const drive = rollerDraw(
      piece,
      seconds,
      weights(c, true)[4],
      error,
      (time, state) => {
        const t = min(stop, contact + time)
        const { q, yaw } = sample(t)
        const body = guided(t, q, yaw, state.lift, state.centered)
        const patch = rollerContact(piece, q, yaw, body)
        return {
          gap: fk(q, piece).y - h - first.cargo[1],
          dent: patch?.dent ?? 0,
          overlap: patch?.overlap ?? 0,
        }
      },
      {
        vertical,
        initialSpeed: velocity[1],
        support: tossed ? -first.cargo[1] : 0,
        lead: contact - start,
      },
    )
    if (drive.seated) {
      function at(t: number, q?: Pose, heading?: number, touch = contact) {
        if (t < touch) return supply(t)
        const s = sample(min(t, grab))
        // A moving wrist may meet a chute feed slightly early or late.
        // The slide keeps its gravity clock. Start centering at the actual
        // first touch so the free cone never snaps onto a displaced wrist.
        const elapsed = touch === contact ? t - contact : (seconds * (t - touch)) / (grab - touch)
        const { lift, centered, force } = drive.at(elapsed)
        const body = guided(min(stop, t), s.q, s.yaw, lift, centered, touch)
        if (t >= grab || q) {
          // Replay may have a different wrist after a bumper contact.
          // Start at the independent body, converge on the actual tool,
          // and never apply a chassis correction to cargo before touch.
          const actual = q ?? s.q,
            angle = heading ?? s.yaw
          const f = fk(actual, piece),
            reach = f.x - actual[3]
          const target = [actual[3] + cos(angle) * reach, f.y - h, actual[4] + sin(angle) * reach]
          if (t >= grab)
            return {
              cargo: target,
              roll: objectRoll(piece, f.pitch),
              cargoYaw: angle,
              insertion: 1,
            }
          const nominal = fk(s.q, piece),
            r = nominal.x - s.q[3]
          const u = smooth((t - touch) / (grab - touch))
          body.cargo[0] += (target[0] - s.q[3] - cos(s.yaw) * r) * u
          body.cargo[1] += (f.y - nominal.y) * u
          body.cargo[2] += (target[2] - s.q[4] - sin(s.yaw) * r) * u
          body.cargoYaw += turn(angle - s.yaw) * u
          body.roll += turn((f.pitch - nominal.pitch) * RAD) * u
        }
        return { ...body, drawForce: force }
      }
      return { caught: true, contact, drop: Infinity, impact: Infinity, settled: grab, at }
    }
  }

  // A missed throw keeps its independent pose, spin and rebound clock
  // through the end of the empty retraction. It is never lifted or squared.
  const miss = { caught: false, contact: Infinity }
  if (tossed || c.source === 'floor') {
    const settled = max(grab, flightIn?.settled ?? 0)
    function at(t: number) {
      const free = supply(min(t, tossed ? settled : start))
      free.insertion = 0
      return free
    }
    return { ...miss, drop: grab, impact: settled, settled, at }
  }

  // The ramp supports the rim up to its lip. An ungripped piece continues
  // off the edge instead of receiving the nominal final roller draw.
  let leave = start
  if (tipFirst) {
    let high = stop
    for (let i = 0; i < 28; i++) {
      const mid = (leave + high) / 2
      if (sample(mid).insertion > 1 - CHUTE_OVERHANG / FEED) high = mid
      else leave = mid
    }
  }
  const source = (t: number) => ({ ...supply(min(t, leave)), insertion: 0 })
  const initial = source(leave)

  // The double station's sliding tray continues to the 0.901 m lip.
  // A loose cube rolls down the last section of the chute. A tip-first
  // cone already has the speed of the ramp at loss of support.
  const high = c.source === 'high'
  const run = high ? 1.095 - 0.901 : tipFirst ? 0 : 0.063
  const slope = high ? 0 : 0.195 / 0.29
  const acceleration = high ? 0.75 : (g * slope) / (1 + slope * slope)
  const duration = sqrt((2 * run) / acceleration),
    drop = leave + duration
  const edge = shift(initial, 0, -run, -run * slope)
  const prev = source(leave - 0.0001).cargo
  const vx = tipFirst
    ? ((edge.cargo[0] - prev[0]) * cos(cargoYaw) + (edge.cargo[2] - prev[2]) * sin(cargoYaw)) *
      10000
    : -acceleration * duration
  const vy = tipFirst ? (edge.cargo[1] - prev[1]) * 10000 : vx * slope
  // In the local vertical plane, travel is toward negative x. The row-2
  // solver supplies bare carpet behind the grid and the same restitution,
  // rounded corners, inertia and Coulomb impulses as a missed score.
  const release = {
    row: 2,
    goalX: GRID + 0.154,
    goalY: 0.004,
    rest: 0,
    x: 0,
    y: edge.cargo[1] + h,
    vx,
    vy,
    omega: 0,
    roll: edge.roll,
    chute: tipFirst ? { z: edge.cargo[2], yaw: edge.cargoYaw } : undefined,
  }
  const flight = cone
    ? coneContact(release)
    : {
        ...cubeContact(release),
        firstImpact: (vy + sqrt(vy * vy + 2 * g * max(0, edge.cargo[1]))) / g,
      }
  const impact = drop + flight.firstImpact
  const settled = drop + flight.duration
  function at(t: number): Body {
    if (t <= leave) return source(t)
    if (t < drop) {
      const distance = 0.5 * acceleration * (t - leave) ** 2
      return shift(initial, 0, -distance, -distance * slope)
    }
    const body = flight.at(t >= settled ? flight.duration : t - drop)
    const result = shift(edge, 0, body.x)
    result.roll = body.roll
    result.cargo[1] = body.y - h
    // Remove sub-millimetre contact slop from a sleeping flat face.
    if (t >= settled && abs(body.roll) < 0.001 && abs(body.y - h) < 0.001) {
      result.roll = 0
      result.cargo[1] = 0
    }
    return result
  }
  return { ...miss, drop, impact, settled, at }
}
