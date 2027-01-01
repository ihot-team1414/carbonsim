import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { materialIds, materials, type WheelMaterialId } from '../../../shared/materials'
import type { RobotSpec } from '../../../shared/robot'
import {
  prototypeDefaults,
  prototypeRanges,
  type PrototypeOptions,
} from '../../../shared/robot/prototype'
import {
  Button,
  Input,
  NativeSelect,
  NativeSelectOption,
  Slider,
} from '../../../shared/ui/components'
import { Play } from '../../../shared/ui/icons'
import type { Piece } from '../pieces'
import type { Bench } from './bench'
import {
  checkDesign,
  display,
  fields,
  fitsIntake,
  forPiece,
  inRange,
  robotFile,
  scale,
  type Field,
} from './prototypeDesign'
import { TrialDialog, type TrialControls } from './TrialDialog'
import './prototype.css'

const wheelIds = materialIds.filter((id): id is WheelMaterialId => 'wheel' in materials[id])
const [minGap, maxGap] = prototypeRanges.gap.map((v) => v * 1000)
// Let someone reopen the active robot and change one dimension between runs.
const designs = new WeakMap<RobotSpec, PrototypeOptions>()

function save(file: File) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

/** Plan view at the shaft line. All three outlines are unloaded. */
function Intake({ piece, gap, diameter }: { piece: Piece; gap: number; diameter: number }) {
  const { base, size, bore } = piece.draft
  const box = base === 'box' || base === 'cube'
  const hole = base === 'note' ? size.depth - 2 * size.height : bore
  const k = Math.min(
    294 / Math.max(size.depth, gap + 2 * diameter),
    110 / Math.max(size.width, diameter),
  )
  const half = (gap * k) / 2
  const radius = (diameter * k) / 2
  const across = size.depth * k
  const length = size.width * k
  const squeeze = display((size.depth - gap) / 2)
  const label = squeeze < 0 ? 'Clearance per side' : 'Squeeze per side'
  return (
    <figure className="prototypeIntake">
      <svg
        viewBox="-160 -92 320 158"
        role="img"
        aria-label={`Top view of ${piece.name}, ${size.depth} mm across, between ${diameter} mm rollers with a ${gap} mm gap`}
      >
        <path d="M-151 0H151M0-60V61" stroke="var(--mist-600)" strokeDasharray="3 4" />
        <g fill="var(--a)" stroke="var(--a)">
          {[-1, 1].map((sign) => (
            <g key={sign} transform={`translate(${sign * (half + radius)} 0)`}>
              <circle r={radius} fillOpacity=".25" strokeWidth="1.5" />
              <circle r={radius * 0.66} fill="var(--well)" />
              <circle r={radius * 0.18} />
            </g>
          ))}
        </g>
        <g fill="var(--b)" fillOpacity=".22" stroke="var(--b)" strokeWidth="1.5">
          {box ? (
            <rect
              x={-across / 2}
              y={-length / 2}
              width={across}
              height={length}
              rx={base === 'cube' ? 0.161 * Math.min(across, length) : 0}
            />
          ) : (
            <circle r={across / 2} />
          )}
          {hole !== undefined && hole > 0 && (
            <circle r={(hole * k) / 2} fill="var(--well)" fillOpacity="1" />
          )}
        </g>
        <g stroke="var(--a)">
          <path d={`M${-half} -67H${half}M${-half} -71v8M${half} -71v8`} />
          <path d={`M${-half} -63V0M${half} -63V0`} strokeDasharray="3 3" opacity=".7" />
        </g>
        <path
          d={`M${half} 0H${across / 2}M${-half} 0H${-across / 2}`}
          stroke="var(--ink)"
          strokeWidth="2.5"
        />
        <text y="-74" textAnchor="middle" fill="var(--a)">
          {gap} mm gap
        </text>
      </svg>
      <figcaption>
        <span>
          {label}
          <output aria-label={label}>
            {Math.abs(squeeze)} <small>mm</small>
          </output>
        </span>
        <span>
          Shaft spacing
          <output aria-label="Shaft spacing">
            {display(gap + diameter)} <small>mm</small>
          </output>
        </span>
      </figcaption>
    </figure>
  )
}

