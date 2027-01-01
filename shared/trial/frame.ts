import { rectangle, structuralMaterials } from '../materials/structure'
import { FlexFrame, type FrameSpec, type FrameState } from '../physics/structure/frame'

export const frameStocks = ['polycarbonate', 'aluminum6061', 'steel'] as const
export type FrameStock = (typeof frameStocks)[number]

/** SI throughout. Both strips have the same stock dimensions, clamps and tip hardware. */
export type FrameSetup = {
  mode: 'impact' | 'turn'
  a: FrameStock
  b: FrameStock
  length: number
  height: number
  thickness: number
  /** Length backed by the rigid mount, measured from the back of the strip. */
  clamp: number
  tipMass: number
  /** The two guides close at this relative speed. */
  closingSpeed: number
  /** Bare mass on each guide, excluding strip and hardware. */
  cartMass: number
  /** Combined tip skin stiffness in N/m. */
  skin: number
  driveSpeed: number
  /** Signed target yaw speed in rad/s. */
  yawRate: number
  riseTime: number
}

export const frameDefaults: FrameSetup = {
  mode: 'impact',
  a: 'polycarbonate',
  b: 'aluminum6061',
  length: 0.42,
  height: 0.055,
  thickness: 0.006,
  clamp: 0.06,
  tipMass: 0.12,
  closingSpeed: 0.28,
  cartMass: 2,
  skin: 5000,
  driveSpeed: 1.2,
  yawRate: 3,
  riseTime: 0.2,
}

export const frameLimits = {
  length: [0.2, 0.6],
  height: [0.02, 0.12],
  thickness: [0.003, 0.013],
  clamp: [0, 0.12],
  tipMass: [0, 0.8],
  closingSpeed: [0, 2],
  cartMass: [0.5, 70],
  skin: [1000, 50000],
  driveSpeed: [0, 5],
  yawRate: [-8, 8],
  riseTime: [0.05, 0.4],
} as const

export type FrameSide = {
  /** Signed Z deflection at the free tip and each node relative to its mount, m. */
  flex: number
  shape: number[]
  /** Rigid translation along the guide, m. Zero in the turning frame. */
  mount: number
  /** Signed transverse force applied by the clamp to the free nodes over the tick, N. */
  load: number
  /** Maximum section stress anywhere on this side, Pa. */
  stress: number
}

export type FrameSample = {
  time: number
  a: FrameSide
  b: FrameSide
  /** Instantaneous normal force and accumulated impulse, N and N s. */
  force: number
  impulse: number
  /** End-of-tick heading and angular speed, rad and rad/s. */
  yaw: number
  yawRate: number
}

export type FrameTrace = {
  setup: FrameSetup
  rate: number
  samples: FrameSample[]
  /** Sample indices of the absolute maxima. */
  peak: { a: number; b: number; loadA: number; loadB: number; force: number }
  /** The last sample reached a limit of the small, elastic deflection model. */
  stopped?: 'rotation' | 'yield'
}

const segments = 5
export const frameGap = 0.012
export const frameRate = 1920
const duration = 0.6

function validate(setup: FrameSetup, rate: number) {
  if (!setup || typeof setup !== 'object' || Array.isArray(setup))
    throw new RangeError('Expected a frame setup')
  for (const key of Object.keys(setup))
    if (!Object.hasOwn(frameDefaults, key)) throw new RangeError('Unknown frame setting ' + key)
  if (setup.mode !== 'impact' && setup.mode !== 'turn') throw new RangeError('Use impact or turn')
  if (!frameStocks.includes(setup.a) || !frameStocks.includes(setup.b))
    throw new RangeError('Unknown frame material')
  for (const key of Object.keys(frameLimits) as (keyof typeof frameLimits)[]) {
    const v = setup[key]
    const [low, high] = frameLimits[key]
    if (!Number.isFinite(v) || v < low || v > high)
      throw new RangeError(`${key} must be between ${low} and ${high} in SI units`)
  }
  if (!Number.isInteger(rate) || rate < 480 || rate > 15360 || rate % 5)
    throw new RangeError('Use a multiple of 5 between 480 and 15360 Hz')
}

