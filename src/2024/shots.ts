// What a robot's own software expects of its shooter: how to aim, and how
// likely a shot is to fit. The engine never reads any of it. Every number that
// describes a Note's flight was measured in the engine by tools/2024/shots.ts.
import { gravity } from '../../shared/physics/rigid'
import { segmentDistanceSquared } from '../../shared/planning'
import type { Body } from '../../shared/physics'
import { draw } from '../../shared/sim'
import { robot2024 as cad, SHOOTER } from './calibration'
import {
  AMPS,
  NOTE_HEIGHT,
  NOTE_RADIUS,
  POST_HALF,
  SPEAKERS,
  STAGES,
  TRUSS_FEET,
  X,
  sides,
  type Alliance,
  type XZ,
} from './field'
import { pieces } from './pieces'
import type { Aim, ShotSolution } from './types'

export { SHOOTER }
const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt } = Math
const tube = NOTE_HEIGHT / 2
const ring = NOTE_RADIUS - tube // middle of the foam
/** Air slows a Note by this share of its speed for each metre. */
const drag = pieces.note.drag! / pieces.note.mass
type Point3 = XZ & { y: number }
type Table = readonly (readonly [number, number])[]
export type Flying = Point3 & { vx: number; vy: number; vz: number }

/** Straight lines between measured points, held level past either end. */
function read(table: Table, x: number) {
  let i = 1
  while (i < table.length - 1 && x > table[i][0]) i++
  const [a, p] = table[i - 1],
    [b, q] = table[i]
  return p + (q - p) * min(1, max(0, (x - a) / (b - a)))
}

// Flywheel tread speed to the speed of the Note, m/s.
const exits: Table = [
  [0, 0],
  [3, 2.72],
  [4.9, 4.62],
  [7, 6.67],
  [9.1, 8.78],
  [10.5, 10.33],
  [11.2, 10.96],
  [12, 11.82],
]
// A Note leaves this much steeper than the shooter stands, rad.
const lift = 0.007
// Two ways to throw a pass: flat, or high enough to go over a Stage. Each has the
// flywheel speed against how far off the Note comes to rest, measured from the
// middle of a standing robot, and against its time in the air.
type Arc = { pitch: number; reaches: Table; treads: Table; airtime: Table }
const arc = (degrees: number, rows: readonly (readonly [number, number, number])[]): Arc => ({
  pitch: (degrees * PI) / 180,
  reaches: rows.map(([tread, far]) => [tread, far]),
  treads: rows.map(([tread, far]) => [far, tread]),
  airtime: rows.map(([tread, , seconds]) => [tread, seconds]),
})
export const flat = arc(38, [
  [3, 1.4, 0.53],
  [4.9, 2.85, 0.71],
  [7, 4.85, 0.93],
  [9.1, 7.2, 1.13],
  [11.2, 9.65, 1.34],
  [12, 10.6, 1.42],
])
export const lob = arc(55, [
  [7, 4.4, 1.2],
  [9.1, 6.5, 1.46],
  [11.2, 8.7, 1.73],
  [12, 9.5, 1.85],
])
/** Rotate a point of the CAD pose with the shooter. */
export function onShooter([px, py]: readonly number[], pitch: number): [number, number] {
  const [x, y] = cad.shooterPivot
  const dx = px - x,
    dy = py - y,
    a = pitch - cad.pitch
  return [x + dx * cos(a) + dy * sin(a), y - dx * sin(a) + dy * cos(a)]
}

export type Error3 = { yaw: number; pitch: number; speed: number }
const perfect: Error3 = { yaw: 0, pitch: 0, speed: 0 }
/** A Note as it should leave the last flywheels. */
export function leaving(b: Body, pitch: number, tread: number, e: Error3 = perfect): Flying {
  const [x, y] = onShooter(cad.exit, pitch)
  const dx = x * cos(b.yaw),
    dz = x * sin(b.yaw)
  const yaw = b.yaw + PI + e.yaw,
    up = pitch + lift + e.pitch,
    speed = read(exits, tread) * (1 + e.speed)
  return {
    x: b.x + dx,
    y,
    z: b.z + dz,
    vx: b.vx - b.omega * dz + speed * cos(up) * cos(yaw),
    vy: speed * sin(up),
    vz: b.vz + b.omega * dx + speed * cos(up) * sin(yaw),
  }
}
/** Move a flying Note on through the air. */
export function fly(n: Flying, dt: number) {
  const k = drag * hypot(n.vx, n.vy, n.vz)
  const ax = -k * n.vx,
    ay = -k * n.vy - gravity,
    az = -k * n.vz
  n.x += dt * (n.vx + (dt * ax) / 2)
  n.y += dt * (n.vy + (dt * ay) / 2)
  n.z += dt * (n.vz + (dt * az) / 2)
  n.vx += dt * ax
  n.vy += dt * ay
  n.vz += dt * az
}

