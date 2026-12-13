import type { Config } from './kinematics'

// One immutable draw per delivery. Solving another candidate, seeking the
// timeline, or losing a worker race must never change a throw already in play.
// Zero is the calibration run used for comparisons in the teaching labs.
export function draw(seed: number, channel: number) {
  let h = (seed + Math.imul(channel, 0x9e3779b9)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad)
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

// Alternative human-player feeds for a crossing that closes before pickup.
// They share the delivery's seed without consuming the next delivery.
export function alternateAim(seed: number, index: number) {
  return Math.floor(draw(seed, 90 + index) * 0xffffffff) + 1
}

export function nextDelivery(c: Config): Config {
  if (c.resumeChute) c = { ...c, source: 'low', resumeChute: undefined }
  if (!c.seed) return c
  // Xorshift32 cycles through all nonzero states, even after a grid reset.
  let x = c.seed
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return { ...c, seed: x >>> 0, feedError: undefined }
}

export function offset(c: Config) {
  if (c.feedError !== undefined) return c.feedError
  if (!c.seed || c.loose || c.source === 'floor') return 0
  // Random aim at release is already in the throw. This much smaller error
  // is the remaining mismatch after lining up the intake with the piece.
  const width = c.piece === 'cube' && c.toss && c.source === 'low' ? 0.032 : 0.072
  return width * (draw(c.seed, 1) - draw(c.seed, 2))
}
