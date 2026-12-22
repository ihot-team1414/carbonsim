import { useSyncExternalStore } from 'react'
import { Button, Kbd } from '../../../shared/ui/components'
import { clockText, secondsText } from '../../../shared/ui'
import { store } from '../../../shared/ui/store'
import { levels } from '../field'
import type { AllianceScore, Frame, Recording } from '../replay'
import { CORAL_POINTS, DEEP, HORN, LEAVE, MATCH_SECONDS, NET_POINTS, PROCESSOR } from '../rules'

const phaseNames = {
  auto: 'Auto',
  delay: 'Scoring',
  teleop: 'Teleop',
  endgame: 'Endgame',
  settle: 'Scoring',
  done: 'Final',
}
type Board = {
  phase: string
  clock: string
  side: 'blue' | 'red'
  home: number
  away?: number
  coral: number[]
  algae: number
  cycle?: number
}
const board = store<Board>({
  phase: '',
  clock: '',
  side: 'blue',
  home: 0,
  coral: [0, 0, 0, 0],
  algae: 0,
})
const same = (a: Board, b: Board) =>
  a.phase === b.phase &&
  a.clock === b.clock &&
  a.side === b.side &&
  a.home === b.home &&
  a.away === b.away &&
  a.algae === b.algae &&
  a.cycle === b.cycle &&
  a.coral.every((n, i) => n === b.coral[i])

const teleop = (g: Frame) => {
  const first = g.actions.findIndex((a) => a.time > 18)
  return first < 0 ? [] : g.actions.slice(first + 1)
}
const mean = (list: number[]) =>
  list.length ? list.reduce((n, x) => n + x, 0) / list.length : undefined
const quantile = (list: number[], q: number) => {
  if (!list.length) return
  const s = [...list].sort((a, b) => a - b),
    i = (s.length - 1) * q
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1)
}
const cycles = (g: Frame) =>
  teleop(g)
    .filter((a) => a.kind === 'coral')
    .map((a) => a.seconds)

export function showBoard(g: Frame) {
  const next: Board = {
    phase: phaseNames[g.phase],
    clock: clockText(g.clock),
    side: g.side,
    home: g.home.score,
    away: g.away?.score,
    coral: levels.map((l) => g.home.coral[l]),
    algae: g.home.processor + g.home.net,
    cycle: mean(cycles(g)),
  }
  if (!same(board.read(), next)) board.publish(next)
}
export function Scoreboard() {
  const b = useSyncExternalStore(board.subscribe, board.read)
  const red = b.side === 'red'
  return (
    <div id="scoreboard" role="group" aria-label="Alliance match statistics">
      <span className="clockStat">
        <span id="phase">{b.phase}</span>
        <b id="gameTime">{b.clock}</b>
      </span>
      <span className="scoreStat">
        <span id="ourSide">{red ? 'Red' : 'Blue'}</span>
        <b id="gamePieces">{b.home}</b>
      </span>
      <span id="awayStat" hidden={b.away === undefined}>
        <span id="theirSide">{red ? 'Blue' : 'Red'}</span>
        <b id="awayPoints">{b.away}</b>
      </span>
      {levels
        .map((l, i) => [l, b.coral[i]] as const)
        .reverse()
        .map(([l, n]) => (
          <span key={l} className="levelStat" title={'Alliance Coral on ' + l}>
            <span>{l}</span>
            <b id={'count' + l}>{n}</b>
          </span>
        ))}
      <span className="levelStat" title="Alliance Algae in the processor and net">
        <span>Algae</span>
        <b id="countAlgae">{b.algae}</b>
      </span>
      <span className="extraStat" title="Mean time between 1414’s Coral releases in Teleop">
        <span>
          avg<small> cycle</small>
        </span>
        <b id="avgCycle">{secondsText(b.cycle)}</b>
      </span>
    </div>
  )
}

const summary = store<
  { frame: Frame; marks: Recording['marks']; seek: (t: number) => void } | undefined
>(undefined)
export function statistics(seek: (time: number) => void) {
  let time = -1,
    size = -1
  return (frame: Frame, tape: Recording, visible: boolean) => {
    if (!visible && summary.read()) return
    // Four updates a second are enough for a table.
    if (Math.abs(frame.time - time) < 0.25 && size === tape.marks.length) return
    time = frame.time
    size = tape.marks.length
    summary.publish({ frame, marks: tape.marks.filter((m) => m.time <= frame.time), seek })
  }
}

