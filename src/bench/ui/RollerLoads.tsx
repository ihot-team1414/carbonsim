import { useMemo, useState } from 'react'
import { rollerCsv, type RollerTrace } from '../../../shared/trial'
import { Button, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
import { saveCsv, TrialDialog, TimePlot, type TrialControls } from './TrialDialog'
import './rollerLoads.css'

function collect(trace: RollerTrace, shaft: number) {
  const values = trace.loads.map((row) => (shaft < 0 ? row.reduce((a, b) => a + b, 0) : row[shaft]))
  let peak = 0
  for (let i = 1; i < values.length; i++) if (values[i] > values[peak]) peak = i
  const max = values[peak]
  const scale = 10 ** Math.floor(Math.log10(Math.max(1, max)))
  const top = (Math.ceil((Math.max(max, 1) * 2) / scale) * scale) / 2
  return { values, peak, top }
}

export function RollerLoads(controls: TrialControls) {
  const { bench, close } = controls
  const [trace] = useState(() => bench.rollerTrace())
  const [shaft, choose] = useState(-1)
  const [tick, setTick] = useState<number>()
  const line = useMemo(() => collect(trace, shaft), [trace, shaft])
  const { names, loads, speeds, firstStep, rate } = trace
  const frame = tick ?? line.peak
  const seconds = (firstStep + frame) / rate
  const caption = seconds.toFixed(3) + ' s · ' + line.values[frame].toFixed(1) + ' N'
  const show = () => {
    bench.seek(seconds)
    close()
  }
  return (
    <TrialDialog {...controls} title="Roller loads">
      {!names.length ? (
        <p>This robot has no rollers. Choose a robot with an intake or a shooter.</p>
      ) : loads.length <= 1 ? (
        <p>Drive or play a trial, then open Roller loads to inspect the recording.</p>
      ) : (
        <>
          <div className="loadHeader">
            <div>
              <h3>Peak squeeze</h3>
              <output aria-label="Peak squeeze">
                {line.values[line.peak].toFixed(1)}
                <small> N</small>
              </output>
            </div>
            <label>
              <span>Roller</span>
              <NativeSelect
                aria-label="Roller"
                value={shaft}
                onChange={(e) => {
                  choose(+e.target.value)
                  setTick(undefined)
                }}
              >
                <NativeSelectOption value={-1}>All shafts</NativeSelectOption>
                {names.map((name, i) => (
                  <NativeSelectOption key={i} value={i}>
                    {name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          </div>
          <div className="loadActions">
            <output aria-label="Load at time">{caption}</output>
            <Button onClick={() => setTick(undefined)}>Go to peak</Button>
          </div>
          <TimePlot
            lines={[line]}
            top={line.top}
            format={(v) => +v.toFixed(2)}
            label="Inspect load time"
            caption={caption}
            rate={rate}
            firstStep={firstStep}
            cursor={frame}
            onMove={setTick}
          />
          <div className="shaftTable">
            <table>
              <thead>
                <tr>
                  <th>Shaft</th>
                  <th>Load (N)</th>
                  <th>Tread (m/s)</th>
                </tr>
              </thead>
              <tbody>
                {names.map((name, i) => (
                  <tr key={i} data-current={shaft === i || undefined}>
                    <th scope="row">{name}</th>
                    <td>{loads[frame][i].toFixed(1)}</td>
                    <td>{speeds[frame][i].toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Load is the normal force on all pieces at this tick. Inward tread motion is positive.
            Samples run at {rate} Hz.
            {firstStep > 0 && ' Only the retained part of the run is shown.'}
          </p>
          <div className="loadActions">
            <Button onClick={() => saveCsv('roller-loads.csv', rollerCsv(trace))}>Save CSV</Button>
            <Button className="primary" onClick={show}>
              View this frame
            </Button>
          </div>
        </>
      )}
    </TrialDialog>
  )
}