type Props = { bench: Bench; close: () => void; trigger?: TrialControls['trigger'] }
export function Prototype({ bench, close, trigger }: Props) {
  const fallback = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLFieldSetElement>(null)
  // The menu item that opened the dialog may have unmounted with the menu.
  useLayoutEffect(() => {
    if (!trigger) {
      fallback.current =
        panel.current
          ?.closest('.subject')
          ?.querySelector<HTMLButtonElement>('[data-choice="robot"]') ?? null
    }
  }, [trigger])
  const message = useId()
  const { pieces, piece: current, robot } = bench.config.read()
  const choices = pieces.filter(fitsIntake)
  const fuel = choices.find((p) => p.id === prototypeDefaults.piece)!
  const [design, setDesign] = useState(() => {
    const last = designs.get(robot.spec)
    if (last && current.id === last.piece && fitsIntake(current)) {
      return { ...forPiece(current, last), gap: last.gap }
    }
    return forPiece(
      (current.invented || current.draft.base === 'ball') && fitsIntake(current) ? current : fuel,
    )
  })
  const [pending, setPending] = useState<'pickup' | 'field'>()
  const [failure, setFailure] = useState('')
  const [saved, setSaved] = useState('')
  const piece = choices.find((p) => p.id === design.piece)!
  const { spec, error, field } = useMemo(() => checkDesign(design), [design])
  const gap = display(design.gap * 1000)
  const diameter = display(design.rollerDiameter * 1000)
  const gapValid = inRange('gap', design.gap)
  const disabled = !spec || !!pending

  function change(patch: Partial<PrototypeOptions>) {
    setFailure('')
    setSaved('')
    setDesign({ ...design, ...patch })
  }

  function download() {
    if (!spec) return
    const file = robotFile(spec)
    save(file)
    setSaved(file.name)
    setFailure('')
  }

  function number(key: Field) {
    const [label, unit] = fields[key]
    const factor = scale(key)
    const [min, max] = prototypeRanges[key].map((v) => display(v * factor))
    return (
      <label>
        {label}
        <span className="prototypeValue">
          <Input
            type="number"
            inputMode={key === 'team' ? 'numeric' : 'decimal'}
            aria-label={unit && unit !== ':1' ? `${label} (${unit})` : label}
            aria-invalid={field === key}
            aria-describedby={field === key ? message : undefined}
            min={min}
            max={max}
            step={key === 'team' ? 1 : 'any'}
            value={Number.isFinite(design[key]) ? display(design[key] * factor) : ''}
            onChange={(e) => change({ [key]: e.currentTarget.valueAsNumber / factor })}
          />
          {unit}
        </span>
      </label>
    )
  }

  async function apply(test: boolean) {
    if (!spec || pending) return
    setPending(test ? 'pickup' : 'field')
    setFailure('')
    setSaved('')
    try {
      await bench.prototype(spec, test)
      designs.set(bench.config.read().robot.spec, design)
      if (panel.current) close()
    } catch (e) {
      setFailure(
        e instanceof Error
          ? e.message
          : typeof e === 'string'
            ? e
            : 'The robot could not be loaded.',
      )
      setPending(undefined)
    }
  }

  return (
    <TrialDialog bench={bench} close={close} trigger={trigger ?? fallback} title="Build a robot">
      <div className="prototypeBody">
        <fieldset
          ref={panel}
          disabled={!!pending}
          className="prototypeDesign"
          aria-label="Robot setup"
        >
          <div className="prototypePair">
            <label className="prototypeFull">
              <span className="prototypeCaption">
                Game piece
                <span>
                  {piece.draft.size.depth} mm across · {piece.draft.size.height} mm tall
                </span>
              </span>
              <NativeSelect
                aria-label="Game piece"
                value={piece.id}
                onChange={(e) => change(forPiece(choices[e.currentTarget.selectedIndex], design))}
              >
                {choices.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name} · {p.from}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            {gapValid && inRange('rollerDiameter', design.rollerDiameter) ? (
              <Intake piece={piece} gap={gap} diameter={diameter} />
            ) : (
              <div className="prototypeInvalid">
                Check the gap and roller diameter to preview the intake.
              </div>
            )}
            {number('gap')}
            {number('rollerDiameter')}
            <Slider
              aria-label="Adjust roller gap"
              aria-valuetext={gapValid ? gap + ' mm' : 'Choose a gap'}
              min={minGap}
              max={maxGap}
              step={1}
              disabled={!!pending}
              value={[gapValid ? gap : minGap]}
              onValueChange={([v]) => change({ gap: v / 1000 })}
            />
          </div>
          <div className="prototypePair">
            <div className="prototypeIdentity">
              <label>
                Robot name
                <Input
                  value={design.name}
                  maxLength={40}
                  aria-invalid={field === 'name'}
                  aria-describedby={field === 'name' ? message : undefined}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </label>
              {number('team')}
            </div>
            {number('frameLength')}
            {number('frameWidth')}
            <span className="prototypeCaption">
              With bumpers
              <output aria-label="Bumper footprint">
                {spec
                  ? `${display((spec.halfLength ?? spec.half) * 2000)} × ${display(spec.half * 2000)} mm`
                  : '—'}
              </output>
            </span>
            {number('reach')}
            {number('lift')}
            {number('mass')}
            {number('driveRatio')}
            {number('angle')}
            {number('pull')}
          </div>
          <div className="prototypeDrive">
            <label>
              Roller material
              <NativeSelect
                value={design.rollerMaterial}
                onChange={(e) => change({ rollerMaterial: e.target.value as WheelMaterialId })}
              >
                {wheelIds.map((id) => (
                  <NativeSelectOption key={id} value={id}>
                    {materials[id].name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            {number('intakeSpeed')}
            {number('ejectSpeed')}
          </div>
        </fieldset>
      </div>
      <div className="prototypeFoot" aria-busy={!!pending}>
        <p role="alert" id={message}>
          {error || failure}
        </p>
        {saved && (
          <p role="status">
            For a reference STEP model, put the JSON in the project root and run
            <code>bun tools/kickoff/export-cad.ts {saved} --pose floor -o floor.step</code>
          </p>
        )}
        <div>
          <Button onClick={() => change(forPiece(fuel))} disabled={!!pending}>
            Reset
          </Button>
          <Button
            disabled={disabled}
            onClick={download}
            title="Save the robot description locally for STEP export"
          >
            Save robot JSON
          </Button>
          <Button disabled={disabled} onClick={() => apply(false)}>
            {pending === 'field' ? 'Loading…' : 'Use on field'}
          </Button>
          <Button className="prototypeRun" disabled={disabled} onClick={() => apply(true)}>
            <Play size={13} />
            {pending === 'pickup' ? 'Loading…' : 'Run pickup'}
          </Button>
        </div>
      </div>
    </TrialDialog>
  )
}
