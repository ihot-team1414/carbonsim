import { useMemo } from 'react'
import {
  FIELD_CENTER_X,
  FIELD_MAX_X,
  FIELD_MIN_X,
  FIELD_MAX_Z,
  FIELD_MIN_Z,
  stations,
} from '../../fieldLayout'
import { duration, names } from '../../team/game'
import { rosterAt, snapshotAt, type Tape } from '../../team/recording'
import type { Review } from './room'

const width = FIELD_MAX_X - FIELD_MIN_X
const depth = FIELD_MAX_Z - FIELD_MIN_Z
const point = (b: { x: number; z: number }) => b.x.toFixed(3) + ',' + b.z.toFixed(3)
const speed = (b: { vx: number; vz: number }) => Math.hypot(b.vx, b.vz)

function traces(tape: Tape, i: number) {
  const samples = tape.frames.map((frame) => frame.robots[i])
  const peak = Math.max(...samples.map(speed))
  const scale = 90 / Math.max(1, Math.ceil(peak))
  return {
    peak,
    path: samples.map(point).join(' '),
    speeds: samples
      .map((b, j) =>
        [
          ((500 * tape.frames[j].time) / duration).toFixed(2),
          (95 - speed(b) * scale).toFixed(2),
        ].join(','),
      )
      .join(' '),
  }
}

// The whole route stays visible. The brighter segment is a fixed interval
// behind the cursor, recomputed on seeks in either direction.
export function Driving({ review, index: i }: { review: Review; index: number }) {
  const { tape, time } = review
  const trace = useMemo(() => traces(tape, i), [tape, i])
  const b = snapshotAt(tape, time).frame.robots[i]
  const recent = tape.frames
    .filter((f) => f.time <= time && f.time >= time - 6)
    .map((f) => point(f.robots[i]))
    .join(' ')
  const driver = rosterAt(tape, time).seats[i * 2]
  const cursor = (500 * time) / duration
  return (
    <div className="driving">
      <svg
        role="img"
        aria-label="Recorded route with the last six seconds highlighted"
        viewBox={[FIELD_MIN_X, FIELD_MIN_Z, width, depth].join(' ')}
      >
        <rect x={FIELD_MIN_X} y={FIELD_MIN_Z} width={width} height={depth} fill="#1b2531" />
        <path
          d={'M' + FIELD_CENTER_X + ' ' + FIELD_MIN_Z + 'v' + depth}
          stroke="#ffffff40"
          strokeWidth={0.06}
        />
        {stations.map((s) => (
          <rect
            key={s.alliance}
            x={s.x - s.halfLength}
            y={s.z - s.halfWidth}
            width={2 * s.halfLength}
            height={2 * s.halfWidth}
            fill={'var(--' + s.alliance + ')'}
            opacity={0.3}
          />
        ))}
        <g fill="none" strokeLinejoin="round" strokeLinecap="round">
          <polyline points={trace.path} stroke="#92a5bc" strokeWidth={0.065} />
          <polyline points={recent} stroke="var(--lime)" strokeWidth={0.15} />
        </g>
        <g transform={'translate(' + b.x + ' ' + b.z + ') rotate(' + (b.yaw * 180) / Math.PI + ')'}>
          <rect
            x={-b.half}
            y={-b.half}
            width={2 * b.half}
            height={2 * b.half}
            fill={i < 3 ? 'var(--blue)' : 'var(--red)'}
            stroke="white"
            strokeWidth={0.07}
          />
          <path d="M-.12 -.24L.25 0L-.12 .24Z" fill="#0b121b" />
        </g>
      </svg>
      <div>
        <strong>
          {names[i]} · {driver?.name ?? 'AI'} driving
        </strong>
        <p>
          {speed(b).toFixed(2)} m/s now · {trace.peak.toFixed(2)} m/s match peak
        </p>
        <svg role="img" aria-label="Robot speed across the match" viewBox="0 0 500 100">
          <polyline
            points={trace.speeds}
            fill="none"
            stroke={i < 3 ? 'var(--blue)' : 'var(--red)'}
            strokeWidth={2}
          />
          <path d={'M' + cursor + ' 0v100'} stroke="var(--lime)" strokeWidth={3} />
        </svg>
        <p>Scrub to follow the last six seconds of travel in green.</p>
      </div>
    </div>
  )
}
