import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import type { Season } from '../../game'
import {
  ArrowLeft,
  ArrowRight,
  Close,
  Fullscreen,
  Keys,
  Pause,
  Play,
  Recenter,
  Restart,
  View,
} from '../icons'
import { Seasons, benchUrl } from '../Seasons'
import { runSeason, speeds, type Display, type GameRuntime } from './runtime'
import { Touch } from './Touch'
import '../base.css'
import './season.css'

type Props = { season: Season; game: GameRuntime; state: Display }
const format = (seconds: number) => {
  const n = Math.max(0, Math.ceil(seconds))
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}

function Guide({ season, game, state }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const resume = useRef(false)
  const { controls, poses } = season
  return (
    <>
      <button
        className="openGuide"
        title="Controls"
        aria-label="Controls"
        onClick={() => {
          resume.current = state.running && !state.skipping
          game.pause()
          dialog.current?.showModal()
        }}
      >
        <Keys />
        <span>Controls</span>
      </button>
      <dialog
        className="matchGuide"
        ref={dialog}
        aria-label="Controls"
        onClose={() => {
          if (resume.current) game.toggle()
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close()
        }}
      >
        <section>
          <header>
            <h2>Drive {season.robot.name}</h2>
            <button aria-label="Close controls" onClick={() => dialog.current?.close()}>
              <Close />
            </button>
          </header>
          <p>{season.objective}</p>
          <dl>
            <dt>W A S D</dt>
            <dd>Move relative to the camera</dd>
            <dt>Q / E</dt>
            <dd>Turn left or right</dd>
            <dt>Shift</dt>
            <dd>Drive slowly</dd>
            <dt>F</dt>
            <dd>{controls.intake}</dd>
            <dt>V</dt>
            <dd>{controls.eject}</dd>
            <dt>Space</dt>
            <dd>{controls.assist}</dd>
            {controls.special && (
              <>
                <dt>X</dt>
                <dd>{controls.special}</dd>
              </>
            )}
            <dt>C / R</dt>
            <dd>Change camera or reset its view</dd>
            <dt>P / Esc</dt>
            <dd>Pause or resume</dd>
          </dl>
          {!!poses.length && (
            <div className="guidePoses">
              {poses.map((pose, i) => (
                <span key={pose}>
                  <kbd>{i + 1}</kbd>
                  {pose}
                </span>
              ))}
            </div>
          )}
          <p>
            Drag to orbit. Pinch or scroll to zoom. Drag the timeline to review a play without
            changing the live match.
          </p>
          <p>
            On a controller, use the drive and turn sticks. Hold A to intake, RT to eject, LT for
            assist{controls.special ? ' and B for the special action' : ''}. Switch poses with the
            bumpers. Press Start to pause.
          </p>
        </section>
      </dialog>
    </>
  )
}

function Start(props: Props) {
  const { season, game, state } = props
  const [layout, setLayout] = useState(String(state.seed))
  const { year, name, robot } = season
  const bench = new URLSearchParams({ field: String(year), robot: robot.id })
  const piece = Object.keys(season.pieces)[0]
  if (piece) bench.set('piece', piece)
  return (
    <section className="matchStart" aria-label="Start a match">
      <header>
        <div className="matchBrand">
          <b>1414</b>
          <span>Robotics</span>
        </div>
        <nav aria-label="Game library">
          <Seasons current={year} />
          <a href={benchUrl(year) + '?' + bench}>Robot bench</a>
        </nav>
      </header>
      <div className="matchTitle">
        <div className="matchEdition">
          <i />
          FRC {year}
        </div>
        <h1 data-long={name.length > 15}>{name}</h1>
        <p>{season.objective}</p>
        <div className="playChoices">
          <button className="startDrive" onClick={() => game.start('drive', Number(layout))}>
            Drive {robot.name} <ArrowRight />
          </button>
          <button className="startWatch" onClick={() => game.start('auto', Number(layout))}>
            <Play /> Watch match
          </button>
        </div>
        <div className="matchSetup">
          <Guide {...props} />
          <label>
            Seed{' '}
            <input
              aria-label="Match seed"
              type="text"
              inputMode="numeric"
              value={layout}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                const value = e.target.value
                if (/^\d{0,10}$/.test(value) && Number(value) <= 2147483647) setLayout(value)
              }}
            />
          </label>
        </div>
      </div>
      <footer>
        <span>{state.lineup}</span>
        <i />
        {robot.name}
        <i />
        {format(season.duration - (season.assessmentSeconds ?? 0))} match
      </footer>
    </section>
  )
}

