// Deep cage, already latched. Keep the side elevation in the drawing's units
// (inches, degrees and pounds). See docs/2025/cage.md for the load assumptions.
import design from './design.json'

export type CagePoint = readonly [x: number, height: number]
export type CageRobot = { massLb: number; xIn: number; heightIn: number }
export const cageRobot: Readonly<CageRobot> = {
  massLb: design.mass_lb,
  xIn: design.cg[0],
  heightIn: design.cg[2],
}

const { abs, acos, asin, atan2, cos, hypot, min, max, sin } = Math
const deg = Math.PI / 180
const {
  chassis,
  joints: { climber },
} = design
const [pivotX, pivotH] = climber.pivot
const [bottom, top] = chassis.bumper_z
const nose = chassis.length_x / 2 + chassis.bumper
const wheelRadiusIn = chassis.wheel_diameter / 2
const axles = chassis.wheel_centres.map(([x]) => x)
const rear = min(...axles),
  front = max(...axles)
const feet = [
  [rear, wheelRadiusIn, wheelRadiusIn],
  [front, wheelRadiusIn, wheelRadiusIn],
  [-nose, bottom, 0],
  [nose, bottom, 0],
] as const

// 44327ab, tools/2025/physics/cage.py and src/2025/field.ts. The near
// and far pipes are 3 in either side of the eye in this projection.
const pipeRadiusIn = 0.6575,
  half = 3,
  cageLb = 21
const base = 3.13,
  pipeLength = 27.1 - base,
  eyeAboveBase = 26.24
const eyeHeight = base + eyeAboveBase
const cageComHeight = 13,
  eyeToCom = eyeAboveBase - cageComHeight
const edgeRadiusIn = 1,
  saddleRadiusIn = climber.saddle_radius
const props = [
  { name: 'bumper', x: -nose + edgeRadiusIn, h: top - edgeRadiusIn, radius: edgeRadiusIn },
  { name: 'saddle', x: climber.saddle[0], h: climber.saddle[1], radius: saddleRadiusIn },
] as const

/** Cross tube centre in the robot frame. The arms pull from 129° out to 0°. */
export function cageArmPin(armDeg: number): CagePoint {
  const angle = (climber.home_from_vertical + armDeg) * deg
  return [pivotX - climber.arm * sin(angle), pivotH - climber.arm * cos(angle)]
}

const latchHeight = cageArmPin(climber.out)[1] - base
const rise = eyeAboveBase - latchHeight
const across = climber.pin_to_pipe + half

// Least relative lean that clears both round props. A prop may push the
// pipes away but cannot pull them into this tangent.
function tangent([x, h]: CagePoint) {
  const angle = (p: (typeof props)[number]) =>
    atan2(x - p.x, h - p.h) +
    asin((pipeRadiusIn + p.radius - climber.pin_to_pipe) / hypot(x - p.x, h - p.h))
  const bumper = angle(props[0]),
    saddle = angle(props[1])
  return bumper > saddle ? { prop: props[0], lean: bumper } : { prop: props[1], lean: saddle }
}

// For a given relative lean, try the freely hanging pitch. Where the carpet
// prevents it, stop at the first wheel or bumper and balance about the eye.
function balance([px, ph]: CagePoint, lean: number, robot: CageRobot) {
  const u = sin(lean),
    v = cos(lean)
  const ex = px - across * v + rise * u
  const eh = ph + across * u + rise * v
  // First moments relative to the eye, before the robot pitches nose down.
  const mx = robot.massLb * (robot.xIn - ex) - cageLb * eyeToCom * u
  const mh = robot.massLb * (robot.heightIn - eh) - cageLb * eyeToCom * v
  const free = atan2(mx, -mh)
  let pitch = free,
    groundLbf = 0
  for (const [x, h, radius] of feet) {
    const dx = x - ex,
      down = eh - h,
      room = eyeHeight - radius
    // The wheel centre has to stay one whole radius above the carpet.
    if (dx * sin(free) + down * cos(free) <= room) continue
    const reach = hypot(dx, down)
    if (reach <= room) continue // Tangency within roundoff leaves the carpet unloaded.
    const limit = max(0, atan2(abs(dx), down) - acos(room / reach))
    if (limit >= abs(pitch)) continue
    pitch = Math.sign(free) * limit
    const contactX = dx * cos(pitch) - down * sin(pitch)
    groundLbf = (mx * cos(pitch) + mh * sin(pitch)) / contactX
  }
  // Moment on the cage about the latch on the near pipe. The vertical
  // chain carries the cage and only the part of the robot off the floor.
  const tilt = pitch + lean
  const latchX = half * cos(tilt) - rise * sin(tilt)
  const moment = cageLb * eyeToCom * sin(tilt) - (robot.massLb - groundLbf) * latchX
  return { lean, pitch, groundLbf, moment }
}

function settle(pin: CagePoint, robot: CageRobot) {
  const { lean, prop } = tangent(pin)
  const held = balance(pin, lean, robot)
  if (held.moment >= 0) {
    const lever = (pin[0] - prop.x) * sin(lean) + (pin[1] - prop.h) * cos(lean)
    return { ...held, prop, propLbf: held.moment / lever }
  }

  // No compressive solution at the tangent. Swivel the cage until its
  // moment vanishes, or until both axles meet the carpet. At either a pair
  // of axles or a wheel/bumper handoff the floor reaction can split.
  let lo = lean
  const level = asin(min(1, (eyeHeight - pin[1]) / hypot(across, rise))) - atan2(rise, across)
  const fullLoad = atan2(robot.massLb * half, robot.massLb * rise + cageLb * eyeToCom)
  let hi = min(level, fullLoad)
  if (hi < lo) throw new RangeError('No upright equilibrium on the cage props')
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (balance(pin, mid, robot).moment < 0) lo = mid
    else hi = mid
  }
  const state = balance(pin, lo, robot)
  const pitch = abs(state.pitch) < 1e-12 ? 0 : state.pitch
  const tilt = lo + pitch
  const lifted = (cageLb * eyeToCom * sin(tilt)) / (half * cos(tilt) - rise * sin(tilt))
  return { lean: lo, pitch, groundLbf: robot.massLb - lifted, prop: null, propLbf: 0 }
}

