import { Button, Card, Input, Select } from '../../../../shared/ui/components'
import { useState, memo, useSyncExternalStore, useEffect, useCallback } from 'react'
import { menuUrl, Username } from '../../../../shared/ui/Launch'
import { online } from './matchStore'
import { names } from '../../team/game'
import { controllers } from './controllerSettings'
import { Settings } from './Settings'
import { displayName, type Room, type RoomState } from './room'

import { Connection } from './Connection'
import { ArrowLeft, ArrowRight, Check, Close, Plus, Controller } from '../../../../shared/ui/icons'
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
      <summary>Invite friends</summary>
      {inProgress && <p>Reset local practice to start a multiplayer room.</p>}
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
  return (
    <Card className={'alliance ' + side.toLowerCase()}>
      <div className="seatLabels">
        <h3>{side} alliance</h3>
        <span>Driver</span>
        <span>Operator</span>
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
                  <span>{status}</span>
                  {owner === null ? <Plus /> : mine && <Check />}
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
  const { choices: pads } = useSyncExternalStore(controllers.subscribe, controllers.read)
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
    <div hidden={!open} className="locker paper">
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
        <div className="lobbyLinks">
          <a id="leaveCrew" href={menuUrl()}>
            <ArrowLeft /> Main menu
          </a>
          <span
            id="network"
            role="status"
            className={state.error || state.creating || !s ? undefined : 'unseen'}
            data-error={!!state.error}
          >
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
            <Close />
          </Button>
        </div>
        <div className="lobbyHead">
          <h1>Match lobby</h1>
          <div className="lobbySetup">
            <Username onName={room.rename} />
            {!s?.frame.time && !s?.running && (
              <Button id="archiveLink" onClick={() => room.browse(true)}>
                Match archive
              </Button>
            )}
            <Button
              id="controllerSetup"
              title="Controllers, bindings and audio"
              aria-controls="preferences"
              onClick={() => setSettings(true)}
            >
              <Controller />
              {pads.length ? 'Controller settings' : 'Connect a controller'}
            </Button>
            {room.canInvite && <Invite room={room} state={state} />}
            <p className="archiveNotice">
              {online
                ? 'Use a nickname. Completed matches, usernames, scores and driving replays are public.'
                : 'Completed matches are saved on the host’s device.'}
            </p>
          </div>
        </div>
        <div className="pick">
          <h2>Choose your seats</h2>
          <Button
            id="spectate"
            disabled={!seats.length}
            onClick={() => room.send({ spectate: true })}
          >
            {seats.length ? 'Spectate' : 'Spectating'}
          </Button>
        </div>
        <div id="seats">
          <Alliance a={0} room={room} state={state} />
          <Alliance a={1} room={room} state={state} />
        </div>
        <div className="lobbyFooter">
          <span>{seats.join(', ') || 'Spectating'}</span>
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
                {s?.running
                  ? 'Pause'
                  : s?.frame.time
                    ? 'Resume'
                    : seats.length
                      ? 'Start match'
                      : 'Start as spectator'}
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
