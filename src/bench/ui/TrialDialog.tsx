import { useId, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react'
import { Button } from '../../../shared/ui/components'
import { Close } from '../../../shared/ui/icons'
import type { Bench } from './bench'
import './trialDialog.css'

export type TrialControls = {
  bench: Bench
  trigger: RefObject<HTMLButtonElement | null>
  close: () => void
}

export function TrialDialog({
  bench,
  trigger,
  close,
  title,
  children,
}: TrialControls & {
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    bench.suspend(true)
    dialog.showModal()
    return () => {
      dialog.close()
      bench.suspend(false)
      trigger.current?.focus({ preventScroll: true })
    }
  }, [bench, trigger])
  return (
    <dialog ref={ref} className="trialDialog" aria-labelledby={id} onCancel={close}>
      <div className="trialHeading">
        <h2 id={id}>{title}</h2>
        <Button aria-label={'Close ' + title} onClick={close}>
          <Close />
        </Button>
      </div>
      {children}
    </dialog>
  )
}

export function saveCsv(name: string, contents: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([contents], { type: 'text/csv' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

type Line = { values: readonly number[]; peak: number }

function Trace({
  values,
  end,
  top,
  color,
}: {
  values: readonly number[]
  end: number
  top: number
  color: string
}) {
  // Preserve individual impact spikes at 120 or 240 Hz. The path need not
  // be rebuilt when the cursor moves over a long recording.
  const points = useMemo(
    () =>
      values
        .map((v, i) => ((i / end) * 1000).toFixed(2) + ',' + (300 - (v / top) * 300).toFixed(2))
        .join(' '),
    [values, end, top],
  )
  return <polyline className={color} points={points} vectorEffect="non-scaling-stroke" />
}

/** Time in solver ticks. Without a probe each curve marks its own peak. */
export function TimePlot({
  lines,
  rate,
  firstStep = 0,
  top,
  format,
  label,
  caption,
  cursor,
  onMove,
  onLeave,
}: {
  lines: readonly Line[]
  rate: number
  firstStep?: number
  top: number
  format: (value: number) => string | number
  label: string
  caption: string
  cursor?: number
  onMove: (step: number) => void
  onLeave?: () => void
}) {
  const end = Math.max(1, ...lines.map((line) => line.values.length - 1))
  const x = (i: number) => (i / end) * 1000
  const y = (value: number) => 100 - (value / top) * 100
  return (
    <div className="trialPlot">
      {[0, 0.5, 1].map((f) => (
        <span key={f} style={{ bottom: f * 100 + '%' }}>
          {format(f * top)}
        </span>
      ))}
      <svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M0 0h1000M0 150h1000M0 300h1000"
          stroke="var(--line)"
          vectorEffect="non-scaling-stroke"
        />
        {lines.map(({ values }, i) => (
          <Trace key={i} values={values} end={end} top={top} color={i ? 'seriesB' : 'seriesA'} />
        ))}
        {cursor !== undefined && (
          <line
            x1={x(cursor)}
            x2={x(cursor)}
            y1={0}
            y2={300}
            stroke="var(--mist-400)"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      {lines.map(({ values, peak }, i) => {
        const index = cursor ?? peak
        return (
          values[index] !== undefined && (
            <i
              key={i}
              className={i ? 'seriesB' : 'seriesA'}
              style={{ left: x(index) / 10 + '%', top: y(values[index]) + '%' }}
            />
          )
        )
      })}
      <input
        type="range"
        min={0}
        max={end}
        step={1}
        value={cursor ?? lines[0].peak}
        aria-label={label}
        aria-valuetext={caption}
        onChange={(e) => onMove(e.currentTarget.valueAsNumber)}
        onFocus={() => onMove(cursor ?? lines[0].peak)}
        onBlur={onLeave}
        onPointerMove={(e) => {
          if (!onLeave && !e.buttons) return
          const rect = e.currentTarget.getBoundingClientRect()
          onMove(
            Math.min(end, Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * end))),
          )
        }}
        onPointerLeave={onLeave}
      />
      <div className="trialTime">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i}>{((firstStep + (end * i) / 4) / rate).toFixed(2)} s</span>
        ))}
      </div>
    </div>
  )
}
