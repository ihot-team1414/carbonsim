import { MathUtils, type Scene } from 'three'
import { BUMPER, fk, folded, RAD, type Piece, type Pose } from '../../kinematics'
import { trafficModel } from '../trafficModel'
import { npcTeams } from '../../team/session'

const stow = folded()
const foldedPitch = stow[0] + stow[1] + stow[2]
const scale = BUMPER / 0.41

export function practiceModels(scene: Scene) {
  // Carbon replaces the first Zebra team in solo mode. Retain the other
  // five designs in order and reuse the opposing four-bar for the sixth.
  const teams = npcTeams.map((team, i) => ({ ...team, design: i ? i - 1 : 2 }))
  const { group, extensions } = trafficModel(scene, teams, true)
  group.visible = true
  return group.children.map((base, i) => {
    base.scale.set(scale, 1, scale)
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
    return { base, reach }
  })
}