export type CagePull = ReturnType<typeof cagePull>

/**
 * Static equilibrium from just latched (0) to fully pulled (1). All returned
 * points are in world inches, +X forward, +height up, eye over X=0. The
 * normal loads and their arm torque are totals across the pair of pipes.
 */
export function cagePull(progress = 1, changes: Partial<CageRobot> = {}) {
  const robot = { ...cageRobot, ...changes }
  const { massLb, xIn, heightIn } = robot
  if (
    ![progress, massLb, xIn, heightIn].every(Number.isFinite) ||
    progress < 0 ||
    progress > 1 ||
    massLb <= 0 ||
    heightIn < 0 ||
    xIn < rear ||
    xIn > front
  )
    throw new RangeError(
      'Use 0–1 progress, positive robot mass and a centre of mass over the wheels',
    )
  const armDeg = climber.out * (1 - progress)
  const localPin = cageArmPin(armDeg)
  const { pitch, lean, groundLbf, prop, propLbf } =
    progress === 0
      ? { pitch: 0, lean: 0, groundLbf: massLb, prop: null, propLbf: 0 }
      : settle(localPin, robot)
  if (abs(pitch) > Math.PI / 2 || !(groundLbf >= 0 && groundLbf <= massLb && propLbf >= 0))
    throw new RangeError('No upright equilibrium with compressive contacts')
  const support = groundLbf === 0 ? 'free' : pitch === 0 ? 'wheels' : 'ground'
  const tilt = pitch + lean
  // Height above the cage base, offset from the near pipe toward the far one.
  const cage = (up: number, back: number): CagePoint => [
    (up - eyeAboveBase) * sin(tilt) - (back - half) * cos(tilt),
    eyeHeight + (up - eyeAboveBase) * cos(tilt) + (back - half) * sin(tilt),
  ]
  const pin = cage(latchHeight, -climber.pin_to_pipe)
  const body = (x: number, h: number): CagePoint => [
    pin[0] + (x - localPin[0]) * cos(pitch) + (h - localPin[1]) * sin(pitch),
    pin[1] - (x - localPin[0]) * sin(pitch) + (h - localPin[1]) * cos(pitch),
  ]
  const robotCom = body(xIn, heightIn),
    cageCom = cage(cageComHeight, half)
  const total = massLb + cageLb
  const com: CagePoint = [
    (robotCom[0] * massLb + cageCom[0] * cageLb) / total,
    (robotCom[1] * massLb + cageCom[1] * cageLb) / total,
  ]
  const wheels = [body(rear, wheelRadiusIn), body(front, wheelRadiusIn)] as const
  const bumper = [
    body(-nose, bottom),
    body(nose, bottom),
    body(nose, top),
    body(-nose, top),
  ] as const
  const lows = feet.map(([x, h, radius]): CagePoint => {
    const [cx, ch] = body(x, h)
    return [cx, ch - radius]
  })
  const low = lows.reduce((a, b) => (a[1] <= b[1] ? a : b))
  const clearanceIn = groundLbf ? 0 : max(0, low[1])
  const lowest: CagePoint = [low[0], clearanceIn]
  // Only a pair of contacts needs a centre of pressure calculation. At
  // lift-off a single reaction approaches zero and dividing by it loses X.
  const contacts = lows.filter(([, h]) => abs(h) < 1e-9)
  let groundPoint: CagePoint | null = null
  if (groundLbf) {
    const x = contacts.length > 1 ? (com[0] * total) / groundLbf : low[0]
    groundPoint = [x, 0]
  }

  // Same load convention as cage.py. Axial friction is a separate demand.
  const lifted = massLb - groundLbf
  const earsLbf = propLbf + lifted * sin(tilt)
  const slideLbf = abs(lifted * cos(tilt))
  const grip = slideLbf ? slideLbf / (abs(earsLbf) + propLbf) : 0
  const lever = (localPin[0] - pivotX) * sin(lean) + (localPin[1] - pivotH) * cos(lean)
  const torqueInLb = abs(lever * earsLbf)
  return {
    progress,
    armDeg,
    pitchDeg: pitch / deg,
    leanDeg: lean / deg,
    support,
    prop: prop?.name ?? null,
    clearanceIn,
    groundLbf,
    chainLbf: total - groundLbf,
    earsLbf,
    propLbf,
    torqueInLb,
    slideLbf,
    grip,
    origin: body(0, 0),
    pivot: body(pivotX, pivotH),
    pin,
    latch: cage(latchHeight, 0),
    saddle: body(props[1].x, props[1].h),
    edge: body(props[0].x, props[0].h),
    eye: cage(eyeAboveBase, half),
    near: [cage(0, 0), cage(pipeLength, 0)] as const,
    far: [cage(0, 2 * half), cage(pipeLength, 2 * half)] as const,
    robotCom,
    cageCom,
    com,
    wheels,
    bumper,
    lowest,
    groundPoint,
    wheelRadiusIn,
    pipeRadiusIn,
    saddleRadiusIn,
    edgeRadiusIn,
  } as const
}
