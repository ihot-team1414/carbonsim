import { useState } from 'react'
import { Button } from '../../../shared/ui/components'
import { ChevronDown, Close } from '../../../shared/ui/icons'
import type { Bench } from './bench'
import { useValue } from './useValue'

const newtons = (n: number) => (n < 9.95 ? n.toFixed(1) : Math.round(n).toString())
const millimetres = (m: number) => (m * 1000).toFixed(m < 0.01 ? 1 : 0)

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** Why the piece is held, or is not. */
export function Readings({ bench }: { bench: Bench }) {
  const { verdict, facts, piece, opening, thickness, specimen, score, scoreCount, flight } =
    useValue(bench.display)
  const { sample, robot } = useValue(bench.config)
  const [open, setOpen] = useState(() => innerWidth > 800)
  if (flight) {
    const { pieces, impact, atImpact, time } = flight
    return (
      <section className="readings flightReadout" aria-label="Flight inspection">
        <div className="flightTitle">
          <b>{atImpact ? 'Midair impact' : 'In flight'}</b>
          <output>{time.toFixed(3)} s</output>
          <Button aria-label="Close flight inspection" onClick={() => bench.closeFlight()}>
            <Close />
          </Button>
        </div>
        {atImpact && impact && (
          <div className="flightImpulse">
            Peak impulse <output>{impact.peakNs.toFixed(3)} N·s</output>
          </div>
        )}
        <div className="flightRows">
          <table>
            <thead>
              <tr>
                <th>Piece</th>
                <th>Height</th>
                <th>{atImpact ? 'Before' : 'Spin'}</th>
                <th>{atImpact ? 'After' : 'Speed'}</th>
              </tr>
            </thead>
            <tbody>
              {pieces.map(({ id, position, speed, before, spin }, i) => (
                <tr key={id} className={i ? 'seriesB' : 'seriesA'}>
                  <th scope="row">#{id}</th>
                  <td>{position[1].toFixed(2)} m</td>
                  <td>
                    {before !== undefined ? before.toFixed(2) + ' m/s' : spin.toFixed(1) + ' rad/s'}
                  </td>
                  <td>{speed.toFixed(2)} m/s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer>
          <span>Earlier</span>
          <span>Later</span>
          {impact && !atImpact && (
            <Button onClick={() => bench.seek(impact.peakS)}>Go to impact</Button>
          )}
        </footer>
      </section>
    )
  }
  if (!verdict.title) return null
  const wheels = facts?.wheels ?? []
  const most = Math.max(20, ...wheels.map((w) => w.force))
  const hold = facts?.hold ?? (facts?.could ? facts.could : undefined)
  const scale = Math.max(hold ?? 0, facts?.weight ?? 0) || 1
  return (
    <section className="readings" aria-label="What is happening">
      <Button className="verdict" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b data-tone={verdict.tone}>{verdict.title}</b>
        <ChevronDown />
      </Button>
      <p aria-live="polite">{verdict.reason}</p>
      {verdict.hint && <p className="hint">{verdict.hint}</p>}
      {score && (
        <p className="hint">
          {scoreCount} scored · Last in {score}
        </p>
      )}
      {open && facts && (
        <div className="numbers">
          <h3>
            Wheels <span>dent</span> <span>{facts.estimated ? 'est. push' : 'push'}</span>
          </h3>
          {wheels.length ? (
            <ul>
              {wheels.slice(0, 6).map((w) => (
                <li key={w.id} style={{ '--share': w.force / most } as object}>
                  <span>{w.id}</span>
                  <output>{millimetres(w.depth)} mm</output>
                  <output>{newtons(w.force)} N</output>
                </li>
              ))}
            </ul>
          ) : (
            <p className="none">None</p>
          )}
          {robot.spec.transport !== 'free' && (
            <>
              <h3>
                {facts.hold !== undefined || !hold
                  ? 'Grip against weight'
                  : 'Grip if it stopped now'}
              </h3>
              <ul>
                <li className="grip" style={{ '--share': (hold ?? 0) / scale } as object}>
                  <span>Grip can stand</span>
                  <output>{hold ? newtons(hold) + ' N' : 'none'}</output>
                </li>
                <li style={{ '--share': facts.weight / scale } as object}>
                  <span>The {piece} weighs</span>
                  <output>{newtons(facts.weight)} N</output>
                </li>
              </ul>
            </>
          )}
          <h3>Touching</h3>
          {facts.touches.length ? (
            <ul className="plain">
              {facts.touches.slice(0, 5).map((t) => (
                <li key={t.name}>
                  <span>{t.name}</span>
                  <output>{newtons(t.force)} N</output>
                </li>
              ))}
            </ul>
          ) : (
            <p className="none">{wheels.length ? 'Only the wheels' : 'Nothing'}</p>
          )}
          {specimen && (
            <details className="specimen">
              <summary>
                Piece {specimen.id} · {Math.round(specimen.mass * 1000)} g ·{' '}
                {millimetres(specimen.size)} mm
              </summary>
              <p>
                {sample
                  ? sample.mode === 'nominal'
                    ? 'Nominal build'
                    : (sample.mode === 'limits' ? 'Full range' : 'Typical') +
                      ' · seed ' +
                      sample.seed
                  : 'Original recording'}
              </p>
              {sample?.physicsRate && <p>Physics · {sample.physicsRate} Hz</p>}
              {sample?.sweptTreads && <p>Refined roller contact</p>}
              <p>Minimum thickness · {millimetres(specimen.size)} mm</p>
              <p>Chassis tilt · {specimen.tilt.toFixed(1)}°</p>
              {specimen.flex > 0 && <p>Mount travel · {millimetres(specimen.flex)} mm</p>}
            </details>
          )}
          {opening && (
            <p className="fit">
              {capital(opening.between[0])} and {opening.between[1]} stand{' '}
              <b>{millimetres(opening.gap)}&nbsp;mm</b> apart. The {piece} is{' '}
              <b>{millimetres(thickness)}&nbsp;mm</b> at its thinnest.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