function strip(setup: FrameSetup, stock: FrameStock) {
  const material = structuralMaterials[stock]
  const section = rectangle(setup.height, setup.thickness)
  const span = setup.length - setup.clamp
  const spec: FrameSpec = {
    nodes: Array.from({ length: segments + 1 }, (_, i) => ({
      at: [(span * i) / segments, 0, 0] as const,
      fixed: i === 0,
      mass: i === segments ? setup.tipMass : 0,
    })),
    beams: Array.from({ length: segments }, (_, a) => ({ a, b: a + 1, section, material })),
  }
  // Match FlexFrame's half-element mass lumping. The first half-element
  // moves rigidly with the clamp, as does the backed portion of the strip.
  const kgPerM = material.density * section.area
  const beamMass = (kgPerM * span) / segments
  const mass = spec.nodes.map((_, i) => (i === segments ? beamMass / 2 + setup.tipMass : beamMass))
  const frame = new FlexFrame(spec)
  return { frame, spec, mass, fixedMass: setup.cartMass + kgPerM * setup.clamp + beamMass / 2 }
}

type Strip = ReturnType<typeof strip>

function reading(state: FrameState, mount: number, load: number): FrameSide {
  const shape = state.nodes.map((node) => node.displacement[2])
  return {
    shape,
    flex: shape[segments],
    mount,
    load,
    stress: Math.max(...state.beams.map((b) => Math.max(b.stress, b.broken ? b.peakStress : 0))),
  }
}

function limit(state: FrameState): FrameTrace['stopped'] {
  if (state.beams.some((beam) => beam.yielded)) return 'yield'
  if (state.nodes.some((node) => Math.abs(node.rotation[1]) >= 0.2)) return 'rotation'
}

function turn(setup: FrameSetup, { frame, spec, mass }: Strip, dt: number) {
  let state = frame.state()
  return (omega: number, alpha: number) => {
    const lateral = setup.driveSpeed * omega
    const next = frame.step(dt, {
      baseOmega: [0, -omega, 0],
      baseAlpha: [0, -alpha, 0],
      baseAcceleration: [0, 0, lateral],
    })
    // Sum absolute transverse momentum changes over the free nodes.
    let load = 0
    for (let i = 1; i <= segments; i++) {
      const relative = (next.nodes[i].velocity[2] - state.nodes[i].velocity[2]) / dt
      load += mass[i] * (lateral + alpha * spec.nodes[i].at[0] + relative)
    }
    state = next
    return { side: reading(state, 0, load), stopped: limit(state) }
  }
}

/** An unpowered carriage can translate along Z but its guide prevents yaw.
 * Solve for the unknown support acceleration and the contact force together.
 * M a + Σ mᵢ Δvᵢ,relative / dt = F. For the same dt and intact linear members,
 * the responses to a unit acceleration and force are constant. */
