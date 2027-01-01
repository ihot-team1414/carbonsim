import type { GameField } from '../../game'
import { carpetSize } from '../ground'
import { fieldLamps, type Lamp } from '../rig'
import { shadowMask } from './shadow'

/** Sum the rig's spotlights on the carpet. As in tools/look/bake.py, the
 * side heads cross the field and the two inner rows fill from overhead. */
export function illuminate(field: GameField) {
  const width = 640,
    height = 260
  const dx = carpetSize.x / width,
    dz = carpetSize.y / height
  const shadow = shadowMask(field, width, height)
  const light = new Float32Array(width * height)
  let centre = 0
  function shine(lamp: Lamp) {
    const { x, y, z, aim } = lamp
    const side = Math.abs(z) > 3
    const ax = side ? -0.06 * x : 0,
      az = aim - z
    const length = Math.hypot(ax, y, az)
    const axis = [ax / length, -y / length, az / length] as const
    const edge = Math.cos(((side ? 33 : 36) * Math.PI) / 180)
    const power = side ? 1500 : 900
    const step = 16
    const mask = shadow(lamp, axis, edge, step * dx)
    function direct(u: number, v: number) {
      const rr = u * u + y * y + v * v
      const r = Math.sqrt(rr)
      const cosine = (u * axis[0] - y * axis[1] + v * axis[2]) / r
      if (cosine <= edge) return 0
      const t = (cosine - edge) / (1 - edge)
      return (power * t * t * (3 - 2 * t) * y) / (r * rr)
    }
    centre += direct(-x, -z)
    // The beam varies on a scale of metres. Interpolate it between readings
    // half a metre apart, but test the occluders at every texel.
    for (let row = 0; row < height; row++) {
      const v = (0.5 * height - row - 0.5) * dz - z
      const start = (0.5 - 0.5 * width) * dx - x
      let next = direct(start, v)
      for (let col = 0; col < width; col += step) {
        const from = next
        next = direct(start + (col + step) * dx, v)
        if (from + next === 0) continue
        const slope = (next - from) / step
        for (let j = 0, i = row * width + col; j < step; j++, i++)
          light[i] += (from + slope * j) * (1 - mask[i])
      }
    }
  }
  for (const lamp of fieldLamps) shine(lamp)
  // A little penumbra around the edge of each fitting. Leave a small amount
  // of indirect light in the umbra and cool spill towards the end drapes.
  const data = new Uint8Array(4 * light.length)
  for (let i = 0; i < light.length; i++) {
    const col = i % width
    const sum =
      4 * light[i] +
      light[col === 0 ? i : i - 1] +
      light[col === width - 1 ? i : i + 1] +
      light[i < width ? i : i - width] +
      light[i >= light.length - width ? i : i + width]
    const x = ((col + 0.5) * 2) / width - 1
    const spill = 0.024 + 0.13 * x * x * x * x
    const key = (1.05 * sum) / (8 * centre)
    // ground.ts decodes each channel as 1.6 * sample².
    data[i * 4] = Math.round(255 * Math.sqrt((key + spill) / 1.6))
    data[i * 4 + 1] = Math.round(255 * Math.sqrt((0.965 * key + 0.94 * spill) / 1.6))
    data[i * 4 + 2] = Math.round(255 * Math.sqrt((0.92 * key + 1.25 * spill) / 1.6))
    data[i * 4 + 3] = 255
  }
  return { data, width, height }
}
