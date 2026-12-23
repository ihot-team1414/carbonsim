import { Button, Input, Slider } from '../../../shared/ui/components'
import { Close } from '../../../shared/ui/icons'
import { bases, limits, type BaseId, type Limit, type Piece } from '../pieces'
import type { Bench } from './bench'
import { PieceIcon } from './icons'

const swatches = ['#f54e02', '#ffc20b', '#d8e34b', '#4fc1b0', '#2f7df6', '#6a3bc9', '#e9ebee']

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
  const to = (v: number) => (log ? Math.log(v / min) / Math.log(max / min) : v)
  const from = (u: number) => {
    const v = log ? min * (max / min) ** u : u
    // Three figures are plenty for a guess at a spring.
    const size = log ? 10 ** (Math.floor(Math.log10(v)) - 1) : step
    return +Math.min(max, Math.max(min, Math.round(v / size) * size)).toPrecision(4)
  }
  return (
    <label className="amount" title={help}>
      <span>{label}</span>
      <Input
        type="number"
        inputMode="decimal"
        aria-label={label + (unit && ` in ${unit}`)}
        min={min}
        max={max}
        step="any"
        key={value}
        defaultValue={value}
        onBlur={(e) => {
          const next = e.currentTarget.valueAsNumber
          if (Number.isFinite(next) && next !== value) set(Math.min(max, Math.max(min, next)))
          else e.currentTarget.value = String(value)
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <i>{unit}</i>
      <Slider
        aria-label={label}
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
  const { labels } = bases[draft.base]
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
            onClick={() => bench.reshape(id)}
          >
            <PieceIcon base={id} />
          </Button>
        ))}
      </div>
      {(['width', 'height', 'depth'] as const).map(
        (key) =>
          labels[key] && (
            <Field
              key={key}
              label={labels[key]}
              value={draft.size[key]}
              limit={limits.size}
              set={(v) => {
                const size = { ...draft.size, [key]: v }
                // A round piece has one width.
                if (key === 'width' && !labels.depth) size.depth = v
                if (key === 'width' && !labels.height) size.height = v
                edit({ size })
              }}
            />
          ),
      )}
      <Field
        label="Mass"
        value={draft.mass}
        limit={limits.mass}
        log
        set={(mass) => edit({ mass })}
      />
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
        limit={limits.bounce}
        set={(bounce) => edit({ bounce })}
      />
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
