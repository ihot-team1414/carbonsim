import { useMemo, useState } from 'react'
import { mountCsv, type MountQuantity, type MountTrace } from '../../../shared/trial'
import { Button, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
import { saveCsv, TimePlot, TrialDialog, type TrialControls } from './TrialDialog'
import './rollerLoads.css'

const measures = [
  { key: 'rotation', name: 'Rotation', unit: '°', scale: 180 / Math.PI },
  { key: 'displacement', name: 'Travel', unit: 'mm', scale: 1000 },
  { key: 'force', name: 'Force', unit: 'N', scale: 1 },
  { key: 'moment', name: 'Moment', unit: 'N·m', scale: 1 },
] as const

// Start on the mount with the largest visible rotation. Some mechanisms
// only translate, so use travel if no link rotated.
function activeLink(trace: MountTrace) {
  let largest = 0,
    selected = 0
  for (const key of ['rotation', 'displacement'] as const) {
    for (let i = 0; i < trace.length; i++) {
      for (let j = 0; j < trace.links.length; j++) {
        const value = Math.hypot(...trace.vector(i, j, key))
        if (value > largest) {
          largest = value
          selected = j
        }
      }
    }
    if (largest > 0) break
  }
  return selected
}

export function MountLoads(controls: TrialControls) {
  const [trace] = useState(() => controls.bench.mountTrace())
  return (
    <TrialDialog {...controls} title="Mount motion">
      {!trace ? (
        <p>
          This robot has no sprung mounts. Play Loose L4 under Trials to inspect the spring intake.
        </p>
      ) : trace.length < 2 ? (
        <p>Drive or play a trial, then open Mount motion to inspect the recording.</p>
      ) : (
        <MountPlot {...controls} trace={trace} />
      )}
    </TrialDialog>
  )
}

function MountPlot({ bench, close, trace }: TrialControls & { trace: MountTrace }) {
  const [link, pick] = useState(() => activeLink(trace))
  const [metric, select] = useState<MountQuantity>('rotation')
  const [tick, setTick] = useState<number>()
  const { rate, firstStep, links } = trace
  const { unit, scale, name } = measures.find((m) => m.key === metric)!
  const line = useMemo(() => {
    let peak = 0
    const values = Array.from(
      { length: trace.length },
      (_, i) => Math.hypot(...trace.vector(i, link, metric)) * scale,
    )
    for (let i = 1; i < values.length; i++) if (values[i] > values[peak]) peak = i
    const step = 10 ** Math.floor(Math.log10(Math.max(0.01, values[peak]))) / 2
    return { values, peak, top: Math.max(1, Math.ceil(values[peak] / step)) * step }
  }, [link, metric, scale, trace])
  const frame = tick ?? line.peak
  const seconds = (firstStep + frame) / rate
  const caption = seconds.toFixed(4) + ' s · ' + line.values[frame].toFixed(2) + ' ' + unit
  return (
    <>
      <div className="loadHeader">
        <div>
          <h3>Peak {name.toLowerCase()}</h3>
          <output aria-label="Peak magnitude">
            {line.values[line.peak].toFixed(2)}
            <small> {unit}</small>
          </output>
        </div>
        <label>
          <span>Mount</span>
          <NativeSelect
            aria-label="Mount"
            value={link}
            onChange={(e) => {
              pick(+e.target.value)
              setTick(undefined)
            }}
          >
            {links.map((name, i) => (
              <NativeSelectOption key={i} value={i}>
                {name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="loadActions">
        <output aria-label="Mount reading">{caption}</output>
        <Button onClick={() => setTick(undefined)}>Go to peak</Button>
      </div>
      <TimePlot
        lines={[line]}
        rate={rate}
        firstStep={firstStep}
        top={line.top}
        format={(v) => +v.toPrecision(3)}
        caption={caption}
        label="Inspect mount motion"
        cursor={frame}
        onMove={setTick}
      />
      <div className="shaftTable mountTable">
        <table>
          <thead>
            <tr>
              <th>Plot</th>
              <th>X</th>
              <th>Y</th>
              <th>Z</th>
            </tr>
          </thead>
          <tbody>
            {measures.map((m) => (
              <tr key={m.key} data-current={m.key === metric || undefined}>
                <th scope="row">
                  <Button
                    aria-pressed={m.key === metric}
                    onClick={() => {
                      select(m.key)
                      setTick(undefined)
                    }}
                  >
                    {m.name} ({m.unit})
                  </Button>
                </th>
                {trace.vector(frame, link, m.key).map((value, i) => (
                  <td key={i}>{(value * m.scale).toFixed(2)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Choose a row to plot its magnitude. X, Y and Z follow the moving joint. Force and moment are
        the spring and damper reactions at {rate} Hz.
        {firstStep > 0 && ' Only the retained part of the run is shown.'}
      </p>
      <div className="loadActions">
        <Button onClick={() => saveCsv('mount-motion.csv', mountCsv(trace))}>Save CSV</Button>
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
