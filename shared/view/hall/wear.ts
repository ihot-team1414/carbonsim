import type { GameField } from '../../game'
import { draw } from '../../sim/random'
import { carpetSize } from '../ground'

const width = 1536,
  height = 624

// Broad, uneven patches of dust below the fine photographed fibres.
function noise(pitch: number) {
  const stride = Math.ceil(width / pitch) + 2
  const grid = Float32Array.from(
    { length: stride * (Math.ceil(height / pitch) + 1) },
    (_, i) => draw(pitch, i) - 0.5,
  )
  return (x: number, y: number) => {
    const u = x / pitch,
      v = y / pitch
    const col = Math.floor(u),
      row = Math.floor(v)
    const a = u - col,
      b = v - row
    const i = row * stride + col
    return (
      (grid[i] * (1 - a) + grid[i + 1] * a) * (1 - b) +
      (grid[i + stride] * (1 - a) + grid[i + stride + 1] * a) * b
    )
  }
}

function pile() {
  const data = new Uint8ClampedArray(width * height * 4)
  const step = 24
  const broad = noise(128),
    fine = noise(step)
  for (let y = 0; y < height; y++) {
    let dust = broad(0, y),
      tufts = fine(0, y)
    for (let x = 0; x < width; x += step) {
      const a = dust,
        b = tufts
      dust = broad(x + step, y)
      tufts = fine(x + step, y)
      for (let j = 0; j < step; j++) {
        const i = 4 * (y * width + x + j)
        const patch = b + ((tufts - b) * j) / step
        data[i] = 9 + 16 * patch
        data[i + 1] = 128 + 22 * patch
        data[i + 2] = 134 + 92 * (a + ((dust - a) * j) / step) + 46 * patch
        data[i + 3] = 255
      }
    }
  }
  return data
}

/** The carpet shader reads rubber, signed brush direction and soiling in RGB.
 * This is old traffic on the floor, independent of game state and replay. */
export function wearMap(
  field: GameField,
  light: { data: Uint8Array; width: number; height: number },
) {
  const data = pile()
  const [x0, x1, z0, z1] = field.walls.bounds
  const spanX = Math.min(x1 - x0, carpetSize.x),
    spanZ = Math.min(z1 - z0, carpetSize.y)
  const sx = width / carpetSize.x,
    sz = height / carpetSize.y
  let channel = 0
  const random = () => draw(1414, channel++)
  // Two tyres following the same turn, occasionally pivoting in place. Let
  // each grip or slide independently, depositing more rubber at its edges.
  function turn() {
    const cx = (random() - 0.5) * spanX,
      cz = (random() - 0.5) * spanZ
    const heading = random() * Math.PI * 2
    const radius = random() < 0.18 ? 0.12 : 0.7 + random() * 4
    const half = 0.26 + random() * 0.08
    for (const side of [-1, 1]) {
      const r = radius - half * side
      const steps = Math.ceil((0.18 + 1.6 * random()) * sx)
      const delta = 0.012 / r
      const c = Math.cos(delta),
        s = Math.sin(delta)
      let dx = Math.cos(heading),
        dz = Math.sin(heading)
      let x = cx - side * half * dz,
        z = cz + side * half * dx
      const strength = 15 + 37 * random() ** 2
      for (let k = 0; k < steps; k++) {
        if (Math.abs(x) > spanX / 2 - 0.05 || Math.abs(z) > spanZ / 2 - 0.05) break
        const col = Math.floor((0.5 + x / carpetSize.x) * light.width)
        const row = Math.floor((0.5 - z / carpetSize.y) * light.height)
        // Stop a tyre where a solid fixture sits on the carpet.
        if (light.data[4 * (row * light.width + col)] < 70) break
        const slip = Math.min(1, k / 9, (steps - k) / 16) * (0.55 + 0.9 * random())
        const rubber = strength * slip
        const brush = (0.83 * dx + 0.56 * dz) * 12 * slip
        for (let edge = -1; edge <= 1; edge++) {
          const u = Math.floor(width / 2 + (x + 0.016 * edge * dz) * sx)
          const v = Math.floor(height / 2 - (z - 0.016 * edge * dx) * sz)
          const i = 4 * (v * width + u)
          data[i] += rubber * (edge === 0 ? 0.45 : 1)
          data[i + 1] += brush
          data[i + 2] -= 2 * slip
        }
        x += 0.012 * dx
        z += 0.012 * dz
        const next = c * dx - s * dz
        dz = s * dx + c * dz
        dx = next
      }
    }
  }
  for (let path = 0; path < 10 * spanX * spanZ; path++) turn()
  return { data: new Uint8Array(data.buffer), width, height }
}
