// The fields and the carpets under them. Each season's models are fetched only
// when something needs them, and kept.
import * as T from 'three'
import { photo } from '../../../shared/view/photo'
import { ground, type GroundPhotos } from '../../../shared/view/ground'
import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../../2023/fieldLayout'
import { photos as photos2023 } from '../../2023/renderer/photos'
import { LENGTH, WIDTH } from '../../2024/field'
import { photos as photos2024 } from '../../2024/renderer/photos'
import type { FieldId } from '../fields'
import type { FieldView } from './view'

const fields: Partial<Record<FieldId, Promise<FieldView>>> = {}
export function loadField(id: FieldId): Promise<FieldView> {
  return (fields[id] ??=
    id === '2023'
      ? import('./charged').then((m) => m.field2023())
      : id === '2024'
        ? import('./crescendo').then((m) => m.field2024())
        : Promise.resolve({ root: new T.Group() }))
}

// A plain carpet has no fixtures to throw shadows and no worn driving lanes.
// The values are typical of the open parts of both fields.
function plain(r: number, g: number, b: number) {
  const map = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1)
  map.needsUpdate = true
  return map
}
const carpets: Partial<Record<FieldId, { light: T.Texture; wear: T.Texture }>> = {}
const seasons: Partial<Record<FieldId, GroundPhotos>> = { '2023': photos2023, '2024': photos2024 }
/** Lay the carpet of a field, with the light and wear baked for it. */
export function layCarpet(id: FieldId) {
  const own = seasons[id]
  const carpet = (carpets[id] ??= own
    ? { light: photo(own.light, { mipmaps: false }), wear: photo(own.wear, { anisotropy: 8 }) }
    : { light: plain(190, 186, 182), wear: plain(28, 130, 134) })
  ground.groundLight.value = carpet.light
  ground.groundWear.value = carpet.wear
}
export { photos2023 as photos }
export const centers: Record<FieldId, readonly [number, number]> = {
  empty: [0, 0],
  '2023': [FIELD_CENTER_X, FIELD_CENTER_Z],
  '2024': [LENGTH / 2, WIDTH / 2],
}
