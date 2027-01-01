// Setpoints for the arm's motor controllers. A position loop lags while a joint
// speeds up, and a reach that is a centimetre off knocks a cone over. Work out the
// torque that the next moment of a planned motion takes and lead the setpoint by what
// makes the controller ask for it. The motors give what they can.
import { RAD, clamp, type Config, type Pose } from './kinematics'
import { linkLoads, slice } from './physics'

/** Position loops of Carbon's joints: N m per radian and per rad/s, and the inertia of
 *  the rotors through their gears, kg m². From its motors, ratios and arm. */
const loops = [
  { stiffness: 19300, damping: 1445, rotor: 16.8 },
  { stiffness: 4790, damping: 265, rotor: 1.03 },
  { stiffness: 829, damping: 54.8, rotor: 0.81 },
]
const learning = 0.2 // s, integral time of the same loops
const reach = 0.05 // rad, the error at which a controller asks for all it has

export class ArmDrive {
  private led = [0, 0, 0]
  private learned = [0, 0, 0]
  /** The setpoint for `q`, between the poses a slice before and after it. */
  aim(c: Config, held: boolean, [before, q, after]: readonly Pose[]): Pose {
    const { torque, gravity } = linkLoads(c, held, before, q, after, slice)
    const out: Pose = [...q]
    loops.forEach(({ stiffness, damping, rotor }, i) => {
      const acceleration = ((after[i] - 2 * q[i] + before[i]) * RAD) / slice ** 2
      const most = stiffness * reach
      const wanted = clamp(torque[i] - gravity[i] + rotor * acceleration, -most, most)
      // Solve the controller backwards: stiffness, damping and what it has learned
      // by now have to add up to that torque.
      const rate = damping / slice
      const lead =
        (wanted - this.learned[i] + rate * this.led[i]) /
        (stiffness + rate + (stiffness * slice) / learning)
      this.learned[i] += (stiffness * lead * slice) / learning
      this.led[i] = lead
      out[i] += lead / RAD
    })
    return out
  }
}
