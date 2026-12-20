import { Badge, Button, Card, Input, Separator, Select } from '../../../../shared/ui/components'
import { useState, memo, useSyncExternalStore, useEffect, useCallback } from 'react'
import {
  Eye,
  Link,
  X,
  Gamepad2,
  SlidersHorizontal,
  ArrowRight,
  ChevronLeft,
  History,
  Plus,
  Check,
  Bot,
  Globe2,
  ChevronRight,
} from 'lucide-react'
import { menuUrl, Username } from '../../../../shared/ui/Launch'
import { online } from './matchStore'
import art from '../carbon.webp?inline'
import { names } from '../../team/game'
import { controllers } from './controllerSettings'
import { Settings } from './Settings'
import { displayName, type Room, type RoomState } from './room'

import { Connection } from './Connection'
import { regions } from '../../../../shared/multiplayer/regions'

const Preferences = memo(Settings)
function Invite({ room, state }: { room: Room; state: RoomState }) {
  const [copied, setCopied] = useState(false)
  const { inviteUrl, creating } = state
  const [region, setRegion] = useState('auto')
  const inProgress = !!(!inviteUrl && (state.snapshot?.running || state.snapshot?.frame.time))
  async function invite() {
    if (!inviteUrl) {
      void room.createInvite(region)
      return
    }
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      document.querySelector<HTMLInputElement>('#invitation')?.select()
    }
  }
  return (
    <details id="inviteArea">
      <summary>
        <Link size={16} /> Invite friends
      </summary>
      <p>
        {inProgress
          ? 'Reset local practice to start a multiplayer room.'
          : inviteUrl
            ? 'Share with teammates. The match continues if you leave.'
            : 'Choose the closest server for your team. Rooms last 15–45 minutes.'}
      </p>
      <div>
        {!inviteUrl && !inProgress && (
          <Select
            id="region"
            label="Game server"
            disabled={creating}
            value={region}
            onValueChange={setRegion}
            choices={[
              ['auto', 'Automatic'],
              ...Object.entries(regions).map(([id, [label]]) => [id, label] as const),
            ]}
          />
        )}
        <Button id="invite" disabled={creating || inProgress} onClick={invite}>
          {!inviteUrl
            ? creating
              ? 'Creating…'
              : 'Create invite link'
            : copied
              ? 'Copied'
              : 'Copy link'}
        </Button>
        {inviteUrl && (
          <Input
            id="invitation"
            readOnly
            value={inviteUrl}
            onFocus={(e) => e.target.select()}
            aria-label="Room link"
          />
        )}
      </div>
    </details>
  )
}

type Props = { room: Room; state: RoomState }

function Alliance({ room, state, a }: Props & { a: number }) {
  const { snapshot: s, player } = state
  const side = a ? 'Red' : 'Blue'
  const count = s?.owners.slice(6 * a, 6 * a + 6).filter((v) => v != null).length ?? 0
  return (
    <Card className={'alliance ' + side.toLowerCase()}>
      <h3>
        <img src={art} alt="" />
        <b>{side} alliance</b>
        <Badge variant="outline">{count} / 6 seats</Badge>
      </h3>
      <div className="seatLabels">
        <span>Robot</span>
        <span>
          <Gamepad2 />
          Driver
        </span>
        <span>
          <SlidersHorizontal />
          Operator
        </span>
      </div>
      {names.slice(a * 3, a * 3 + 3).map((name, j) => {
        const i = a * 3 + j,
          team = s?.teams[i]
        return (
          <div className="robotSeat" key={name}>
            <strong>
              {name}
              <small>{team}</small>
            </strong>
            {['Driver', 'Operator'].map((role, k) => {
              const seat = 2 * i + k,
                owner = s?.owners[seat] ?? null,
                mine = owner === player,
                status = s ? displayName(s, owner) : '…'
              return (
                <Button
                  key={role}
                  data-seat={seat}
                  aria-pressed={mine}
                  disabled={state.creating || player < 0 || !s || (!mine && owner !== null)}
                  onClick={() => room.send({ seat })}
                  aria-label={[name, team, role, status, mine ? 'You' : ''].join(' ')}
                  title={mine ? 'Release ' + role : owner === null ? 'Join as ' + role : status}
                >
                  {owner === null ? (
                    <>
                      <Bot size={18} />
                      <span>{status}</span>
                      <Plus size={16} />
                    </>
                  ) : (
                    <>
                      <span>{status}</span>
                      {mine && <Check size={16} />}
                    </>
                  )}
                </Button>
              )
            })}
          </div>
        )
      })}
    </Card>
  )
}

