// FIRST 2018 Game Manual §3, FE-00041 sheets 3–4. All geometry below is in
// metres. X grows from the blue wall to red, Z to the blue driver's right.
import type { Alliance } from '../../shared/game'
import { draw } from '../../shared/sim/random'

export const inch = 0.0254
export const length = 648 * inch
export const width = 324 * inch
export const mid = length / 2
export const center = width / 2
export const sides = ['blue', 'red'] as const
export const signs = [-1, 1] as const
export type Sign = (typeof signs)[number]
export const forward = (side: Alliance) => (side === 'blue' ? 1 : -1)
export const fromWall = (side: Alliance, distance: number) =>
  side === 'blue' ? distance : length - distance
export const opposite = (side: Alliance) => (side === 'blue' ? 'red' : 'blue')

export const autoLine = 120 * inch
export const switchX = 168 * inch
export const fenceHalfX = 28 * inch
export const fenceHalfZ = 76.75 * inch
export const fenceHeight = 18.75 * inch
export const switchEdge = 72 * inch
export const scaleEdge = 90 * inch
export const trayHalfX = 24 * inch
export const trayHalfZ = 18 * inch
export const rim = 3.5 * inch
export const switchHeight = 9 * inch
export const scaleHeight = 60 * inch
export const platformHeight = 3.5 * inch
export const platformHalf = 52 * inch
export const platformDepth = 41.25 * inch
export const ramp = Math.sqrt((13 * inch) ** 2 - platformHeight ** 2)
export const outrigger = 62.53 * inch - ramp - platformDepth
export const cableHeight = 0.875 * inch
export const cableHalf = 1.5 * inch
export const cableStart = mid - outrigger - platformDepth - ramp
export const cableSide = center - platformHalf - ramp
export const towerFace = outrigger + 2 * inch
export const rungRadius = (1.66 * inch) / 2 // outside diameter of 1¼ in Schedule 40
export const rungD = towerFace + 8.25 * inch - rungRadius
export const rungTop = 84 * inch
export const bricks = platformHeight + 12 * inch
export const exchangeZ = (side: Alliance) => center - forward(side) * 29.38 * inch
export const portalX = 35 * inch
export const portalZ = 29.69 * inch
export const cubeWidth = 13 * inch
export const cubeHeight = 11 * inch
export const cubeMass = 3.25 * 0.45359237
export const duration = 150
export const autonomous = 15
export const endgame = duration - 30

// Both switches always have the same pattern in field coordinates. The scale
// is independent. The color on the positive-Z tray is blue when sign = +1.
export type Layout = { switch: Sign; scale: Sign }
export function assignments(seed: number): Layout {
  return {
    switch: draw(seed, 18112) < 0.5 ? -1 : 1,
    scale: draw(seed, 18120) < 0.5 ? -1 : 1,
  }
}
