import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '../../../shared/ui/components'
import { Check, ChevronDown, Close, Loop, Pause, Play, Restart } from '../../../shared/ui/icons'
import { places, type FieldId } from '../fields'
import { Arm } from './Arm'
import { speeds, type Bench, type Config } from './bench'
import { PieceIcon, Pin, Step } from './icons'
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
type Open = 'robot' | 'piece' | 'place' | undefined
function Subject({ bench, config }: { bench: Bench; config: Config }) {
  const [open, setOpen] = useState<Open>()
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
        <a href="./">Carbon</a>
        <a href="./2024/">Encore</a>
        <a aria-current="page" href="./bench/">
          Bench
        </a>
      </nav>
      <Choice
        label="Robot"
        value={robot.spec.name}
        note={robot.from}
        open={open === 'robot'}
        toggle={() => toggle('robot')}
        foot={<LoadRobot bench={bench} done={() => setOpen(undefined)} />}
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
        value={places[place].name}
        open={open === 'place'}
        toggle={() => toggle('place')}
      >
        {(['empty', '2023', '2024'] as FieldId[]).map((id) => (
          <div key={id}>
            <Row
              on={id === place}
              note={places[id].game}
              onClick={choose(() => bench.setPlace(id))}
            >
              {places[id].name}
            </Row>
            {id === place && Object.keys(places[id].spots).length > 1 && (
              <div className="spots" role="group" aria-label="Starting place">
                {Object.keys(places[id].spots).map((name) => (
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
      {editing && piece.invented && !open && (
        <PieceEditor bench={bench} piece={piece} close={() => setEditing(false)} />
      )}
    </section>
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
