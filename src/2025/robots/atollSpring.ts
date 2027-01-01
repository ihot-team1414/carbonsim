// Atoll is a paper design. This variant follows its 2025 physics/layout.py
// and cycle.py intake, including the individual angled wheels. A loose pipe
// has to clear the folded intake and stay in the hand by contact alone.
import { atan2, turn } from '../../../shared/physics/rigid/math'
import type { LinkFlex, RobotSpec, Roller, WheelTread } from '../../../shared/robot'
import design from '../design.json'
import { flexibleAtoll } from './atollFlex'

const inch = 0.0254
const lbf = 4.4482216152605
const { intake } = design.joints

function tread(mark: string, shaft: Roller): WheelTread {
  // Right to left as seen by the driver. The axis of each free idler
  // in the CAD fixes the direction that resists slip. The archived 2D
  // controller uses the opposite lateral projection.
  if (mark === 'f')
    return {
      width: 0.46 * inch,
      radius: inch,
      friction: 0.85,
      stiffness: (22 * lbf) / inch,
    }
  if (mark !== '>' && mark !== '<') throw new Error('Unknown intake wheel')
  return {
    width: 0.98 * inch,
    radius: 0.97 * inch,
    friction: 0.72,
    stiffness: (140 * lbf) / inch,
    tractionAngle: (mark === '>' ? 1 : -1) * shaft.inward * atan2(0.95, 1),
  }
}

function nose({ at: [x, y, z] }: Roller): LinkFlex {
  const span = Math.sqrt(x * x + y * y + z * z)
  // 450 g moving frame, 350 g axle and wheels. Estimate the frame's
  // centroid halfway to the axle. The other two axes model bearing give.
  const center = (0.45 / 2 + 0.35) / 0.8
  return {
    link: 'swing',
    mass: 0.8,
    center: [x * center, y * center, z * center],
    inertia: 0.004 + 0.001 + 0.000055 + (0.45 / 4 + 0.35) * span ** 2,
    stiffness: 300000,
    damping: 2 * 0.15 * Math.sqrt(300000 * 0.8),
    travel: 0.002,
    angularStiffness: [6500, 6500, 0.8],
    angularDamping: [2.4, 2.4, 0.15],
    angularTravel: (intake.swing_deg * Math.PI) / 180,
    hinge: { axis: 2, opens: 1, preload: intake.press_lb * lbf * span },
  }
}

function sprung(): RobotSpec {
  const robot = structuredClone(flexibleAtoll)
  robot.id = 'atoll-spring'
  robot.name = 'Atoll · Spring intake'
  robot.transport = 'free'
  // Keep the CAD link and command layout. Only the hinge can open it.
  robot.joints.find((j) => j.id === 'swing')!.max = 0
  robot.poses = Object.fromEntries(
    Object.entries(robot.poses).map(([name, pose]) => [name, [...pose.slice(0, 5), 0]]),
  )
  for (const id of ['A', 'K'] as const) {
    const shaft = robot.rollers.find((r) => r.id === id)!
    shaft.width = 0.98 * inch
    shaft.treads = [...intake.wheels[id]]
      .filter((mark) => mark !== '.')
      .map((mark) => tread(mark, shaft))
    // The 1/2 in hex axle runs the width of the cassette, including
    // the vacant K station. Use the spacer OD between the cheeks as a
    // continuous hard core beneath the compressible wheel bands.
    robot.colliders = [
      ...robot.colliders,
      {
        link: shaft.link,
        at: shaft.at,
        rotation: turn([1, 0, 0], Math.PI / 2),
        surface: 'steel',
        shape: {
          type: 'cylinder',
          radius: 0.32 * inch,
          halfHeight: (intake.cheek_y - 0.05) * inch,
        },
      },
    ]
    if (id === 'A') robot.flex = [...(robot.flex ?? []), nose(shaft)]
  }
  robot.flex = robot.flex?.map((mount) => ({ ...mount, rollerFeedback: true }))
  return robot
}

export const atollSpring = sprung()
