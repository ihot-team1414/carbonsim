import { useEffect, useState } from 'react'
import { Popover } from 'radix-ui'
import { Button } from '../../../../shared/ui/components'
import { regions } from '../../../../shared/multiplayer/regions'
import type { ArenaClient } from './arena'
import { Signal } from './icons'

export function Connection({ client, running }: { client: ArenaClient; running: boolean }) {
  const [, refresh] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => refresh((n) => n + 1), 250)
    return () => clearInterval(timer)
  }, [])
  const { region, received, reconnecting, rtt, jitter, expires } = client.stats
  const age = performance.now() - received
  const late = age > (running ? 250 : 1200)
  const mins = Math.max(0, Math.ceil((expires - Date.now()) / 60000))
  const weak = late || (rtt ?? 0) > 130 || jitter > 35 || mins <= 3
  const ms = (n?: number) => (n === undefined ? '…' : Math.round(n) + ' ms')
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          className="connection"
          data-quality={reconnecting ? 'offline' : weak ? 'weak' : 'good'}
          title="Connection details"
          aria-label={
            'Connection details' +
            (reconnecting ? ', reconnecting' : late ? ', delayed' : weak ? ', weak' : '')
          }
        >
          <Signal bars={reconnecting ? 0 : late ? 1 : weak ? 2 : 3} />
          {reconnecting ? (
            'Reconnecting…'
          ) : late ? (
            'Delayed'
          ) : (
            <>
              <span className="region">{regions[region][0]}</span>
              <span className="ping">{ms(rtt)}</span>
            </>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={7}
          collisionPadding={10}
          className="connectionInfo"
        >
          <strong>
            {regions[region][0]} · {region.toUpperCase()}
          </strong>
          <dl>
            <dt>Round trip</dt>
            <dd>{ms(rtt)}</dd>
            <dt>Jitter</dt>
            <dd>{ms(jitter)}</dd>
            <dt>Last game update</dt>
            <dd>{received ? ms(age) + ' ago' : 'Waiting'}</dd>
            <dt>Room expires in</dt>
            <dd>{mins} min</dd>
          </dl>
          {mins <= 3 && <a href="?mode=team">Create a new lobby</a>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
