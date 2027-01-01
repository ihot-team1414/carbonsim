import { Seasons, seasonUrl, benchUrl } from '../../../shared/ui/Seasons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Input } from '../../../shared/ui/components'
import {
  Chart,
  Check,
  ChevronDown,
  Close,
  Loop,
  Pause,
  Play,
  Restart,
} from '../../../shared/ui/icons'
import {
  handlingTrials,
  loftTrials,
  pickupTrials,
  reefTrials,
  springTrials,
  targetTrials,
} from '../trials'
import { fieldOf, fieldIds } from '../fields'
import type { Sample } from '../setup'
import { physicsRates, rate } from '../../../shared/trial'
import { Prototype } from './Prototype'
import { CageTest } from './CageTest'
import { FrameTest } from './FrameTest'
import { Arm } from './Arm'
import { speeds, type Bench, type Config } from './bench'
import { PieceIcon, Pin, Step } from './icons'
import { DropTest } from './DropTest'
import { RollerLoads } from './RollerLoads'
import { WheelLoads } from './WheelLoads'
import { MountLoads } from './MountLoads'
import { Flights } from './Flights'
import { LoadRobot } from './LoadRobot'
import { Menus } from './Menus'
import { PieceEditor } from './PieceEditor'
import { Readings } from './Readings'
import { Sticks } from './Sticks'
import { useValue } from './useValue'

export function Surface({ bench }: { bench: Bench }) {
  const config = useValue(bench.config)
  // Centre the robot in what the panels leave open.
  useEffect(() => {
    const fit = () =>
      bench.setInset(
        innerWidth > 800
          ? { left: Math.min(240, innerWidth * 0.16), right: 304, top: 0, bottom: 116 }
          : { left: 0, right: 0, top: 176, bottom: 128 },
      )
    fit()
    addEventListener('resize', fit)
    return () => removeEventListener('resize', fit)
  }, [bench])
  return (
    <>
      <Labels bench={bench} />
      <Subject bench={bench} config={config} />
      <div className="right">
        <Menus bench={bench} config={config} />
        <Readings bench={bench} />
      </div>
      <section className="deck" aria-label="Controls">
        <Sticks bench={bench} />
        <Arm bench={bench} config={config} />
        <Transport bench={bench} config={config} />
      </section>
      {config.busy && (
        <p className="busy" role="status">
          Loading {config.busy}…
        </p>
      )}
      {config.message && (
        <p className="message" role="alert">
          {config.message}
          <Button aria-label="Dismiss" onClick={() => bench.dismiss()}>
            <Close />
          </Button>
        </p>
      )}
    </>
  )
}

