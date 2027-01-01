import { useMemo, useState } from 'react'
import { materials, type MaterialId } from '../../../shared/materials'
import { dropBall, type Drop } from '../../../shared/trial'
import {
  Button,
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '../../../shared/ui/components'
import { TrialDialog, TimePlot, saveCsv, type TrialControls } from './TrialDialog'
import type { Piece } from '../pieces'
import type { Config } from './bench'
import { groups } from './materialGroups'

type Setup = { ball: Piece; surface: MaterialId }
const heights = [500, 914.4, 1000, 1500, 2000, 2540, 3000]
const mm = (metres: number) => Math.round(1000 * metres)

function reference({ ball, surface }: Setup, height: number) {
  if (ball.invented) return
  if (height === 914.4 && surface === 'carpet' && ball.game?.material === 'cargo')
    return 'FIRST typical range 635–762 mm'
  if (height === 2540 && surface === 'granite' && ball.id === 'tennis')
    return 'ITF range 1,350–1,470 mm'
}

function Column({
  label,
  balls,
  setup,
  set,
  height,
  drop,
}: {
  label: string
  balls: Piece[]
  setup: Setup
  set: (value: Setup) => void
  height: number
  drop?: Drop
}) {
  const { ball, surface } = setup
  const peak = drop && drop.heights[drop.peak]
  return (
    <div className="dropColumn">
      <div className="dropPeak">
        <b>{label}</b>
        <output aria-label={'First rebound ' + label}>
          {peak === undefined ? '—' : mm(peak)} <small>mm</small>
        </output>
      </div>
      <NativeSelect
        aria-label={'Ball ' + label}
        value={ball.id}
        onChange={(e) => set({ ...setup, ball: balls.find((p) => p.id === e.target.value)! })}
      >
        {balls.map((p) => (
          <NativeSelectOption key={p.id} value={p.id}>
            {p.name}
            {!p.invented && ' · ' + p.from}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <div className="dropSize">
        Ø {ball.draft.size.width} mm · {ball.draft.mass} g
      </div>
      <NativeSelect
        aria-label={'Surface ' + label}
        value={surface}
        onChange={(e) => set({ ...setup, surface: e.target.value as MaterialId })}
      >
        {Object.entries(groups).map(([title, ids]) => (
          <NativeSelectOptGroup key={title} label={title}>
            {ids.map((id) => (
              <NativeSelectOption key={id} value={id}>
                {materials[id].name}
              </NativeSelectOption>
            ))}
          </NativeSelectOptGroup>
        ))}
      </NativeSelect>
      {drop && (
        <div className="dropReference">
          {reference(setup, height) ??
            Math.round((100000 * drop.heights[drop.peak]) / height) + '% of release height'}
        </div>
      )}
    </div>
  )
}

function save(a: Drop, b: Drop) {
  const rows = ['time_s,A_bottom_m,B_bottom_m']
  for (let i = 0; i < Math.max(a.heights.length, b.heights.length); i++) {
    rows.push([i / a.rate, a.heights[i], b.heights[i]].join(','))
  }
  saveCsv('ball-drop.csv', rows.join('\n'))
}

function Plot({ a, b }: { a: Drop; b: Drop }) {
  const [tick, setTick] = useState<number>()
  const end = Math.max(a.heights.length, b.heights.length) - 1
  const top = a.heights[0]
  const cursor = tick === undefined ? undefined : Math.min(end, tick)
  const reading = (drop: Drop) =>
    cursor === undefined || drop.heights[cursor] === undefined
      ? '—'
      : mm(drop.heights[cursor]) + ' mm'
  const caption =
    cursor === undefined
      ? 'Bottom clearance (mm)'
      : (cursor / a.rate).toFixed(3) + ' s  ·  A ' + reading(a) + '  ·  B ' + reading(b)
  return (
    <>
      <div className="dropLegend">
        <output>{caption}</output>
        <Button onClick={() => save(a, b)}>Save CSV</Button>
      </div>
      <TimePlot
        lines={[a, b].map((drop) => ({ values: drop.heights, peak: drop.peak }))}
        rate={a.rate}
        top={top}
        format={mm}
        cursor={cursor}
        label="Inspect drop time"
        caption={caption}
        onMove={setTick}
        onLeave={() => setTick(undefined)}
      />
    </>
  )
}

function useDrop({ ball, surface }: Setup, height: number) {
  return useMemo(() => {
    try {
      return { drop: dropBall(ball.spec, surface, height / 1000) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : 'This ball could not complete the drop.' }
    }
  }, [ball, surface, height])
}

export function DropTest({ config, ...controls }: TrialControls & { config: Config }) {
  const balls = config.pieces.filter((p) => p.draft.base === 'ball')
  const current = balls.find((p) => p.id === config.piece.id)
  const first = current ?? balls.find((p) => p.id === 'blueCargo')!
  const [height, setHeight] = useState(
    first.id === 'tennis' ? 2540 : first.game?.material === 'cargo' ? 914.4 : 1000,
  )
  const [a, setA] = useState<Setup>({
    ball: first,
    surface: first.id === 'tennis' ? 'granite' : 'carpet',
  })
  const [b, setB] = useState<Setup>({
    ball: current ?? balls.find((p) => p.id === 'fuel')!,
    surface: current ? 'bumper' : 'carpet',
  })
  const left = useDrop(a, height)
  const right = useDrop(b, height)
  return (
    <TrialDialog {...controls} title="Compare rebounds">
      <div className="dropSetup">
        <h3>First rebound</h3>
        <label>
          Release height
          <NativeSelect value={height} onChange={(e) => setHeight(+e.target.value)}>
            {heights.map((h) => (
              <NativeSelectOption key={h} value={h}>
                {h} mm
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
      </div>
      <div className="dropPair" aria-live="polite">
        <Column label="A" balls={balls} setup={a} set={setA} height={height} drop={left.drop} />
        <Column label="B" balls={balls} setup={b} set={setB} height={height} drop={right.drop} />
      </div>
      {left.drop && right.drop ? (
        <Plot a={left.drop} b={right.drop} />
      ) : (
        <p role="alert">{left.error ?? right.error}</p>
      )}
      <p>
        Both balls start at rest. Heights are measured from the bottom of each ball to the plate.
        Contact values are estimates. The solver runs at 240 Hz.
      </p>
    </TrialDialog>
  )
}
