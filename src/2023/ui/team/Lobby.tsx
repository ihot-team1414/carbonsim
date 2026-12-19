import { useState, memo } from 'react'
import { Eye, Link, X, Gamepad2, SlidersHorizontal, ArrowRight } from 'lucide-react'
import { menuUrl, Username } from '../../../../shared/ui/Launch'
import { names } from '../../team/game'
import { Settings } from './Settings'
import { displayName, type Room, type RoomState } from './room'

const Preferences = memo(Settings)
function Invite({ room, state }: { room: Room; state: RoomState }) {
  const [copied, setCopied] = useState(false)
  const { inviteUrl, creating } = state
  async function invite() {
    if (!inviteUrl) {
      room.createInvite()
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
    <div id="inviteArea">
      <div>
        <button id="invite" disabled={creating} onClick={invite}>
          <Link size={16} />
          {!inviteUrl ? 'Create invite link' : copied ? 'Copied' : 'Copy link'}
        </button>
        {inviteUrl && (
          <input
            id="invitation"
            readOnly
            value={inviteUrl}
            onFocus={(e) => e.target.select()}
            aria-label="Room link"
          />
        )}
      </div>
      <p>Invite friends only. WebRTC can reveal your network address to other players.</p>
    </div>
  )
}

export function Lobby({ room, state, ready }: { room: Room; state: RoomState; ready: boolean }) {
  const { snapshot: s, player, open } = state
  const spectator = !s?.owners.includes(player)
  return (
    <div hidden={!open} className="locker">
      <section id="crewPanel" aria-label="Multiplayer">
        <div className="crewTitle lobbyLinks">
          <a id="leaveCrew" href={menuUrl()}>
            ← Main menu
          </a>
          <span id="network" role="status">
            {state.network}
          </span>
          <button
            id="closeSeats"
            aria-label="Close seats"
            onClick={() => room.patch({ open: false })}
          >
            <X size={19} />
          </button>
        </div>
        <div className="crewTitle lobbyHeading">
          <div>
            <div className="seasonKicker">
              Carbon <em /> 2023
            </div>
            <h1>Drive team</h1>
          </div>
          <Username onName={room.rename} />
        </div>
        {state.error && !room.host && (
          <button id="retry" onClick={() => location.reload()}>
            Retry connection
          </button>
        )}
        <div className="crewTitle pick">
          <h2>Choose your seats</h2>
          <button id="spectate" disabled={spectator} onClick={() => room.send({ spectate: true })}>
            <Eye size={16} />
            {spectator ? 'Spectating' : 'Spectate'}
          </button>
        </div>
        <div id="seats">
          {['Blue', 'Red'].map((side, a) => (
            <section key={side} className={'alliance ' + side.toLowerCase()}>
              <h3>
                {side} alliance
                <span>
                  {s?.owners.slice(6 * a, 6 * a + 6).filter((v) => v != null).length ?? 0}/6 seats
                </span>
              </h3>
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
                      const Icon = k ? SlidersHorizontal : Gamepad2
                      return (
                        <button
                          key={role}
                          data-seat={seat}
                          aria-pressed={mine}
                          disabled={player < 0 || !s || (!mine && owner !== null)}
                          onClick={() => room.send({ seat })}
                          aria-label={[name, team, role, status, mine ? 'You' : ''].join(' ')}
                        >
                          <span>
                            <Icon size={14} />
                            {role}
                          </span>
                          <small>
                            {mine ? 'You · ' : ''}
                            {status}
                          </small>
                        </button>
                      )
                    })}
                  </div>
                )
              })}
            </section>
          ))}
        </div>
        <p id="seatNote">
          Pick one driver and one operator seat per device. Select again to release. AI fills empty
          seats. Play with a keyboard or paired controller.
        </p>
        {room.canInvite && <Invite room={room} state={state} />}
        <details id="preferences">
          <summary>Controllers, audio &amp; key bindings</summary>
          <Preferences />
        </details>
        <div className="lobbyFooter">
          <span>{s?.running ? 'Live match' : s?.frame.time ? 'Paused' : '3v3 · 2:15 teleop'}</span>
          {room.host ? (
            <>
              <button id="crewReset" onClick={room.reset}>
                Reset
              </button>
              <button
                className="primaryPlay"
                id="crewStart"
                disabled={!ready}
                onClick={room.toggle}
              >
                {s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
                <ArrowRight />
              </button>
            </>
          ) : (
            <b>{s?.running ? 'Match in progress' : 'Waiting for host'}</b>
          )}
        </div>
      </section>
    </div>
  )
}