function carriage(
  setup: FrameSetup,
  { frame, spec, mass, fixedMass }: Strip,
  dt: number,
  sign: -1 | 1,
) {
  const tip = (force: number) => ({ node: segments, force: [0, 0, force] as const })
  const unitA = new FlexFrame(spec).step(dt, { baseAcceleration: [0, 0, 1] })
  const unitF = new FlexFrame(spec).step(dt, { loads: [tip(1)] })
  let inertia = fixedMass
  let fraction = 1
  for (let i = 1; i <= segments; i++) {
    inertia += mass[i] * (1 + unitA.nodes[i].velocity[2] / dt)
    fraction -= (mass[i] * unitF.nodes[i].velocity[2]) / dt
  }
  const travel = (dt * dt) / 2 + unitA.nodes[segments].displacement[2]
  const compliance = unitF.nodes[segments].displacement[2] + (travel * fraction) / inertia
  let mount = (sign * frameGap) / 2
  let speed = (-sign * setup.closingSpeed) / 2

  return () => {
    let reaction = 0
    let free = 0
    for (let i = 1; i <= segments; i++) {
      const probe = frame.contact(dt, { node: i, normal: [0, 0, 1] })
      reaction -= (2 * mass[i] * (probe.freeSpeed - probe.velocity[2])) / dt
      if (i === segments) free = probe.position[2] + dt * probe.freeSpeed
    }
    return {
      free: mount + dt * speed + free + (travel * reaction) / inertia,
      compliance,
      advance(force: number) {
        const acceleration = (reaction + sign * fraction * force) / inertia
        mount += dt * (speed + (dt * acceleration) / 2)
        speed += dt * acceleration
        const next = frame.step(dt, {
          baseAcceleration: [0, 0, acceleration],
          loads: [tip(sign * force)],
        })
        return { side: reading(next, mount, -fixedMass * acceleration), stopped: limit(next) }
      },
    }
  }
}

/** Average normal force over a tick. A spring that opens or closes partway
 * through the step must do work only over the compressed part of its travel.
 * With end gap = free + compliance × force, the average is monotone in the
 * opposite direction to force. Bracket that one scalar only on transitions. */
function contactForce(gap: number, free: number, compliance: number, skin: number) {
  if (gap >= 0 && free >= 0) return 0
  const midpoint = -(gap + free) / (2 / skin + compliance)
  if (gap <= 0 && free + compliance * midpoint <= 0) return midpoint
  let lo = 0,
    hi = skin * Math.max(-gap, -free)
  for (let i = 0; i < 42; i++) {
    const force = (lo + hi) / 2
    const end = free + compliance * force
    const depth = Math.max(0, -gap) + Math.max(0, -end)
    const fraction = depth === 0 ? 0 : depth / (Math.abs(gap) + Math.abs(end))
    if (force < 0.5 * skin * depth * fraction) lo = force
    else hi = force
  }
  return (lo + hi) / 2
}

function impact(setup: FrameSetup, a: Strip, b: Strip, dt: number) {
  const left = carriage(setup, a, dt, -1)
  const right = carriage(setup, b, dt, 1)
  let gap = frameGap
  let impulse = 0
  return (time: number) => {
    const x = left(),
      y = right()
    const normal = contactForce(gap, y.free - x.free, x.compliance + y.compliance, setup.skin)
    const one = x.advance(normal),
      two = y.advance(normal)
    gap = two.side.mount + two.side.flex - (one.side.mount + one.side.flex)
    impulse += normal * dt
    return {
      sample: {
        time,
        a: one.side,
        b: two.side,
        force: Math.max(0, -setup.skin * gap),
        impulse,
        yaw: 0,
        yawRate: 0,
      },
      stopped: one.stopped ?? two.stopped,
    }
  }
}

function turning(setup: FrameSetup, a: Strip, b: Strip, dt: number) {
  const left = turn(setup, a, dt)
  const right = turn(setup, b, dt)
  const frequency = Math.PI / setup.riseTime
  const omega = (t: number) =>
    setup.yawRate * 0.5 * (1 - Math.cos(Math.min(Math.PI, frequency * t)))
  return (time: number) => {
    const mid = time - dt / 2
    const ramp = Math.min(time, setup.riseTime)
    const yaw = setup.yawRate * (time - (ramp + Math.sin(frequency * ramp) / frequency) / 2)
    const speed = omega(mid)
    const alpha =
      mid > setup.riseTime ? 0 : setup.yawRate * 0.5 * frequency * Math.sin(frequency * mid)
    const one = left(speed, alpha),
      two = right(speed, alpha)
    return {
      sample: { time, a: one.side, b: two.side, force: 0, impulse: 0, yaw, yawRate: omega(time) },
      stopped: one.stopped ?? two.stopped,
    }
  }
}

