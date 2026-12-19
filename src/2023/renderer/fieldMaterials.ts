import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz, FIELD_MAX_X, FIELD_MAX_Z } from '../fieldLayout'
import { fieldSurfaces } from '../../../shared/view/fieldMaterials'
export const { fieldMaterial, floorIrradiance } = fieldSurfaces(
  cx,
  cz,
  FIELD_MAX_X - cx,
  FIELD_MAX_Z - cz,
)
