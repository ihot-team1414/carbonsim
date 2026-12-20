import {
  Button,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../../shared/ui/components'
import { Fragment, useSyncExternalStore, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { store } from '../../../shared/ui/store'
import { names, type Plan } from '../motion'
import type { swerve } from '../physics'
import { colors } from '../renderer/colors'

const num = (v: number) => v.toFixed(2)
function useReading<T>(source: ReturnType<typeof store<T>>) {
  return useSyncExternalStore(source.subscribe, source.read)
}

export function JointLabels() {
  return (
    <div id="labels">
      {names.map((name, i) => (
        <div className="joint" key={name} style={{ '--c': colors[i] } as CSSProperties} hidden>
          <b />
          <span>{name}</span>
        </div>
      ))}
    </div>
  )
}
export function JointValues() {
  return (
    <div id="values">
      {names.map((name, i) => (
        <div key={name}>
          <div className="legend" style={{ '--c': colors[i] } as CSSProperties}>
            <b />
            {name}
          </div>
          <span className="metric" />
        </div>
      ))}
    </div>
  )
}

// Charts are resampled only for a new, visible plan. The render loop moves
// the cursor directly on subsequent frames.
const chart = store<{ points: string[]; total: number } | undefined>(undefined)
export function plot(cycle: Plan) {
  const samples = Array.from({ length: 241 }, (_, j) => cycle.sample((cycle.total * j) / 240).q)
  const points = colors.map((_, i) =>
    samples.map((q, j) => num(31 + (j / 240) * 258) + ',' + num(54 - q[i] * 0.28)).join(' '),
  )
  flushSync(() => chart.publish({ points, total: cycle.total }))
}
export function Chart() {
  const line = useReading(chart)
  return (
    <div id="graph">
      {line && (
        <svg viewBox="0 0 298 128" aria-label="Joint angle versus time">
          {[150, 75, 0, -75, -150].map((a) => (
            <Fragment key={a}>
              <path
                d={'M31 ' + (54 - a * 0.28) + 'H289'}
                stroke="#394447"
                strokeDasharray={a === 0 ? '0' : '3 3'}
              />
              {a % 150 === 0 && (
                <text className="axis" y={57 - a * 0.28} x="24" textAnchor="end">
                  {a}°
                </text>
              )}
            </Fragment>
          ))}
          {line.points.map((points, i) => (
            <polyline
              key={i}
              points={points}
              fill="none"
              stroke={colors[i]}
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          ))}
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <text key={v} className="axis" y="119" x={31 + 258 * v} textAnchor="middle">
              {+(v * line.total).toFixed(1)}s
            </text>
          ))}
          <g id="playhead">
            <path d="M0 5V101" stroke="#9ca8ab" strokeWidth="1.2" />
            {colors.map((c) => (
              <circle key={c} r="3.4" fill={c} stroke="white" strokeWidth="1.3" />
            ))}
          </g>
        </svg>
      )}
    </div>
  )
}
type Marker = { start: number; name: string }
const timeline = store<{ ticks: number[]; phases: Marker[]; seek: (s: number) => void }>({
  ticks: [],
  phases: [],
  seek: () => {},
})
export function setTimeline(ticks: number[], phases: Marker[], seek: (s: number) => void) {
  flushSync(() => timeline.publish({ ticks, phases, seek }))
}
export function Ticks() {
  return (
    <div id="ticks">
      {useReading(timeline).ticks.map((left, i) => (
        <i key={i} style={{ left: left + '%' }} />
      ))}
    </div>
  )
}
const short: Record<string, string> = {
  'To pickup': 'Pickup',
  Approach: 'Reach',
  Redirect: 'Reroute',
  Intake: 'Grip',
  Release: 'Score',
  Deploy: 'Extend',
}
export function Captions() {
  const { phases, seek } = useReading(timeline)
  return (
    <div id="captions">
      {phases.map(({ name, start }, i) => (
        <Button
          key={i}
          data-t={i ? start : 0}
          title={'Seek to ' + name}
          onClick={() => seek(i ? start : 0)}
        >
          {short[name] ?? name}
        </Button>
      ))}
    </div>
  )
}

