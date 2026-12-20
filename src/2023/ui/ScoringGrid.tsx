import { Button, Kbd } from '../../../shared/ui/components'
import { Fragment, useSyncExternalStore } from 'react'
import { LayoutGrid } from 'lucide-react'
import { store } from '../../../shared/ui/store'
import { nodeInfo } from '../match'
import type { Piece } from '../motion'
function Cone({ id }: { id: string }) {
  return (
    <svg viewBox="0 0 44 44" width="37" height="37" aria-hidden="true">
      <defs>
        <linearGradient id={'c' + id} x2="1" y2="0">
          <stop stopColor="#da8100" />
          <stop offset=".35" stopColor="#ffdc46" />
          <stop offset=".69" stopColor="#ffbe0e" />
          <stop offset="1" stopColor="#e09000" />
        </linearGradient>
      </defs>
      <path d="m4 32 18-5 18 4v3l-17 6-19-5Z" fill="#d89005" />
      <path d="m4 32 17-5 19 4-17 6Z" fill="#ffcb1a" />
      <path d="m20 5-9 26c0 4 22 4 22 0L24 5Z" fill={'url(#c' + id + ')'} />
      <ellipse cx="22" cy="5" rx="2" ry="1" fill="#d59613" />
    </svg>
  )
}
function Cube() {
  return (
    <svg viewBox="0 0 44 44" width="37" height="37" aria-hidden="true">
      <path
        d="M6 13q0-3 3-4l11-4q2-1 5 0l10 4q3 1 3 4v17q0 3-3 4l-10 5q-3 1-6 0L9 34q-3-1-3-4Z"
        fill="#8143dc"
      />
      <path d="M22 17 37 11q1 1 1 3v16q0 3-3 4l-10 5-3 .6Z" fill="#6426bd" />
      <path d="M7 10.5 20 5q2-1 5 0l12 5.5-15 7Z" fill="#ab76fe" />
      <path d="m8 14 1 15q0 2 2 3l8 4" fill="none" stroke="#a464eb" strokeWidth="1.4" />
    </svg>
  )
}
export function Pieces() {
  return (
    <div id="pieces">
      <Button data-piece="cone">
        <Cone id="big" />
        Cone
      </Button>
      <Button data-piece="cube">
        <Cube />
        Cube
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
            return (
              <Button key={id} data-node={String(row) + col} data-id={id}>
                {piece === 'cone' ? (
                  <Cone id={'node' + id} />
                ) : piece === 'cube' ? (
                  <Cube />
                ) : (
                  <LayoutGrid className="icon" />
                )}
              </Button>
            )
          })}
        </Fragment>
      ))}
    </div>
  )
}
