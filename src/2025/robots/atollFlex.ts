// Structural give around the commanded joints. The intake swing and jaw
// poses already include their opening under preload. Keep their driven
// motion and tread compliance separate from bending of the supports.
import { massAtMount } from '../../../shared/robot/balance'
import type { LinkFlex, RobotSpec, Vec3 } from '../../../shared/robot'
import design from '../design.json'
import { atoll } from './atoll'

const inch = 0.0254
const lbf = 4.4482216152605
const damping = (mass: number, k: number, ratio: number) => 2 * ratio * Math.sqrt(mass * k)

// reefscape-2025 tools/2025/physics/tip.py quotes sway, pitch and
// torsion at full lift, including allowance for bolts and bearing play.
// CAD X/Y/Z maps to forward/left/up. In this robot, Y is vertical.
function mast(): LinkFlex {
  const link = 'carriage'
  const { mass, center, pointInertia } = massAtMount(atoll, 'L4', link)
  const lever = design.joints.elevator.home * inch
  const pitch = (190 * lbf) / inch,
    sway = (250 * lbf) / inch,
    twist = 7000 * lbf * inch
  // At the arm pivot, half the transverse compliance is translation
  // and half rotation about the carriage. Use their mean for heave.
  const stiffness: Vec3 = [2 * pitch, pitch + sway, 2 * sway]
  const angularStiffness: Vec3 = [2 * sway * lever ** 2, twist, 2 * pitch * lever ** 2]
  // Centroid data omits each group's inertia about its own centre.
  // A common estimated 12 cm radius of gyration supplies that part.
  const intrinsic = mass * 0.12 ** 2
  const inertia: Vec3 = [
    pointInertia[0] + intrinsic,
    pointInertia[1] + intrinsic,
    pointInertia[2] + intrinsic,
  ]
  const linear = (i: number) => damping(mass, stiffness[i], 0.04)
  const angular = (i: number) => damping(inertia[i], angularStiffness[i], 0.04)
  return {
    link,
    mass,
    center,
    inertia,
    stiffness,
    damping: [linear(0), linear(1), linear(2)],
    travel: 0.012,
    angularStiffness,
    angularDamping: [angular(0), angular(1), angular(2)],
    angularTravel: 0.045,
  }
}

// Paired plate estimates follow cad/loads.py and the 1/4 in jaws in cad/arm.py.
// Inertias about each mount (kg m²), travel stops and damping are approximate.
function mount(
  link: string,
  tipStiffness: number,
  lever: number,
  inertia: number,
  travel: number,
  angularTravel: number,
): LinkFlex {
  const { mass, center } = massAtMount(atoll, 'L4', link)
  const stiffness = 2 * tipStiffness
  const angularStiffness = stiffness * lever ** 2
  return {
    link,
    mass,
    center,
    inertia,
    stiffness,
    damping: damping(mass, stiffness, 0.12),
    travel,
    angularStiffness,
    angularDamping: damping(inertia, angularStiffness, 0.12),
    angularTravel,
  }
}

export const flexibleAtoll: RobotSpec = {
  ...atoll,
  flex: [
    mast(),
    mount('intake', 158000, 0.219, 0.22, 0.008, 0.04),
    mount('jawFront', 46000, 0.1825, 0.0067, 0.004, 0.035),
    mount('jawRear', 46000, 0.1825, 0.0067, 0.004, 0.035),
  ],
}
