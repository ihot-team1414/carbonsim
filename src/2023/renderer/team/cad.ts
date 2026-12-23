// Published robot CAD in the game's own lighting and alliance colours.
import * as T from 'three'
import { mounted, type LinkPose, type RobotSpec } from '../../../../shared/robot'
import { loadRobot, robotFinish, robotModel, type RobotModel } from '../../../../shared/view/robot'
import { bumperCloth, clothPrint, type Team } from '../../../../shared/view/traffic'
import type { Piece } from '../../kinematics'
import { fieldMaterial } from '../fieldMaterials'

let shared: { solid: T.Material; clear: T.Material } | undefined
function finishes() {
  if (!shared) {
    const clear = robotFinish(fieldMaterial('edge', 0xffffff))
    clear.side = T.DoubleSide
    clear.forceSinglePass = true
    shared = { solid: robotFinish(fieldMaterial('plate', 0xffffff)), clear }
  }
  return shared
}

/** Where the piece's origin sits in the robot frame for these link poses. */
export function seat(spec: RobotSpec, links: Map<string, LinkPose>, piece: Piece) {
  const pocket = spec.pockets.find((p) => p.piece === piece)
  return pocket && mounted(links, pocket)
}

/** One spot in the lineup. Shows `standIn` until the robot has loaded, and
 * keeps showing it if the file cannot be read. */
export class CadRobot {
  model?: RobotModel
  spec?: RobotSpec
  /** Set for one frame when the model has just appeared. */
  private fresh = false
  /** Height of a tag that clears the robot as it is posed now. */
  height = 1.1
  private label = ''
  private wanted?: RobotSpec
  private failed = new Set<string>()
  constructor(
    readonly base: T.Object3D,
    private standIn: readonly T.Object3D[],
  ) {}

  /** Repeat calls are free. Only a new design fetches anything. */
  show(spec: RobotSpec | undefined, team: Team) {
    if (typeof document === 'undefined') return
    if (spec !== this.wanted) {
      this.wanted = spec
      if (spec && !this.failed.has(spec.id))
        loadRobot(spec, clothPrint).then(
          (mesh) => {
            if (this.wanted !== spec) return
            this.clear()
            const cloth = bumperCloth(team, fieldMaterial)
            this.model = robotModel(spec, mesh, { ...finishes(), cloth })
            this.spec = spec
            this.label = team.alliance + team.team
            this.base.add(this.model.group)
            this.fresh = true
            for (const part of this.standIn) part.visible = false
          },
          (error) => {
            this.failed.add(spec.id)
            if (this.wanted === spec) this.clear()
            console.warn(`Keeping the practice model for ${spec.name}.`, error)
          },
        )
      else this.clear()
    }
    const label = team.alliance + team.team
    if (!this.model || label === this.label) return
    this.label = label
    this.cloth?.map?.dispose()
    this.cloth?.dispose()
    if (this.model.bumper) this.model.bumper.material = bumperCloth(team, fieldMaterial)
  }

  /** True once after a load, so a paused view knows to draw again. */
  get arriving() {
    const { fresh } = this
    this.fresh = false
    return fresh
  }

  /** Move to these joint values. */
  pose(q: readonly number[]) {
    const links = this.model!.pose(q)
    let top = 0.9
    for (const { position } of links.values()) top = Math.max(top, position.y)
    this.height = top + 0.32
    return links
  }

  private get cloth() {
    return this.model!.bumper?.material as T.MeshStandardMaterial | undefined
  }
  private clear() {
    if (!this.model) return
    this.cloth?.map?.dispose()
    this.cloth?.dispose()
    this.model.dispose()
    this.model = this.spec = undefined
    for (const part of this.standIn) part.visible = true
  }
}
