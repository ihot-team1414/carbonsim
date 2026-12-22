import type * as T from 'three'
import { H, L1, L2, STEP, GRID, HIGH_X, HIGH_Z, LOW_X, LOW_Z, CONE_Z, CUBE_Z } from '../motion'
import { staticShadows } from '../../../shared/view/shadows'
import {
  group,
  physical,
  box,
  cylinder,
  batch,
  shadow,
  steel,
  black,
  blue,
  assembly,
} from './model'
import { createField } from './field'
import { gamePiece } from './gamePiece'
export function gridDetails(g: T.Group) {
  const tape = physical(0x1d4489, 0, 0.68)
  const mat = physical(0x5a6470, 0.11, 0.96)
  const s = shadow(g, 2.34, 2.65, 0.36, 0.003)
  s.position.x = 0.728
  batch(g, (parts) => {
    box(parts, tape, -0.024, 0.002, 0, 0.051, 0.003, 3 * STEP)
    for (let i = -1; i < 2; i++) {
      const z = STEP * i
      box(parts, mat, 0.18, 0.004, z, 0.35, 0.007, 0.463)
      if (i === 0) continue
      for (const [u, h] of [
        [0.577, 0.861],
        [1.009, 1.166],
      ]) {
        cylinder(parts, black, u, h, z, 0.022, 0.007, 'y')
        for (let j = 0; j < 2; j++)
          cylinder(parts, steel, u, 0.135 + j * 0.042, z, 0.025, 0.015, 'y')
      }
    }
  })
}

export function carbonRig(scene: T.Scene) {
  const base = group(scene),
    mount = group(base, 0, H),
    upper = group(mount),
    lower = group(upper, L1),
    hand = group(lower, L2),
    field = group(scene, GRID)
  const high = group(scene, HIGH_X, 0, HIGH_Z),
    low = group(scene, LOW_X, 0, LOW_Z)
  low.rotation.y = Math.PI / 2
  const robot = assembly({ base, upper, lower, hand, field, high, low })
  const fence = physical(0x374352, 0.5, 0.5)
  batch(low, (parts) => {
    for (let j = 0; j < 25; j++)
      box(parts, fence, 0.006, 1.302, -0.35 - j * 0.078, 0.008, 1.45, 0.005)
    for (let j = 0; j < 16; j++)
      box(parts, fence, 0.005, 0.58 + j * 0.092, -1.3, 0.009, 0.005, 1.94)
    for (let j = 0; j < 11; j++)
      box(parts, fence, 0.006, 1.174 + j * 0.081, 0.01, 0.008, 0.004, 0.61)
    for (let j = 0; j < 7; j++)
      box(parts, fence, 0.007, 1.59, -0.25 + j * 0.085, 0.008, 0.85, 0.005)
    for (const z of [0.284, -0.284]) box(parts, blue, 0.02, 0.922, z, 0.035, 0.456, 0.018, 0.006)
    box(parts, blue, 0.02, 0.683, 0, 0.035, 0.024, 0.585, 0.006)
  })
  for (const z of [0, 1.654]) box(high, blue, -0.013, 0.928, z, 0.026, 0.027, 0.353, 0.004)
  shadow(high, 1.46, 3.34, 0.3).position.set(-0.242, 0.005, 0.794)
  shadow(low, 1.46, 3.19, 0.3).position.set(-0.25, 0.005, -0.92)
  return { base, mount, upper, lower, hand, field, high, low, robot }
}
export function shelfStock(high: T.Group) {
  const stock = { cone: gamePiece(high, 'cone'), cube: gamePiece(high, 'cube') }
  stock.cone.position.set(-0.133, 0.948, CONE_Z - HIGH_Z)
  stock.cube.position.set(-0.133, 0.948, CUBE_Z - HIGH_Z)
  stock.cone.userData.compress(0)
  stock.cube.userData.grip(0, 0)
  return stock
}
export function finishField(scene: T.Scene, field: T.Group, high: T.Group, low: T.Group) {
  // Reuse the official center bay meshes, following the 22 inch node spacing.
  const sections = [field.clone(), field, field.clone()]
  const grid = group(scene)
  sections.forEach((bay, i) => {
    bay.position.z = (i - 1) * 3 * STEP
    grid.add(bay)
  })
  const perimeter = createField(scene, grid, high, low)
  staticShadows(scene, grid, high, low, perimeter)
  return { sections, perimeter }
}
