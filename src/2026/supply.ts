import type { Alliance } from '../../shared/game'
import { cos, sin, turn, type Feeder, type Pose, type RigidWorld } from '../../shared/physics/rigid'
import { clamp, multiply } from '../../shared/physics/rigid/math'
import { draw } from '../../shared/sim'
import { radius } from './fuel'
import { across, along, center, depot, ends, homeYaw, inch, length, outpost } from './measurements'

export const capacity = 16 // target payload for the driver

// The practice bench can place a single loose ball on the field side of
// each station. No feeder participates in the match.
export const feeders: Feeder[] = ends.map((end) => ({
  id: end + '-outpost-2',
  piece: 'fuel',
  at: [along(end, 0.8), radius, across(end, outpost)],
  supply: 1,
}))

export const sill = 28.1 * inch
export const mouth = 31.8 * inch
export const chuteAngle = Math.PI / 12
export const wallDepth = 0.044
const doorX = 0.024
export const armDepth = 0.024
const armFraction = (t: number) => clamp(Math.min(t - 3, 12 - t) / 0.5, 0, 1)

// The same hinged arms obstruct the ball path in the solver and on screen.
export function chuteDoors(t: number) {
  const doors: Record<string, Pose> = {}
  const a = armFraction(t)
  for (const side of ends)
    doors[side + '-door'] = {
      position: [along(side, doorX), 31.6 * inch, across(side, outpost - mouth / 2)],
      rotation: multiply(
        turn([0, 1, 0], homeYaw(side)),
        turn([1, 0, 0], (-Math.PI / 2) * a * a * (3 - 2 * a)),
      ),
    }
  return doors
}

// Balls touch the arm and their downhill neighbours at rest. Project each
// diameter along the slope and offset the centres normally from the deck.
export function stageOutpost(world: RigidWorld, side: Alliance) {
  return Array.from({ length: 24 }, (_, i) => {
    const row = Math.floor(i / 5)
    const depth = radius + armDepth / 2 - doorX + row * 2 * radius * cos(chuteAngle)
    const y =
      sill + (depth - wallDepth) * (sin(chuteAngle) / cos(chuteAngle)) + radius / cos(chuteAngle)
    const z = outpost + ((i % 5) - 2) * 0.157
    return world.add('fuel', { position: [along(side, -depth), y, across(side, z)] })
  })
}

// §6.3.4. Keep a small divider gap. Jitter staggered, close-packed columns
// and omit pockets on both sides to get a different loose scatter per seed.
export function stage(world: RigidWorld, seed: number) {
  const scatter = (i: number) => draw(seed, i) - 0.5
  for (const [j, end] of ends.entries()) {
    stageOutpost(world, end)
    for (let i = 0; i < 24; i++) {
      const x = 0.079 + Math.floor(i / 6) * 0.151,
        z = depot + ((i % 6) - 2.5) * 0.151
      world.add('fuel', { position: [along(end, x), radius, across(end, z)] })
    }
    const rows = Array.from({ length: 6 * 31 }, (_, i) => i)
    // Draw the gaps independently of the controller and tie-break channels.
    for (let i = 0; i < 6; i++)
      rows.splice(Math.floor(draw(seed, 100 + j * 10 + i) * rows.length), 1)
    for (const i of rows) {
      const col = Math.floor(i / 31),
        key = 1000 + j * 1000 + i * 2
      const x = 0.106 + col * 0.143 + scatter(key) * 0.007
      const z = ((i % 31) - 15.25 + 0.5 * (col % 2)) * 0.165 + scatter(key + 1) * 0.013
      world.add('fuel', { position: [along(end, length / 2 - x), radius, center + z] })
    }
  }
}

export class FieldCrew {
  step(world: RigidWorld) {
    const next = world.time + world.dt
    if (armFraction(world.time) === armFraction(next)) return
    for (const [id, pose] of Object.entries(chuteDoors(next))) world.move(id, pose)
  }
}
