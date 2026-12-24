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
  if (c.source === 'low' && c.piece === 'cube') return [{ ...other, pickupVariant: 'railPass' }]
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

/** The furthest off centre a driver may be told to stop, metres. */
export const MAX_FEED_ERROR = 0.35
/** How far to one side of a pickup the robot stops, metres. */
export function offset(c: Config) {
  if (c.feedError !== undefined) return c.feedError
  if (!c.seed || c.loose || c.source === 'floor') return 0
  // A driver lines up on the chute by eye. A player's aim is already in the
  // throw, so only the mismatch after lining up with the cube is left there.
  if (c.piece === 'cone' && c.source === 'low') return 0.03 * (2 * draw(c.seed, 47) - 1)
  const width = c.piece === 'cube' && c.source === 'low' ? 0.032 : 0.036
  return width * (draw(c.seed, 1) - draw(c.seed, 2))
}
