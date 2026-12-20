import { Crosshair } from 'lucide-react'
import { Badge } from '../../../../shared/ui/components'
import { Fragment } from 'react'
import { describePickup } from '../../team/nextPiece'
import { endgame, returnTime } from '../../team/balance'
import { column, rows } from '../../team/coach'
import { duration } from '../../team/game'
import { cue } from './coachView'
import type { Snapshot } from '../../team/session'

export function Coach({ snapshot, index: i }: { snapshot: Snapshot; index: number }) {
  const { frame, owners } = snapshot
  const grid = frame.coach?.[+(i >= 3)]
  if (!grid) return null
  const { board, calls } = grid
  const call = calls[i % 3],
    b = frame.robots[i]
  const charge =
    !!b.docking ||
    frame.time >= duration - returnTime ||
    board.every(Boolean) ||
    (!call && !b.held && frame.time >= duration - endgame)
  const hint = call
    ? cue(b, i, call, owners[2 * i + 1] != null)
    : charge
      ? b.docking
        ? b.docking + (owners[i * 2] != null ? ' · Release balance to steer' : '')
        : 'Return to station · Hold X / □ / Z to auto-dock'
      : 'Wait for an opening or switch pieces'
  const target = call?.pickup
  const placed = b.placed ?? []
  const tilt =
    charge && frame.tilts
      ? Math.abs((frame.tilts[+(i >= 3)] * 180) / Math.PI).toFixed(1) + '° tilt'
      : ''
  const value =
    call && !call.pending ? (call.link ? 'Link · ' : '') + '+' + call.points + ' pts' : tilt
  const title = call
    ? 'Column ' +
      column(i, call.id) +
      ' · ' +
      rows[Math.floor(call.id / 9)] +
      ' · ' +
      (call.piece === 'cone' ? 'Cone' : 'Cube')
    : charge
      ? 'Charge station'
      : 'No open target'
  const cells = board.map((piece, id) => {
    const row = Math.floor(id / 9),
      selected = call?.id === id
    const kind =
      piece ?? (selected ? call.piece : row === 2 ? 'either' : id % 3 === 1 ? 'cube' : 'cone')
    const ours = placed.includes(id)
    const label =
      rows[row] +
      ' ' +
      column(i, id) +
      ' · ' +
      kind +
      (ours ? ' scored by your crew' : piece ? ' scored' : selected ? ' target' : ' open')
    return (
      <span
        key={id}
        className={kind + (piece ? ' filled' : selected ? ' selected' : '') + (ours ? ' ours' : '')}
        title={label}
      />
    )
  })
  return (
    <section id="coach" data-piece={call?.piece} aria-label="Drive coach">
      <div className="instructions">
        <div className="crewTitle">
          <span>
            <Crosshair size={15} />
            Drive coach
          </span>
          {value && (
            <Badge variant="outline" id="coachValue">
              {value}
            </Badge>
          )}
        </div>
        <strong id="coachCall" aria-live="polite">
          {title}
        </strong>
        <div id="coachCue">{hint}</div>
        {target && !charge && (
          <div id="coachNext" data-piece={target.piece}>
            <span id="pickupLabel">
              {!call.objection && (b.held || call.pending) ? 'Next' : 'Get'}
            </span>
            <strong id="pickupName">
              {target.piece === 'cone' ? 'Cone' : 'Cube'} · {describePickup(target, i).label}
            </strong>
            <span id="pickupRange">{Math.hypot(target.x - b.x, target.z - b.z).toFixed(1)} m</span>
          </div>
        )}
      </div>
      <div id="coachStats">
        <div id="coachGrid" aria-label="Scoring grid from your station">
          <span>Row</span>
          {Array.from({ length: 9 }, (_, col) => (
            <span key={col} data-target={call && column(i, call.id) === col + 1}>
              {col + 1}
            </span>
          ))}
          {rows.map((row, r) => (
            <Fragment key={row}>
              <span data-target={call && Math.floor(call.id / 9) === r}>{row}</span>
              {Array.from({ length: 9 }, (_, j) => cells[r * 9 + column(i, j) - 1])}
            </Fragment>
          ))}
        </div>
        <div id="crewPlaced" aria-label="Pieces placed by this crew">
          <strong id="placedTotal">{placed.length} placed</strong>
          {rows.map((row, r) => {
            const n = placed.filter((id) => Math.floor(id / 9) === r).length
            return (
              <span key={row} id={'placed' + row} aria-label={row + ' ' + n}>
                {n}
              </span>
            )
          })}
        </div>
      </div>
    </section>
  )
}