export function Lobby({ room, state, ready }: Props & { ready: boolean }) {
  const { snapshot: s, player, open } = state
  const [settings, setSettings] = useState(false)
  const { choices: pads, assigned } = useSyncExternalStore(controllers.subscribe, controllers.read)
  const back = useCallback(() => {
    setSettings(false)
    requestAnimationFrame(() => document.getElementById('controllerSetup')?.focus())
  }, [])
  useEffect(() => {
    if (!open) setSettings(false)
    else if (settings) document.getElementById('backToSeats')?.focus()
  }, [settings, open])
  const seats =
    s?.owners.flatMap((id, j) =>
      id === player ? [names[j >> 1] + ' · ' + (j % 2 ? 'Operator' : 'Driver')] : [],
    ) ?? []
  return (
    <div hidden={!open} className="locker">
      <section
        id="preferences"
        aria-label="Controls and audio"
        hidden={!settings}
        onKeyDown={(e) => {
          if (
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !(e.target as HTMLElement).closest('[role=listbox]')
          ) {
            e.stopPropagation()
            back()
          }
        }}
      >
        <Preferences back={back} open={settings} />
      </section>
      <section id="crewPanel" aria-label="Multiplayer" hidden={settings}>
        <div className="crewTitle lobbyLinks">
          <a id="leaveCrew" href={menuUrl()}>
            <ChevronLeft size={16} /> Main menu
          </a>
          <span id="network" role="status" data-error={!!state.error}>
            {state.network}
          </span>
          {room.arena && !state.creating && !state.error && (
            <Connection client={room.arena} running={!!s?.running} />
          )}
          {state.error && (!room.host || room.arena) && (
            <>
              <Button id="retry" onClick={() => location.reload()}>
                Retry
              </Button>
              <a href="?mode=team">New lobby</a>
            </>
          )}
          <Button
            id="closeSeats"
            aria-label="Close seats"
            onClick={() => room.patch({ open: false })}
          >
            <X size={19} />
          </Button>
        </div>
        <div className="crewTitle lobbyHeading">
          <div>
            <div className="seasonKicker">
              Carbon <em /> 3v3 · 2:15
            </div>
            <h1>Match lobby</h1>
          </div>
          <div className="lobbyIdentity">
            {!s?.frame.time && !s?.running && (
              <Button id="archiveLink" onClick={() => room.browse(true)}>
                <History />
                Match archive
              </Button>
            )}
            <Username onName={room.rename} />
          </div>
        </div>
        <div className="setupRow">
          <Button
            id="controllerSetup"
            aria-controls="preferences"
            onClick={() => setSettings(true)}
          >
            <Gamepad2 />
            <span>
              {pads.length ? 'Controller settings' : 'Connect a controller'}
              <small>
                {pads.length ? pads.length + ' connected' : 'Press any button on your gamepad'} ·
                Audio &amp; bindings
              </small>
            </span>
            <ChevronRight />
          </Button>
          {room.canInvite && <Invite room={room} state={state} />}
        </div>
        <Separator />
        <div className="crewTitle pick">
          <div>
            <h2>Choose your seats</h2>
            <p id="seatNote">Take one seat per role. Select again to leave. AI fills open seats.</p>
          </div>
          <Button
            id="spectate"
            disabled={!seats.length}
            onClick={() => room.send({ spectate: true })}
          >
            <Eye size={16} />
            {seats.length ? 'Spectate' : 'Spectating'}
          </Button>
        </div>
        <p className="archiveNotice">
          <Globe2 size={15} />
          {online
            ? 'Completed matches are public, including usernames, scores and driving replays. Use a nickname.'
            : 'Completed matches are saved on the host’s device.'}
        </p>
        <div id="seats">
          <Alliance a={0} room={room} state={state} />
          <Alliance a={1} room={room} state={state} />
        </div>
        <div className="lobbyFooter">
          <span>
            {seats.join('  /  ') || 'Spectating'}
            <small>
              {pads.length
                ? assigned
                    .map(
                      (n, i) =>
                        (i ? 'Operate' : 'Drive') + ' · ' + (n < 0 ? 'Keys' : 'Pad ' + (n + 1)),
                    )
                    .join('  /  ')
                : 'Keyboard ready'}
            </small>
          </span>
          {room.host ? (
            <>
              <Button id="crewReset" disabled={state.creating} onClick={room.reset}>
                Reset
              </Button>
              <Button
                className="primaryPlay"
                id="crewStart"
                disabled={!ready || state.creating}
                onClick={room.toggle}
              >
                {s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
                <ArrowRight />
              </Button>
            </>
          ) : (
            <b>{s?.running ? 'Match in progress' : 'Waiting for host'}</b>
          )}
        </div>
      </section>
    </div>
  )
}
