// Masses and motors for robots that do not list them. These are estimates from
// the published geometry and joint speeds, never limits on what the physics may
// do. A measured mass in `balance` or a drive in `motors` always wins.
import { gravity } from '../physics/gravity'
import { motors as curves } from '../physics/powertrain'
import { Machine, type JointMotor } from '../physics/rigid/machine'
import { add, clamp, rotate } from '../physics/rigid/math'
import { drivenJoints, type LinkCollider, type RobotSpec } from './index'

// Most robot parts are thin walls around air. Wall thickness and density give a
// far better mass than filling the outline would.
const wall = 0.0025 // m, close to 1/8 in tube and 3/32 in plate
const density: Record<string, number> = {
  aluminum: 2700,
  steel: 7850,
  polycarbonate: 1200,
  hdpe: 960,
  uhmw: 940,
  acetal: 1420,
}
const wheelMass = 0.12 // kg for each intake or shooter wheel
const shaftMass = 0.25 // kg for the shaft, bearings and pulley behind them
const least = 0.15 // kg, so that no link is lighter than its own fasteners

function partMass({ shape, surface }: LinkCollider) {
  const rho = density[surface ?? 'aluminum'] ?? density.aluminum
  switch (shape.type) {
    case 'box': {
      const [x, y, z] = shape.half.map((h) => 2 * h)
      const skin = 2 * (x * y + y * z + z * x) * wall
      return rho * Math.min(x * y * z, skin)
    }
    case 'cylinder': {
      const { radius: r, halfHeight: h } = shape
      return rho * Math.min(Math.PI * r * r * 2 * h, 2 * Math.PI * r * 2 * h * wall)
    }
    case 'ball':
      return rho * 4 * Math.PI * shape.radius ** 2 * wall
    case 'hull': {
      const size = [0, 1, 2].map((k) => {
        const values = shape.points.map((p) => p[k])
        return Math.max(...values) - Math.min(...values)
      })
      const [x, y, z] = size
      return rho * 2 * (x * y + y * z + z * x) * wall * 0.7
    }
  }
}

/** Every moving link with a mass, listed or estimated. */
export function linkMasses(spec: RobotSpec) {
  const listed = new Map<string, { link: string; mass: number; at: [number, number, number] }[]>()
  for (const m of spec.balance?.moving ?? [])
    listed.set(m.link, [
      ...(listed.get(m.link) ?? []),
      { link: m.link, mass: m.mass, at: [m.at[0], m.at[1], m.at[2]] },
    ])
  const found = spec.joints.flatMap((joint) => {
    const own = listed.get(joint.id)
    if (own) return own
    let mass = 0
    const at: [number, number, number] = [0, 0, 0]
    const place = (kg: number, p: readonly number[]) => {
      mass += kg
      for (let k = 0; k < 3; k++) at[k] += kg * p[k]
    }
    for (const c of [...spec.colliders, ...(spec.shell ?? [])])
      if (c.link === joint.id) place(partMass(c), c.at)
    for (const r of spec.rollers)
      if (r.link === joint.id) place(shaftMass + wheelMass * r.wheels.length, r.at)
    // A sprung mount lists what it carries.
    const sprung = spec.flex?.find((f) => f.link === joint.id)
    if (sprung && mass < sprung.mass)
      place(sprung.mass - mass, mass ? at.map((v) => v / mass) : sprung.center)
    if (mass < least) place(least - mass, mass ? at.map((v) => v / mass) : [0, 0, 0])
    return [{ link: joint.id, mass, at: at.map((v) => v / mass) as [number, number, number] }]
  })
  // An outline can hide a lot of air. Never let the estimates take more than a
  // quarter of the robot. Frame, drive, battery and bumpers weigh the rest.
  const known = found.filter((m) => listed.has(m.link)).reduce((sum, m) => sum + m.mass, 0)
  const guess = found.filter((m) => !listed.has(m.link)).reduce((sum, m) => sum + m.mass, 0)
  const room = Math.max(0, spec.mass * 0.45 - known)
  const most = Math.min(room, spec.mass / 4)
  const share = guess > most ? most / guess : 1
  return found.map((m) => (listed.has(m.link) ? m : { ...m, mass: m.mass * share }))
}

/** Poses worth sizing for: the named ones, or the ends of travel without any. */
function postures(spec: RobotSpec, driven: ReturnType<typeof drivenJoints>) {
  const named = Object.values(spec.poses).filter((q) => q.length === driven.length)
  return named.length ? named : [driven.map((j) => j.min), driven.map((j) => j.max)]
}

/** Frame, battery and electronics where a team would put them: low, and set
 * back far enough to balance the arm over its usual poses. */