// The opening slants up from the wall to the hood's front edge.
function opening(side: Alliance) {
  const goal = SPEAKERS[side]
  return { goal, slope: ((side === 'blue' ? 1 : -1) * goal.height) / goal.depth }
}
const step = 0.02
/** Where a flight comes up through the plane of the opening, if it does. */
function crossing(n: Flying, side: Alliance) {
  const { goal, slope } = opening(side)
  const over = (p: Point3) => p.y - goal.y - slope * (p.x - goal.x)
  const toward = side === 'blue' ? -1 : 1
  let t = 0,
    gap = over(n)
  if (gap >= 0) return
  for (; t < 0.7; t += step) {
    const last = { ...n }
    fly(n, step)
    const now = over(n)
    if (now >= 0) {
      const f = gap / (gap - now)
      for (const k of ['x', 'y', 'z'] as const) n[k] = last[k] + f * (n[k] - last[k])
      return { at: n, time: t + f * step, normal: n.vy - slope * n.vx }
    }
    if ((n.vy < 0 && now < gap) || (n.x - X(side, 0)) * toward > 0) return
    gap = now
  }
}

/** Reach of a flat ring that flies along its own plane, square to a direction. */
function extent(n: Flying, x: number, y: number, z: number) {
  const level = hypot(n.vx, n.vz),
    speed = hypot(level, n.vy)
  const c = n.vx / level,
    s = n.vz / level
  const along = x * c + z * s,
    across = z * c - x * s
  return ring * hypot(across, (along * level) / speed + (y * n.vy) / speed) + tube * hypot(x, y, z)
}

/** Whether a shot should pass cleanly through the Speaker's opening. */
export function clearSpeaker(b: Body, side: Alliance, pitch: number, tread: number, e?: Error3) {
  const shot = leaving(b, pitch, tread, e)
  const start = { ...shot }
  const hit = crossing(shot, side)
  if (!hit || hit.normal <= 0) return false
  const { goal, slope } = opening(side)
  const u = shot.vx / hit.normal,
    v = shot.vz / hit.normal
  if (
    slope * shot.vx >= 0 ||
    abs(shot.x - goal.x) + extent(shot, 1 + slope * u, -u, 0) > goal.depth / 2 ||
    abs(shot.z - goal.z) + extent(shot, slope * v, -v, 1) > goal.width / 2
  )
    return false
  // A Stage leg stands in some lines.
  const dx = shot.x - start.x,
    dz = shot.z - start.z,
    far = hypot(dx, dz)
  return TRUSS_FEET.every((foot) => {
    const along = ((foot.x - start.x) * dx + (foot.z - start.z) * dz) / far
    if (along < 0 || along > far) return true
    return (
      abs((foot.x - start.x) * dz - (foot.z - start.z) * dx) / far > NOTE_RADIUS + 1.5 * foot.half
    )
  })
}

/** Where a robot squares up to the Amp, just clear of its wall. */
export const ampDock = (side: Alliance) => ({ x: AMPS[side].x, z: 0.6 })
/** Its middle once the bumper is on that wall, where it deposits. */
export const ampWall = cad.halfWidth
/** Bumper on the wall, shooter past vertical, flywheels slow. */
const deposit = { pitch: (107 * PI) / 180, speed: 2.9 }
// Farther out, or off to one side, the Note lands on the frame.
const ampReach = { across: 0.1, out: 0.035, turn: 0.06 }

// A Note shot from farther than this drops too much to reach the opening, and
// from closer it meets the hood.
const speakerRange = { nearest: 1.1, farthest: 3.3 }
const speakerTread = 10.5

// Leave room between successive pickups. Remember previous launches
// while the landing spots are outside the robot's camera range.
export const stagingSpots = (side: Alliance) =>
  [
    [2.66, 1.3],
    [2.26, 2.33],
    [2.91, 2.98],
  ].map(([x, z]) => ({ x: X(side, x), z }))

/** Chassis heading, shooter elevation and flywheel speed for a target from a
 *  moving robot. A pass aims at the place where the Note should come to rest. */
