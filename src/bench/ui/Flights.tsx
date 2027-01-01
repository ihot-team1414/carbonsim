import { useMemo, useState } from 'react'
import { flightCsv, type FlightTrace } from '../../../shared/trial'
import { minHeightM, minImpulseNs, type Flight } from '../../../shared/trial/flights'
import { Button, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
import { saveCsv, TrialDialog, TimePlot, type TrialControls } from './TrialDialog'
import './rollerLoads.css'
import './flights.css'

export function Flights(controls: TrialControls) {
  const [trace] = useState(() => controls.bench.flightTrace())
  return (
    <TrialDialog {...controls} title="Flight paths">
      {trace.flights.length ? (
        <FlightPlot {...controls} trace={trace} />
      ) : (
        <p>
          No loose piece has cleared {minHeightM} m in the recorded portion. Play a volley, then
          reopen Flight paths.
        </p>
      )}
    </TrialDialog>
  )
}

const seconds = (time: number) => time.toFixed(3) + ' s'
const end = (flight: Flight) => flight.firstStep + flight.samples.length - 1

/** Compare both heights over the part of an impact where both pieces
 * are in the air. A single flight keeps the whole observed interval. */
function series(flights: Flight[]) {
  const first = Math.max(...flights.map((f) => f.firstStep))
  const last = Math.min(...flights.map(end))
  let top = 0
  const lines = flights.map((f) => {
    const samples = f.samples.slice(first - f.firstStep, last - f.firstStep + 1)
    const values = samples.map((s) => s.position[1])
    const peak = values.reduce((best, v, i) => (v > values[best] ? i : best), 0)
    top = Math.max(top, values[peak])
    return { values, peak, samples, id: f.piece }
  })
  return { first, lines, top: Math.ceil(top * 2) / 2, flights }
}

function FlightPlot({ bench, close, trace }: TrialControls & { trace: FlightTrace }) {
  const { flights, impacts, rate, firstStep } = trace
  const [choice, select] = useState(0)
  const [cursor, setCursor] = useState<number>()
  const impact = impacts[choice]
  const peakStep = impact && Math.round(impact.peakS * rate)
  const {
    first,
    lines,
    top,
    flights: selected,
  } = useMemo(
    () =>
      series(
        impact
          ? impact.pair.map((id) =>
              flights.find((f) => f.piece === id && f.firstStep <= peakStep && end(f) >= peakStep)!,
            )
          : [flights[choice - impacts.length]],
      ),
    [flights, impacts, impact, choice, peakStep],
  )
  const peak = impact ? peakStep - first : lines[0].peak
  const frame = cursor ?? peak
  const time = (first + frame) / rate
  const caption =
    seconds(time) +
    ' · ' +
    lines.map((l) => '#' + l.id + ' ' + l.values[frame].toFixed(2) + ' m').join(' · ')
  const show = () => {
    bench.inspectFlight({ flights: selected, impact }, time)
    close()
  }
  return (
    <>
      <div className="loadHeader flightHeader">
        <div>
          <h3>{impact ? 'Peak impulse' : 'Peak height'}</h3>
          <output aria-label={impact ? 'Peak impulse' : 'Peak height'}>
            {impact ? (
              <>
                {impact.peakNs.toFixed(3)}
                <small> N·s</small>
              </>
            ) : (
              <>
                {lines[0].values[peak].toFixed(2)}
                <small> m</small>
              </>
            )}
          </output>
        </div>
        <label>
          <span>Inspect</span>
          <NativeSelect
            aria-label="Flight or impact"
            value={choice}
            onChange={(e) => {
              select(+e.target.value)
              setCursor(undefined)
            }}
          >
            {impacts.map((hit, i) => (
              <NativeSelectOption key={i} value={i}>
                Impact {hit.pair.join(' × ')} · {seconds(hit.peakS)}
              </NativeSelectOption>
            ))}
            {flights.map((f, i) => (
              <NativeSelectOption key={i + impacts.length} value={i + impacts.length}>
                Piece {f.piece} · {seconds(f.firstStep / rate)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="loadActions">
        <output aria-label="Flight time">{seconds(time)}</output>
        <Button onClick={() => setCursor(undefined)}>
          {impact ? 'Go to impact' : 'Go to peak'}
        </Button>
      </div>
      <TimePlot
        lines={lines}
        firstStep={first}
        rate={rate}
        top={top}
        label="Inspect flight time"
        format={(v) => +v.toFixed(2) + ' m'}
        cursor={frame}
        caption={caption}
        onMove={setCursor}
      />
      <div className="flightRows">
        <table>
          <thead>
            <tr>
              <th>Piece</th>
              <th>Height</th>
              <th>Speed</th>
              <th>Vertical</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(({ id, samples }, i) => {
              const s = samples[frame]
              return (
                <tr key={id} className={i ? 'seriesB' : 'seriesA'}>
                  <th scope="row">#{id}</th>
                  <td>{s.position[1].toFixed(2)} m</td>
                  <td>{Math.hypot(...s.velocity).toFixed(2)} m/s</td>
                  <td>{s.velocity[1].toFixed(2)} m/s</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>
        {impact
          ? 'Both pieces are in the air throughout this interval. '
          : 'This flight segment lasts ' + seconds((lines[0].values.length - 1) / rate) + '. '}
        Paths start at {minHeightM} m or higher, clear of the robot and field.{' '}
        {!impacts.length
          ? 'No impacts reached'
          : impacts.length === 1
            ? 'One impact reached'
            : impacts.length + ' impacts reached'}{' '}
        {minImpulseNs} N·s.
        {firstStep > 0 && ' Only the retained part of the run is shown.'}
      </p>
      <div className="loadActions">
        <Button onClick={() => saveCsv('flight-paths.csv', flightCsv(trace))}>Save CSV</Button>
        <Button className="primary" onClick={show}>
          View this frame
        </Button>
      </div>
    </>
  )
}
