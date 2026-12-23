import { useState } from 'react'
import { Button } from '../../../shared/ui/components'
import { ChevronDown } from '../../../shared/ui/icons'
import type { Bench } from './bench'
import { useValue } from './useValue'

const newtons = (n: number) => (n < 9.95 ? n.toFixed(1) : Math.round(n).toString())
const millimetres = (m: number) => (m * 1000).toFixed(m < 0.01 ? 1 : 0)

const capital = (text: string) => text[0].toUpperCase() + text.slice(1)

/** Why the piece is held, or is not. */
export function Readings({ bench }: { bench: Bench }) {
  const { verdict, facts, piece, opening, thickness } = useValue(bench.display)
  const [open, setOpen] = useState(() => innerWidth > 800)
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
      {open && facts && (
        <div className="numbers">
          <h3>
            Wheels <span>dent</span> <span>push</span>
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
          <h3>
            {facts.hold !== undefined || !hold ? 'Grip against weight' : 'Grip if it stopped now'}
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
