import { Fragment } from 'react'
import { describePickup } from '../../team/nextPiece'
import { endgame, returnTime } from '../../team/balance'
import { column, rows } from '../../team/coach'
import { duration } from '../../team/game'
import { cue } from './coachView'
import { Hybrid } from '../../../../shared/ui/icons'
import { Piece } from './icons'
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
  // The tile repeats the flag above that node on the field. The icon stands in
  // for the piece name, which stays in the text for screen readers.
  const title = call ? (
    <>
      <span className="unseen">Column </span>
      <span className="callColumn">{column(i, call.id)}</span>
      <span className="unseen"> · </span>
      {rows[Math.floor(call.id / 9)]}
      <span className="unseen"> · {call.piece === 'cone' ? 'Cone' : 'Cube'}</span>
      <Piece kind={call.piece} />
    </>
  ) : charge ? (
    'Charge station'
  ) : (
    'No open target'
  )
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
      >
        {kind === 'either' ? <Hybrid /> : <Piece kind={kind} />}
      </span>
    )
  })
  return (
    <>
      <section id="coach" data-piece={call?.piece} data-call={!!call} aria-label="Drive coach">
        <strong id="coachCall" aria-live="polite">
          {title}
        </strong>
        {value && <span id="coachValue">{value}</span>}
        <div id="coachCue">{hint}</div>
        {target && !charge && (
          <div id="coachNext" data-piece={target.piece}>
            <span id="pickupLabel">
              {!call.objection && (b.held || call.pending) ? 'Next' : 'Get'}
            </span>
            <Piece kind={target.piece} />
            <strong id="pickupName">
              <span className="unseen">{target.piece === 'cone' ? 'Cone' : 'Cube'} · </span>
              {describePickup(target, i).label}
            </strong>
            <span id="pickupRange">{Math.hypot(target.x - b.x, target.z - b.z).toFixed(1)} m</span>
          </div>
        )}
      </section>
      <div id="coachStats" data-piece={call?.piece}>
        <div id="coachGrid" role="group" aria-label="Scoring grid from your station">
          <span />
          {Array.from({ length: 9 }, (_, col) => (
            <span key={col} data-target={call && column(i, call.id) === col + 1}>
              {col + 1}
            </span>
          ))}
          {rows.map((row, r) => (
            <Fragment key={row}>
              <span>{row}</span>
              {Array.from({ length: 9 }, (_, j) => cells[r * 9 + column(i, j) - 1])}
            </Fragment>
          ))}
        </div>
        <div
          id="crewPlaced"
          className="unseen"
          role="group"
          aria-label="Pieces placed by this crew"
        >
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
    </>
  )
}
