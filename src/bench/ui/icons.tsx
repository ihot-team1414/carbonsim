import { glyph, Cone, Cube, Note } from '../../../shared/ui/icons'
import type { Draft } from '../pieces'

// Drawn on the same 20-unit grid as the shared set.
const solid = { fill: 'currentColor', stroke: 'none' }
export const Step = glyph(<path d="M3 3l10 7-10 7ZM14 3h3v14h-3Z" {...solid} />)
export const PullIn = glyph(
  <>
    <path d="M18 10H8" />
    <path d="M10 5v10L3 10Z" {...solid} />
    <path d="M1 3v14" />
  </>,
)
export const PushOut = glyph(
  <>
    <path d="M4 10h8" />
    <path d="M11 5v10l7-5Z" {...solid} />
    <path d="M2 3v14" />
  </>,
)
export const Put = glyph(
  <>
    <path d="M2 17h16" />
    <path d="M6 7h8v8H6Z" {...solid} />
  </>,
)
export const Drop = glyph(
  <>
    <path d="M2 17h16M10 9v5" />
    <path d="M6 1h8v6H6ZM6.5 11h7L10 15.5Z" {...solid} />
  </>,
)
export const Throw = glyph(
  <>
    <path d="M2 17h16M3 13C6 5 11 4 15 8" />
    <path d="M17.5 5v7h-7Z" {...solid} />
  </>,
)
export const Share = glyph(
  <>
    <path d="M3 9v8h14V9M10 13V4" />
    <path d="M5 7l5-6 5 6Z" {...solid} />
  </>,
)
export const Pencil = glyph(<path d="M2 18v-4.5L13.5 2 18 6.5 6.5 18Z" {...solid} />)
export const Pin = glyph(
  <>
    <path d="M10 12v7" />
    <path d="M5 1h10v2l-2 1v4l3 4H4l3-4V4L5 3Z" {...solid} />
  </>,
)
const Ball = glyph(<circle cx="10" cy="10" r="7.5" {...solid} />)
const Block = glyph(<path d="M2 5h16v10H2Z" {...solid} />)
const Disc = glyph(
  <path
    d="M10 3c5 0 8 1.6 8 3.5v7c0 1.900-3 3.500-8 3.500S2 15.400 2 13.500v-7C2 4.600 5 3 10 3Z"
    {...solid}
  />,
)
const Pipe = glyph(<path d="M6 2h8v16H6ZM8.500 2v16M11.500 2v16" />)
const Noodle = glyph(
  <path
    d="M3.500 15.500C6 6 9 15 11.500 9.500 13 6 14.500 4 16.500 4"
    strokeWidth="5"
    strokeLinecap="round"
  />,
)
const shapes: Record<Draft['base'], typeof Ball> = {
  custom: glyph(<path d="M3 6 10 2l7 4v8l-7 4-7-4zM3 6l7 4 7-4M10 10v8" />),
  note: Note,
  hatch: glyph(
    <>
      <circle cx="10" cy="10" r="7.5" />
      <circle cx="10" cy="10" r="2.35" />
    </>,
  ),
  cone: Cone,
  cube: Cube,
  ball: Ball,
  box: Block,
  cylinder: Disc,
  tube: Pipe,
  noodle: Noodle,
}
export function PieceIcon({ base, color }: { base: Draft['base']; color?: string }) {
  const Shape = shapes[base]
  return <Shape style={{ color }} />
}
