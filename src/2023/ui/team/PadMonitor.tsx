import { useEffect, useRef } from 'react'
import { connectedPads } from '../../../../shared/ui/gamepad'

const buttons = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'Back',
  'Start',
  'LS',
  'RS',
  '↑',
  '↓',
  '←',
  '→',
  'Home',
]

// Read raw input here so a driver can tell stick drift from the configured
// deadband. Never send the test inputs to the match or wake the USB helper.
export function PadMonitor({ index, role, left }: { index: number; role: string; left: boolean }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const dots = root.current!.querySelectorAll('circle')
    const keys = root.current!.querySelector('output')!
    const sample = () => {
      const pad = connectedPads().find((p) => p.index === index)
      if (!pad) return
      dots.forEach((dot, i) => {
        dot.setAttribute('cx', String(50 + 40 * (pad.axes[i * 2] ?? 0)))
        dot.setAttribute('cy', String(50 + 40 * (pad.axes[i * 2 + 1] ?? 0)))
      })
      const pressed = buttons.filter((_, i) => pad.buttons[i]?.pressed).join(' + ')
      const label = pressed || 'Press a button'
      if (keys.textContent !== label) keys.textContent = label
    }
    sample()
    const timer = window.setInterval(sample, 1000 / 30)
    return () => window.clearInterval(timer)
  }, [index])
  return (
    <div className="padMonitor" ref={root}>
      <strong>
        Pad {index + 1} · {role}
      </strong>
      <div>
        {['Left', 'Right'].map((name, i) => (
          <figure key={name}>
            <svg viewBox="0 0 100 100" aria-label={name + ' stick position'} role="img">
              <path d="M50 0v100M0 50h100" stroke="currentColor" strokeOpacity=".22" />
              <circle cx={50} cy={50} r={7} fill="currentColor" />
            </svg>
            <figcaption>
              {name}
              {role.includes('Driver') ? (left === (i === 0) ? ' · Drive' : ' · Turn') : ''}
            </figcaption>
          </figure>
        ))}
        <output />
      </div>
    </div>
  )
}
