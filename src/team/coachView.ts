import { describePickup } from './nextPiece'
import { endgame, returnTime } from './balance'
import { column, nodeZ, rows, type Call } from './coach'
import { dock, duration, reflect, side, type Frame, type Robot } from './game'
import { gridGoal, settled } from './alignment'
import { fk } from '../kinematics'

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

export function driveCoach(panel: HTMLElement) {
  const grid = panel.querySelector<HTMLElement>('#coachGrid')!
  const title = panel.querySelector<HTMLElement>('#coachCall')!
  const hint = panel.querySelector<HTMLElement>('#coachCue')!
  const value = panel.querySelector<HTMLElement>('#coachValue')!
  const next = panel.querySelector<HTMLElement>('#coachNext')!
  const label = panel.querySelector<HTMLElement>('#pickupLabel')!
  const pickup = panel.querySelector<HTMLElement>('#pickupName')!
  const range = panel.querySelector<HTMLElement>('#pickupRange')!
  const total = panel.querySelector<HTMLElement>('#placedTotal')!
  const counts = rows.map((row) => panel.querySelector<HTMLElement>('#placed' + row)!)
  const cells: HTMLElement[] = []
  function cell(text: string) {
    const span = document.createElement('span')
    span.textContent = text
    grid.append(span)
    return span
  }
  cell('Row')
  for (let col = 1; col <= 9; col++) cell(String(col))
  for (const row of rows) {
    cell(row)
    for (let col = 0; col < 9; col++) cells.push(cell(''))
  }
  let previous = ''
  return (frame: Frame, i: number, operator: boolean, visible: boolean, driver: boolean) => {
    const gridState = frame.coach?.[i < 3 ? 0 : 1]
    panel.hidden = !visible || !gridState
    if (panel.hidden) return
    const { board, calls } = gridState
    const call = calls[i % 3]
    const b = frame.robots[i]
    const done = frame.time >= duration
    const charge =
      !!b.docking ||
      frame.time >= duration - returnTime ||
      board.every(Boolean) ||
      (!call && !b.held && frame.time >= duration - endgame)
    const message = done
      ? 'Match complete'
      : call
        ? cue(b, i, call, operator)
        : charge
          ? b.docking
            ? b.docking + (driver ? ' · Release balance to steer' : '')
            : 'Return to station · Hold X / □ / Z to auto-dock'
          : 'Wait for an opening or switch pieces'
    if (hint.textContent !== message) hint.textContent = message
    const target = call?.pickup
    if (target && !charge) {
      const distance = Math.hypot(target.x - b.x, target.z - b.z)
      const meters = distance.toFixed(1) + ' m'
      if (range.textContent !== meters) range.textContent = meters
    }
    const placed = b.placed ?? []
    const tilt =
      charge && !done && frame.tilts
        ? Math.abs((frame.tilts[+(i >= 3)] * 180) / Math.PI).toFixed(1) + '° tilt'
        : ''
    if (charge && value.textContent !== tilt) value.textContent = tilt
    const key = JSON.stringify([i, board, call, done, charge, placed, b.held])
    if (key === previous) return call
    previous = key
    panel.dataset.piece = call?.piece ?? ''
    next.hidden = !target || charge
    if (target && !charge) {
      label.textContent = !call.objection && (b.held || call.pending) ? 'Next' : 'Get'
      pickup.textContent =
        (target.piece === 'cone' ? 'Cone' : 'Cube') + ' · ' + describePickup(target, i).label
      next.dataset.piece = target.piece
    }
    total.textContent = placed.length + ' placed'
    counts.forEach((count, row) => {
      const n = placed.filter((id) => Math.floor(id / 9) === row).length
      count.textContent = String(n)
      count.setAttribute('aria-label', rows[row] + ' ' + n)
    })
    title.textContent = done
      ? 'Final grid'
      : call
        ? 'Column ' +
          column(i, call.id) +
          ' · ' +
          rows[Math.floor(call.id / 9)] +
          ' · ' +
          (call.piece === 'cone' ? 'Cone' : 'Cube')
        : charge
          ? 'Charge station'
          : 'No open target'
    value.textContent =
      call && !done && !call.pending
        ? (call.link ? 'Link · ' : '') + '+' + call.points + ' pts'
        : tilt
    board.forEach((piece, id) => {
      const row = Math.floor(id / 9)
      const slot = cells[9 * row + column(i, id) - 1]
      const selected = !done && call?.id === id
      const kind =
        piece ?? (selected ? call.piece : row === 2 ? 'either' : id % 3 === 1 ? 'cube' : 'cone')
      slot.className = kind + (piece ? ' filled' : selected ? ' selected' : '')
      slot.classList.toggle('ours', placed.includes(id))
      slot.title =
        rows[row] +
        ' ' +
        column(i, id) +
        ' · ' +
        kind +
        (placed.includes(id)
          ? ' scored by your crew'
          : piece
            ? ' scored'
            : selected
              ? ' target'
              : ' open')
    })
    return call
  }
}
