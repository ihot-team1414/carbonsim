import * as T from 'three'
import type { GameField } from '../game'
import type { GroundPhotos } from './ground'
import floor from './hall/floor.webp'
import probe from './hall/probe.webp'
import { illuminate } from './hall/light'
import { wearMap } from './hall/wear'

// The stage loads these two single pixels before it knows the field. Both
// textures are replaced synchronously, so there is no full-size placeholder.
const swatch = (rgb: string) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#${rgb}"/></svg>`,
  )

// From the venue bakes in tools/look. The slab averages the two end washes.
// Only roof, empty side rails and carpet remain in the reflection probe.
export const gamePhotos: GroundPhotos = {
  floor,
  probe,
  light: swatch('cac6c2'),
  wear: swatch('008080'),
}

function texture(
  name: string,
  map: { data: Uint8Array; width: number; height: number },
  mipmaps: boolean,
) {
  const t = new T.DataTexture(map.data, map.width, map.height)
  t.name = name
  t.magFilter = T.LinearFilter
  t.minFilter = mipmaps ? T.LinearMipmapLinearFilter : T.LinearFilter
  t.generateMipmaps = mipmaps
  t.anisotropy = mipmaps ? 8 : 1
  t.needsUpdate = true
  return t
}

/** Bind the pair to ground.groundLight / ground.groundWear after createStage.
 * The centre of the wall bounds sits under the middle of the lighting rig. */
export function fieldCarpet(field: GameField) {
  const baked = illuminate(field)
  const light = texture('Field light', baked, false)
  const wear = texture('Carpet wear', wearMap(field, baked), true)
  return {
    light,
    wear,
    dispose() {
      light.dispose()
      wear.dispose()
    },
  }
}
