// Stateless draws in [0, 1). Give each source of variation its own channel
// so replanning and worker scheduling cannot change a sample already in play.
export function draw(seed: number, channel: number) {
  let h = (seed + Math.imul(channel, 0x9e3779b9)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad)
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}

// Xorshift32 cycles through all nonzero states. Zero stays zero.
export function nextSeed(seed: number) {
  let x = seed
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  return x >>> 0
}