export function frameTrial(setup: FrameSetup = frameDefaults, rate = frameRate): FrameTrace {
  validate(setup, rate)
  const a = strip(setup, setup.a)
  const b = strip(setup, setup.b)
  const clash = setup.mode === 'impact'
  const start = clash ? frameGap / 2 : 0
  const samples: FrameSample[] = [
    {
      time: 0,
      a: reading(a.frame.state(), -start, 0),
      b: reading(b.frame.state(), start, 0),
      force: 0,
      impulse: 0,
      yaw: 0,
      yawRate: 0,
    },
  ]
  const advance = (clash ? impact : turning)(setup, a, b, 1 / rate)
  const peak = { a: 0, b: 0, loadA: 0, loadB: 0, force: 0 }
  const trace: FrameTrace = { setup: { ...setup }, rate, samples, peak }
  for (let i = 1; i <= rate * duration; i++) {
    const { sample, stopped } = advance(i / rate)
    samples.push(sample)
    if (Math.abs(sample.a.flex) > Math.abs(samples[peak.a].a.flex)) peak.a = i
    if (Math.abs(sample.b.flex) > Math.abs(samples[peak.b].b.flex)) peak.b = i
    if (Math.abs(sample.a.load) > Math.abs(samples[peak.loadA].a.load)) peak.loadA = i
    if (Math.abs(sample.b.load) > Math.abs(samples[peak.loadB].b.load)) peak.loadB = i
    if (sample.force > samples[peak.force].force) peak.force = i
    if (stopped) {
      trace.stopped = stopped
      break
    }
  }
  return trace
}

/** Absolute peaks in SI. Each column can peak at a different time. */
export function frameSummary({ setup, rate, peak, samples, stopped }: FrameTrace) {
  const last = samples[samples.length - 1]
  function side(id: 'a' | 'b') {
    const stock = setup[id]
    const maxFlex = samples[peak[id]]
    const maxLoad = samples[id === 'a' ? peak.loadA : peak.loadB]
    return {
      stock,
      stripKg: structuralMaterials[stock].density * setup.length * setup.height * setup.thickness,
      flexM: Math.abs(maxFlex[id].flex),
      flexTimeS: maxFlex.time,
      clampN: Math.abs(maxLoad[id].load),
      clampTimeS: maxLoad.time,
      stressPa: samples.reduce((value, sample) => Math.max(value, sample[id].stress), 0),
    }
  }
  return {
    rate,
    durationS: last.time,
    stopped,
    a: side('a'),
    b: side('b'),
    contactN: samples[peak.force].force,
    contactTimeS: samples[peak.force].time,
    impulseNs: last.impulse,
    inContact: last.force > 0,
  }
}

export function frameCsv({ setup, samples, rate, stopped }: FrameTrace) {
  const rows = [
    'time_s,A_flex_m,B_flex_m,A_mount_m,B_mount_m,A_clamp_N,B_clamp_N,contact_N,impulse_N_s,yaw_rad,yaw_rad_s,A_stress_Pa,B_stress_Pa,mode,A_material,B_material,length_m,height_m,thickness_m,clamp_m,tip_kg,closing_m_s,cart_kg,skin_N_m,drive_m_s,target_rad_s,rise_s,rate_Hz,stop',
  ]
  const settings = [
    setup.mode,
    setup.a,
    setup.b,
    setup.length,
    setup.height,
    setup.thickness,
    setup.clamp,
    setup.tipMass,
    setup.closingSpeed,
    setup.cartMass,
    setup.skin,
    setup.driveSpeed,
    setup.yawRate,
    setup.riseTime,
    rate,
  ]
  for (const { time, a, b, force, impulse, yaw, yawRate } of samples) {
    rows.push(
      [
        time,
        a.flex,
        b.flex,
        a.mount,
        b.mount,
        a.load,
        b.load,
        force,
        impulse,
        yaw,
        yawRate,
        a.stress,
        b.stress,
        ...settings,
        stopped ?? '',
      ].join(','),
    )
  }
  return rows.join('\n')
}
