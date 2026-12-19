import type { Config } from './kinematics'
import { draw, nextSeed } from '../../shared/sim/random'

export { draw }

// Alternative human-player feeds for a crossing that closes before pickup.
// They share the delivery's seed without consuming the next delivery.
export function alternateAim(seed: number, index: number) {
  return Math.floor(draw(seed, 90 + index) * 0xffffffff) + 1
}

export function preferredPickup(c: Config): Config {
  return c.preferredPickup
    ? { ...c, ...c.preferredPickup, preferredPickup: undefined, pickupVariant: undefined }
    : c
}

// A change of station is still the same delivery. Only the player can
// offer a new feed. Never invent another floor piece or replace a miss.
export function alternatePickups(c: Config): Config[] {
  if (c.loose || c.preferredPickup || c.feedError) return []
  const preferredPickup = { source: c.source, toss: c.toss }
  const other = { ...c, preferredPickup }
  // The low cube player can vary the pass but cannot teleport an
  // assignment to the double substation. Shelf and floor choices stay open.
  if (c.source === 'low' && c.piece === 'cube')
    return [{ ...other, pickupVariant: 'railPass' }]
  const options: Config[] = []
  if (c.source !== 'low') options.push({ ...other, source: 'low' })
  if (c.source !== 'high') options.push({ ...other, source: 'high' })
  // The player at either bay of the double substation can present the
  // requested piece. Use the opposite shelf if the normal line is closed.
  options.push({ ...other, source: 'high', pickupVariant: 'otherShelf' })
  return options
}

export function nextDelivery(c: Config): Config {
  c = preferredPickup(c)
  if (!c.seed) return c
  return { ...c, seed: nextSeed(c.seed), feedError: undefined }
}

export function offset(c: Config) {
  if (c.feedError !== undefined) return c.feedError
  if (!c.seed || c.loose || c.source === 'floor') return 0
  // A cone rim can start anywhere across the clear part of the chute.
  // Leave room for the full 106 mm radius between its blue side strips.
  if (c.piece === 'cone' && c.source === 'low') return 0.155 * (2 * draw(c.seed, 47) - 1)
  // Random aim at release is already in the throw. This much smaller error
  // is the remaining mismatch after lining up the intake with the piece.
  const width = c.piece === 'cube' && c.source === 'low' ? 0.032 : 0.072
  return width * (draw(c.seed, 1) - draw(c.seed, 2))
}

// Near a side strip, guiding the wide rim by hand can leave the narrow
// tip pointing farther out. Whether it reaches a wheel is a geometry
// test. An explicit feed error isolates the lateral alignment exercise.
export function chuteSkew(c: Config) {
  if (c.piece !== 'cone' || c.source !== 'low' || !c.seed || c.feedError !== undefined) return 0
  const side = 2 * draw(c.seed, 47) - 1
  return -0.296 * side ** 3 + 0.09 * (2 * draw(c.seed, 48) - 1)
}
