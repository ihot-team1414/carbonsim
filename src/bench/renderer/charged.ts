// Carbon and the 2023 field, built from the season's own models. They share one
// file of meshes. A season draws into a scene, so give it a spare one.
import * as T from 'three'
import { carbonRig, finishField, gridDetails } from '../../2023/renderer/carbon'
import { robotDetails } from '../../2023/renderer/model'
import { createTerrain } from '../../2023/renderer/terrainModel'
import { stationTilts } from '../../2023/terrain'
import { adopt, type FieldView } from './view'

let carbon: ReturnType<typeof buildCarbon> | undefined
async function buildCarbon() {
  const spare = new T.Scene()
  const rig = carbonRig(spare)
  const { rollers, deckReady } = robotDetails(rig.base, rig.upper, rig.lower, rig.hand)
  await Promise.all([rig.robot, deckReady])
  rig.base.removeFromParent()
  return { ...rig, rollers, spare }
}
export const loadCarbon = () => (carbon ??= buildCarbon())

export async function field2023(): Promise<FieldView> {
  const { spare, field, high, low } = await loadCarbon()
  gridDetails(field)
  finishField(spare, field, high, low)
  const fixed = adopt(spare, '2023 field')
  const terrain = createTerrain(spare)
  const root = new T.Group()
  root.add(fixed, terrain.group)
  let last = ''
  return {
    root,
    fixed,
    update(_eye, robot) {
      const tilts = stationTilts([robot])
      if (tilts.join() === last) return
      last = tilts.join()
      terrain.update(tilts)
    },
  }
}
