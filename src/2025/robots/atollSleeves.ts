// Bench design study. Fit one 3/32 in radial sleeve around each rear wheel pair.
// Leave the hinge, front wheels, belts, commands, mount flex and pockets untouched.
import type { RobotSpec } from '../../../shared/robot'
import { flexibleAtoll } from './atollFlex'

function sleevedAtoll(): RobotSpec {
  const inch = 0.0254
  const robot = structuredClone(flexibleAtoll)
  robot.id = 'atoll-sleeves-3-32'
  robot.name = 'Atoll · Sleeves'
  delete robot.mesh // the packaged CAD shows the original wheels
  for (const id of ['rearBack', 'rearForward']) {
    const roller = robot.rollers.find((r) => r.id === id)
    if (!roller || roller.radius !== 2 * inch || roller.wheels.length !== 1)
      throw new Error('Expected a stock 4 in Atoll rear wheel pair on ' + id)
    const radius = (2 + 3 / 32) * inch
    const gear = robot.rollerDrives?.flatMap((d) => d.shafts).find((g) => g.roller === id)
    if (!gear) throw new Error('Missing rear shaft drive on ' + id)
    // Preserve motor and gearing. Add only the inertia of the new annulus
    // at the shaft, using an estimated density of 1,100 kg/m³.
    const width = 1.75 * inch
    const mass = 1100 * Math.PI * width * (radius ** 2 - roller.radius ** 2)
    gear.inertia += 0.5 * mass * (radius ** 2 + roller.radius ** 2)
    roller.speed *= radius / roller.radius
    roller.radius = radius
    // The 1.75 in face leaves 0.10 in axial clearance to the jaw stop standoff.
    roller.width = width
  }
  return robot
}

export const atollSleeves = sleevedAtoll()
