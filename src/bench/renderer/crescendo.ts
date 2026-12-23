// Encore and the 2024 field, from the season's own models.
import * as T from 'three'
import { createArena } from '../../2024/renderer/arena'
import { assembleRobot } from '../../2024/renderer/scene'
import { Match2024 } from '../../2024/rules'
import { adopt, type FieldView } from './view'

let encore: ReturnType<typeof assembleRobot> | undefined
export const loadEncore = () => (encore ??= assembleRobot(new T.Group(), '2024/robot.bin'))

export async function field2024(): Promise<FieldView> {
  const spare = new T.Scene()
  const arena = createArena(spare)
  const root = adopt(spare, '2024 field')
  const match = new Match2024()
  const camera = new T.Camera()
  return {
    root,
    update(eye, robot) {
      camera.position.copy(eye)
      arena(match, camera, robot, undefined, false)
    },
  }
}