// The three choices, as the title of the page. One list is open at a time.
type Open = 'robot' | 'piece' | 'place' | 'trials' | undefined
function Subject({ bench, config }: { bench: Bench; config: Config }) {
  const [open, setOpen] = useState<Open>()
  const [testing, setTesting] = useState<
    'drop' | 'rollers' | 'wheels' | 'mounts' | 'flights' | 'cage' | 'frame' | 'prototype'
  >()
  const fieldInput = useRef<HTMLInputElement>(null)
  const trialButton = useRef<HTMLButtonElement>(null)
  const controls = { bench, close: () => setTesting(undefined), trigger: trialButton }
  const [editing, setEditing] = useState(false)
  const { robot, robots, piece, pieces, place, spot } = config
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current!.contains(e.target as Node)) setOpen(undefined)
    }
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(undefined)
    addEventListener('pointerdown', away)
    addEventListener('keydown', escape)
    return () => {
      removeEventListener('pointerdown', away)
      removeEventListener('keydown', escape)
    }
  }, [open])
  const toggle = (which: Open) => setOpen(open === which ? undefined : which)
  const choose = (run: () => void) => () => {
    setOpen(undefined)
    run()
  }
  return (
    <section className="subject" ref={root} aria-label="Setup">
      <nav aria-label="Season">
        <a href={seasonUrl('bench', 2023)}>Carbon</a>
        <a href={seasonUrl('bench', 2024)}>Encore</a>
        <a aria-current="page" href={benchUrl('bench')}>
          Bench
        </a>
        <Seasons current="bench" />
        <Button
          ref={trialButton}
          className="trialSwitch"
          aria-expanded={open === 'trials'}
          onClick={() => toggle('trials')}
        >
          Trials <ChevronDown size={13} />
        </Button>
      </nav>
      {open === 'trials' && (
        <div className="choiceList trialList" role="group" aria-label="Robot trials">
          <div>
            <h3>Atoll · Reef placement</h3>
            <div className="branchList">
              {reefTrials.map(({ id, name }) => (
                <Button key={id} onClick={choose(() => void bench.showTrial(id))}>
                  {name}
                </Button>
              ))}
            </div>
            <h3>Spring intake · Loose Coral</h3>
            <div className="branchList">
              {springTrials.map(({ id, name }) => (
                <Button key={id} onClick={choose(() => void bench.showTrial(id))}>
                  {name}
                </Button>
              ))}
            </div>
            <h3>Atoll · Algae</h3>
            {[...pickupTrials, ...targetTrials].map(({ id, name }) => (
              <Button key={id} className="pick" onClick={choose(() => void bench.showTrial(id))}>
                <Play size={13} />
                {name}
              </Button>
            ))}
            <h3>Atoll · Open carpet</h3>
            {handlingTrials.map(({ id, name }) => (
              <Button key={id} className="pick" onClick={choose(() => void bench.showTrial(id))}>
                <Play size={13} />
                {name}
              </Button>
            ))}
            <h3>Loft · 2026 Hub</h3>
            {loftTrials.map(({ id, name }) => (
              <Button key={id} className="pick" onClick={choose(() => void bench.showTrial(id))}>
                <Play size={13} />
                {name}
              </Button>
            ))}
            <SampleControl bench={bench} sample={config.sample} done={() => setOpen(undefined)} />
            <h3>Measurements</h3>
            <Button className="pick" onClick={choose(() => setTesting('flights'))}>
              <Chart size={13} /> Flight paths
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('frame'))}>
              <Chart size={13} /> Flex test
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('cage'))}>
              <Chart size={13} /> Cage pull
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('rollers'))}>
              <Chart size={13} />
              Roller loads
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('wheels'))}>
              <Chart size={13} />
              Wheel loads
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('mounts'))}>
              <Chart size={13} /> Mount motion
            </Button>
            <Button className="pick" onClick={choose(() => setTesting('drop'))}>
              <Chart size={13} />
              Compare rebounds
            </Button>
          </div>
        </div>
      )}
      <Choice
        label="Robot"
        value={robot.spec.name}
        note={robot.from}
        open={open === 'robot'}
        toggle={() => toggle('robot')}
        foot={
          <>
            <Button className="listAction" onClick={choose(() => setTesting('prototype'))}>
              Build a robot
            </Button>
            <LoadRobot bench={bench} done={() => setOpen(undefined)} />
          </>
        }
      >
        {robots.map((r) => (
          <Row
            key={r.id}
            on={r.id === robot.id}
            note={r.from}
            onClick={choose(() => bench.setRobot(r))}
          >
            {r.spec.name}
          </Row>
        ))}
      </Choice>
      <Choice
        label="Piece"
        value={piece.name}
        icon={<PieceIcon base={piece.draft.base} color={piece.color} />}
        open={open === 'piece'}
        toggle={() => toggle('piece')}
      >
        {pieces.map((p) => (
          <Row
            key={p.id}
            on={p.id === piece.id}
            note={p.from}
            icon={<PieceIcon base={p.draft.base} color={p.color} />}
            onClick={choose(() => bench.setPiece(p))}
          >
            {p.name}
          </Row>
        ))}
        <Button
          className="listAction"
          onClick={choose(() => {
            bench.makePiece(piece)
            setEditing(true)
          })}
        >
          Make a new piece
        </Button>
        {piece.invented && (
          <Button className="listAction" onClick={choose(() => setEditing(true))}>
            Edit {piece.name}
          </Button>
        )}
      </Choice>
      <Choice
        label="Field"
        value={fieldOf(place).name}
        open={open === 'place'}
        toggle={() => toggle('place')}
        foot={
          <>
            <Button className="listAction" onClick={() => fieldInput.current?.click()}>
              Load a field
            </Button>
            <input
              type="file"
              hidden
              ref={fieldInput}
              data-load="field"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (file && (await bench.loadField(file))) setOpen(undefined)
              }}
            />
          </>
        }
      >
        {[...(config.local ? [config.local] : []), ...fieldIds].map((id) => (
          <div key={fieldOf(id).id}>
            <Row
              on={id === place}
              note={fieldOf(id).game}
              onClick={choose(() => bench.setPlace(id))}
            >
              {fieldOf(id).name}
            </Row>
            {id === place && Object.keys(fieldOf(id).spots).length > 1 && (
              <div className="spots" role="group" aria-label="Starting place">
                {Object.keys(fieldOf(id).spots).map((name) => (
                  <Button
                    key={name}
                    aria-pressed={name === spot}
                    onClick={choose(() => bench.setPlace(id, name))}
                  >
                    {name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        ))}
      </Choice>
      {testing === 'prototype' && <Prototype bench={bench} close={controls.close} />}
      {testing === 'frame' && <FrameTest {...controls} />}
      {testing === 'cage' && <CageTest {...controls} />}
      {testing === 'drop' && <DropTest {...controls} config={config} />}
      {testing === 'rollers' && <RollerLoads {...controls} />}
      {testing === 'wheels' && <WheelLoads {...controls} />}
      {testing === 'mounts' && <MountLoads {...controls} />}
      {testing === 'flights' && <Flights {...controls} />}
      {editing && piece.invented && !open && (
        <PieceEditor bench={bench} piece={piece} close={() => setEditing(false)} />
      )}
    </section>
  )
}
function SampleControl({
  bench,
  sample,
  done,
}: {
  bench: Bench
  sample?: Sample
  done: () => void
}) {
  const [mode, setMode] = useState(sample?.mode ?? 'typical')
  const [seed, setSeed] = useState(String(sample?.seed ?? 0))
  const [hz, setHz] = useState<number>(sample?.physicsRate ?? rate)
  const [refine, setRefine] = useState(!!sample?.sweptTreads)
  const valid = /^\d+$/.test(seed) && Number(seed) <= 0xffffffff
  function start(newSeed: boolean) {
    bench.resample(mode, newSeed ? undefined : Number(seed), refine, hz)
    done()
  }
  return (
    <fieldset className="sampleControl">
      <legend>Physical variation</legend>
      <div>
        <select
          aria-label="Sample mode"
          value={mode}
          onChange={(e) => {
            const next = e.currentTarget.value as Sample['mode']
            if (next === 'nominal' && !valid) setSeed(String(sample?.seed ?? 0))
            setMode(next)
          }}
        >
          <option value="typical">Typical</option>
          <option value="limits">Full range</option>
          <option value="nominal">Nominal</option>
        </select>
        <Input
          aria-label="Sample seed"
          type="text"
          inputMode="numeric"
          value={seed}
          maxLength={10}
          disabled={mode === 'nominal'}
          aria-invalid={!valid}
          onChange={(e) => setSeed(e.currentTarget.value)}
        />
      </div>
      <p>
        {!valid
          ? 'Enter a seed from 0 to 4294967295.'
          : mode === 'nominal'
            ? 'Use design dimensions and fixed materials.'
            : 'The same seed repeats the same parts and pieces.'}
      </p>
      <select
        aria-label="Physics rate"
        value={hz}
        onChange={(e) => setHz(Number(e.currentTarget.value))}
      >
        {physicsRates.map((value) => (
          <option key={value} value={value}>
            Physics · {value} Hz
          </option>
        ))}
      </select>
      {hz > rate && <p>Runs {hz / rate} physics steps per command. Playback can slow down.</p>}
      <select
        aria-label="Roller contact"
        value={refine ? 'refined' : 'standard'}
        onChange={(e) => setRefine(e.currentTarget.value === 'refined')}
      >
        <option value="standard">Robot roller settings</option>
        <option value="refined">Refined roller contact</option>
      </select>
      {refine && <p>Use smaller steps at every roller for loose balls and motor spin-up.</p>}
      <div>
        <Button disabled={!valid} onClick={() => start(false)}>
          Apply
        </Button>
        <Button disabled={mode === 'nominal'} onClick={() => start(true)}>
          New sample
        </Button>
      </div>
    </fieldset>
  )
}

function Choice(props: {
  label: string
  value: string
  note?: string
  icon?: ReactNode
  open: boolean
  toggle: () => void
  /** Stays in view under a long list. */
  foot?: ReactNode
  children: ReactNode
}) {
  const { label, value, note, icon, open, toggle, foot, children } = props
  return (
    <div className="choice" data-open={open || undefined}>
      <Button
        className="choiceValue"
        aria-expanded={open}
        aria-label={`${label}: ${value}`}
        data-choice={label.toLowerCase()}
        onClick={toggle}
      >
        <span>{value}</span>
        {icon}
        {note && <small>{note}</small>}
        <ChevronDown />
      </Button>
      {open && (
        <div className="choiceList" role="group" aria-label={label}>
          <div>{children}</div>
          {foot}
        </div>
      )}
    </div>
  )
}
function Row(props: {
  on: boolean
  note?: string
  icon?: ReactNode
  onClick: () => void
  children: ReactNode
}) {
  const { on, note, icon, onClick, children } = props
  return (
    <Button className="pick" aria-pressed={on} onClick={onClick}>
      {icon}
      <span>{children}</span>
      {on && <Check />}
      {note && <small>{note}</small>}
    </Button>
  )
}

function Labels({ bench }: { bench: Bench }) {
  const labels = useValue(bench.labels)
  const paths = useValue(bench.paths)
  if (paths.length)
    return (
      <svg className="flightPaths" aria-hidden="true">
        {paths.map(({ index, id, center: [x, y], radius, past, future }) => {
          const other = paths.find((p) => p.id !== id)
          const left = other && (x === other.center[0] ? !index : x < other.center[0])
          const side = left ? -1 : 1
          const up = other && (y === other.center[1] ? index : y > other.center[1]) ? 1 : -1
          const elbow = x + side * (radius + 15)
          const top = y + up * (radius + 12)
          const width = 18 + String(id).length * 8
          const label = elbow + side * (width / 2 + 8)
          return (
            <g key={id} className={index ? 'seriesB' : 'seriesA'}>
              <polyline points={past.join(' ')} />
              <polyline className="later" points={future.join(' ')} />
              <circle cx={x} cy={y} r={radius} />
              <path
                d={`M${x + side * radius * 0.707},${y + up * radius * 0.707}L${elbow},${top}h${side * 9}`}
              />
              <rect x={label - width / 2} y={top - 10} width={width} height={20} rx={3} />
              <text x={label} y={top + 4}>
                #{id}
              </text>
            </g>
          )
        })}
      </svg>
    )
  const placed: [number, number][] = []
  return (
    <div className="forces" aria-hidden="true">
      <svg>
        {labels.map(({ index, tail: [a, b], tip: [x, y] }) => {
          const length = Math.hypot(x - a, y - b) || 1
          const [u, v] = [(x - a) / length, (y - b) / length]
          const head = Math.min(11, length)
          // The two back corners of the head, square to the line.
          const [p, q] = [x - u * head, y - v * head]
          return (
            <g key={index}>
              <path d={`M${a} ${b}L${p} ${q}`} />
              <polygon
                points={`${x},${y} ${p - v * 4.5},${q + u * 4.5} ${p + v * 4.5},${q - u * 4.5}`}
              />
            </g>
          )
        })}
      </svg>
      {labels.map(({ index, text, tail: [a, b], tip: [x, y] }) => {
        // Sit just past the tail, clear of the line.
        const length = Math.hypot(x - a, y - b) || 1
        const left = a - (22 * (x - a)) / length
        let top = b - (12 * (y - b)) / length
        // Two shafts side by side would print over each other from far away.
        while (placed.some(([u, v]) => Math.abs(u - left) < 40 && Math.abs(v - top) < 19)) top -= 20
        placed.push([left, top])
        return (
          <span key={index} style={{ transform: `translate(${left}px,${top}px)` }}>
            <b>{text}</b>
          </span>
        )
      })}
    </div>
  )
}

function Transport({ bench, config }: { bench: Bench; config: Config }) {
  const { time, length, since, replaying } = useValue(bench.display)
  const { playing, speed } = config
  const next = speeds[(speeds.indexOf(speed as 1) + 1) % speeds.length]
  const run = length > 0
  return (
    <div className="clock">
      <Button
        className="play"
        aria-label={playing ? 'Pause' : 'Play'}
        title={(playing ? 'Pause' : 'Play') + ' (Space)'}
        onClick={() => bench.play()}
      >
        {playing ? <Pause /> : <Play />}
      </Button>
      <Button
        title="One step forward (→). Back is ←"
        aria-label="One step"
        onClick={() => bench.nudge(1)}
      >
        <Step />
      </Button>
      <input
        type="range"
        aria-label="Time"
        aria-valuetext={time.toFixed(2) + ' seconds'}
        min={since}
        max={Math.max(length, since + 0.01)}
        step={1 / 120}
        value={time}
        disabled={!run}
        style={{ '--at': `${(100 * (time - since)) / Math.max(0.01, length - since)}%` } as object}
        onChange={(e) => bench.seek(e.currentTarget.valueAsNumber)}
      />
      <output>{time.toFixed(2)} s</output>
      <Button
        className="pace"
        title="Playback speed"
        aria-label={`Speed ${speed}×. Change to ${next}×`}
        aria-pressed={speed !== 1}
        onClick={() => bench.setSpeed(next)}
      >
        {speed === 1 ? '1×' : speed === 0.5 ? '½×' : speed === 0.25 ? '¼×' : '⅒×'}
      </Button>
      <Button
        aria-label="Repeat"
        title="Run the same commands again (Shift R)"
        aria-pressed={replaying}
        disabled={!run}
        onClick={() => bench.repeat()}
      >
        <Loop />
      </Button>
      <Button aria-label="Reset" title="Back to the start (R)" onClick={() => bench.reset()}>
        <Restart />
      </Button>
      <Button
        aria-label="Start from here"
        title="Make this moment the start"
        disabled={!run}
        onClick={() => bench.keepAsStart()}
      >
        <Pin />
      </Button>
    </div>
  )
}
