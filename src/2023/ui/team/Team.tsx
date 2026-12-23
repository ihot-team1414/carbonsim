import {
  Button,
  Select,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../../../shared/ui/components'
import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { menuUrl } from '../../../../shared/ui/Launch'
import { clockText } from '../../../../shared/ui'
import { duration, names } from '../../team/game'
import { matchResults } from '../../team/results'
import { endgame } from '../../team/balance'
import { Coach } from './DriveCoach'
import { Archive, ReplayBar, ResultActions } from './Archive'
import { Connection } from './Connection'
import { Cone, Cube, Pause, People, Play, Restart } from '../../../../shared/ui/icons'
import { Piece } from './icons'
import { Lobby } from './Lobby'
import { Room, displayState, displayName, owned, type RoomState } from './room'
import { runTeam } from './runtime'
import type { Snapshot } from '../../team/session'
import './team.css'

function Results({ room, s, state }: { room: Room; s: Snapshot; state: RoomState }) {
  const [blue, red] = s.frame.scores
  const result = matchResults(s.frame)
  // Only a robot whose crew changed seats mid-match leaves the rows short of the total.
  const earlier = result.alliances.some(
    ({ total, robots }) => total !== robots.reduce((sum, robot) => sum + robot.total, 0),
  )
  return (
    <div className="locker">
      <section className="results">
        <div className="resultHead">
          <h1>{blue === red ? 'Tie game' : blue > red ? 'Blue wins' : 'Red wins'}</h1>
          <div className="pieceSummary" aria-label="Match placements">
            <b>{result.total} pieces placed</b>
            <span className="cones">
              <Cone /> {result.cones} cones
            </span>
            <span className="cubes">
              <Cube /> {result.cubes} cubes
            </span>
          </div>
        </div>
        <div className="resultTeams">
          {result.alliances.map(({ total, cones, cubes, links, points, station, robots }, a) => {
            const side = a ? 'Red' : 'Blue'
            return (
              <div
                className={'alliance ' + side.toLowerCase()}
                data-lost={s.frame.scores[a] < s.frame.scores[1 - a]}
                key={side}
              >
                <div className="finalScore">
                  <h3>
                    {side} <strong>{s.frame.scores[a]}</strong>
                  </h3>
                  <dl>
                    <dt>Placement</dt>
                    <dd>{points}</dd>
                    <dt>
                      {links} {links === 1 ? 'link' : 'links'}
                    </dt>
                    <dd>{links * 5}</dd>
                    <dt>Charge station</dt>
                    <dd>{station}</dd>
                  </dl>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Crew</TableHead>
                      <TableHead>Placed</TableHead>
                      <TableHead>Cones</TableHead>
                      <TableHead>Cubes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {robots.map((robot, j) => {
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
                          <TableCell>
                            <b>{robot.total}</b>
                          </TableCell>
                          <TableCell>{robot.cones}</TableCell>
                          <TableCell>{robot.cubes}</TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                  <tfoot>
                    <TableRow>
                      <TableHead>Alliance</TableHead>
                      <TableCell>{total}</TableCell>
                      <TableCell>{cones}</TableCell>
                      <TableCell>{cubes}</TableCell>
                    </TableRow>
                  </tfoot>
                </Table>
              </div>
            )
          })}
        </div>
        {earlier && <p>Crew rows show the final lineup. Alliance totals include earlier crews.</p>}
        {state.error && (
          <p role="alert">
            {state.network} <a href="?mode=team">New lobby</a>
          </p>
        )}
        <ResultActions room={room} state={state} />
        <div className="lobbyFooter">
          <a href={menuUrl()}>Main menu</a>
          {room.host ? (
            <>
              <Button onClick={room.reset}>Back to lobby</Button>
              <Button className="primaryPlay" onClick={room.toggle}>
                Rematch <Restart />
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
      data-covered={!review && (open || phase === 'FINAL' || !!state.archive)}
      inert={!review && (open || phase === 'FINAL' || state.archive)}
    >
      <div id="crewScoreboard" role="group" aria-label="Match score">
        <div className="blue">
          <span className="unseen">Blue </span>
          <b id="blueScore">{s?.frame.scores[0] ?? 0}</b>
        </div>
        <div className="timer" data-urgent={left <= 10}>
          <b id="crewClock">{clockText(left)}</b>
          <small id="phase" className={!review && phase === 'TELEOP' ? 'unseen' : undefined}>
            {review ? 'Replay' : phase}
          </small>
        </div>
        <div className="red">
          <span className="unseen">Red </span>
          <b id="redScore">{s?.frame.scores[1] ?? 0}</b>
        </div>
      </div>
      <div className="crewTools">
        <div className="crewView">
          {!review && !open && room.arena && (
            <Connection client={room.arena} running={!!s?.running} />
          )}
          <Select
            label="Watch robot"
            id="crewFollow"
            value={names[i]}
            onValueChange={(value) => room.patch({ followed: names.indexOf(value) })}
            choices={names.map((name, j) => [name, name + ' · ' + (s?.teams[j] ?? '…')])}
          />
          <Select
            label="Camera"
            id="crewCamera"
            value={camera}
            onValueChange={(camera) => room.patch({ camera })}
            choices={[
              ['field', 'Field'],
              ['follow', 'Follow'],
              ['station', 'Station · track'],
              ['fixed', 'Station · fixed'],
              ['top', 'Overhead'],
            ]}
          />
        </div>
        {!review && (
          <div className="crewActions">
            {room.host && (
              <>
                <Button
                  id="matchToggle"
                  title={s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
                  aria-label={s?.running ? 'Pause' : s?.frame.time ? 'Resume' : 'Start match'}
                  disabled={!ready || state.creating}
                  onClick={room.toggle}
                >
                  {s?.running ? <Pause /> : <Play />}
                </Button>
                <Button
                  id="matchReset"
                  title="Back to lobby"
                  aria-label="Reset match"
                  onClick={room.reset}
                >
                  <Restart />
                </Button>
              </>
            )}
            <Button
              id="showSeats"
              title="Seats & settings (Esc)"
              aria-label="Seats & settings"
              aria-controls="crewPanel"
              aria-expanded={open}
              onClick={() => room.patch({ open: true })}
            >
              <People />
            </Button>
          </div>
        )}
      </div>
      {s && b && (
        <div className="deck">
          {/* In color, the piece in the grip. In gray, the piece the intake is set for. */}
          <div id="crewReadout" data-piece={b.held ?? b.mode} data-held={!!b.held}>
            <Piece kind={b.held ?? b.mode} />
            <span className="unseen">
              {s.teams[i]} · {names[i]}
              {!review && ' · ' + (roles.join(' + ') || 'Watching')} ·{' '}
              {b.held ? 'Holding ' + b.held : 'Empty'} · {b.mode} mode ·{' '}
            </span>
            <span>{b.docking ?? b.status}</span>
            {b.limited && <span className="limit">70% drive</span>}
            {review && (
              <span className="crew">
                {displayName(s, s.owners[i * 2])} · {displayName(s, s.owners[i * 2 + 1])} ·{' '}
                {Math.hypot(b.vx, b.vz).toFixed(2)} m/s
              </span>
            )}
          </div>
          <Coach snapshot={s} index={i} />
        </div>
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
  const shown = displayState(state)
  return (
    <>
      {/* The match decides which robots fill the empty seats. */}
      <div id="crewWorld" data-match={shown.snapshot?.matchId}>
        {/* The renderer writes the column, the piece and the position. */}
        <div id="coachPin" aria-hidden="true" hidden>
          <b />
          <Cone />
          <Cube />
        </div>
        <div id="pickupPin" aria-hidden="true" hidden>
          <Cone />
          <Cube />
        </div>
      </div>
      <MatchHud room={room} state={shown} ready={status === 'ready'} />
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
