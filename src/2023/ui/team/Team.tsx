import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { Users, Pause, Play, RotateCcw, Trophy, ChevronLeft } from 'lucide-react'
import { menuUrl } from '../../../../shared/ui/Launch'
import { clockText } from '../../../../shared/ui'
import { duration, names } from '../../team/game'
import { endgame } from '../../team/balance'
import { Coach } from './DriveCoach'
import { Lobby } from './Lobby'
import { Room, displayName, owned, type RoomState } from './room'
import { runTeam } from './runtime'
import type { Snapshot } from '../../team/session'
import './team.css'

function Results({ room, s }: { room: Room; s: Snapshot }) {
  const [blue, red] = s.frame.scores
  return (
    <div className="locker">
      <section className="results">
        <div className="seasonKicker">
          <Trophy size={20} /> Final score
        </div>
        <h1>{blue === red ? 'Tie game' : blue > red ? 'Blue wins' : 'Red wins'}</h1>
        <div className="resultTeams">
          {['Blue', 'Red'].map((side, a) => (
            <div className={'alliance ' + side.toLowerCase()} key={side}>
              <h3>
                {side} alliance <strong>{s.frame.scores[a]}</strong>
              </h3>
              <table>
                <thead>
                  <tr>
                    <th>Crew</th>
                    <th>High</th>
                    <th>Mid</th>
                    <th>Hybrid</th>
                  </tr>
                </thead>
                <tbody>
                  {s.frame.robots.slice(a * 3, a * 3 + 3).map((robot, j) => {
                    const i = a * 3 + j
                    const players = [
                      ...new Set(
                        s.owners
                          .slice(i * 2, i * 2 + 2)
                          .filter((n) => n !== null)
                          .map((id) => displayName(s, id)),
                      ),
                    ]
                    return (
                      <tr key={i}>
                        <th>
                          {s.teams[i]}
                          <small>{players.join(' + ') || 'AI'}</small>
                        </th>
                        {[0, 1, 2].map((row) => (
                          <td key={row}>
                            {robot.placed.filter((id) => Math.floor(id / 9) === row).length}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        <p>Placements by the final crews. Scores include links and charge stations.</p>
        <div className="lobbyFooter">
          <a href={menuUrl()}>Main menu</a>
          {room.host ? (
            <>
              <button onClick={room.reset}>Back to lobby</button>
              <button className="primaryPlay" onClick={room.toggle}>
                Rematch <RotateCcw size={20} />
              </button>
            </>
          ) : (
            <span>Waiting for the host to choose a rematch</span>
          )}
        </div>
      </section>
    </div>
  )
}

function MatchHud({ room, state, ready }: { room: Room; state: RoomState; ready: boolean }) {
  const { snapshot: s, followed: i, camera, open } = state
  const b = s?.frame.robots[i]
  const left = duration - (s?.frame.time ?? 0)
  const phase =
    left <= 0
      ? 'FINAL'
      : s?.running
        ? left <= endgame
          ? 'ENDGAME'
          : 'TELEOP'
        : s?.frame.time
          ? 'PAUSED'
          : 'LOBBY'
  const roles = ['Driver', 'Operator'].filter((_, k) => owned(state, k) >> 1 === i)
  return (
    <div className="matchHud" inert={open || phase === 'FINAL'}>
      <div className="crewActions">
        <a aria-label="Main menu" href={menuUrl()}>
          <ChevronLeft size={19} />
        </a>
        <button
          id="showSeats"
          title="Seats & settings (Esc)"
          aria-label="Seats & settings"
          aria-controls="crewPanel"
          aria-expanded={open}
          onClick={() => room.patch({ open: true })}
        >
          <Users size={18} /> <span>Seats</span>
        </button>
        {room.host && (
          <>
            <button
              id="matchToggle"
              aria-label={s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
              disabled={!ready}
              onClick={room.toggle}
            >
              {s?.running ? <Pause size={17} /> : <Play size={17} />}
            </button>
            <button
              id="matchReset"
              title="Back to lobby"
              aria-label="Reset match"
              onClick={room.reset}
            >
              <RotateCcw size={17} />
            </button>
          </>
        )}
      </div>
      <div id="crewScoreboard" aria-label="Match score">
        <div className="blue">
          Blue<b id="blueScore">{s?.frame.scores[0] ?? 0}</b>
        </div>
        <div className="timer" data-urgent={left <= 10}>
          <small id="phase">{phase}</small>
          <b id="crewClock">{clockText(left)}</b>
        </div>
        <div className="red">
          Red<b id="redScore">{s?.frame.scores[1] ?? 0}</b>
        </div>
      </div>
      <div className="crewView">
        <select
          aria-label="Watch robot"
          id="crewFollow"
          value={names[i]}
          onChange={(e) => {
            room.patch({ followed: e.target.selectedIndex })
            e.target.blur()
          }}
        >
          {names.map((name, j) => (
            <option key={name} value={name}>
              {name} · {s?.teams[j]}
            </option>
          ))}
        </select>
        <select
          aria-label="Camera"
          id="crewCamera"
          value={camera}
          onChange={(e) => {
            room.patch({ camera: e.target.value })
            e.target.blur()
          }}
        >
          <option value="field">Field</option>
          <option value="follow">Follow</option>
          <option value="station">Station · track</option>
          <option value="fixed">Station · fixed</option>
          <option value="top">Overhead</option>
        </select>
      </div>
      {s && b && (
        <>
          <Coach snapshot={s} index={i} />
          <div id="crewReadout" className={i < 3 ? 'blue' : 'red'}>
            <strong>
              {names[i]} · {s.teams[i]}
            </strong>
            <b>{roles.join(' + ') || 'Watching'}</b>
            <span>
              {b.held ? 'Holding ' + b.held : 'Empty'} · {b.mode} mode
            </span>
            <span>
              {b.docking ?? b.status}
              {b.limited ? ' · 70% drive' : ''}
            </span>
          </div>
        </>
      )}
    </div>
  )
}
export default function Team() {
  const [room] = useState(() => new Room())
  const state = useSyncExternalStore(room.state.subscribe, room.state.read)
  const started = useRef(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    if (started.current) return
    started.current = true
    document.title = 'Drive team · Carbon'
    document.body.className = 'teamMode'
    runTeam(room, document.getElementById('crewWorld')!)
      .then(() => setStatus('ready'))
      .catch((e) => {
        console.error(e)
        setStatus('error')
      })
  }, [room])
  const final = state.snapshot && state.snapshot.frame.time >= duration ? state.snapshot : undefined
  return (
    <>
      <div id="crewWorld">
        <div id="coachPin" aria-hidden="true" hidden />
        <div id="pickupPin" aria-hidden="true" hidden />
      </div>
      <MatchHud room={room} state={state} ready={status === 'ready'} />
      <div inert={!!final}>
        <Lobby room={room} state={state} ready={status === 'ready'} />
      </div>
      {final && <Results room={room} s={final} />}
      {status !== 'ready' && (
        <div id="loading" role="status">
          {status === 'loading'
            ? 'Loading Carbon…'
            : 'Could not load the field. Check WebGL 2 support and reload.'}
        </div>
      )}
    </>
  )
}
