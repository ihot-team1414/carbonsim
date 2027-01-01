// FIRST 2022 game manual §§5–6 and FE-2022 sheets 3–5. View the field from
// the scoring table, with +X to the right and +Z towards the table.
import type { Alliance } from '../../shared/game'
import type { Base } from '../../shared/physics'
import { atan2, hypot } from '../../shared/physics/rigid/math'
import { cos, sin } from '../../shared/physics/rigid'
import type { Center } from '../../shared/sim'

export const inch = 0.0254
export const degree = Math.PI / 180
export const length = 648 * inch
export const width = 324 * inch
export const hub = { x: length / 2, z: width / 2 }
export const exits = [-24, 66, 156, 246].map((a) => a * degree)
// GE-22300 sheet 6. The 107 in footprint is between lower tunnels.
// The upper ramps overhang this edge on both sides.
export const endRadius = 53.5 * inch
export const wingRadius = endRadius + 13.61 * inch
export const fenders = exits.map((yaw) => yaw + Math.PI / 4)
export const fenderRadius = 33.875 * inch
export const fenderWidth = 46.125 * inch
export const mouths = {
  upper: { rim: 104 * inch, radius: 24 * inch, sensor: 2.12 },
  lower: { rim: 41 * inch, radius: 30.0625 * inch, sensor: 0.62 },
}
export type Goal = keyof typeof mouths
export const teams = ['blue', 'red'] as const
export const sign = (side: Alliance) => (side === 'blue' ? 1 : -1)
export const endX = (side: Alliance, x: number) => (side === 'blue' ? x : length - x)
export const endZ = (side: Alliance, z: number) => (side === 'blue' ? z : width - z)
export const turnEnd = (side: Alliance, yaw: number) => yaw + (side === 'blue' ? 0 : Math.PI)

export function along({ x, z }: Center, yaw: number, forward: number, right = 0): Center {
  return {
    x: x + forward * cos(yaw) - right * sin(yaw),
    z: z + forward * sin(yaw) + right * cos(yaw),
  }
}
export const radial = (yaw: number, distance: number, side = 0) => along(hub, yaw, distance, side)
export const distance = (a: Center, b: Center) => hypot(a.x - b.x, a.z - b.z)
export const bearing = (a: Center, b: Center) => atan2(b.z - a.z, b.x - a.x)
export const toHub = (a: Center) => bearing(a, hub)

// A flattened hexagon. Both the boundary tape and the referee use the same
// outside edges. Local X is outward from the Hub, local Z along the fender.
export const tarmac = [
  [33.875, -23.445],
  [84.75, -76.5],
  [118.66, -41.415],
  [118.66, 41.415],
  [84.75, 76.5],
  [33.875, 23.445],
].map(([x, z]) => ({ x: inch * x, z: inch * z }))

export const tarmacs = fenders.map((yaw, i) => ({
  yaw,
  side: i === 1 || i === 2 ? ('blue' as const) : ('red' as const),
  corners: tarmac.map((p) => radial(yaw, p.x, p.z)),
}))

// Two robots share one tarmac and a third starts in the other.
export function station(side: Alliance, lane: number) {
  const pad = tarmacs[side === 'blue' ? (lane === 2 ? 1 : 2) : lane === 2 ? 3 : 0]
  const at = radial(pad.yaw, 2.25, lane === 2 ? 0 : lane === 0 ? -0.61 : 0.61)
  const start: Base = { ...at, yaw: toHub(at) }
  return { pad, start }
}

export const rings = teams.flatMap((side) =>
  [99.75, 144.75, 212.25, 257.25, 347.25, 54.75].map((a) => ({
    side,
    ...radial(turnEnd(side, a * degree), 153 * inch),
  })),
)

export const terminalCut = 67.58 * inch
export const terminalAngle = 43.75 * degree
export function terminal(side: Alliance): Base {
  return {
    x: endX(side, terminalCut / 2),
    z: endZ(side, width - terminalCut / 2),
    yaw: turnEnd(side, -terminalAngle),
  }
}

export const hangarDepth = 128.75 * inch
export const hangarWidth = 116 * inch
export const truss = 12 * inch
export const rearLeg = hangarDepth - 120.75 * inch + truss / 2
export const frontLeg = hangarDepth - truss / 2
export const innerLeg = hangarWidth - truss / 2
export const outerLeg = hangarWidth - 108.25 * inch + truss / 2
export const hangarAxis = (innerLeg + outerLeg) / 2
export const pipe = 0.83 * inch
export const mat = 0.375 * inch

// Height is measured at the top of the powder coat. The low rung alone
// is measured from the field carpet rather than the protective mat.
export const rungs = {
  low: { x: 129 * inch, top: 48.75 * inch, points: 4 },
  mid: { x: 87 * inch, top: 60.25 * inch + mat, points: 6 },
  high: { x: 63 * inch, top: 75.625 * inch + mat, points: 10 },
  traversal: { x: 39 * inch, top: 91 * inch + mat, points: 15 },
}
export type Rung = keyof typeof rungs