function Scoreboard({ state }: { state: Display }) {
  const { score, remaining } = state
  return (
    <section className="scoreStrip" aria-label="Match score">
      <output className="blueScore" aria-label="Blue score">
        {score.blue}
      </output>
      <div>
        <time aria-label="Match clock">{format(remaining)}</time>
        <small>{score.phase}</small>
      </div>
      <output className="redScore" aria-label="Red score">
        {score.red}
      </output>
    </section>
  )
}

function Transport({ game, state }: Props) {
  const { running, replay, live, time, speed, final } = state
  const action = running ? 'Pause' : final ? 'Replay' : 'Play'
  return (
    <div className="transport" aria-label="Playback">
      <button aria-label={action} title={action + ' (P)'} onClick={game.toggle}>
        {running ? <Pause /> : <Play />}
      </button>
      <time>{format(Math.floor(time))}</time>
      <input
        type="range"
        min={0}
        max={live}
        value={time}
        step="any"
        aria-label="Replay position"
        style={{ '--seen': (live ? (100 * time) / live : 0) + '%' } as CSSProperties}
        onChange={(e) => game.seek(Number(e.currentTarget.value))}
        onKeyDown={(e) => {
          if (e.code === 'Space') {
            e.preventDefault()
            game.toggle()
          }
        }}
      />
      {replay && (
        <button className="goLive" onClick={() => game.seek()}>
          {state.live > 0 ? 'To latest' : 'Live'}
        </button>
      )}
      <select
        aria-label="Playback speed"
        value={speed}
        onChange={(e) => {
          game.rate(Number(e.target.value))
          e.target.blur()
        }}
      >
        {speeds.map((v) => (
          <option key={v} value={v}>
            {v}×
          </option>
        ))}
      </select>
      <button
        aria-label="Restart match"
        title="Restart match"
        onClick={() => game.start(state.mode)}
      >
        <Restart />
      </button>
    </div>
  )
}