export const feed = store<{
  title: string
  value: string
  detail: string
  percent?: number
  cube?: boolean
}>({ title: '', value: '', detail: '' })
export function Feed() {
  const { title, value, detail, percent, cube } = useReading(feed)
  return (
    <div id="nip" className="floating" hidden>
      <div className="row">
        {title} <b>{value}</b>
      </div>
      {percent !== undefined && (
        <div className={cube ? 'bar cubeMeter' : 'bar'}>
          <div style={{ width: percent + '%', background: cube ? '#b591ec' : undefined }} />
        </div>
      )}
      <span>{detail}</span>
    </div>
  )
}
export const grip = store({ x: 0, y: 0, pitch: 0 })
export function Grip() {
  const f = useReading(grip)
  return (
    <div id="readout" className="floating" hidden>
      <span>
        Grip X<b>{num(f.x)} m</b>
      </span>
      <span>
        Y<b>{num(f.y)} m</b>
      </span>
      <span>
        Pitch<b>{f.pitch.toFixed(1)}°</b>
      </span>
    </div>
  )
}
type Wheels = ReturnType<typeof swerve>
export const liveWheels = store<Wheels>([])
function WheelTable({ wheels }: { wheels: Wheels }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Wheel</TableHead>
          <TableHead>Angle</TableHead>
          <TableHead>m/s</TableHead>
          <TableHead>RPM</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {wheels.map((v, i) => (
          <TableRow key={i}>
            <TableCell>{['Rear L', 'Rear R', 'Front L', 'Front R'][i]}</TableCell>
            <TableCell>{Math.round((v.angle * 180) / Math.PI)}°</TableCell>
            <TableCell>{num(v.speed)}</TableCell>
            <TableCell>{Math.round(v.rpm)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
export function DriveReadout() {
  return (
    <div id="driveReadout">
      <h3>Swerve modules</h3>
      <WheelTable wheels={useReading(liveWheels)} />
    </div>
  )
}
export const forces = store<ReturnType<Plan['forces']> | undefined>(undefined)
export function Modules() {
  const f = useReading(forces)
  return <div id="moduleData">{f && <WheelTable wheels={f.wheels} />}</div>
}
export function Motors() {
  const f = useReading(forces)
  return (
    <TableBody id="motors">
      {f &&
        [...f.arm, f.roller].map((v, i) => (
          <TableRow key={i} className={v.usage > 1 ? 'warn' : ''}>
            <TableCell>{names[i] ?? 'Rollers'}</TableCell>
            <TableCell>{v.torque.toFixed(1)}</TableCell>
            <TableCell>{Math.round(v.rpm)}</TableCell>
            <TableCell>{v.current.toFixed(1)}</TableCell>
            <TableCell>{v.volts.toFixed(1)}</TableCell>
          </TableRow>
        ))}
    </TableBody>
  )
}
export function Load() {
  const f = useReading(forces)
  return (
    <div id="load">
      {f && (
        <>
          <div className="row">
            <span>Mass</span>
            <b>{f.mass.toFixed(1)} kg</b>
          </div>
          <div className="row">
            <span>Center height</span>
            <b>{num(f.cy)} m</b>
          </div>
          <div className="row">
            <span>Tip margin</span>
            <b>{(f.tip * 100).toFixed(1)} cm</b>
          </div>
          <div className="balance">
            <i
              style={{ left: Math.max(0, Math.min(100, 50 + (f.pressure * 50) / 0.32385)) + '%' }}
            />
          </div>
          <div className="row">
            <span>Rear</span>
            <span>Front</span>
          </div>
          {f.usage > 1 && <b className="warn">Estimated limit exceeded</b>}
        </>
      )}
    </div>
  )
}
