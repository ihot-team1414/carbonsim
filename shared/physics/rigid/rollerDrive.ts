import type { Roller, RollerDrive } from '../../robot'
import { decayFraction } from './math'
import type { Shaft } from './wheels'

// One angular coordinate, measured at the motor. Travel at a patch is
// lever * angle, so its tangential impulse j costs lever * j at the motor.
type Gear = { index: number; lever: number }
// A row of fixture shafts can use this too. It needs no robot or link poses.
type Layout = {
  rollers: readonly Pick<Roller, 'id' | 'radius' | 'speed' | 'driftSlot'>[]
  rollerDrives?: readonly RollerDrive[]
}
type Train = {
  spec: RollerDrive
  inertia: number
  gears: Gear[]
  slot: number
  rated: number
}

export type Coupling = {
  train: Train
  lever: number
  /** Effective mass along this tread including the other shafts, kg. */
  mass: number
}

export function transmissions({ rollers, rollerDrives }: Layout): Train[] | undefined {
  return rollerDrives?.map((spec) => {
    let inertia = spec.inertia
    const gears = spec.shafts.map(({ roller, ratio, inertia: shaft }) => {
      const index = rollers.findIndex((r) => r.id === roller)
      inertia += shaft * ratio ** 2
      return { index, lever: ratio * rollers[index].radius }
    })
    const lead = gears[0].index
    const rated = rollers[lead].speed / Math.abs(gears[0].lever)
    return { spec, gears, inertia, rated, slot: rollers[lead].driftSlot ?? lead }
  })
}

export function checkLinkedCommands(trains: readonly Train[] | undefined, command: number[]) {
  if (!trains) return command
  for (const { gears } of trains)
    if (gears.some(({ index }) => command[index] !== command[gears[0].index]))
      throw new RangeError('Mechanically linked rollers need identical outputs')
  return command
}

// Per robot, per tick. The identity of a train distinguishes two robots made
// from the same spec. Contact solves read this data, including on a retry.
export function couple(
  trains: readonly Train[] | undefined,
  shafts: Shaft[],
  command?: readonly number[],
) {
  if (trains)
    for (const layout of trains) {
      const train = { ...layout }
      const { gears, inertia } = train
      const lead = gears[0]
      const duty = command?.[lead.index] ?? 0
      const target = duty * train.rated
      const torque = duty ? train.spec.limit : train.spec.brake
      for (const { index, lever } of gears) {
        const shaft = shafts[index]
        shaft.coupling = { train, lever, mass: inertia / lever ** 2 }
        shaft.target = target * lever
        shaft.pull = torque / Math.abs(lever)
      }
    }
  return shafts
}

// Integrate the available torque up to the requested input speed. Constant
// current to the knee, then the linear full-voltage torque-speed line. A
// backdriven motor can oppose overspeed but cannot drive further into it.
function motorImpulse(train: Train, speed: number, target: number, torque: number, dt: number) {
  if (!torque || target === speed) return 0
  const {
    inertia,
    spec: { stall, freeSpeed },
  } = train
  const sign = Math.sign(target - speed)
  const knee = freeSpeed * (1 - torque / stall)
  const full = Math.min(dt, Math.max(0, ((knee - sign * speed) * inertia) / torque))
  let impulse = torque * full
  if (full < dt) {
    const gap = Math.max(0, freeSpeed - sign * speed - impulse / inertia)
    impulse += inertia * gap * decayFraction((stall * (dt - full)) / (inertia * freeSpeed))
  }
  return sign * Math.min(impulse, inertia * Math.abs(target - speed))
}

export function unloaded(shaft: Shaft, dt: number) {
  const { train, lever } = shaft.coupling!
  const speed = shaft.speed / lever
  const torque = shaft.pull * Math.abs(lever)
  const impulse = motorImpulse(train, speed, shaft.target / lever, torque, dt)
  return lever * (speed + impulse / train.inertia)
}

// Commit to the whole source row, even when broad phase omitted a sibling.
// Subsequent ordinary or swept contacts this tick can exchange momentum
// with the train, but cannot draw a second current allowance.
export function acceptTread(row: Shaft[], coupling: Coupling, speed: number, loaded: Set<Shaft>) {
  const omega = speed / coupling.lever
  for (const { index, lever } of coupling.train.gears) {
    const member = row[index]
    member.speed = omega * lever
    member.pull = 0
    loaded.add(member)
  }
}

type Motor = {
  source: Shaft
  train: Train
  speed: number
  target: number
  torque: number
  impulse: number
}
type Axle = Coupling & { motor: Motor }

// Each solve sees a subset of the shafts, potentially from several robots.
// Count all reflected inertia even when one shaft alone touches a piece.
// Never store mutable iterate state on the broad-phase shafts.
export class LinkedTreads {
  readonly axles: (Axle | undefined)[] = []
  private readonly motors: Motor[] = []

  constructor(shafts: readonly Shaft[]) {
    const byTrain = new Map<Train, Motor>()
    shafts.forEach((shaft, i) => {
      if (!shaft.coupling) return
      const { train, lever } = shaft.coupling
      let motor = byTrain.get(train)
      if (!motor) {
        motor = {
          source: shaft,
          train,
          speed: shaft.speed / lever,
          target: shaft.target / lever,
          torque: shaft.pull * Math.abs(lever),
          impulse: 0,
        }
        byTrain.set(train, motor)
        this.motors.push(motor)
      }
      this.axles[i] = { ...shaft.coupling, motor }
    })
  }

  // A sweep keeps its shafts and torque commands, but round-trips
  // through the lead tread speed at every slice. The ordinary chain
  // solver carries its angular speed directly and never reloads here.
  reloadSpeeds() {
    for (const m of this.motors) m.speed = m.source.speed / m.source.coupling!.lever
  }

  drive(dt: number, first: boolean) {
    for (let i = 0; i < this.motors.length; i++) {
      const m = this.motors[i]
      // Replace the preceding iterate's motor impulse. Each contact patch
      // since then has already changed the common angular speed.
      if (first) m.impulse = 0
      const free = m.speed - m.impulse / m.train.inertia
      m.impulse = motorImpulse(m.train, free, m.target, m.torque, dt)
      m.speed = free + m.impulse / m.train.inertia
    }
  }

  write(treads: number[] | Float64Array) {
    this.axles.forEach((axle, i) => {
      if (axle) treads[i] = axle.lever * axle.motor.speed
    })
  }
}

export function dragAxle(axle: Axle, impulse: number) {
  axle.motor.speed -= (axle.lever * impulse) / axle.train.inertia
}

// Allocate the sustainable traction estimate by available friction, charging
// each patch at its own lever. This is for grip limits. During contact rubber
// can also draw on the stored energy of the train, or backdrive other rollers.
export function tractionShares(shafts: readonly Shaft[], grips: number[]) {
  const totals = new Map<Train, number>()
  shafts.forEach(({ coupling }, i) => {
    if (!coupling) return
    const { train, lever } = coupling
    totals.set(train, (totals.get(train) ?? 0) + Math.abs(lever) * grips[i])
  })
  return shafts.map(({ coupling, pull }, i) => {
    if (!coupling) return Math.min(1, pull / Math.max(grips[i], 1e-9))
    const { train, lever } = coupling
    const request = totals.get(train)!
    return request ? Math.min(1, (pull * Math.abs(lever)) / request) : 0
  })
}
