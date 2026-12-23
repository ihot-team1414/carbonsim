import { algaeOnArm, design, poses } from './design'
import { NET } from './field'
import { advanceBall } from './pieces'

const { hypot, min, sqrt } = Math

// A ball leaving the tool, matched to the speed in physics/algae.py.
export const wheelSpin = 70, // m/s², tool wheels under one X44
  ballContact = 0.18 // m of travel before the ball leaves the wheels
export const netSpeed = min(design.algaeExit, sqrt(2 * wheelSpin * ballContact))

// Distance from the Barge centreline to the robot centre for a net shot from
// rest. The tool throws toward the robot's left.
export const netShot = (() => {
  const { at, dir } = algaeOnArm(poses.net, ballContact)
  const v = netSpeed
  const ball = { x: at[1], y: at[2], z: 0, vx: v * dir[1], vy: v * dir[2], vz: 0 }
  let t = 0,
    peak = ball.y
  while (t < 3 && (ball.y > NET.rim || ball.vy > 0)) {
    advanceBall(ball, 1 / 360)
    t += 1 / 360
    peak = Math.max(peak, ball.y)
  }
  return { standoff: ball.x, flight: t, peak, steep: Math.atan2(-ball.vy, hypot(ball.vx)) }
})()
