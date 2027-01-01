import { add, clamp, length, type Vec3 } from './math'
import type { Compiled } from './dents'
import type { PieceState } from './types'
import { ballFlight, dragLoss } from './ballFlight'
import { spinUp } from './mechanism'
import { LinkedTreads } from './rollerDrive'
import {
  pressBalls,
  treadMass,
  type Press,
  type Pressed,
  type Shaft,
  type TreadReaction,
} from './wheels'

const zero: Vec3 = [0, 0, 0]
// Roughly 5 mm at 10 m/s, with the same sample grid at 60, 120, 240
// and 480 Hz. Cap work on unusually long world ticks.
const sweepRate = 1920

// Apply the same torque limit with and without a piece. A stopped
// motor can brake a spinning wheel but must never spin it back up.
export function sampleMotor(shaft: Shaft, command: number, rated: number, dt: number) {
  const slew = rated / spinUp
  shaft.motor = { command, slew }
  if (!command) shaft.pull = Math.min(shaft.pull, slew * treadMass)
  shaft.target = motorTarget(shaft, dt)
}

export function motorTarget(shaft: Shaft, dt: number) {
  const { command, slew } = shaft.motor!
  return command ? shaft.speed + clamp(command - shaft.speed, -dt * slew, dt * slew) : 0
}

// World poses, controller outputs and drift are sampled once. Move only
// these free balls, shafts and motors on the shorter contact clock.
export function sweepTreads(
  balls: readonly { state: PieceState; stock: Compiled; react?: TreadReaction }[],
  motors: readonly Shaft[],
  dt: number,
  gravity: number,
  mean: number,
) {
  const count = Math.min(64, Math.ceil(dt * sweepRate))
  const h = dt / count
  const shafts = motors.map((shaft) => ({ ...shaft }))
  const linked = shafts.some((s) => s.coupling) ? new LinkedTreads(shafts) : undefined
  let i = 0
  const frames = balls.map(({ state, stock, react: receive }) => {
    const { skin, surface } = stock.parts[0]
    const inverse = 1 / stock.inertia[0]
    const body: Pressed = {
      center: state.position,
      midpointRadius: stock.reach,
      spin: state.spin,
      velocity: state.velocity,
      inverseMass: 1 / stock.mass,
      inverseInertia: [inverse, 0, 0, inverse, 0, inverse],
      parts: [
        {
          skin,
          surface(x, y, z, out) {
            const c = body.center
            surface(x - c[0], y - c[1], z - c[2], out)
          },
        },
      ],
    }
    const found: Press = {
      impulse: zero,
      twist: zero,
      force: 0,
      traction: 0,
      torsion: 0,
      shafts: shafts.map(() => 0),
      speeds: [],
    }
    // A competing hard contact can reject the trial. Buffer reactions
    // until the whole group is accepted. Only the last slice leaves a dent.
    const loads: Parameters<TreadReaction>[] = []
    const react: TreadReaction | undefined =
      receive &&
      ((shaft, at, j, normal, depth, wheel) => {
        loads.push([shaft, at, j, normal, i === count - 1 ? depth : 0, wheel])
      })
    const report = () => {
      if (receive) for (const args of loads) receive(...args)
    }
    // Rapier applies gravity over n semi-implicit updates. They
    // displace a body by (n+1)/(2n) of the final speed gain times dt.
    // Compensate for the difference from our midpoint rule.
    const lead: Vec3 = [0, gravity * dt * stock.mass * (mean - 0.5), 0]
    const applied = { impulse: zero, twist: zero, lead, turn: zero }
    const push = ({ impulse, twist }: Pick<Press, 'impulse' | 'twist'>) => {
      const weight = 1 - (i + 0.5) / count
      applied.lead = add(applied.lead, impulse, weight)
      applied.turn = add(applied.turn, twist, weight)
      applied.impulse = add(applied.impulse, impulse)
      applied.twist = add(applied.twist, twist)
    }
    return {
      body,
      stock,
      react,
      report,
      path: [] as Vec3[],
      start: state.position,
      travel: 0,
      found,
      push,
      applied,
    }
  })
  for (; i < count; i++) {
    shafts.forEach((s, k) => {
      const shaft = motors[k]
      s.center = add(shaft.center, shaft.velocity, h * (i + 0.5))
      const a = add(shaft.axis, shaft.axisVelocity, h * (i + 0.5))
      const norm = length(...a)
      s.axis = norm > 1e-8 ? add(zero, a, 1 / norm) : shaft.axis
      if (!s.coupling) s.target = motorTarget(s, h)
    })
    for (const frame of frames) {
      const { body, stock, push } = frame
      body.center = add(body.center, body.velocity, h * 0.5)
      frame.travel = Math.max(frame.travel, length(...add(body.center, frame.start, -1)))
      const { mass, drag, magnus, spinDecay } = stock
      if (!drag && !magnus && !spinDecay) continue
      const speed = length(...body.velocity)
      const loss = drag && speed >= 0.05 ? dragLoss(drag, mass, speed, h) : 0
      const air = ballFlight(stock, body, h, gravity, loss, zero)
      if (!air) continue
      push(air)
      body.velocity = add(body.velocity, air.impulse, body.inverseMass)
      body.spin = add(body.spin, air.twist, body.inverseInertia[0])
    }
    const results = pressBalls(shafts, frames, h, gravity, linked)
    results.forEach(({ press, velocity, spin }, k) => {
      const f = frames[k]
      const { body, found } = f
      body.center = add(body.center, velocity, 0.5 * h)
      f.path.push(body.center)
      f.travel = Math.max(f.travel, length(...add(body.center, f.start, -1)))
      body.velocity = velocity
      body.spin = spin
      if (!press) return
      f.push(press)
      found.impulse = add(found.impulse, press.impulse)
      found.twist = add(found.twist, press.twist)
      found.force += press.force / count
      found.traction += press.traction / count
      found.torsion += press.torsion / count
      press.shafts.forEach((load, j) => (found.shafts[j] += load / count))
    })
  }
  const speeds = shafts.map((s) => s.speed)
  for (const f of frames) f.found.speeds = speeds
  return frames
}
