import { useRef } from 'react'
import type { PointerEvent } from 'react'
import type { Action } from './controls'
import type { GameRuntime } from './runtime'
import { TurnLeft, TurnRight } from '../icons'

export function Touch({ game, special }: { game: GameRuntime; special: boolean }) {
  const handle = useRef<HTMLSpanElement>(null)
  const pointer = useRef<number | undefined>(undefined)
  function move(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== pointer.current) return
    const { x, y, width, height } = event.currentTarget.getBoundingClientRect()
    const dx = event.clientX - x - width / 2,
      dy = event.clientY - y - height / 2
    const r = width * 0.36
    const scale = Math.max(r, Math.hypot(dx, dy))
    game.stick.forward = -dy / scale
    game.stick.right = dx / scale
    handle.current!.style.transform =
      'translate(' + (dx * r) / scale + 'px,' + (dy * r) / scale + 'px)'
  }
  function hold(name: Action) {
    return {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        e.currentTarget.setPointerCapture(e.pointerId)
        game.touch(name, true)
      },
      onLostPointerCapture() {
        game.touch(name, false)
      },
    }
  }
  return (
    <div className="fieldTouch">
      <div
        className="touchStick"
        aria-label="Move robot"
        onPointerDown={(e) => {
          if (pointer.current !== undefined) return
          pointer.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }}
        onPointerMove={move}
        onLostPointerCapture={(e) => {
          if (e.pointerId !== pointer.current) return
          pointer.current = undefined
          game.stick.forward = game.stick.right = 0
          handle.current!.style.transform = ''
        }}
      >
        <span ref={handle} />
      </div>
      <div className="actionPad">
        <button aria-label="Turn left" {...hold('left')}>
          <TurnLeft />
        </button>
        <button aria-label="Turn right" {...hold('right')}>
          <TurnRight />
        </button>
        <button {...hold('intake')}>Intake</button>
        <button {...hold('eject')}>Eject</button>
        <button {...hold('assist')}>Assist</button>
        {special && <button {...hold('special')}>Special</button>}
      </div>
    </div>
  )
}
