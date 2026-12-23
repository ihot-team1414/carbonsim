import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../../shared/ui/components'

/** A button with a panel over it. Closes on Escape, or on a press elsewhere. */
export function Popover(props: {
  label: string
  trigger: ReactNode
  className?: string
  children: (close: () => void) => ReactNode
}) {
  const { label, trigger, className = '', children } = props
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current!.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      root.current!.querySelector('button')!.focus()
    }
    addEventListener('pointerdown', away)
    addEventListener('keydown', escape)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className={'pop ' + className} ref={root}>
      <Button aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {trigger}
      </Button>
      {open && (
        <div className="popPanel" role="group" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
