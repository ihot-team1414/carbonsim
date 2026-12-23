import { useEffect, useRef, useState } from 'react'
import type { Bench } from './bench'
import type { Surface } from './Surface'

export function App() {
  const host = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState<{ bench: Bench; Surface: typeof Surface }>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let gone = false
    // The physics and the models are most of the page. Fetch them after it shows.
    Promise.all([
      import('./bench').then((m) => m.Bench.open(host.current!)),
      import('./Surface'),
    ]).then(
      ([bench, { Surface }]) => {
        if (gone) return
        setReady({ bench, Surface })
        // For the browser check and for anyone curious in the console.
        ;(window as Window & { bench?: Bench }).bench = bench
      },
      (error) => {
        console.error(error)
        setFailed((error as Error).message)
      },
    )
    return () => {
      gone = true
    }
  }, [])
  return (
    <main className="bench">
      <div className="stage" ref={host} />
      {ready ? (
        <ready.Surface bench={ready.bench} />
      ) : failed ? (
        <div role="alert" className="startupError">
          The bench could not start. {failed} <a href={location.href}>Retry</a>
        </div>
      ) : (
        <div id="loading">Setting up the bench…</div>
      )}
    </main>
  )
}
