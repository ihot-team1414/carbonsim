import { useRef, type PointerEvent } from 'react'
import type { Bench } from './bench'

/** Two thumb pads for a phone. The left one drives and the right one turns. */
export function Sticks({ bench }: { bench: Bench }) {
  return (
    <div className="sticks" aria-hidden="true">
      <Pad
        move={(x, y) => {
          bench.touch.x = x
          bench.touch.y = y
        }}
      />
      <Pad level move={(x) => (bench.touch.turn = x)} />
    </div>
  )
}
function Pad({ move, level }: { move: (x: number, y: number) => void; level?: boolean }) {
  const knob = useRef<HTMLElement>(null)
  function set(e: PointerEvent<HTMLDivElement>, on: boolean) {
    const box = e.currentTarget.getBoundingClientRect()
    const reach = box.width / 2 - 20
    let x = on ? (e.clientX - box.left - box.width / 2) / reach : 0,
      y = on && !level ? (e.clientY - box.top - box.height / 2) / reach : 0
    const r = Math.max(1, Math.hypot(x, y))
    x /= r
    y /= r
    knob.current!.style.translate = `${x * reach}px ${y * reach}px`
    // Ease in from the middle, as the sticks of a controller do.
    const gain = Math.hypot(x, y)
    move(x * gain * 0.6, y * gain * 0.6)
  }
  return (
    <div
      data-level={level || undefined}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        set(e, true)
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && set(e, true)}
      onLostPointerCapture={(e) => set(e, false)}
    >
      <i ref={knob} />
    </div>
  )
}
