import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  frameCsv,
  frameDefaults,
  frameLimits,
  frameRate,
  frameStocks,
  frameSummary,
  frameTrial,
  type FrameSample,
  type FrameSetup,
  type FrameSide,
  type FrameStock,
  type FrameTrace,
} from '../../../shared/trial/frame'
import { Button, Input, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
import { Pause, Play, Restart } from '../../../shared/ui/icons'
import { saveCsv, TimePlot, TrialDialog, type TrialControls } from './TrialDialog'
import './frameTest.css'

const stockNames: Record<FrameStock, string> = {
  polycarbonate: 'Polycarbonate',
  aluminum6061: '6061-T6 aluminum',
  steel: 'A36 steel',
}
type Settings = { setup: FrameSetup; change: (edit: Partial<FrameSetup>) => void }
type Field = keyof typeof frameLimits
type Plot = 'flex' | 'load' | 'force'

const fields: Record<Field, [string, string, number, number]> = {
  length: ['Length', 'mm', 1000, 5],
  height: ['Height', 'mm', 1000, 5],
  thickness: ['Thickness', 'mm', 1000, 0.1],
  clamp: ['Backed length', 'mm', 1000, 5],
  tipMass: ['Tip mass', 'g', 1000, 10],
  cartMass: ['Each cart', 'kg', 1, 0.5],
  closingSpeed: ['Closing speed', 'm/s', 1, 0.01],
  skin: ['Tip stiffness', 'kN/m', 0.001, 0.5],
  driveSpeed: ['Drive speed', 'm/s', 1, 0.1],
  yawRate: ['Target yaw', 'rad/s', 1, 0.1],
  riseTime: ['Spin-up', 'ms', 1000, 10],
}

const mm = (metres: number) => +(1000 * metres).toFixed(4)
const display = (v: number) => v.toFixed(Math.abs(v) < 0.1 && v ? 3 : 2)
const sides = ['a', 'b'] as const

function FieldInput({ name, setup, change }: Settings & { name: Field }) {
  const [label, unit, scale, step] = fields[name]
  const [min, max] = frameLimits[name].map((v) => v * scale)
  const [edit, setEdit] = useState<string>()
  // A high-rate comparison can take several frames. Let the user finish
  // typing a dimension before running all three material cases.
  useEffect(() => {
    if (!edit) return
    const value = Number(edit)
    if (!(value >= min && value <= max) || value / scale === setup[name]) return
    const timer = setTimeout(() => change({ [name]: value / scale }), 180)
    return () => clearTimeout(timer)
  }, [edit, name, setup, change, min, max, scale])
  return (
    <label title={`${min} to ${max} ${unit}`}>
      {label}
      <span>
        <Input
          type="number"
          inputMode="decimal"
          aria-label={label + ' (' + unit + ')'}
          min={min}
          max={max}
          step={step}
          value={edit ?? +(setup[name] * scale).toFixed(6)}
          onChange={(e) => setEdit(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={(e) => {
            const value = e.currentTarget.valueAsNumber
            setEdit(undefined)
            if (Number.isFinite(value))
              change({ [name]: Math.min(max, Math.max(min, value)) / scale })
          }}
        />
        {unit}
      </span>
    </label>
  )
}

type Clock = { rate: number; setRate: (rate: number) => void }

function Setup({ setup, change, rate, setRate }: Settings & Clock) {
  const impact = setup.mode === 'impact'
  const names: Field[] = [
    'length',
    'height',
    'thickness',
    'clamp',
    'tipMass',
    ...(impact
      ? (['cartMass', 'closingSpeed', 'skin'] as const)
      : (['driveSpeed', 'yawRate', 'riseTime'] as const)),
  ]
  return (
    <>
      <div className="frameRow">
        <h3>
          Both strips <span>· {mm(setup.length - setup.clamp)} mm free</span>
        </h3>
        <Button
          onClick={() => {
            setRate(frameRate)
            change({ ...frameDefaults, mode: setup.mode })
          }}
        >
          Reset
        </Button>
      </div>
      <div className="frameFields">
        {names.map((name) => (
          <FieldInput key={name} name={name} setup={setup} change={change} />
        ))}
        <label>
          Solver rate
          <NativeSelect
            aria-label="Solver rate"
            value={rate}
            onChange={(e) => setRate(+e.target.value)}
          >
            {[frameRate, 2 * frameRate, 4 * frameRate].map((value) => (
              <NativeSelectOption key={value} value={value}>
                {value} Hz
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
    </>
  )
}

function Pair({ setup, change, result }: Settings & { result: ReturnType<typeof frameSummary> }) {
  return (
    <div className="framePair">
      {sides.map((id) => {
        const letter = id.toUpperCase()
        return (
          <div key={id} className={'series' + letter}>
            <div className="framePeak">
              <b>{letter}</b>
              <output aria-label={'Peak flex ' + letter}>
                {display(mm(result[id].flexM))} <small>mm</small>
              </output>
              <small>peak</small>
            </div>
            <NativeSelect
              aria-label={'Material ' + letter}
              value={setup[id]}
              onChange={(e) => change({ [id]: e.target.value })}
            >
              {frameStocks.map((stock) => (
                <NativeSelectOption key={stock} value={stock}>
                  {stockNames[stock]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )
      })}
    </div>
  )
}

/** Plan view. Only Z is magnified. Centre the view on the two tip surfaces
 * and zoom out when the carts separate. The dashed line follows the clamp. */
function Diagram({
  trace,
  sample,
  scale,
}: {
  trace: FrameTrace
  sample: FrameSample
  scale: number
}) {
  const grid = useId()
  const { setup } = trace
  const impact = setup.mode === 'impact'
  const { a, b, force, yaw } = sample
  const center = (a.mount + a.flex + b.mount + b.flex) / 2
  const extent = Math.max(
    ...[a, b].flatMap((side) => side.shape.map((z) => Math.abs(side.mount + z - center))),
  )
  const horizontal = (impact ? 223 : 370) / setup.length
  const vertical = !scale
    ? horizontal
    : impact
      ? Math.min(51 / Math.max(scale, extent), (18 * setup.skin) / force)
      : 32 / scale
  const span = horizontal * (setup.length - setup.clamp)
  const thickness = Math.min(10, Math.max(3, horizontal * setup.thickness))

  function bar(side: FrameSide, first: boolean) {
    const sign = first ? -1 : 1
    const direction = !first && impact ? -1 : 1
    const tip = impact ? 260 : 407
    const root = tip - direction * span
    const base = 90 + (impact ? sign * 14 + vertical * (side.mount - center) : sign * 43)
    const end = base + side.flex * vertical
    const points = side.shape.map((z, i) => [
      root + (direction * span * i) / (side.shape.length - 1),
      base + z * vertical,
    ])
    const backing = horizontal * setup.clamp
    return (
      <g color={first ? 'var(--a)' : 'var(--b)'}>
        <polygon
          points={points.join(' ') + ' ' + tip + ',' + base}
          fill="currentColor"
          opacity=".14"
        />
        <path
          d={`M${root} ${base}H${tip}`}
          stroke="currentColor"
          strokeOpacity=".66"
          strokeWidth="1.5"
          strokeDasharray="5 4"
        />
        <polyline
          points={points.join(' ')}
          stroke="currentColor"
          strokeWidth={thickness}
          fill="none"
          strokeLinejoin="round"
        />
        {points.slice(1, -1).map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.2" fill="var(--well)" stroke="currentColor" />
        ))}
        <g transform={`translate(${root} ${base}) scale(${direction} 1)`}>
          <rect
            x={-backing - 28}
            y="-17"
            width={backing + 28}
            height="34"
            fill="var(--raised)"
            stroke="var(--mist-600)"
          />
          <path d={`M${-backing} 0H0`} stroke="currentColor" strokeWidth={thickness} opacity=".5" />
          <path d="M0 -18V18" stroke="currentColor" strokeWidth="3" />
          <path d="M-9 -10h4M-9 10h4" stroke="var(--mist-300)" strokeWidth="4" />
        </g>
        <text
          x={root - direction * (backing + 17)}
          y={base + 6}
          fill="currentColor"
          textAnchor="middle"
        >
          {first ? 'A' : 'B'}
        </text>
        <ellipse
          cx={tip}
          cy={end}
          rx="14"
          ry={14 - (vertical * force) / (2 * setup.skin)}
          stroke="currentColor"
          fill="var(--well)"
          strokeWidth="2"
        />
        <circle cx={tip} cy={end} r="3.5" fill="currentColor" />
      </g>
    )
  }
  return (
    <figure className="frameDiagram">
      <figcaption>
        <span>{impact ? 'Top view' : 'Chassis view'}</span>
        <span>Unloaded</span>
        <span>Lateral ×{+(vertical / horizontal).toFixed(2)}</span>
      </figcaption>
      <svg
        viewBox="0 0 520 180"
        role="img"
        aria-label={`Strip flex from above. A ${display(mm(a.flex))} mm, B ${display(mm(b.flex))} mm.`}
      >
        <defs>
          <pattern id={grid} width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M20 0H0V20" fill="none" stroke="var(--line)" />
          </pattern>
        </defs>
        <rect width="520" height="180" fill={`url(#${grid})`} />
        {bar(a, true)}
        {bar(b, false)}
        {force > 0 && (
          <path
            d="M242 90H278M260 56V34m-6 6 6-6 6 6M260 124v22m-6-6 6 6 6-6"
            stroke="var(--ink)"
            fill="none"
            strokeWidth="2"
          />
        )}
        {!impact && (
          <g transform="translate(469 90)">
            <circle r="32" fill="var(--surface)" stroke="var(--mist-600)" />
            <path d="M0 -32v5M0 32v-5M-32 0h5M32 0h-5" stroke="var(--mist-400)" strokeWidth="2" />
            <path
              d="M-13 -9L19 0L-13 9L-6 0Z"
              fill="var(--ink)"
              transform={`rotate(${(yaw * 180) / Math.PI})`}
            />
          </g>
        )}
      </svg>
      <div className="frameRow">
        <output>A {display(mm(a.flex))} mm</output>
        <output>B {display(mm(b.flex))} mm</output>
        <output aria-label={impact ? 'Contact force' : 'Yaw rate'}>
          {impact
            ? 'Contact ' + display(force) + ' N'
            : 'Yaw ' + display(sample.yawRate) + ' rad/s'}
        </output>
      </div>
    </figure>
  )
}

function plotData(trace: FrameTrace, plot: Plot) {
  const { samples, peak } = trace
  const lines =
    plot === 'force'
      ? [{ values: samples.map((s) => s.force), peak: peak.force }]
      : sides.map((id) => ({
          values: samples.map((s) => (plot === 'flex' ? 1000 * s[id].flex : s[id].load)),
          peak: plot === 'flex' ? peak[id] : id === 'a' ? peak.loadA : peak.loadB,
        }))
  const largest = lines.reduce((a, b) =>
    Math.abs(a.values[a.peak]) >= Math.abs(b.values[b.peak]) ? a : b,
  )
  const max = Math.max(0.001, Math.abs(largest.values[largest.peak]))
  const unit = 10 ** (Math.floor(Math.log10(max)) - 1)
  const bound = Math.ceil(max / unit) * unit
  // The shared time plot expects a zero lower bound. Centre signed series.
  const offset = plot === 'force' ? 0 : bound
  for (const line of lines) line.values = line.values.map((v) => v + offset)
  return { lines, peak: largest.peak, top: offset + bound, offset }
}

function Playback({ trace, scale }: { trace: FrameTrace; scale: number }) {
  const [plot, setPlot] = useState<Plot>('flex')
  const [tick, setTick] = useState<number>()
  const [start, setStart] = useState<number>()
  const [speed, setSpeed] = useState(0.1)
  const graph = useMemo(() => plotData(trace, plot), [trace, plot])
  const current = tick ?? graph.peak
  const { samples, rate } = trace
  const end = samples.length - 1
  const sample = samples[current]
  const seek = (at: number) => {
    setStart(undefined)
    setTick(at)
  }
  useEffect(() => {
    if (start === undefined) return
    const origin = performance.now()
    const advance = (now: number) => {
      const next = start + Math.round((Math.max(0, now - origin) * rate * speed) / 1000)
      setTick(Math.min(end, next))
      if (next >= end) setStart(undefined)
      else id = requestAnimationFrame(advance)
    }
    let id = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(id)
  }, [start, speed, rate, end])
  const time = sample.time.toFixed(4) + ' s'
  const unit = plot === 'flex' ? ' mm' : ' N'
  const values = graph.lines
    .map(
      (line, i) =>
        (plot === 'force' ? '' : i ? 'B ' : 'A ') +
        display(line.values[current] - graph.offset) +
        unit,
    )
    .join('   ')
  return (
    <>
      <Diagram trace={trace} sample={sample} scale={scale} />
      <div className="frameRow framePlayer">
        <Button aria-label="Rewind" onClick={() => seek(0)}>
          <Restart />
        </Button>
        <Button
          className="framePlay"
          onClick={() => {
            if (start !== undefined) return seek(current)
            const from = tick === undefined || tick === end ? 0 : tick
            setTick(from)
            setStart(from)
          }}
        >
          {start === undefined ? (
            <>
              <Play />
              Play
            </>
          ) : (
            <>
              <Pause />
              Pause
            </>
          )}
        </Button>
        <NativeSelect
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => {
            setSpeed(+e.target.value)
            if (start !== undefined) setStart(current)
          }}
        >
          {[0.1, 0.25, 0.5, 1].map((n) => (
            <NativeSelectOption key={n} value={n}>
              {n}×
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <output aria-label="Flex time">{time}</output>
        {plot === 'force' ? (
          <Button onClick={() => seek(graph.peak)}>Peak</Button>
        ) : (
          <div className="frameJumps" role="group" aria-label="Jump to peak">
            <span>Peak</span>
            {graph.lines.map((line, i) => {
              const id = i ? 'B' : 'A'
              return (
                <Button
                  key={id}
                  className={'series' + id}
                  aria-label={'Jump to peak ' + (plot === 'flex' ? 'flex ' : 'clamp load ') + id}
                  aria-pressed={current === line.peak}
                  title={((1000 * line.peak) / rate).toFixed(1) + ' ms'}
                  onClick={() => seek(line.peak)}
                >
                  {id}
                </Button>
              )
            })}
          </div>
        )}
      </div>
      <div className="frameRow framePlotChoice" data-plot={plot}>
        <div className="frameSwitch" role="group" aria-label="Plot">
          <Button aria-pressed={plot === 'flex'} onClick={() => setPlot('flex')}>
            Flex
          </Button>
          <Button aria-pressed={plot === 'load'} onClick={() => setPlot('load')}>
            Clamps
          </Button>
          {trace.setup.mode === 'impact' && (
            <Button aria-pressed={plot === 'force'} onClick={() => setPlot('force')}>
              Contact
            </Button>
          )}
        </div>
        <output aria-label="Trace values">{values}</output>
      </div>
      <TimePlot
        lines={graph.lines}
        rate={rate}
        top={graph.top}
        cursor={current}
        format={(v) => +(v - graph.offset).toFixed(4)}
        label="Inspect flex time"
        caption={time + ' ' + values}
        onMove={seek}
      />
    </>
  )
}

function Compare({ rows, setup, change }: Settings & { rows: ReturnType<typeof frameSummary>[] }) {
  const impact = setup.mode === 'impact'
  return (
    <>
      <h3>
        Compare A <span>· B stays {stockNames[setup.b]}</span>
      </h3>
      <table>
        <thead>
          <tr>
            <th>Material</th>
            <th>Mass (g)</th>
            <th>Flex (mm)</th>
            <th>{impact ? 'Contact (N)' : 'Clamp (N)'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.a.stock} data-selected={row.a.stock === setup.a || undefined}>
              <th scope="row">
                <Button
                  onClick={() => change({ a: row.a.stock })}
                  aria-pressed={row.a.stock === setup.a}
                >
                  {row.a.stock === 'aluminum6061' ? '6061-T6' : stockNames[row.a.stock]}
                  {row.stopped && '*'}
                </Button>
              </th>
              <td>{Math.round(row.a.stripKg * 1000)}</td>
              <td>{display(mm(row.a.flexM))}</td>
              <td>{display(impact ? row.contactN : row.a.clampN)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some((r) => r.stopped) && (
        <p className="frameLimit">* Partial run. A strip reached the rotation or yield limit.</p>
      )}
    </>
  )
}

type Props = Pick<TrialControls, 'bench' | 'close'> & Partial<Pick<TrialControls, 'trigger'>>

export function FrameTest({ bench, close, trigger }: Props) {
  const fallback = useRef<HTMLButtonElement>(null)
  const [rate, setRate] = useState(frameRate)
  const [candidate, select] = useState<FrameStock>(frameDefaults.a)
  const [design, setDesign] = useState(frameDefaults)
  const runs = useMemo(
    () => frameStocks.map((a) => frameTrial({ ...design, a }, rate)),
    [design, rate],
  )
  const rows = useMemo(() => runs.map(frameSummary), [runs])
  const index = frameStocks.indexOf(candidate)
  const trace = runs[index]
  const { setup } = trace
  const change = ({ a, ...edit }: Partial<FrameSetup>) => {
    if (a) select(a)
    if (Object.entries(edit).some(([key, value]) => design[key as keyof FrameSetup] !== value))
      setDesign({ ...design, ...edit })
  }
  const result = rows[index]
  const impact = setup.mode === 'impact'
  const save = () => saveCsv('frame-' + setup.mode + '.csv', frameCsv(trace))
  return (
    <TrialDialog title="Flex test" bench={bench} close={close} trigger={trigger ?? fallback}>
      <div className="frameTest">
        <div className="frameRow frameActions">
          <div className="frameSwitch" role="group" aria-label="Test motion">
            <Button aria-pressed={impact} onClick={() => change({ mode: 'impact' })}>
              Intake clash
            </Button>
            <Button aria-pressed={!impact} onClick={() => change({ mode: 'turn' })}>
              Panel turn
            </Button>
          </div>
          <Button onClick={save}>Save CSV</Button>
        </div>
        <div>
          <Pair setup={setup} change={change} result={result} />
          {result.stopped && (
            <p className="frameLimit" role="alert">
              Stopped at {result.durationS.toFixed(4)} s. A strip reached{' '}
              {result.stopped === 'rotation' ? '0.2 rad rotation' : 'nominal yield'}. Peaks are
              partial.
            </p>
          )}
          <Playback
            key={JSON.stringify([setup, rate])}
            trace={trace}
            scale={Math.max(result.a.flexM, result.b.flexM)}
          />
        </div>
        <div className="frameDetails">
          <Setup setup={setup} change={change} rate={rate} setRate={setRate} />
          <Compare rows={rows} setup={setup} change={change} />
          <dl>
            {impact && (
              <div>
                <dt>Peak contact</dt>
                <dd>{display(result.contactN)} N</dd>
              </div>
            )}
            {impact && (
              <div>
                <dt>Impulse</dt>
                <dd>{result.impulseNs.toFixed(3)} N s</dd>
              </div>
            )}
            {sides.map((id) => (
              <div key={id}>
                <dt>Peak clamp {id.toUpperCase()}</dt>
                <dd>{display(result[id].clampN)} N</dd>
              </div>
            ))}
          </dl>
          {result.inContact && !result.stopped && (
            <p className="frameLimit">Still in contact at the end of this run.</p>
          )}
          {impact && !result.contactN && (
            <p className="frameLimit">The tips stay apart for this 0.6 s run.</p>
          )}
        </div>
        <p className="frameNotes">
          {impact
            ? 'Free carts close a 12 mm gap. Guides prevent yaw. One spring models both tip skins. Raise the solver rate to check sharp hits.'
            : 'Two separate turns start at the clamp. Positive yaw turns toward +Z. Each tip carries the same mass.'}{' '}
          Flex is relative to each clamp, with +Z down. Ideal rigid backing, small angles and five
          beam elements per strip at {result.rate} Hz. Peaks can occur at different times.
        </p>
      </div>
    </TrialDialog>
  )
}