function points(a: AllianceScore) {
  return [
    a.score,
    a.leaves * LEAVE,
    a.coralPoints,
    a.processor * PROCESSOR,
    a.net * NET_POINTS,
    a.bargePoints,
    a.fouls,
  ]
}
const titles = ['Total', 'Leave', 'Coral', 'Processor', 'Net', 'Barge', 'Fouls received']

function Rows({ id, rows }: { id: string; rows: [string, string | number][] }) {
  return (
    <div id={id} className="statRows">
      {rows.map(([label, value]) => (
        <div className="row" key={label}>
          <span>{label}</span>
          <b>{value}</b>
        </div>
      ))}
    </div>
  )
}

function Robot({ g }: { g: Frame }) {
  const coral = cycles(g)
  const balls = teleop(g)
    .filter((a) => a.kind === 'net' || a.kind === 'processor')
    .map((a) => a.seconds)
  const placed = g.actions.filter((a) => a.kind === 'coral')
  const sum = (kind: string) =>
    g.actions.filter((a) => a.kind === kind).reduce((n, a) => n + a.points, 0)
  const auto = placed.filter((a) => a.time <= 15 && a.made)
  const top = Math.max(8, ...g.actions.map((a) => a.seconds))
  return (
    <>
      <Rows
        id="ownPoints"
        rows={[
          ['1414 points', g.ownPoints],
          ['Leave', g.ownLeave ? LEAVE : 0],
          ['Coral', sum('coral')],
          ['Processor', sum('processor')],
          ['Net', sum('net')],
          ['Barge', sum('climb')],
        ]}
      />
      <h2>Coral by level</h2>
      <Rows
        id="ownLevels"
        rows={[...levels]
          .reverse()
          .map((l) => [
            `${l} · ${CORAL_POINTS.auto[l]} Auto, ${CORAL_POINTS.teleop[l]} Teleop`,
            g.own[l],
          ])}
      />
      <h2>Cycle times</h2>
      <Rows
        id="cycleStats"
        rows={[
          ['Auto Coral', auto.length],
          ['Coral mean', secondsText(mean(coral))],
          ['Coral median', secondsText(quantile(coral, 0.5))],
          ['Coral 90th percentile', secondsText(quantile(coral, 0.9))],
          ['Algae mean', secondsText(mean(balls))],
          ['Missed placements', placed.filter((a) => !a.made && g.time - a.time > 1).length],
          ['Missed pickups', g.drops],
          ['Bumper hits', g.collisions],
          ['Distance driven', Math.round(g.driven) + ' m'],
        ]}
      />
      <h2>Every action</h2>
      <p className="note">Seconds since the previous 1414 action.</p>
      <div id="actionLog">
        {g.actions.map((a, i) => (
          <div key={i} className={a.made ? a.kind : a.kind + ' missed'}>
            <span>{clockText(Math.floor(a.time))}</span>
            <i style={{ width: Math.max(2, (100 * a.seconds) / top) + '%' }} />
            <span>
              {a.label}
              {a.source === 'rolling' ? ' · on the roll' : ''}
            </span>
            <b>{a.seconds.toFixed(1)}s</b>
            <b>{a.points ? '+' + a.points : '—'}</b>
          </div>
        ))}
      </div>
    </>
  )
}

