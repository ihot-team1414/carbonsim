import * as T from 'three'
import type { Pose, RigidRobot, TrackedRobot } from '../physics/rigid'
import type { RobotSpec } from '../robot'
import { finish } from './fieldMaterials'
import { loadRobot, robotFinish, robotModel, type RobotMesh } from './robot'
import { robotShapes, type LinkedView } from './shapes'
import { bumperCloth, clothPrint, type Team } from './traffic'

/** Either a live robot or a recorded sample, in field coordinates. */
export type RobotFrame =
  Pick<RigidRobot, 'link' | 'treads'> | Pick<TrackedRobot, 'links' | 'treads'>
export type RobotView = {
  root: T.Group
  /** Elapsed simulation seconds turn the prototype wheels. Pass zero on redraw. */
  pose(state: RobotFrame, seconds?: number): void
  dispose(): void
}
export type RobotViewOptions = {
  alliance?: Team['alliance']
  /** Inspect the prototype even when the design has a packed mesh. */
  shapes?: boolean
}

// Multiple views of a local file can share the buffers. Unlike the game's
// permanent asset cache, an upload only lives until its last view goes away.
const files = new WeakMap<RobotSpec, { mesh: Promise<RobotMesh>; users: number }>()

async function packed(spec: RobotSpec, alliance: Team['alliance']): Promise<LinkedView> {
  let file = files.get(spec)
  if (!file && /^(blob|data):/.test(spec.mesh!)) {
    file = { mesh: loadRobot(spec, clothPrint, false), users: 0 }
    files.set(spec, file)
    file.mesh.catch(() => files.delete(spec))
  }
  // Reserve the buffers before yielding. The previous view can be disposed
  // while a replacement is still awaiting the same promise.
  if (file) file.users++
  const mesh = await (file?.mesh ?? loadRobot(spec, clothPrint))
  const solid = robotFinish(finish('plate', 0xffffff))
  const clear = mesh.clear && robotFinish(finish('edge', 0xffffff))
  if (clear) {
    clear.side = T.DoubleSide
    clear.forceSinglePass = true
  }
  const cloth = mesh.bumper && bumperCloth({ team: spec.team, alliance }, finish)
  const model = robotModel(spec, mesh, { solid, clear: clear ?? solid, cloth: cloth ?? solid })
  let disposed = false
  return {
    root: model.group,
    pose: model.poseLinks,
    dispose() {
      if (disposed) return
      disposed = true
      model.dispose()
      solid.dispose()
      clear?.dispose()
      cloth?.map?.dispose()
      cloth?.dispose()
      if (file && --file.users === 0) {
        files.delete(spec)
        mesh.solid.dispose()
        mesh.clear?.dispose()
        mesh.bumper?.dispose()
      }
    },
  }
}

/** One robot for the stage. Packed batches are rigid in their named links.
 * Without a mesh, draw the colliders, shells and individual moving treads. */
export async function createRobotView(
  spec: RobotSpec,
  { alliance = 'blue', shapes = false }: RobotViewOptions = {},
): Promise<RobotView> {
  const view = spec.mesh && !shapes ? await packed(spec, alliance) : robotShapes(spec, alliance)
  const names = ['base', ...spec.joints.map((joint) => joint.id)]
  const live: Record<string, Pose> = Object.create(null)
  return {
    root: view.root,
    pose(state, seconds = 0) {
      if ('links' in state) view.pose(state.links, state.treads, seconds)
      else {
        for (const name of names) live[name] = state.link(name)
        view.pose(live, state.treads, seconds)
      }
    },
    dispose: view.dispose,
  }
}
