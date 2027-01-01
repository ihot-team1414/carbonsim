import { Group } from 'three'
import type { Alliance } from '../game'
import type { TrackedRobot } from '../physics/rigid'
import type { RobotSpec } from '../robot'
import { competitionRobot } from './competitionRobot'
import type { createFrcMaterials } from './frcMaterials'
import { createRobotView, type RobotView } from './robotView'

type MatchRobot = {
  root: Group
  ready?: Promise<void>
  pose(state: TrackedRobot, seconds?: number): void
  dispose(): void
}

/** Game pages live a level below public/. The bench and Carbon already
 * resolve "robots/..." at the site root. Local file URLs remain untouched. */
export function matchRobot(
  spec: RobotSpec,
  paint: ReturnType<typeof createFrcMaterials>,
  side: Alliance,
  number: number,
  redraw: () => void,
): MatchRobot {
  if (!spec.mesh) return competitionRobot(spec, paint, side, number)
  const design = spec.mesh.startsWith('robots/') ? { ...spec, mesh: '../' + spec.mesh } : spec
  const root = new Group()
  let latest: TrackedRobot | undefined
  let model: RobotView | undefined
  let disposed = false
  // On a seeded lineup change, the seat may be replaced or already moving
  // when its asset is decoded. Never reuse a pose from the previous match.
  const ready = createRobotView(design, { alliance: side })
    .catch((error) => {
      console.warn(
        'Showing collision geometry for ' + spec.name + ' because its mesh failed to load.',
        error,
      )
      return createRobotView(design, { alliance: side, shapes: true })
    })
    .then((view) => {
      if (disposed) {
        view.dispose()
        return
      }
      model = view
      root.add(view.root)
      if (latest) view.pose(latest)
      latest = undefined
      redraw()
    })
  return {
    root,
    ready,
    pose(state, seconds) {
      if (model) model.pose(state, seconds)
      else if (!disposed) latest = state
    },
    dispose() {
      disposed = true
      latest = undefined
      root.removeFromParent()
      model?.dispose()
      model = undefined
    },
  }
}
