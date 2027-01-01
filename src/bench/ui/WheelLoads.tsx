import { useMemo, useState } from 'react'
import { corners, supportCsv, type SupportReading, type SupportTrace } from '../../../shared/trial'
import { Button, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
import { saveCsv, TrialDialog, TimePlot, type TrialControls } from './TrialDialog'
import './rollerLoads.css'

const metrics = [
  { name: 'Drive available', unit: '%', lowest: true, value: (s: SupportReading) => 100 * s.drive },
  { name: 'Wheel lift', unit: 'mm', value: (s: SupportReading) => 1000 * Math.max(0, ...s.gaps) },
  {
    name: 'Lightest wheel',
    unit: 'N',
    lowest: true,
    value: (s: SupportReading) => Math.min(...s.loads),
  },
  { name: 'Heaviest wheel', unit: 'N', value: (s: SupportReading) => Math.max(...s.loads) },
  { name: 'Frame load', unit: 'N', value: (s: SupportReading) => s.bodyNormal },
]

export function WheelLoads(controls: TrialControls) {
  const [trace] = useState(() => controls.bench.supportTrace())
  return (
    <TrialDialog {...controls} title="Wheel loads">
      {!trace ? (
        <p>
          This recording uses the original drive model. Choose Nominal or a sample under Physical
          variation and replay the run to measure wheel loads.
        </p>
      ) : trace.samples.length < 2 ? (
        <p>Drive or play a trial, then open Wheel loads to inspect the recording.</p>
      ) : (
        <SupportPlot {...controls} trace={trace} />
      )}
    </TrialDialog>
  )
}

function SupportPlot({ bench, close, trace }: TrialControls & { trace: SupportTrace }) {
  const [metric, select] = useState(0)
  const [tick, setTick] = useState<number>()
  const { rate, firstStep, samples } = trace
  const { unit, lowest, value } = metrics[metric]
  const line = useMemo(() => {
    const values = samples.map(value)
    let peak = 0,
      max = 0
    values.forEach((v, i) => {
      if (lowest ? v < values[peak] : v > values[peak]) peak = i
      max = Math.max(max, v)
    })
    const step = 10 ** Math.floor(Math.log10(Math.max(1, max))) / 2
    return { values, peak, top: unit === '%' ? 100 : Math.ceil(Math.max(1, max) / step) * step }
  }, [samples, lowest, value, unit])
  const frame = tick ?? line.peak
  const sample = samples[frame]
  const seconds = (firstStep + frame) / rate
  const caption = seconds.toFixed(3) + ' s · ' + line.values[frame].toFixed(1) + ' ' + unit
  const firstLift = useMemo(() => samples.findIndex((s) => s.gaps.some((g) => g > 0)), [samples])
  const firstTip = useMemo(() => samples.findIndex((s) => s.phase === 'tipped'), [samples])
  return (
    <>
      <div className="loadHeader">
        <div>
          <h3>{lowest ? 'Minimum' : 'Maximum'}</h3>
          <output aria-label="Extreme value">
            {line.values[line.peak].toFixed(1)}
            <small> {unit}</small>
          </output>
        </div>
        <label>
          <span>Measurement</span>
          <NativeSelect
            value={metric}
            onChange={(e) => {
              select(+e.target.value)
              setTick(undefined)
            }}
          >
            {metrics.map(({ name }, i) => (
              <NativeSelectOption key={name} value={i}>
                {name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="loadActions">
        <output aria-label="Wheel reading">{caption}</output>
        <Button onClick={() => setTick(undefined)}>Go to {lowest ? 'min' : 'max'}</Button>
      </div>
      <TimePlot
        lines={[line]}
        rate={rate}
        firstStep={firstStep}
        top={line.top}
        format={(v) => +v.toFixed(2)}
        caption={caption}
        label="Inspect wheel loads"
        cursor={frame}
        onMove={setTick}
      />
      <div className="loadActions">
        <output aria-label="Chassis state">
          {sample.phase[0].toUpperCase() + sample.phase.slice(1)}
        </output>
        {firstLift >= 0 && <Button onClick={() => setTick(firstLift)}>First lift</Button>}
        {firstTip >= 0 && <Button onClick={() => setTick(firstTip)}>First tip</Button>}
      </div>
      <div className="shaftTable">
        <table>
          <thead>
            <tr>
              <th>Wheel</th>
              <th>Load (N)</th>
              <th>Gap (mm)</th>
            </tr>
          </thead>
          <tbody>
            {corners.map((name, i) => (
              <tr key={name} data-current={sample.gaps[i] > 0 || undefined}>
                <th scope="row">{name}</th>
                <td>{sample.loads[i].toFixed(1)}</td>
                <td>{(sample.gaps[i] * 1000).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        A positive gap means the wheel has lifted. A negative gap measures tire compression. Drive
        available estimates how much effort the wheels can apply at this load.
        {firstStep > 0 && ' Only the retained part of the run is shown.'}
      </p>
      <div className="loadActions">
        <Button onClick={() => saveCsv('wheel-loads.csv', supportCsv(trace))}>Save CSV</Button>
        <Button
          className="primary"
          onClick={() => {
            bench.seek(seconds)
            close()
          }}
        >
          View this frame
        </Button>
      </div>
    </>
  )
}
