import { Button, Kbd } from '../../../shared/ui/components'
import { useSyncExternalStore } from 'react'
import { store } from '../../../shared/ui/store'
import { clockText } from '../../../shared/ui'
import type { Frame, Recording } from '../replay'
function points(m: Frame['match']) {
  const c = m.counts
  return [
    m.score,
    2 * m.leaves + 5 * c.autoSpeaker + 2 * c.autoAmp,
    2 * c.speaker,
    5 * c.amplified,
    c.amp,
    m.parks + (m.endgame === 'climb' ? 3 : 0),
    m.foulPoints,
  ]
}

const shortcuts = [
  [
    'Live drive',
    [
      ['W A S D', 'Move relative to camera'],
      ['Q E', 'Turn'],
      ['F', 'Intake'],
      ['T', 'Cycle Speaker, Amp, Pass'],
      ['Z', 'Aim'],
      ['X', 'Aim and shoot or pass'],
      ['C', 'Climb'],
    ],
  ],
  [
    'Match',
    [
      ['Space', 'Play or pause'],
      ['← →', 'Review five seconds back or ahead'],
      ['End', 'Return to current match'],
      ['J', '1414 thoughts'],
      ['R', 'Restart'],
      ['M', 'Manual amp timing'],
      ['B', 'Amplify'],
      ['5', 'Practice traffic'],
      ['Dbl-click', 'Play or pause'],
      ['\\', 'Driver station'],
    ],
  ],
  [
    'Camera',
    [
      ['6', 'Next view'],
      ['I', 'Intake camera'],
      ['H', 'Follow 1414'],
      ['+ −', 'Zoom'],
      ['L', 'Mechanism labels'],
      ['N P', 'Planned drive and Note paths'],
      ['0', 'Traffic predictions'],
      ['V', 'Match bumpers'],
      ['G', 'Rule zones'],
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
const labels = {
  allWheels: ['1414', 'P1', 'P2', 'R1', 'R2', 'R3'],
  metrics: [
    'Match',
    'Last result',
    'Score margin',
    'Points earned',
    'Foul points conceded',
    'Foul points received',
    'Defender',
    'Contact during aim',
    'Feeds contested',
    'Alliance Notes',
    'Boosted Speaker',
    'Amplified runs',
    'Last run · shot times',
    '1414 passes',
    'Teammate passes',
    '1414 handoffs',
    'Moving goals',
    'Missed shots',
    'Notes stolen',
    '1414 steals',
    'Screen attempts',
    'Notes staged',
    'Last cycle',
    'Average cycle',
    'Endgame',
  ],
  rivalStats: [
    'Speaker',
    'Boosted Speaker',
    'Amp',
    'Amplification',
    'Passes',
    'Notes stolen',
    'R1 · Cleanup',
    'R2',
    'R3',
    'Foul points received',
    'Defender',
    'Contact during aim',
    'Feeds contested',
  ],
  readings: [
    'Drivetrain',
    'Yaw rate',
    'Mean wheel torque',
    'Mean motor current',
    'Pushing without progress',
    'Shooter pitch',
    'Exit speed',
    'Flight time',
    'Speaker look',
    'Note',
  ],
  partners: ['P1', 'P2'],
}
type Group = keyof typeof labels
type Reading = string | number
const groups = new Map<Group, ReturnType<typeof store<Reading[]>>>()
function readings(id: Group) {
  if (!groups.has(id)) groups.set(id, store<Reading[]>([]))
  return groups.get(id)!
}
export function publishRows(id: Group) {
  const rows = readings(id)
  return (...values: Reading[]) => {
    if (values.some((v, i) => rows.read()[i] !== v)) rows.publish(values)
  }
}
export function MetricRows({ id }: { id: Group }) {
  const source = readings(id)
  const values = useSyncExternalStore(source.subscribe, source.read)
  return (
    <div id={id}>
      {labels[id].map((label, i) => (
        <div className="row" key={label}>
          {id === 'partners' ? (
            <Button title={'Follow ' + label} data-track={i}>
              {label}
            </Button>
          ) : (
            <span>{label}</span>
          )}
          <b>{values[i]}</b>
        </div>
      ))}
    </div>
  )
}

const summary = store<
  { frame: Frame; events: Recording['events']; seek: (t: number) => void } | undefined
>(undefined)
export function statistics(seek: (time: number) => void) {
  let last: Recording['events'] | undefined
  let count = -1
  return (frame: Frame, tape: Recording, visible: boolean) => {
    // The recording continues to grow during replay. Only show plays up to the cursor.
    const prior = summary.read()
    if (
      !visible &&
      prior &&
      prior.frame.calls.length === frame.calls.length &&
      prior.frame.calls.at(-1)?.time === frame.calls.at(-1)?.time &&
      last === tape.events &&
      count === tape.events.length
    )
      return
    last = tape.events
    count = last.length
    const events = last.filter((event) => event.time <= frame.time)
    summary.publish({ frame, events, seek })
  }
}
const titles = [
  'Alliance',
  'Total',
  'Auto incl. leaves',
  'Speaker',
  'Amplified',
  'Amp',
  'Stage',
  'Fouls received',
]
export function Statistics({ page, setPage }: { page: string; setPage: (s: string) => void }) {
  const data = useSyncExternalStore(summary.subscribe, summary.read)
  const frame = data?.frame
  const events = data?.events ?? []
  const home = frame ? [frame.side, ...points(frame.match)] : []
  const away = frame?.away ? [frame.away.match.side, ...points(frame.away.match)] : []
  const ceiling = Math.max(
    10,
    Math.ceil(Math.max(frame?.match.score ?? 0, frame?.away?.match.score ?? 0) / 10) * 10,
  )
  function path(side: 'home' | 'away') {
    if (!frame?.[side]) return ''
    return (
      'M0 97' +
      events
        .map(
          (e) => 'H' + (e.time * 2).toFixed(2) + 'V' + (97 - (96 * e[side]) / ceiling).toFixed(2),
        )
        .join('') +
      'H' +
      (frame.time * 2).toFixed(2)
    )
  }
  return (
    <>
      <span id="matchId">Match {frame?.matchNumber}</span>
      <div className="seg" id="statViews">
        {Object.entries({
          compare: 'Score',
          plays: 'Plays',
          totals: 'Teams',
          robotData: '1414',
        }).map(([key, label]) => (
          <Button
            key={key}
            data-page={key}
            className={page === key ? 'on' : ''}
            aria-pressed={page === key}
            onClick={() => setPage(key)}
          >
            {label}
          </Button>
        ))}
      </div>
      <Button id="previousMatch" hidden />
      <div id="compare" hidden={page !== 'compare'}>
        <div id="breakdown">
          {titles.map((title, i) => (
            <div key={title}>
              <span>{title}</span>
              <b>{home[i]}</b>
              <b>{away[i]}</b>
            </div>
          ))}
        </div>
        <h2>Score over time</h2>
        <svg
          id="scorePlot"
          viewBox="0 0 300 102"
          role="img"
          aria-label="Cumulative alliance points by elapsed time"
        >
          <path d="M0 1H300 M0 49H300 M0 97H300 M30 1V97 M260 1V97" stroke="var(--line)" />
          <path id="awayLine" d={path('away')} />
          <path id="homeLine" d={path('home')} />
        </svg>
        <div className="row plotKey">
          <span>0:00</span>
          <span>Elapsed</span>
          <span>2:30</span>
        </div>
      </div>
      <div id="plays" hidden={page !== 'plays'}>
        <p className="note">Select a play to review the preceding three seconds.</p>
        <div id="events">
          {events.length
            ? events
                .slice()
                .reverse()
                .map((e, i) => (
                  <Button
                    key={events.length - i}
                    onClick={() => data?.seek(Math.max(0, e.time - 3))}
                  >
                    <span>{clockText(Math.floor(e.time))}</span>
                    {e.label}
                  </Button>
                ))
            : 'No plays yet'}
        </div>
        <h2>Referee</h2>
        <div id="callLog">
          {frame?.calls.length
            ? frame.calls
                .slice()
                .reverse()
                .map((c, i) => (
                  <div key={i} className="row">
                    {c.time.toFixed(1)}s · {c.player}
                    {c.other ? ' / ' + c.other : ''} · {c.rule} {c.detail}
                    <b>
                      +{c.points} {c.awarded}
                    </b>
                  </div>
                ))
            : 'No penalties'}
        </div>
      </div>
    </>
  )
}