function Result({ state, game }: Props) {
  const { blue, red } = state.score
  return (
    <section className="matchResult" aria-label="Match result">
      <div className="matchEdition">Final score</div>
      <h2>{blue === red ? 'Tie game' : blue > red ? 'Blue wins' : 'Red wins'}</h2>
      <div className="finalNumbers">
        <b>{blue}</b>
        <span>–</span>
        <b>{red}</b>
      </div>
      <div className="playChoices">
        <button className="startDrive" onClick={() => game.start(state.mode)}>
          Rematch <ArrowRight />
        </button>
        <button className="startWatch" onClick={game.toggle}>
          <Play />
          Replay
        </button>
      </div>
    </section>
  )
}
function Hud(props: Props) {
  const { game, season, state } = props
  const { score, mode, time, replay, final, running, skipping } = state
  const drive = mode === 'drive' && !replay && !final
  const autoLeft = (season.autoSeconds ?? 0) - time
  return (
    <section
      className="matchHud"
      aria-label="Match"
      data-mode={mode}
      data-running={running}
      data-time={time}
      data-replay={replay}
      data-robot-x={state.driver.x}
      data-robot-z={state.driver.z}
      data-yaw={state.driver.yaw}
      data-pieces={state.count}
      data-auto-seconds={season.autoSeconds ?? 0}
    >
      <button className="backToGame" aria-label="Main menu" onClick={() => game.start('menu')}>
        <ArrowLeft />
        <span>{season.year}</span>
      </button>
      <Scoreboard state={state} />
      <div className="matchTools">
        <button aria-label="Change camera" title="Change camera (C)" onClick={game.nextCamera}>
          <View />
          <span>{state.camera}</span>
        </button>
        <button aria-label="Recenter" title="Recenter (R)" onClick={game.recenter}>
          <Recenter />
        </button>
        <Guide {...props} />
        {document.fullscreenEnabled && (
          <button
            aria-label="Full screen"
            title="Full screen"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen()
              else void document.documentElement.requestFullscreen()
            }}
          >
            <Fullscreen />
          </button>
        )}
      </div>
      {!final && (
        <div className="timeMode">
          {skipping ? (
            <button onClick={game.pause}>Simulating · Pause</button>
          ) : replay ? (
            <button onClick={() => game.seek()}>Replay · Return to match</button>
          ) : autoLeft > 0 ? (
            <button onClick={game.skipAuto}>
              Skip auto · {Math.ceil(autoLeft)}s <ArrowRight />
            </button>
          ) : !running ? (
            <button onClick={game.toggle}>
              <Play /> Resume
            </button>
          ) : null}
        </div>
      )}
      {final && <Result {...props} />}
      {!final && (
        <div className="driverReadout">
          <small>
            {season.robot.name} <span>Blue</span>
          </small>
          <strong>{score.status}</strong>
          <div>
            {score.stats?.map(({ label, value }) => (
              <span key={label}>
                {label} <b>{value}</b>
              </span>
            ))}
          </div>
        </div>
      )}
      {drive && (
        <>
          <Touch game={game} special={!!season.controls.special} />
          {season.poses.length > 0 && (
            <select
              className="compactPose"
              aria-label="Robot pose"
              value={state.selection ?? ''}
              onChange={(e) => {
                game.pick(season.poses.indexOf(e.target.value))
                e.target.blur()
              }}
            >
              <option value="" disabled>
                Robot pose
              </option>
              {season.poses.map((pose) => (
                <option key={pose}>{pose}</option>
              ))}
            </select>
          )}
          <div className="driverPoses" role="group" aria-label="Robot poses">
            {season.poses.map((pose, i) => (
              <button
                key={pose}
                aria-pressed={state.selection === pose}
                onClick={() => game.pick(i)}
              >
                <kbd>{i + 1}</kbd>
                {pose}
              </button>
            ))}
          </div>
        </>
      )}
      <Transport {...props} />
      {!skipping && !replay && !final && mode === 'auto' && (
        <button className="finishMatch" onClick={game.finish}>
          Simulate to end <ArrowRight />
        </button>
      )}
    </section>
  )
}
function Controls({ season, game }: Omit<Props, 'state'>) {
  const state = useSyncExternalStore(game.state.subscribe, game.state.read)
  const props = { game, season, state }
  return state.mode === 'menu' ? <Start {...props} /> : <Hud {...props} />
}

function App({ season }: { season: Season }) {
  const host = useRef<HTMLDivElement>(null)
  const [game, setGame] = useState<GameRuntime>()
  const [problem, setProblem] = useState('')
  useEffect(() => {
    runSeason(season, host.current!)
      .then(setGame)
      .catch((error) => {
        console.error(error)
        setProblem(String(error.message || error))
      })
  }, [season])
  const theme: CSSProperties & { '--highlight'?: string } = {}
  if (season.accent !== undefined)
    theme['--highlight'] = '#' + season.accent.toString(16).padStart(6, '0')
  return (
    <main className="matchPage" data-year={season.year} style={theme}>
      <div className="arenaView" ref={host} aria-label={season.name + ' playing field'} />
      {game ? (
        <Controls season={season} game={game} />
      ) : (
        <section className="fieldLoad" role="status">
          <div className="matchEdition">FRC {season.year}</div>
          <h1>{season.name}</h1>
          {problem ? (
            <>
              <p>{problem}</p>
              <button onClick={() => location.reload()}>Retry</button>
            </>
          ) : (
            <p>Preparing the field…</p>
          )}
        </section>
      )}
    </main>
  )
}

export function mountSeason(season: Season) {
  createRoot(document.getElementById('root')!).render(<App season={season} />)
}
