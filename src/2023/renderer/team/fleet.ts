import { Group, MathUtils, Quaternion, Vector3, type Scene } from 'three'
import { BUMPER, fk, folded, grip, RAD, type Piece, type Pose } from '../../kinematics'
import { trafficModel } from '../trafficModel'
import type { Robot } from '../../team/game'
import { npcTeams } from '../../team/session'
import { ArmPose } from './armPose'
import { CadRobot, seat } from './cad'

const stow = folded()
const foldedPitch = stow[0] + stow[1] + stow[2]
const scale = BUMPER / 0.41

/** Where to draw a held piece in the robot frame. A cube turns about its middle. */
export type Seat = { position: Vector3; rotation: Quaternion; roll?: number }

export function practiceModels(scene: Scene) {
  // Carbon replaces the first Zebra team in solo mode. Retain the other
  // five designs in order and reuse the opposing four-bar for the sixth.
  const teams = npcTeams.map((team, i) => ({ ...team, design: i ? i - 1 : 2 }))
  const { group, extensions, roster } = trafficModel(scene, teams, true)
  group.visible = true
  return group.children.map((base, i) => {
    // The stand-in fills the simulated footprint. The real robots keep theirs.
    const standIn = new Group()
    standIn.scale.set(scale, 1, scale)
    standIn.add(...base.children)
    const body = new Group()
    base.add(standIn, body)
    const cad = new CadRobot(body, [standIn])
    const arm = new ArmPose()
    function reach(q: Pose, piece: Piece) {
      // Blend from the folded carrier in the replay to the simulated grip.
      // All working presets are at or below the 35° chute angle.
      const tip = fk(q, piece)
      const amount = 1 - MathUtils.smoothstep(tip.pitch, 35, foldedPitch)
      const cone = piece === 'cone'
      const roll = (tip.pitch + (cone ? 90 : 0)) * RAD * amount
      const x = MathUtils.lerp((cone ? 0.213 : 0.248) * scale, tip.x, amount)
      const y = MathUtils.lerp(cone ? 0.306 : 0.427, tip.y, amount)
      // A cone's pose tracks its base. Grip it farther up the taper.
      const offset = cone ? 0.14 : 0
      extensions[i](
        (tip.x - offset * Math.sin(roll)) / scale,
        tip.y + offset * Math.cos(roll),
        amount,
      )
      return { x, y, roll }
    }
    /** Draw the robot at this instant and return the pose of any piece it holds. */
    function show(b: Robot, time: number): Seat | undefined {
      if (!cad.model || !cad.spec) {
        // Until its CAD has loaded, a stand-in with its arm folded.
        const { x, y, roll } = reach(b.q ?? stow, b.held ?? b.mode)
        if (!b.held) return
        // The practice models report a cube's middle and a cone's base.
        const position = new Vector3(x, y - grip(b.held), 0)
        if (b.held === 'cube') return { position, rotation: new Quaternion(), roll }
        return { position, rotation: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll) }
      }
      // The match runs each robot's own joints. Recordings from before that
      // only have Carbon's, so work out what this robot would have done.
      const { q, turned, back } = b.q
        ? arm.update(cad.spec, b as typeof b & { q: Pose }, time)
        : { q: b.joints, turned: 0, back: 0 }
      const links = cad.pose(q)
      body.rotation.y = turned
      body.position.x = -back
      const at = b.held && seat(cad.spec, links, b.held)
      if (!at) return
      at.position.applyQuaternion(body.quaternion).add(body.position)
      at.rotation.premultiply(body.quaternion)
      return at
    }
    return { base, standIn, cad, reach, show, name: (team: number) => name(i, team) }
  })

  function name(slot: number, team: number) {
    teams[slot] = { ...teams[slot], team }
    roster(teams)
  }
}
export type Npc = ReturnType<typeof practiceModels>[number]
