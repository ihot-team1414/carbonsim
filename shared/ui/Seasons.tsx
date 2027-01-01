import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, ChevronDown, Close } from './icons'
import seasons from './seasons.json'
import './seasons.css'

/** Carbon and the bench's <base> both resolve links from the site root. */
export function seasonUrl(current: number | 'bench', year: number) {
  if (location.protocol === 'file:')
    return './Arm%20Lab' + (year === 2023 ? '' : '%20' + year) + '.html'
  const root = current === 2023 || current === 'bench' ? './' : '../'
  return root + (year === 2023 ? '' : year + '/')
}

export function benchUrl(current: number | 'bench') {
  if (location.protocol === 'file:') return './Arm%20Lab%20Bench.html'
  return (current === 2023 || current === 'bench' ? './' : '../') + 'bench/'
}

export function Seasons({ current }: { current: number | 'bench' }) {
  const ref = useRef<HTMLDialogElement>(null)
  const bench = benchUrl(current)
  return (
    <>
      <button
        type="button"
        className="seasonSwitch"
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
      >
        Seasons <ChevronDown size={13} />
      </button>
      {createPortal(
        <dialog
          className="seasonDirectory"
          aria-label="All seasons"
          ref={ref}
          onClick={(e) => {
            if (e.target === e.currentTarget) ref.current?.close()
          }}
        >
          <section>
            <div>
              <h2>Seasons</h2>
              <button type="button" aria-label="Close seasons" onClick={() => ref.current?.close()}>
                <Close />
              </button>
            </div>
            {seasons.map(({ year, name, robot }) => (
              <a
                key={year}
                aria-current={year === current ? 'page' : undefined}
                href={seasonUrl(current, year)}
              >
                <span>{year}</span> {name} {robot && <small>{robot}</small>}{' '}
                <ArrowRight size={17} />
              </a>
            ))}
            <footer>
              <a aria-current={current === 'bench' ? 'page' : undefined} href={bench}>
                Robot bench <ArrowRight size={17} />
              </a>
              <a href={bench + '?trial=atoll-l4'}>
                <span>2025</span>Atoll reef trial <ArrowRight size={17} />
              </a>
            </footer>
          </section>
        </dialog>,
        document.body,
      )}
    </>
  )
}
