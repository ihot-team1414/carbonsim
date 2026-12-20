import { useLayoutEffect, useRef, useState } from 'react'
import { Slider } from './components/slider'

// These simulators also update the time cursor and joint positions from
// outside React. Preserve their synchronous numeric input and commit events.
export function setRange(input: HTMLInputElement, value: number) {
  input.value = String(value)
  input.dispatchEvent(new Event('sync-range'))
}

type Props = {
  id: string
  label: string
  min: number
  max: number
  step?: number
  initial?: number
  percent?: boolean
}
export function RangeControl({ id, label, min, max, initial = min, step = 1, percent }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [range, set] = useState({ value: initial, limit: max, text: '' })
  useLayoutEffect(() => {
    const el = input.current!
    function sync() {
      const value = el.valueAsNumber
      const limit = Number(el.max)
      const text = el.getAttribute('aria-valuetext') ?? ''
      set((old) =>
        old.value === value && old.limit === limit && old.text === text
          ? old
          : { value, limit, text },
      )
    }
    for (const event of ['input', 'change', 'sync-range']) el.addEventListener(event, sync)
    return () => {
      for (const event of ['input', 'change', 'sync-range']) el.removeEventListener(event, sync)
    }
  }, [])
  function send(value: number, event: string) {
    const el = input.current!
    el.value = String(value)
    el.dispatchEvent(new Event(event, { bubbles: true }))
  }
  return (
    <>
      <input
        type="range"
        id={id}
        ref={input}
        hidden
        min={min}
        max={max}
        step={step}
        defaultValue={initial}
      />
      {percent && <output>{range.value}%</output>}
      <Slider
        aria-label={label}
        aria-valuetext={percent ? range.value + '%' : range.text || undefined}
        data-control={id}
        min={min}
        max={Math.max(min + step, range.limit)}
        step={step}
        disabled={range.limit <= min}
        value={[range.value]}
        onValueChange={([value]) => send(value, 'input')}
        onValueCommit={([value]) => send(value, 'change')}
      />
    </>
  )
}
