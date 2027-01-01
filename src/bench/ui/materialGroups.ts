import { materialIds, materials, type MaterialId } from '../../../shared/materials'
import { seasonPieces } from '../pieces'

const pieceMaterials = new Set([
  ...seasonPieces.map((p) => p.draft.material),
  'powerCell',
  'foamBall',
])
export const groups: Record<string, MaterialId[]> = {
  'Game pieces': [],
  'Foam and fabric': [],
  'Robot wheels': [],
  'Stock and field surfaces': [],
}
for (const id of [...materialIds].sort((a, b) =>
  materials[a].name.localeCompare(materials[b].name),
)) {
  if (pieceMaterials.has(id)) groups['Game pieces'].push(id)
  else if ('wheel' in materials[id]) groups['Robot wheels'].push(id)
  else if (
    ['foam', 'polyethylene', 'felt', 'cloth', 'nylon', 'net', 'bumper', 'vinyl'].includes(id)
  )
    groups['Foam and fabric'].push(id)
  else groups['Stock and field surfaces'].push(id)
}
