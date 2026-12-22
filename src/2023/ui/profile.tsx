import { Input } from '../../../shared/ui/components'
import type { Plan } from '../motion'

// Median of the peak tag speeds on 459 uninterrupted cross-field trips.
// tools/analyzeMatches.py computes it from the public Einstein 2023 tracks.
const reference = 4.33
const x = (u: number) => 8 + 282 * u
const y = (v: number) => 76 - 13 * v
export function DriveProfile({ plan }: { plan: Plan }) {
  const samples = Array.from({ length: 281 }, (_, i) => plan.sample((plan.total * i) / 280).speed)
  const line = samples.map((v, i) => x(i / 280).toFixed(2) + ',' + y(v).toFixed(2)).join(' ')
  return (
    <>
      <div className="row">
        <h3>Drive speed</h3>
        <b className="mono" id="velocity"></b>
      </div>
      <div className="speedPlot">
        <svg viewBox="0 0 298 98" aria-hidden="true">
          <defs>
            <linearGradient id="underSpeed" x2="0" y2="1">
              <stop stopColor="#fff" stopOpacity=".2" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d="M8 76H290" stroke="var(--mist-700)" />
          <path d={'M8 ' + y(reference) + 'H290'} stroke="var(--mist-400)" strokeDasharray="4 4" />
          <polygon points={line + ' 290,76 8,76'} fill="url(#underSpeed)" />
          <polyline
            points={line}
            fill="none"
            stroke="var(--signal)"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {[0, 0.25, 0.5, 0.75, 1].map((u) => (
            <text
              key={u}
              className="axis"
              x={x(u)}
              y="92"
              textAnchor={u === 0 ? 'start' : u === 1 ? 'end' : 'middle'}
            >
              {+(plan.total * u).toFixed(1)}s
            </text>
          ))}
          <g id="speedHead">
            <path d="M0 6V76" stroke="var(--mist-400)" />
            <circle r="3.4" fill="var(--signal)" />
          </g>
        </svg>
        <Input
          type="range"
          aria-label="Seek by drive speed chart"
          id="speedSeek"
          min="0"
          max={plan.total}
          step="0.01"
          defaultValue={0}
        />
      </div>
      <p className="note">
        Peak {Math.max(...samples).toFixed(2)} m/s. The dashed line marks {reference} m/s, the
        median peak across 459 uninterrupted crossings at the{' '}
        <a
          href="https://www.thebluealliance.com/match/2023cmptx_f1m1"
          target="_blank"
          rel="noreferrer"
        >
          2023 Championship
        </a>
        .
      </p>
    </>
  )
}
export function moveProfile(plan: Plan, t: number) {
  const speed = plan.sample(t).speed
  const seek = document.querySelector<HTMLInputElement>('#speedSeek')!
  seek.value = String(t)
  seek.setAttribute(
    'aria-valuetext',
    t.toFixed(2) + ' seconds, ' + speed.toFixed(2) + ' metres per second',
  )
  document.querySelector('#velocity')!.textContent = speed.toFixed(2) + ' m/s'
  const head = document.querySelector('#speedHead')!
  head.setAttribute('transform', 'translate(' + x(t / plan.total) + ',0)')
  head.querySelector('circle')!.setAttribute('cy', String(y(speed)))
}

// Plot vertical velocity so bounces and post deflections are visible even
// when the change in height is small. For a cone, follow its open base.
export function ImpactProfile({ plan: p }: { plan: Plan }) {
  const { duration, at, impacts, scored } = p.flight
  const samples = Array.from({ length: 281 }, (_, i) => at((i * duration) / 280).vy)
  const peak = Math.max(1, ...samples.map(Math.abs))
  const line = samples
    .map((v, i) => x(i / 280).toFixed(1) + ',' + (42 - (35 * v) / peak).toFixed(1))
    .join(' ')
  return (
    <>
      <div className="row impactHead">
        <span>Vertical speed</span>
        <b className="mono" id="pieceVy"></b>
      </div>
      <div className="speedPlot">
        <svg viewBox="0 0 298 96" aria-hidden="true">
          <path d="M8 42H290" stroke="var(--mist-500)" strokeDasharray="3 3" />
          <polyline
            points={line}
            fill="none"
            stroke={p.c.piece === 'cube' ? 'var(--cube)' : 'var(--cone)'}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M0 4V79" stroke="var(--ink)" id="impactHead" />
          <text className="axis" x="8" y="92">
            Exit
          </text>
          <text className="axis" textAnchor="end" x="290" y="92">
            {Math.round(duration * 1000)} ms
          </text>
        </svg>
        <Input
          type="range"
          id="impactSeek"
          aria-label="Inspect piece motion after release"
          min="0"
          max={duration}
          step=".001"
          defaultValue={0}
        />
      </div>
      <div className="row impactHead">
        <span>
          {impacts} impact{impacts === 1 ? '' : 's'}
        </span>
        <b className={scored ? '' : 'warn'}>{scored ? 'Scored' : 'Missed'}</b>
      </div>
    </>
  )
}
export function moveImpact(p: Plan, t: number) {
  const elapsed = Math.max(0, Math.min(p.flight.duration, t - p.free))
  const range = document.querySelector<HTMLInputElement>('#impactSeek')!
  const vy = p.flight.at(elapsed).vy
  range.value = String(elapsed)
  range.setAttribute(
    'aria-valuetext',
    Math.round(elapsed * 1000) + ' milliseconds, ' + vy.toFixed(2) + ' metres per second',
  )
  document
    .querySelector('#impactHead')!
    .setAttribute('transform', 'translate(' + x(elapsed / p.flight.duration) + ',0)')
  document.querySelector('#pieceVy')!.textContent = vy.toFixed(2) + ' m/s'
}
