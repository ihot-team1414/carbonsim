import { useId } from 'react'
import { materials, type MaterialId } from '../../../shared/materials'
import {
  Button,
  Input,
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
  Slider,
} from '../../../shared/ui/components'
import { Close } from '../../../shared/ui/icons'
import {
  applyMaterial,
  bases,
  boreLimit,
  bounceLimit,
  insideDiameter,
  limits,
  resizeDraft,
  sizeLimit,
  type BaseId,
  type Draft,
  type Limit,
  type Piece,
} from '../pieces'
import type { Bench } from './bench'
import { PieceIcon } from './icons'
import { groups } from './materialGroups'
import './pieceEditor.css'

const swatches = ['#f54e02', '#ffc20b', '#d8e34b', '#4fc1b0', '#2f7df6', '#6a3bc9', '#e9ebee']

function MaterialPicker({ draft, set }: { draft: Draft; set: (draft: Draft) => void }) {
  const id = useId()
  const current = draft.material && materials[draft.material]
  const preset = draft.material && applyMaterial(draft, draft.material)
  const tuned =
    preset &&
    (['stiffness', 'firm', 'young', 'friction', 'bounce'] as const).some(
      (key) => preset[key] !== draft[key],
    )
  return (
    <div className="pieceMaterial">
      <div>
        <label htmlFor={id}>Material</label>
        {tuned && (
          <Button
            aria-label="Reset material values"
            onClick={() => set({ ...preset, color: draft.color })}
          >
            Reset
          </Button>
        )}
      </div>
      <div>
        <Input
          type="color"
          aria-label="Piece colour"
          title="Piece colour"
          value={draft.color}
          onChange={(e) => set({ ...draft, color: e.currentTarget.value })}
        />
        <NativeSelect
          id={id}
          value={draft.material ?? ''}
          title={current?.name}
          aria-describedby={id + '-source'}
          onChange={(e) => set(applyMaterial(draft, e.currentTarget.value as MaterialId))}
        >
          {!current && (
            <NativeSelectOption value="" disabled>
              Custom
            </NativeSelectOption>
          )}
          {Object.entries(groups).map(([group, ids]) => (
            <NativeSelectOptGroup key={group} label={group}>
              {ids.map((key) => {
                const { name, material } = materials[key]
                const ballOnly = material.restitution > bounceLimit(draft.base).max
                return (
                  <NativeSelectOption key={key} value={key} disabled={ballOnly}>
                    {name}
                    {ballOnly && ' (balls only)'}
                  </NativeSelectOption>
                )
              })}
            </NativeSelectOptGroup>
          ))}
        </NativeSelect>
      </div>
      <p id={id + '-source'} role="status">
        {current ? current.source + '. ' : 'Choose a contact estimate and colour. '}
        {tuned ? 'Using your contact settings.' : 'Mass stays fixed.'}
      </p>
    </div>
  )
}

/** Mass and stiffness span decades, so their sliders are logarithmic. */
function Field(props: {
  label: string
  value: number
  limit: Limit
  log?: boolean
  help?: string
  set: (value: number) => void
}) {
  const { label, value, limit, log, help, set } = props
  const { min, max, step, unit } = limit
  // Keep full precision in the simulation if a field just receives focus.
  const shown = +value.toPrecision(6)
  const to = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : v)
  const from = (u: number) => {
    const v = log ? min * (max / min) ** u : u
    const size = log ? 10 ** (Math.floor(Math.log10(v)) - 2) : step
    const rounded = +(Math.round(v / size) * size).toPrecision(5)
    return Math.min(max, Math.max(min, rounded))
  }
  return (
    <label className="amount" title={help}>
      <span>{label}</span>
      <Input
        type="number"
        inputMode="decimal"
        aria-label={label + (unit && ` in ${unit}`)}
        aria-description={help}
        min={min}
        max={max}
        step="any"
        key={value}
        defaultValue={shown}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber
          e.currentTarget.value = String(shown)
          if (Number.isFinite(next) && next !== shown) set(Math.min(max, Math.max(min, next)))
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <i>{unit}</i>
      <Slider
        aria-label={label}
        aria-valuetext={`${shown} ${unit}`.trim()}
        min={log ? 0 : min}
        max={log ? 1 : max}
        step={log ? 0.005 : step}
        value={[to(value)]}
        onValueChange={([u]) => {
          const next = from(u)
          if (next !== value) set(next)
        }}
      />
    </label>
  )
}