function baseCenter(spec: RobotSpec, masses: ReturnType<typeof linkMasses>) {
  const machine = new Machine({ ...spec, balance: { base: [0, 0, 0], height: 0, moving: masses } })
  const ahead = postures(spec, machine.driven).map((q) => {
    const { poses } = machine.frame(q)
    return masses.reduce((sum, { link, mass, at }) => {
      const { position, rotation } = poses[machine.links.indexOf(link)]
      return sum + mass * add(position, rotate(rotation, at))[0]
    }, 0)
  })
  const frame = spec.mass - masses.reduce((sum, m) => sum + m.mass, 0)
  const middle = (Math.min(...ahead) + Math.max(...ahead)) / 2
  return [clamp(-middle / frame, -shift, shift), frameHeight, 0] as const
}
// Drive modules, battery, bumpers and belly pan lie within 15 cm of the carpet. Fixed
// towers add a few kilograms at half a metre.
const frameHeight = 0.16 // m
const shift = 0.12 // m that a battery and its neighbours can move the frame's centre

// What a team has to choose from, smallest first.
const choices = [
  { motor: 'neo', count: 1, currentLimit: 40 },
  { motor: 'neo', count: 2, currentLimit: 40 },
  { motor: 'krakenX60', count: 1, currentLimit: 80 },
  { motor: 'krakenX60', count: 2, currentLimit: 80 },
  { motor: 'krakenX60', count: 3, currentLimit: 80 },
] as const
/** A drive for every joint: geared for its listed speed, and strong enough to hold
 * and accelerate what it carries. */
export function jointMotors(spec: RobotSpec): Record<string, JointMotor> {
  const moving = linkMasses(spec)
  const machine = new Machine({
    ...spec,
    balance: { base: [0, frameHeight, 0], height: 0.6, ...spec.balance, moving },
  })
  const { driven } = machine
  // The most that gravity and its own acceleration ask of each joint.
  const load = driven.map(() => 0)
  const still = driven.map(() => 0)
  for (const q of postures(spec, driven)) {
    const { m, n, weight } = machine.prepare(machine.frame(q), [0, 0, 0], still)
    driven.forEach((j, k) => {
      const i = 6 + k
      // The matrix is factored, so its diagonal is a sum of squares.
      let heft = 0
      for (let c = 0; c <= i; c++) heft += m[i * n + c] ** 2
      load[k] = Math.max(load[k], gravity * Math.abs(weight[3 * i + 1]) + heft * j.acceleration)
    })
  }
  const efficiency = 0.85
  const drives: Record<string, JointMotor> = {}
  driven.forEach((j, k) => {
    const given = spec.motors?.[j.id]
    if (given) {
      drives[j.id] = given
      return
    }
    const slides = j.type === 'prismatic'
    // Room for a piece in the hand and for wear.
    let need = 1.3 * load[k]
    // A hook has to lift the robot, at whatever speed that allows.
    const climbs = spec.hooks?.some((hook) => carries(spec, j.id, hook))
    if (climbs && Math.abs(j.axis[1]) > 0.7) need = Math.max(need, 1.4 * spec.mass * gravity)
    const drumRadius = 0.0225
    // Top speed at 85% of free speed leaves the controller some voltage.
    const fits = choices.map((choice) => {
      const { rpm, stall, amps, idle } = curves[choice.motor]
      const geared = (0.85 * ((rpm * Math.PI) / 30) * (slides ? drumRadius : 1)) / j.rate
      const push =
        (((choice.currentLimit - idle) * stall) / (amps - idle)) *
        ((efficiency * choice.count) / (slides ? drumRadius : 1))
      return { choice, geared, enough: need / push }
    })
    // A hook may climb as slowly as two small motors need. Anything else gets motors
    // that reach its listed speed, and is geared down only past the largest.
    const usable = climbs ? fits.slice(0, 2) : fits
    const { choice, geared, enough } =
      usable.find((fit) => fit.geared >= fit.enough) ?? usable.at(-1)!
    drives[j.id] = {
      ...choice,
      efficiency,
      ratio: Math.max(geared, enough),
      ...(slides && { drumRadius }),
    }
  })
  return drives
}

/** Whether moving a joint moves this link. */
function carries({ joints }: RobotSpec, joint: string, link: string) {
  const find = (id?: string) => joints.find((j) => j.id === id)
  const driver = (id: string): string => {
    const lead = find(id)?.follows?.joint
    return lead === undefined ? id : driver(lead)
  }
  for (let at = find(link); at; at = find(at.parent)) if (driver(at.id) === joint) return true
  return false
}

const ready = new WeakMap<RobotSpec, RobotSpec>()
/** The robot with a mass on every link and a motor on every joint. */
export function equipped(spec: RobotSpec): RobotSpec {
  let full = ready.get(spec)
  if (!full) {
    const moving = linkMasses(spec)
    const base = baseCenter(spec, moving)
    const balance = { base, height: 0.6, ...spec.balance, moving }
    full = { ...spec, balance, motors: jointMotors({ ...spec, balance }) }
    ready.set(spec, full)
  }
  return full
}
