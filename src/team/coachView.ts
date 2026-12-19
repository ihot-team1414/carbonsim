import { column, nodeZ, rows, type Call } from './coach'
import { dock, duration, reflect, side, type Frame, type Robot } from './game'
import { gridGoal, settled } from './alignment'
import { fk } from '../kinematics'

export function cue(b: Robot, i: number, call: Call, operator: boolean) {
  if (call.pending) return 'Released · Waiting for the piece to settle'
  if (
    b.alignment &&
    (!operator || !b.held || !settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x))
  )
    return b.alignment
  if (!b.held) {
    if (b.task === 'single') return 'Single substation · Hold RB / R1 / Shift to align'
    if (b.task === 'shelf') return 'Double substation · Hold RB / R1 / Shift to align'
    if (b.task === 'ground') return 'Pick up a ' + call.piece + ' · Hold RB / R1 / Shift to align'
    return 'Pick up a ' + call.piece + ' for this opening'
  }
  const row = Math.floor(call.id / 9)
  const right = (b.z - nodeZ(call.id)) * side(i)
  const depth = dock - reflect(b.x, i)
  if (depth > 2) return 'Return to your grid'
  if (
    Math.hypot(right, depth) <= 0.55 &&
    Math.cos(b.yaw) * side(i) > 0.79 &&
    !settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x)
  )
    return 'Hold RB / R1 / Shift to align to grid'
  if (Math.abs(right) > (b.held === 'cone' && row !== 2 ? 0.033 : 0.06))
    return 'Slide ' + (right > 0 ? 'right' : 'left') + ' ' + Math.abs(right).toFixed(2) + ' m'
  if (Math.cos(b.yaw) * side(i) <= Math.cos(0.035)) return 'Turn to face your grid squarely'
  if (Math.abs(depth) > 0.025)
    return depth > 0 ? 'Move closer to the grid' : 'Back away from the grid'
  if (Math.hypot(b.vx, b.vz) >= 0.12 || Math.abs(b.omega) >= 0.12) return 'Stop at the grid'
  if (!operator) return 'Ease off both sticks · AI operator handles placement'
  if (b.mode !== b.held && row !== 2) return 'Switch to ' + b.held + ' mode · View / Create / C'
  if (row === 2) {
    if (b.task === 'hybrid') return 'Keep holding LB / L1 / F to place'
    if (b.task !== 'stow') return 'Stow first · RB / R1 / R'
    return 'Hold LB / L1 / F for the hybrid row'
  }
  if (call.arm === 'select') return 'Aligned · Raise arm with ' + (row ? 'X / □' : 'Y / △')
  if (call.arm === 'moving') return 'Hold position · Arm moving'
  if (!settled(b, gridGoal(i, call.id, b.held), fk(b.q, b.held).x))
    return 'Hold RB / R1 / Shift to align'
  return 'Ready · Place with LB / L1 / F'
}

export function driveCoach(panel: HTMLElement) {
  const grid = panel.querySelector<HTMLElement>('#coachGrid')!
  const title = panel.querySelector<HTMLElement>('#coachCall')!
  const hint = panel.querySelector<HTMLElement>('#coachCue')!
  const value = panel.querySelector<HTMLElement>('#coachValue')!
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
  return (frame: Frame, i: number, operator: boolean, visible: boolean) => {
    const gridState = frame.coach?.[i < 3 ? 0 : 1]
    panel.hidden = !visible || !gridState
    if (panel.hidden) return
    const { board, calls } = gridState
    const call = calls[i % 3]
    const b = frame.robots[i]
    const done = frame.time >= duration
    const charge = frame.time > duration - 9 || board.every(Boolean)
    const message = done
      ? 'Match complete'
      : call
        ? cue(b, i, call, operator)
        : charge
          ? 'Head to your charge station'
          : 'Wait for an opening or switch pieces'
    if (hint.textContent !== message) hint.textContent = message
    const key = JSON.stringify([i, board, call, done, charge])
    if (key === previous) return call
    previous = key
    panel.dataset.piece = call?.piece ?? ''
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
          ? 'Balance'
          : 'No open target'
    value.textContent =
      call && !done && !call.pending
        ? (call.link ? 'Link · ' : '') + '+' + call.points + ' pts'
        : ''
    board.forEach((piece, id) => {
      const row = Math.floor(id / 9)
      const slot = cells[9 * row + column(i, id) - 1]
      const selected = !done && call?.id === id
      const kind =
        piece ?? (selected ? call.piece : row === 2 ? 'either' : id % 3 === 1 ? 'cube' : 'cone')
      slot.className = kind + (piece ? ' filled' : selected ? ' selected' : '')
      slot.title =
        rows[row] +
        ' ' +
        column(i, id) +
        ' · ' +
        kind +
        (piece ? ' scored' : selected ? ' target' : ' open')
    })
    return call
  }
}
