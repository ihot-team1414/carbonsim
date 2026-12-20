import {
  Button,
  NativeSelect,
  NativeSelectOption,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../../../shared/ui/components'
import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { Users, Pause, Play, RotateCcw, Trophy, ChevronLeft } from 'lucide-react'
import { menuUrl } from '../../../../shared/ui/Launch'
import { clockText } from '../../../../shared/ui'
import { duration, names } from '../../team/game'
import { endgame } from '../../team/balance'
import { Coach } from './DriveCoach'
import { Archive, ReplayBar, ResultActions } from './Archive'
import { Lobby } from './Lobby'
import { Room, displayState, displayName, owned, type RoomState } from './room'
import { runTeam } from './runtime'
import type { Snapshot } from '../../team/session'
import './team.css'

function Results({ room, s, state }: { room: Room; s: Snapshot; state: RoomState }) {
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
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Crew</TableHead>
                    <TableHead>High</TableHead>
                    <TableHead>Mid</TableHead>
                    <TableHead>Hybrid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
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
                      <TableRow key={i}>
                        <TableHead>
                          {s.teams[i]}
                          <small>{players.join(' + ') || 'AI'}</small>
                        </TableHead>
                        {[0, 1, 2].map((row) => (
                          <TableCell key={row}>
                            {robot.placed.filter((id) => Math.floor(id / 9) === row).length}
                          </TableCell>
                        ))}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          ))}
        </div>
        <p>Robot placements for the final crews. Scores include links and charge stations.</p>
        <ResultActions room={room} state={state} />
        <div className="lobbyFooter">
          <a href={menuUrl()}>Main menu</a>
          {room.host ? (
            <>
              <Button onClick={room.reset}>Back to lobby</Button>
              <Button className="primaryPlay" onClick={room.toggle}>
                Rematch <RotateCcw size={20} />
              </Button>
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
  const { snapshot: s, followed: i, camera, open, review } = state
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
    <div
      className="matchHud"
      data-review={!!review}
      inert={!review && (open || phase === 'FINAL' || state.archive)}
    >
      {!review && (
        <div className="crewActions">
          <a aria-label="Main menu" href={menuUrl()}>
            <ChevronLeft size={19} />
          </a>
          <Button
            id="showSeats"
            title="Seats & settings (Esc)"
            aria-label="Seats & settings"
            aria-controls="crewPanel"
            aria-expanded={open}
            onClick={() => room.patch({ open: true })}
          >
            <Users size={18} /> <span>Seats</span>
          </Button>
          {room.host && (
            <>
              <Button
                id="matchToggle"
                aria-label={s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
                disabled={!ready}
                onClick={room.toggle}
              >
                {s?.running ? <Pause size={17} /> : <Play size={17} />}
              </Button>
              <Button
                id="matchReset"
                title="Back to lobby"
                aria-label="Reset match"
                onClick={room.reset}
              >
                <RotateCcw size={17} />
              </Button>
            </>
          )}
        </div>
      )}
      <div id="crewScoreboard" aria-label="Match score">
        <div className="blue">
          Blue<b id="blueScore">{s?.frame.scores[0] ?? 0}</b>
        </div>
        <div className="timer" data-urgent={left <= 10}>
          <small id="phase">{review ? 'Replay' : phase}</small>
          <b id="crewClock">{clockText(left)}</b>
        </div>
        <div className="red">
          Red<b id="redScore">{s?.frame.scores[1] ?? 0}</b>
        </div>
      </div>
      <div className="crewView">
        <NativeSelect
          aria-label="Watch robot"
          id="crewFollow"
          value={names[i]}
          onChange={(e) => {
            room.patch({ followed: e.target.selectedIndex })
            e.target.blur()
          }}
        >
          {names.map((name, j) => (
            <NativeSelectOption key={name} value={name}>
              {name} · {s?.teams[j]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Camera"
          id="crewCamera"
          value={camera}
          onChange={(e) => {
            room.patch({ camera: e.target.value })
            e.target.blur()
          }}
        >
          <NativeSelectOption value="field">Field</NativeSelectOption>
          <NativeSelectOption value="follow">Follow</NativeSelectOption>
          <NativeSelectOption value="station">Station · track</NativeSelectOption>
          <NativeSelectOption value="fixed">Station · fixed</NativeSelectOption>
          <NativeSelectOption value="top">Overhead</NativeSelectOption>
        </NativeSelect>
      </div>
      {s && b && (
        <>
          <Coach snapshot={s} index={i} />
          <div id="crewReadout" className={i < 3 ? 'blue' : 'red'}>
            <strong>
              {names[i]} · {s.teams[i]}
            </strong>
            {review ? (
              <>
                <b>
                  {displayName(s, s.owners[i * 2])} · {displayName(s, s.owners[i * 2 + 1])}
                </b>
                <span>{Math.hypot(b.vx, b.vz).toFixed(2)} m/s</span>
              </>
            ) : (
              <b>{roles.join(' + ') || 'Watching'}</b>
            )}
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
      <MatchHud room={room} state={displayState(state)} ready={status === 'ready'} />
      <div hidden={!!(state.review || state.archive || final)}>
        <Lobby room={room} state={state} ready={status === 'ready'} />
      </div>
      {state.review ? (
        <ReplayBar
          room={room}
          review={state.review}
          followed={state.followed}
          share={
            state.snapshot?.matchId !== state.review.tape.id ||
            !room.host ||
            state.saved === 'Published'
          }
        />
      ) : state.archive ? (
        <Archive room={room} state={state} />
      ) : (
        final && <Results room={room} state={state} s={final} />
      )}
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
