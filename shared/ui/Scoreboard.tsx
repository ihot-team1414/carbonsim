import { useSyncExternalStore, type ReactNode } from 'react'
import { clockText, secondsText } from './index'
import { store } from './store'

type Score = {
  label: string
  remaining: number
  total: number
  average?: number
  last?: number
  side?: 'blue' | 'red'
  values: Record<string, number | string | undefined>
}
const board = store<Score>({ label: '', remaining: 0, total: 0, values: {} })
export function score(next: Score) {
  const prev = board.read()
  if (
    prev.label === next.label &&
    Math.ceil(prev.remaining) === Math.ceil(next.remaining) &&
    prev.total === next.total &&
    prev.average === next.average &&
    prev.last === next.last &&
    prev.side === next.side &&
    Object.keys(next.values).every((key) => next.values[key] === prev.values[key])
  )
    return
  board.publish(next)
}
export function Scoreboard({
  alliance = false,
  children,
}: {
  alliance?: boolean
  children?: ReactNode
}) {
  const s = useSyncExternalStore(board.subscribe, board.read),
    v = s.values
  const red = s.side === 'red'
  return (
    <div
      id="scoreboard"
      role="group"
      aria-label={alliance ? 'Alliance match statistics' : 'Team 1414 match statistics'}
      title={
        alliance
          ? 'Alliance scores and 1414 cycle times'
          : 'Only settled pieces count. Pace projects a 135-second match after two scores.'
      }
    >
      <span className="clockStat">
        <span id={alliance ? 'phase' : 'gameLabel'} data-clock-label="">
          {s.label}
        </span>
        <b id="gameTime">{clockText(s.remaining)}</b>
      </span>
      <span className="scoreStat">
        {alliance ? (
          <span id="ourSide">{red ? 'Red' : 'Blue'}</span>
        ) : (
          <>
            1414<small> scored</small>
          </>
        )}
        <b id="gamePieces">{s.total}</b>
      </span>
      {alliance ? (
        <>
          <span id="awayStat" hidden={v.away === undefined}>
            <span id="theirSide">{red ? 'Blue' : 'Red'}</span>
            <b id="awayPoints">{v.away}</b>
          </span>
          <span>
            Speaker<b id="speaker">{v.speaker}</b>
          </span>
          <span>
            Amp<b id="amp">{v.amp}</b>
          </span>
          <span id="chargeStat">
            Charge<b id="charge">{v.charge}</b>
          </span>
        </>
      ) : (
        <span>
          Pace<small> / 135s</small>
          <b id="gamePace">{v.pace ?? '—'}</b>
        </span>
      )}
      <span id="avgStat">
        Avg<small> cycle</small>
        <b id="avgCycle">{secondsText(s.average)}</b>
      </span>
      {!alliance && (
        <>
          <span>
            Last<small> cycle</small>
            <b id="lastCycle">{secondsText(s.last)}</b>
          </span>
          <span id="priorMatch" hidden={v.previous === undefined}>
            Prev<small> match</small>
            <b id="priorPieces">{v.previous}</b>
          </span>
        </>
      )}
      {children}
    </div>
  )
}