export function solveShot(
  robot: Body,
  side: Alliance,
  target: Aim = 'speaker',
  passTarget?: XZ,
): ShotSolution {
  if (target === 'amp') {
    const dock = ampDock(side)
    const yaw = -PI / 2
    return {
      yaw,
      ...deposit,
      time: 0.35,
      reachable:
        abs(robot.x - dock.x) < ampReach.across &&
        robot.z - ampWall < ampReach.out &&
        abs(atan2(sin(robot.yaw - yaw), cos(robot.yaw - yaw))) < ampReach.turn,
    }
  }
  return target === 'pass'
    ? passShot(robot, passTarget ?? stagingSpots(side)[0])
    : speakerShot(robot, side)
}

// The legs, spokes and core of a Stage, with room for a Note. The engine's own
// solids decide what a pass really hits.
const room = NOTE_RADIUS + 0.03
function hitsStage(n: Flying) {
  return sides.some((side) => {
    const { center, posts } = STAGES[side]
    const near = hypot(n.x - center.x, n.z - center.z)
    if (near > 2.1 || n.y > 2.3) return false
    if (near < 0.62 + room && n.y > 0.5) return true
    return posts.some((post) => {
      if (n.y < 2.1 && hypot(n.x - post.x, n.z - post.z) < POST_HALF + room) return true
      return (
        abs(n.y - 1.77) < 0.15 + room &&
        segmentDistanceSquared(n.x, n.z, post.x, post.z, center.x, center.z) < (0.15 + room) ** 2
      )
    })
  })
}
function throwAt(b: Body, goal: XZ, { pitch, reaches, treads, airtime }: Arc): ShotSolution {
  let time = 1,
    dx = 0,
    dz = 0,
    speed = 0
  for (let i = 0; i < 4; i++) {
    // The Note keeps the robot's own speed while it is in the air.
    dx = goal.x - b.x - b.vx * time
    dz = goal.z - b.z - b.vz * time
    speed = read(treads, hypot(dx, dz))
    time = read(airtime, speed)
  }
  const range = hypot(dx, dz),
    yaw = atan2(-dz, -dx)
  let reachable = range > reaches[0][1] - 0.1 && range < reaches[reaches.length - 1][1] + 0.1
  if (reachable) {
    const n = leaving({ ...b, yaw }, pitch, speed)
    for (let t = 0; t < time && reachable; t += 0.03) {
      fly(n, 0.03)
      reachable = !hitsStage(n)
    }
  }
  return { yaw, pitch, speed, time, reachable }
}
function passShot(b: Body, goal: XZ) {
  const first = throwAt(b, goal, flat)
  if (first.reachable) return first
  const high = throwAt(b, goal, lob)
  return high.reachable ? high : first
}

// Open carpet in front of the Speaker, and beside the Stage on the Source side.
const homeMarks: readonly (readonly [number, number])[] = [
  [2.66, 1.3],
  [2.26, 2.33],
  [2.91, 2.98],
  [2.9, 5.1],
  [3.9, 1.2],
]
/** Where to send a pass that a partner wants at `goal`, if a Stage stands in the
 *  way from here: the nearest place to it that this shooter can reach. */
export function passMark(b: Body, side: Alliance, goal: XZ): XZ {
  if (passShot(b, goal).reachable) return goal
  const off = (p: XZ) => hypot(p.x - goal.x, p.z - goal.z)
  const marks =
    X(side, goal.x) < 5.6
      ? homeMarks.map(([x, z]) => ({ x: X(side, x), z }))
      : [-1, 1].map((way) => ({ x: goal.x, z: goal.z + way }))
  return marks.sort((p, q) => off(p) - off(q)).find((mark) => passShot(b, mark).reachable) ?? goal
}

