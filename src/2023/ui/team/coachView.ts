import { nodeZ, type Call } from '../../team/coach'
import { dock, reflect, side, type Robot } from '../../team/game'
import { gridGoal, settled } from '../../team/alignment'
import { fk } from '../../kinematics'

// The visual cue and its spoken equivalent follow the same decision.
export function instruction(b: Robot, i: number, call: Call, operator: boolean) {
  const say = (text: string, voice?: string) => ({ text, voice })
  if (call.objection && !b.held)
    return say('Stay on the ' + call.piece + (call.link ? ' for the link' : ''))
  if (call.objection)
    return say('Drop with RT / R2 / V · Get the ' + call.piece + (call.link ? ' for the link' : ''))
  if (call.blocked) return say('Give them room to clear the grid', 'waitGrid')
  if (call.pending) return say('Released · Waiting for the piece to settle')
  if (
    b.alignment &&
    (!operator || !b.held || !settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x))
  )
    return say(b.alignment)
  if (!b.held) {
    if (b.task === 'single') return say('Single substation · Hold RB / R1 / Shift to align')
    if (b.task === 'shelf') return say('Double substation · Hold RB / R1 / Shift to align')
    if (b.task === 'ground')
      return say('Pick up a ' + call.piece + ' · Hold RB / R1 / Shift to align')
    if (operator && b.mode !== call.piece)
      return say(
        'Switch to ' + call.piece + ' mode · View / Create / C',
        'switch' + (call.piece === 'cone' ? 'Cone' : 'Cube'),
      )
    return say('Pick up a ' + call.piece + ' for this opening')
  }
  const row = Math.floor(call.id / 9)
  const right = (b.z - nodeZ(call.id)) * side(i)
  const depth = dock - reflect(b.x, i)
  if (depth > 2) return say('Return to your grid', 'home')
  if (
    Math.hypot(right, depth) <= 0.55 &&
    Math.cos(b.yaw) * side(i) > 0.79 &&
    !settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x)
  )
    return say('Hold RB / R1 / Shift to align to grid', 'align')
  if (Math.abs(right) > (b.held === 'cone' && row !== 2 ? 0.033 : 0.06))
    return say(
      'Slide ' + (right > 0 ? 'right' : 'left') + ' ' + Math.abs(right).toFixed(2) + ' m',
      right > 0 ? 'slideRight' : 'slideLeft',
    )
  if (Math.cos(b.yaw) * side(i) <= Math.cos(0.035))
    return say('Turn to face your grid squarely', 'square')
  if (Math.abs(depth) > 0.025)
    return depth > 0
      ? say('Move closer to the grid', 'closer')
      : say('Back away from the grid', 'back')
  if (Math.hypot(b.vx, b.vz) >= 0.12 || Math.abs(b.omega) >= 0.12)
    return say('Stop at the grid', 'stop')
  if (!operator) return say('Ease off both sticks · AI operator handles placement', 'quiet')
  if (b.mode !== b.held && row !== 2)
    return say(
      'Switch to ' + b.held + ' mode · View / Create / C',
      b.held === 'cone' ? 'switchCone' : 'switchCube',
    )
  if (row === 2) {
    if (b.task === 'hybrid') return say('Keep holding LB / L1 / F to place', 'release')
    if (b.task !== 'stow') return say('Stow first · RB / R1 / R', 'stow')
    return say('Hold LB / L1 / F for the hybrid row', 'release')
  }
  if (call.arm === 'select')
    return say('Aligned · Raise arm with ' + (row ? 'X / □' : 'Y / △'), row ? 'mid' : 'high')
  if (call.arm === 'moving') return say('Hold position · Arm moving', 'straight')
  if (!settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x))
    return say('Hold RB / R1 / Shift to align', 'align')
  return say('Ready · Place with LB / L1 / F', 'place')
}

export function cue(b: Robot, i: number, call: Call, operator: boolean) {
  return instruction(b, i, call, operator).text
}
