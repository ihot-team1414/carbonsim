// Dimensions from FIRST's 2019 Game & Season Manual, §§4.1–4.10.
// Each opening has a frame with +X pointing out onto the carpet, +Y up.
import type { Alliance } from '../../shared/game'
import { cos, sin, turn, type Vec3 } from '../../shared/physics/rigid'
import { atan2 } from '../../shared/physics/rigid/math'

export const inch = 0.0254
export const length = 648 * inch
export const width = 324 * inch
export const middle = width / 2
export const ballRadius = 6.5 * inch
export const panelRadius = 9.625 * inch
export const bore = 3 * inch
export const thickness = 0.44 * inch
export const hatchHeight = 19 * inch
export const portHeight = 27.5 * inch
export const pitch = 28 * inch
export const hab = {
  low: 3 * inch,
  mid: 9 * inch,
  high: 22 * inch,
  step: 48 * inch,
  deck: 84 * inch,
  line: 95.5 * inch,
  half: 64 * inch,
  center: 24 * inch,
  lane: 44 * inch,
}
export const ship = {
  stern: length / 2 - 9 * inch,
  bow: length / 2 - 104.75 * inch,
  half: 27.875 * inch,
  span: 21.75 * inch,
  lip: 31.5 * inch,
  roof: 48 * inch,
  depth: 0.48,
}
export const rocket = {
  x: length / 2 - 96 * inch,
  edge: 27.5 * inch,
  depth: 19.625 * inch,
  half: 10.25 * inch,
  slope: (61.25 * Math.PI) / 180,
  height: 94 * inch,
  peak: 124 * inch,
}
export const stationZ = 25.72 * inch
export const sides = ['blue', 'red'] as const
export const wings = [-1, 1] as const
export type Wing = (typeof wings)[number]
export const direction = (side: Alliance) => (side === 'blue' ? 1 : -1)
export const fromWall = (side: Alliance, x: number) => (side === 'blue' ? x : length - x)
export const fromRail = (wing: Wing, z: number) => (wing < 0 ? z : width - z)
export type Point = { x: number; z: number }
export type Face = Point & { yaw: number }
export type Station = Face & { id: string; side: Alliance; wing: Wing }
export type Bay = Station & {
  craft: 'ship' | 'rocket'
  level: number
  /** Rockets share a port and a pair of inclined floors at each height. */
  port: Face
  /** Towards the end wall or towards midfield. */
  end: Wing
  /** Fixed white covers score no hatch points. */
  blank: boolean
}

export function offset(f: Face, out: number, across = 0): Point {
  return {
    x: f.x + out * cos(f.yaw) - across * sin(f.yaw),
    z: f.z + out * sin(f.yaw) + across * cos(f.yaw),
  }
}
export function point(f: Face, out: number, y: number, across = 0): Vec3 {
  const { x, z } = offset(f, out, across)
  return [x, y, z]
}
export function local(f: Face, p: Point) {
  const dx = p.x - f.x,
    dz = p.z - f.z
  return { out: dx * cos(f.yaw) + dz * sin(f.yaw), across: dz * cos(f.yaw) - dx * sin(f.yaw) }
}
export const heading = (yaw: number) => turn([0, 1, 0], -yaw)
export const panelY = (bay: Bay) => hatchHeight + pitch * bay.level
export const portY = (bay: Bay) =>
  bay.craft === 'ship' ? ship.lip : portHeight + pitch * bay.level
export const rocketId = (side: Alliance, wing: Wing) =>
  side + '-rocket-' + (wing < 0 ? 'north' : 'south')

export const bays: Bay[] = []
export const stations: Station[] = []
for (const side of sides) {
  const d = direction(side)
  for (const wing of wings) {
    const name = side + '-' + (wing < 0 ? 'north' : 'south')
    stations.push({
      id: name + '-station',
      side,
      wing,
      x: fromWall(side, 0.13),
      z: fromRail(wing, stationZ),
      yaw: d === 1 ? 0 : Math.PI,
    })
    // Front bays face the HAB, while the other three face the same rail.
    const front = {
      x: fromWall(side, ship.bow),
      z: middle + (wing * ship.span) / 2,
      yaw: d === 1 ? Math.PI : 0,
    }
    bays.push({
      ...front,
      id: name + '-bow',
      side,
      wing,
      craft: 'ship',
      level: 0,
      port: front,
      end: -1,
      blank: false,
    })
    for (let i = 0; i < 3; i++) {
      const face = {
        x: fromWall(side, ship.bow + 40.5 * inch + i * ship.span),
        z: middle + wing * ship.half,
        yaw: (wing * Math.PI) / 2,
      }
      bays.push({
        ...face,
        id: name + '-ship-' + i,
        side,
        wing,
        craft: 'ship',
        level: 0,
        port: face,
        end: 1,
        blank: i !== 0,
      })
    }
    const port = {
      x: fromWall(side, rocket.x),
      z: fromRail(wing, rocket.edge),
      yaw: (-wing * Math.PI) / 2,
    }
    const halfWidth = rocket.half + (rocket.depth * cos(rocket.slope)) / sin(rocket.slope) / 2
    for (const end of wings) {
      const face = {
        x: port.x + end * d * halfWidth,
        z: fromRail(wing, rocket.edge - rocket.depth / 2),
        yaw: atan2(-wing * cos(rocket.slope), end * d * sin(rocket.slope)),
      }
      for (let level = 0; level < 3; level++)
        bays.push({
          ...face,
          id: rocketId(side, wing) + '-' + (end < 0 ? 'home' : 'far') + '-' + level,
          side,
          wing,
          craft: 'rocket',
          level,
          port,
          end,
          blank: false,
        })
    }
  }
}
