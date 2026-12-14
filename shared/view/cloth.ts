import * as T from 'three'
import { texture } from './model'
export function bumperWeave() {
  // Interlaced warp and weft. The same yarn height also modulates the dye,
  // so the weave still reads when the light hits the bumper head-on.
  const weave = texture(256, 256, (ctx) => {
    const pixels = ctx.createImageData(256, 256)
    let seed = 1414
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const across = ((x >> 2) + (y >> 2)) % 2
        const thread = Math.sin(((((across ? y : x) % 4) + 0.5) * Math.PI) / 4)
        seed = (seed * 16807) % 2147483647
        const value = 144 + thread * 81 + (seed % 31)
        pixels.data.set([value, value, value, 255], (y * 256 + x) * 4)
      }
    ctx.putImageData(pixels, 0, 0)
  })
  weave.colorSpace = T.NoColorSpace
  weave.wrapS = weave.wrapT = T.RepeatWrapping
  weave.repeat.set(8, 4)

  return weave
}
export function bumperCloth(weave: T.Texture, ink: T.Texture | null = null) {
  return new T.MeshPhysicalMaterial({
    map: ink,
    roughness: 0.91,
    bumpMap: weave,
    bumpScale: 0.00036,
    sheen: 0.38,
    sheenRoughness: 0.85,
    sheenColor: 0x708ddd,
  })
}
