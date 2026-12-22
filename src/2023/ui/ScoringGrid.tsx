import { Button, Kbd } from '../../../shared/ui/components'
import { Fragment, useSyncExternalStore } from 'react'
import { Cone, Cube, Hybrid } from '../../../shared/ui/icons'
import { store } from '../../../shared/ui/store'
import { nodeInfo } from '../match'
import type { Piece } from '../motion'
const glyphs = { cone: Cone, cube: Cube, hybrid: Hybrid }
export function Pieces() {
  return (
    <div id="pieces">
      <Button data-piece="cone">
        <Cone /> Cone
      </Button>
      <Button data-piece="cube">
        <Cube /> Cube
      </Button>
    </div>
  )
}
const rows = ['High', 'Mid', 'Hybrid'],
  sections = ['Left', 'Center', 'Right']
export function nodeTitle({ row, section, col }: ReturnType<typeof nodeInfo>) {
  return rows[row] + ' · ' + sections[section + 1] + ' ' + (col + 1)
}
const hybrids = store<(Piece | 'hybrid')[]>([])
export function showHybrids(next: (Piece | 'hybrid')[]) {
  if (next.some((v, i) => hybrids.read()[i] !== v)) hybrids.publish(next)
}
export function ScoringGrid() {
  const pieces = useSyncExternalStore(hybrids.subscribe, hybrids.read)
  return (
    <div id="nodes">
      <span />
      {sections.map((s) => (
        <span className="sectionName" key={s}>
          {s}
        </span>
      ))}
      {rows.map((label, row) => (
        <Fragment key={label}>
          <Button className="rowBtn" data-row={row}>
            <Kbd>{3 - row}</Kbd>
            {label}
          </Button>
          {Array.from({ length: 9 }, (_, col) => {
            const id = row * 9 + col
            const piece = row === 2 ? (pieces[col] ?? 'hybrid') : col % 3 === 1 ? 'cube' : 'cone'
            const Glyph = glyphs[piece]
            return (
              <Button key={id} data-node={String(row) + col} data-id={id} data-kind={piece}>
                <Glyph />
              </Button>
            )
          })}
        </Fragment>
      ))}
    </div>
  )
}