function speakerShot(b: Body, side: Alliance): ShotSolution {
  const { goal } = opening(side)
  const range = hypot(b.x - goal.x, b.z - goal.z)
  const speed = speakerTread
  let yaw = atan2(b.z - goal.z, b.x - goal.x),
    pitch = atan2(goal.y - 0.3, range),
    time = range / 8
  // Aim, look where that goes, and correct. Steep and close takes the most turns.
  for (let i = 0; i < 6; i++) {
    const shot = leaving({ ...b, yaw }, pitch, speed)
    const ux = goal.x - shot.x,
      uz = goal.z - shot.z,
      far = hypot(ux, uz)
    let t = 0
    const along = (n: Flying) => ((n.x - goal.x) * ux + (n.z - goal.z) * uz) / far
    let gap = along(shot)
    while (gap < 0 && t < 0.8) {
      fly(shot, step)
      t += step
      gap = along(shot)
    }
    const back = gap / max(1, (shot.vx * ux + shot.vz * uz) / far)
    time = t - back
    const dx = shot.x - back * shot.vx - goal.x,
      dz = shot.z - back * shot.vz - goal.z
    const high = shot.y - back * shot.vy - goal.y,
      wide = (dz * ux - dx * uz) / far
    yaw -= wide / max(0.6, far)
    pitch -= (high * cos(pitch) ** 2) / max(0.6, far)
    pitch = min(1.3, max(0.1, pitch))
    if (abs(high) < 0.004 && abs(wide) < 0.004) break
  }
  const { low, high } = SHOOTER
  return {
    yaw,
    pitch: max(low, min(high, pitch)),
    speed,
    time,
    reachable:
      range > speakerRange.nearest &&
      range < speakerRange.farthest &&
      pitch > low &&
      pitch < high &&
      clearSpeaker({ ...b, yaw }, side, pitch, speed),
  }
}

// How far a Note strays from its aim. The first part is how an uneven ring
// leaves the flywheels in the engine. The pilot knows it only as an average.
const scatter: Error3 = { yaw: 0.045, pitch: 0.007, speed: 0.03 }
// The rest is error in the robot's own estimate of where it stands and how its
// joints and wheels are set. An estimate. A pilot trusts it less while the robot
// moves or has just been hit.
const sensing: Error3 = { yaw: 0.012, pitch: 0.006, speed: 0.008 }
const jolt = (b: Body, impact: number, precision: number) =>
  (1 + 0.15 * hypot(b.vx, b.vz) + 0.26 * abs(b.omega) + min(1.5, impact / 28)) / precision

/** Errors in one robot's readings of its heading, shooter and wheels for one
 *  possession. Nothing that aims can look at them. */
export function sampleError(seed: number, channel: number, precision = 1): Error3 {
  const normal = (offset: number) => {
    const r = sqrt(-2 * Math.log(1 - draw(seed, channel + offset)))
    return max(-3, min(3, r * cos(2 * PI * draw(seed, channel + offset + 1)))) / precision
  }
  return {
    yaw: normal(0) * sensing.yaw,
    pitch: normal(2) * sensing.pitch,
    speed: normal(4) * sensing.speed,
  }
}

/** How many of eight shots, each off by a typical error, would still fit. It
 *  tells a pilot how safe a spot is and is not a probability. */
export function shotMargin(
  b: Body,
  side: Alliance,
  sol: ShotSolution,
  impact: number,
  precision = 1,
) {
  if (!sol.reachable) return 0
  const size = jolt(b, impact, precision)
  const spread = (k: keyof Error3) => hypot(scatter[k], sensing[k] * size)
  const yaw = spread('yaw'),
    pitch = spread('pitch'),
    speed = spread('speed')
  const aligned = { ...b, yaw: sol.yaw }
  let clear = 0
  for (let i = 0; i < 8; i++)
    if (
      clearSpeaker(aligned, side, sol.pitch, sol.speed, {
        yaw: (i & 1 ? 1 : -1) * yaw,
        pitch: (i & 2 ? 1 : -1) * pitch,
        speed: (i & 4 ? 1 : -1) * speed,
      })
    )
      clear++
  return clear
}

// A Note that lands on its edge loses most of its speed, then slides flat. Its
// travel from first touch to rest grows with the square of its speed there.
const slide = 0.017 // s²/m
const settle = 0.08 // s for each m/s
/** Where and when a flying Note will have come to rest on open carpet. */
export function landingFromVelocity(b: Point3, vx: number, vy: number, vz: number) {
  const speed = hypot(vx, vz)
  if (speed < 1.2 || speed > 13) return
  const n = { ...b, vx, vy, vz }
  let t = 0
  while (n.y > NOTE_RADIUS * 0.5 && t < 2.5) {
    fly(n, step)
    t += step
  }
  if (t >= 2.5) return
  const level = hypot(n.vx, n.vz)
  return {
    x: n.x + n.vx * level * slide,
    z: n.z + n.vz * level * slide,
    seconds: t + level * settle,
  }
}
/** The same from two camera fixes of its middle, `dt` apart. */
export function freeLanding(a: Point3, b: Point3, dt: number) {
  const vx = (b.x - a.x) / dt,
    vz = (b.z - a.z) / dt
  return landingFromVelocity(b, vx, (b.y - a.y) / dt - (gravity * dt) / 2, vz)
}
