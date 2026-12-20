import { useEffect, useRef } from 'react'

// Launch demos use a local match without a room, gamepad, audio or recorder.
// Simulation still advances in physics steps. Only the render rate is capped.
export type Demo = (host: HTMLElement) => Promise<(elapsed: number) => void>
export function FieldBackdrop({ load }: { load: Demo }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const host = ref.current!
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let handle = 0
    let disposed = false
    load(host)
      .then((draw) => {
        if (disposed) return
        let last = performance.now()
        function frame(now: number) {
          if (!document.hidden && now - last >= 1000 / 15) {
            draw(motion.matches ? 0 : Math.min(0.12, (now - last) / 1000))
            last = now
          }
          handle = requestAnimationFrame(frame)
        }
        draw(0)
        handle = requestAnimationFrame(frame)
      })
      .catch((error) => console.warn('Field preview unavailable', error))
    return () => {
      disposed = true
      cancelAnimationFrame(handle)
    }
  }, [load])
  return <div className="fieldBackdrop" ref={ref} aria-hidden="true" inert />
}