function Alliances({ g, marks }: { g: Frame; marks: Recording['marks'] }) {
  const home = points(g.home),
    away = g.away ? points(g.away) : undefined
  const ceiling = Math.max(40, Math.ceil(Math.max(home[0], away?.[0] ?? 0) / 40) * 40)
  const line = (side: string) => {
    let total = 0
    return (
      'M0 97' +
      marks
        .filter((m) => m.side === side)
        .map((m) => {
          total += m.points
          return `H${((300 * m.time) / MATCH_SECONDS).toFixed(1)}V${(97 - (96 * total) / ceiling).toFixed(1)}`
        })
        .join('') +
      'H' +
      ((300 * g.time) / MATCH_SECONDS).toFixed(1)
    )
  }
  const rp = (a: AllianceScore) =>
    [a.rp.auto && 'Auto', a.rp.coral && 'Coral', a.rp.barge && 'Barge']
      .filter(Boolean)
      .join(', ') || '—'
  return (
    <>
      <div id="breakdown">
        <div>
          <span>Alliance</span>
          <b>{g.side}</b>
          <b>{away ? (g.side === 'blue' ? 'red' : 'blue') : ''}</b>
        </div>
        {titles.map((title, i) => (
          <div key={title}>
            <span>{title}</span>
            <b>{home[i]}</b>
            <b>{away?.[i]}</b>
          </div>
        ))}
        {[...levels].reverse().map((l) => (
          <div key={l}>
            <span>{l} Coral</span>
            <b>{g.home.coral[l]}</b>
            <b>{g.away?.coral[l]}</b>
          </div>
        ))}
        <div>
          <span>Ranking points earned</span>
          <b>{rp(g.home)}</b>
          <b>{g.away && rp(g.away)}</b>
        </div>
      </div>
      <h2>Points from play</h2>
      <svg
        id="scorePlot"
        viewBox="0 0 300 102"
        role="img"
        aria-label="Points from Coral and Algae by elapsed time"
      >
        <path d="M0 1H300 M0 49H300 M0 97H300" stroke="var(--line)" />
        <path
          d={`M${(300 * 18) / MATCH_SECONDS} 1V97 M${(300 * (HORN - 20)) / MATCH_SECONDS} 1V97`}
          stroke="var(--line)"
        />
        {away && <path id="awayLine" d={line(g.side === 'blue' ? 'red' : 'blue')} />}
        <path id="homeLine" d={line(g.side)} />
      </svg>
      <div className="row plotKey">
        <span>0</span>
        <span>{ceiling} points at the top line</span>
        <span>Horn</span>
      </div>
    </>
  )
}

export function Statistics({ page, setPage }: { page: string; setPage: (s: string) => void }) {
  const data = useSyncExternalStore(summary.subscribe, summary.read)
  const g = data?.frame
  return (
    <>
      <span id="matchId">
        Match {g?.matchNumber} · Seed {g?.seed}
      </span>
      <div className="seg" id="statViews">
        {Object.entries({ robot: '1414', compare: 'Alliances', plays: 'Plays' }).map(
          ([key, label]) => (
            <Button
              key={key}
              data-page={key}
              className={page === key ? 'on' : ''}
              aria-pressed={page === key}
              onClick={() => setPage(key)}
            >
              {label}
            </Button>
          ),
        )}
      </div>
      {g && page === 'robot' && <Robot g={g} />}
      {g && page === 'compare' && <Alliances g={g} marks={data.marks} />}
      {g && page === 'plays' && (
        <>
          <p className="note">Select a play to review the three seconds before it.</p>
          <div id="events">
            {data.marks.length
              ? data.marks
                  .slice()
                  .reverse()
                  .map((m, i) => (
                    <Button
                      key={data.marks.length - i}
                      data-side={m.side}
                      onClick={() => data.seek(Math.max(0, m.time - 3))}
                    >
                      <span>{clockText(Math.floor(m.time))}</span>
                      {m.label} · +{m.points}
                    </Button>
                  ))
              : 'No plays yet'}
          </div>
        </>
      )}
      <p className="note">
        A deep climb is worth {DEEP} points and counts three seconds after the horn.
      </p>
    </>
  )
}

const shortcuts = [
  [
    'Live drive',
    [
      ['W A S D', 'Move relative to the camera'],
      ['Q E', 'Turn'],
      ['F', 'Lower the intake'],
      ['G', 'Drive to the nearest loose Coral and take it'],
      ['T', 'Cycle L4, L3, L2, L1, Algae'],
      ['Z', 'Line up and raise the tool'],
      ['X', 'Line up and score'],
      ['C', 'Climb the deep Cage'],
    ],
  ],
  [
    'Match',
    [
      ['Space', 'Play or pause'],
      ['← →', 'Review five seconds back or ahead'],
      ['End', 'Return to the live match'],
      ['R', 'Restart this seed'],
      ['5', 'Match traffic'],
      ['\\', 'Driver station'],
    ],
  ],
  [
    'Camera',
    [
      ['6', 'Next view'],
      ['H', 'Follow 1414'],
      ['+ −', 'Zoom'],
      ['J', '1414’s decisions'],
      ['N', 'Planned path'],
      ['V', 'Match bumpers'],
      ['K', 'Rule zones'],
      ['0', 'Traffic predictions'],
      ['P', 'Estimated pose'],
      ['L', 'Coral trail'],
      ['Shift F', 'Fullscreen'],
    ],
  ],
] as const
export function Shortcuts() {
  return (
    <div id="article">
      {shortcuts.map(([title, items]) => (
        <div className="shortcutGroup" key={title}>
          <h3>{title}</h3>
          {items.map(([key, label]) => (
            <div className="shortcut" key={key}>
              {label}
              <Kbd>{key}</Kbd>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