export function PieceEditor(props: { bench: Bench; piece: Piece; close: () => void }) {
  const { bench, piece, close } = props
  const { draft } = piece
  const labels = draft.base === 'custom' ? undefined : bases[draft.base].labels
  const edit = (change: Partial<typeof draft>) => bench.edit({ ...draft, ...change })
  return (
    <section className="editor" aria-label={`Edit ${piece.name}`}>
      <div className="editorHead">
        <Input
          aria-label="Name"
          maxLength={24}
          key={piece.id}
          defaultValue={piece.name}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim()
            if (name && name !== piece.name) edit({ name })
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <Button aria-label="Close the editor" onClick={close}>
          <Close />
        </Button>
      </div>
      <div className="shapes" role="group" aria-label="Shape">
        {(Object.keys(bases) as BaseId[]).map((id) => (
          <Button
            key={id}
            aria-pressed={id === draft.base}
            aria-label={bases[id].name}
            title={bases[id].name}
            onClick={() => id !== draft.base && bench.reshape(id)}
          >
            <PieceIcon base={id} />
          </Button>
        ))}
      </div>
      {!labels ? (
        <p className="pieceDimensions">
          Original geometry ·{' '}
          {[draft.size.width, draft.size.height, draft.size.depth]
            .map((v) => +v.toFixed(1))
            .join(' × ')}{' '}
          mm
        </p>
      ) : (
        (['width', 'height', 'depth'] as const).map(
          (key) =>
            labels[key] && (
              <Field
                key={key}
                label={labels[key]}
                value={draft.size[key]}
                limit={sizeLimit(draft.base, key)}
                set={(v) => bench.edit(resizeDraft(draft, key, v))}
              />
            ),
        )
      )}
      {(draft.base === 'tube' || draft.base === 'hatch') && (
        <Field
          label="Inner diameter"
          help="Width of the clear opening through the piece"
          value={insideDiameter(draft)}
          limit={boreLimit(draft)}
          set={(bore) => edit({ bore })}
        />
      )}
      <Field
        label="Mass"
        value={draft.mass}
        limit={limits.mass}
        log
        set={(mass) => edit({ mass })}
      />
      <MaterialPicker draft={draft} set={(next) => bench.edit(next)} />
      {draft.young !== undefined && (
        <Field
          label="Foam"
          help="Young's modulus. Softer foam folds more easily. A Note is near 0.5, rubber 2 and more"
          value={draft.young}
          limit={limits.young}
          log
          set={(young) => edit({ young })}
        />
      )}
      <Field
        label="Stiffness"
        help="Force for each millimetre that one wheel dents it"
        value={draft.stiffness}
        limit={limits.stiffness}
        log
        set={(stiffness) => edit({ stiffness })}
      />
      <Field
        label="Firms up at"
        help="Squeeze at which it pushes back twice as hard as at first"
        value={draft.firm}
        limit={limits.firm}
        set={(firm) => edit({ firm })}
      />
      <Field
        label="Friction"
        help="Against carpet, plates and other pieces. A tread brings its own"
        value={draft.friction}
        limit={limits.friction}
        set={(friction) => edit({ friction })}
      />
      <Field
        label="Bounce"
        help="Speed off the carpet over speed onto it"
        value={draft.bounce}
        limit={bounceLimit(draft.base)}
        set={(bounce) => edit({ bounce })}
      />
      {draft.base === 'ball' && (
        <details className="pieceFlight">
          <summary>Flight and roll</summary>
          <p>These values are estimates. Set a value to zero to turn off its effect.</p>
          <Field
            label="Air drag"
            help="Force divided by speed squared. Drag scales with the ball’s cross-sectional area."
            value={piece.spec.drag ?? 0}
            limit={limits.drag}
            set={(drag) => edit({ drag })}
          />
          <Field
            label="Spin lift"
            help="Magnus lift coefficient per unit of spin ratio. Backspin curves a shot upward."
            value={piece.spec.magnus ?? 0}
            limit={limits.magnus}
            set={(magnus) => edit({ magnus })}
          />
          <Field
            label="Spin decay"
            help="Rate at which air slows rotation. At 1 per second about 37% of the spin remains after one second."
            value={piece.spec.spinDecay ?? 0}
            limit={limits.spinDecay}
            set={(spinDecay) => edit({ spinDecay })}
          />
          <Field
            label="Spin friction"
            help="Twisting resistance on a surface, as torque divided by normal force times radius."
            value={piece.spec.spinFriction ?? 0}
            limit={limits.spinFriction}
            set={(spinFriction) => edit({ spinFriction })}
          />
          <Field
            label="Rolling resistance"
            help="Resistance torque divided by normal force times radius. Higher values shorten a roll."
            value={piece.spec.rollingResistance ?? 0}
            limit={limits.rollingResistance}
            set={(rollingResistance) => edit({ rollingResistance })}
          />
        </details>
      )}
      <div className="editorFoot">
        <div role="group" aria-label="Colour">
          {swatches.map((color) => (
            <Button
              key={color}
              className="swatch"
              aria-label={color}
              aria-pressed={color === draft.color}
              style={{ '--swatch': color } as object}
              onClick={() => edit({ color })}
            />
          ))}
        </div>
        <Button
          onClick={() => {
            close()
            bench.removePiece(piece)
          }}
        >
          Delete
        </Button>
      </div>
    </section>
  )
}
