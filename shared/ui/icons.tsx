import type { ReactNode, SVGProps } from 'react'

// One drawing system on a 20-unit grid: square ends, mitred corners, a 2-unit
// line and solid shapes for objects. Game pieces are their own silhouettes.
type Props = SVGProps<SVGSVGElement> & { size?: number }
function glyph(art: ReactNode) {
  return function Glyph({ size = 20, className = 'icon', ...props }: Props) {
    return (
      <svg
        viewBox="0 0 20 20"
        width={size}
        height={size}
        className={className}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeMiterlimit="10"
        aria-hidden="true"
        {...props}
      >
        {art}
      </svg>
    )
  }
}
const solid = { fill: 'currentColor', stroke: 'none' }

/* Actions */
export const ArrowRight = glyph(<path d="M2 10h15M11 4l6 6-6 6" />)
export const ArrowLeft = glyph(<path d="M18 10H3M9 4l-6 6 6 6" />)
export const ArrowUp = glyph(<path d="M10 18V3M4 9l6-6 6 6" />)
export const ArrowDown = glyph(<path d="M10 2v15M4 11l6 6 6-6" />)
export const ChevronDown = glyph(<path d="m4 7 6 6 6-6" />)
export const Check = glyph(<path d="m3 10 5 5 9-10" />)
export const Close = glyph(<path d="m4 4 12 12M16 4 4 16" />)
export const Plus = glyph(<path d="M10 3v14M3 10h14" />)
export const Minus = glyph(<path d="M3 10h14" />)
export const Play = glyph(<path d="M4 2v16l14-8Z" {...solid} />)
export const Pause = glyph(<path d="M4 3h4v14H4ZM12 3h4v14h-4Z" {...solid} />)
export const StepBack = glyph(<path d="M3 3h3v14H3ZM17 3v14L7 10Z" {...solid} />)
export const Restart = glyph(
  <>
    <path d="M5 6.2A7 7 0 1 1 3 11" />
    <path d="M3 1.5v6.7h6.7Z" {...solid} />
  </>,
)
export const Loop = glyph(
  <>
    <path d="M3 10V5h10M17 10v5H7" />
    <path d="M12 1v8l5-4ZM8 11v8l-5-4Z" {...solid} />
  </>,
)
export const TurnLeft = glyph(
  <>
    <path d="M16 17v-4a5 5 0 0 0-5-5H7" />
    <path d="M8 3v10L2 8Z" {...solid} />
  </>,
)
export const TurnRight = glyph(
  <>
    <path d="M4 17v-4a5 5 0 0 1 5-5h4" />
    <path d="M12 3v10l6-5Z" {...solid} />
  </>,
)
export const Fullscreen = glyph(<path d="M3 8V3h5M12 3h5v5M17 12v5h-5M8 17H3v-5" />)
export const Recenter = glyph(
  <>
    <path d="M10 1v5M10 14v5M1 10h5M14 10h5" />
    <path d="M8 8h4v4H8Z" {...solid} />
  </>,
)

/* Places */
export const View = glyph(
  <>
    <path d="M2 5h10v10H2Z" {...solid} />
    <path d="m13.5 10 4.5-4.5v9Z" {...solid} />
  </>,
)
export const Setup = glyph(
  <>
    <path d="M2 6h16M2 14h16" />
    <path d="M11 3h4v6h-4ZM5 11h4v6H5Z" {...solid} />
  </>,
)
export const Field = glyph(
  <>
    <path d="M2 4h16v12H2ZM10 4v12" />
    <path d="M4.5 8h3v4h-3Z" {...solid} />
  </>,
)
export const People = glyph(
  <path d="M4 3h4v4H4ZM12 3h4v4h-4ZM2 9h7v8H2ZM11 9h7v8h-7Z" {...solid} />,
)
export const Arm = glyph(
  <>
    <path d="M5 16V5l10 4" />
    <path d="M2 14h6v4H2ZM3 3h4v4H3ZM13 7h4v4h-4Z" {...solid} />
  </>,
)
export const Route = glyph(
  <>
    <path d="M4 16V8h12V4" />
    <path d="M2 14h4v4H2ZM14 2h4v4h-4Z" {...solid} />
  </>,
)
export const Chart = glyph(<path d="M2 11h4v7H2ZM8 6h4v12H8ZM14 2h4v16h-4Z" {...solid} />)
export const Book = glyph(<path d="M2 3h7v14H2ZM11 3h7v14h-7Z" {...solid} />)
export const Keys = glyph(
  <path d="M7 3h6v6H7ZM.5 11h6v6h-6ZM7 11h6v6H7ZM13.5 11h6v6h-6Z" {...solid} />,
)
export const Controller = glyph(
  <path
    d="M1 5h18v10h-5v-2H6v2H1ZM5 7v1.5H3.5v2H5V12h2v-1.5h1.5v-2H7V7ZM13 8v3h3V8Z"
    fillRule="evenodd"
    {...solid}
  />,
)
export const Snap = glyph(
  <>
    <path d="M7 2H2v5M13 2h5v5M7 18H2v-5M13 18h5v-5" />
    <path d="M7 7h6v6H7Z" {...solid} />
  </>,
)

/* Game pieces. The silhouette alone tells them apart. */
export const Cone = glyph(<path d="M8.5 2h3L16 15h2v3H2v-3h2Z" {...solid} />)
export const Cube = glyph(
  <path
    d="M10 1 18 5.25 10 9.5 2 5.25ZM1.75 6.9l7.45 4v8.2l-7.45-4ZM18.25 6.9l-7.45 4v8.2l7.45-4Z"
    {...solid}
  />,
)
export const Note = glyph(<circle cx="10" cy="10" r="6.5" strokeWidth="3.6" />)
export const Coral = glyph(
  <>
    <path d="M6 6 16 6 M6 14 16 14 M16 6a2.4 4 0 0 1 0 8" />
    <ellipse cx="6" cy="10" rx="2.4" ry="4" />
  </>,
)
export const Hybrid = glyph(<path d="M2 13h16v4H2Z" {...solid} />)

/* Where a piece comes from. The square is the robot. */
export const RearFloor = glyph(
  <>
    <path d="M0 17h20" />
    <path d="M9 6h10v8H9Z" {...solid} />
    <circle cx="3.6" cy="11.6" r="2.6" {...solid} />
  </>,
)
export const FrontFloor = glyph(
  <>
    <path d="M0 17h20" />
    <path d="M1 6h10v8H1Z" {...solid} />
    <circle cx="16.4" cy="11.6" r="2.6" {...solid} />
  </>,
)
export const Chute = glyph(
  <>
    <path d="M1 6l13 9h6" />
    <circle cx="10.5" cy="7" r="2.8" {...solid} />
  </>,
)
export const Shelf = glyph(
  <>
    <path d="M2 9h16M2 17h16" />
    <circle cx="10" cy="4" r="2.8" {...solid} />
  </>,
)

/* Camera positions, drawn as what each one sees of the robot. */
const Perspective = glyph(
  <path d="M10 2l8 4-8 4-8-4ZM2 8l7 3.5V18l-7-3.5ZM18 8v6.5L11 18v-6.5Z" {...solid} />,
)
const Side = glyph(
  <>
    <path d="M2 13h16v4H2Z" {...solid} />
    <path d="M6 13V4l8 3" />
  </>,
)
const Front = glyph(
  <>
    <path d="M2 13h16v4H2Z" {...solid} />
    <path d="M10 13V3M5 4h10" />
  </>,
)
const Top = glyph(
  <>
    <path d="M3 3h14v14H3Z" />
    <path d="M8.5 6h3v8h-3Z" {...solid} />
  </>,
)
const Intake = glyph(
  <>
    <path d="M18 5H8M18 15H8" />
    <circle cx="5" cy="10" r="3.4" {...solid} />
  </>,
)
const Grid = glyph(
  <path
    d="M2 2h4v4H2ZM8 2h4v4H8ZM14 2h4v4h-4ZM2 8h4v4H2ZM8 8h4v4H8ZM14 8h4v4h-4ZM2 14h4v4H2ZM8 14h4v4H8ZM14 14h4v4h-4Z"
    {...solid}
  />,
)
const Follow = glyph(
  <>
    <path d="M9 7h9v9H9Z" {...solid} />
    <path d="M7 3H2v5" />
  </>,
)
const Orbit = glyph(
  <>
    <path d="M7.5 7.5h5v5h-5Z" {...solid} />
    <path d="M17 7a7.6 7.6 0 1 0 .6 3" />
  </>,
)
const Chase = glyph(
  <>
    <path d="M6 2h8v7H6Z" {...solid} />
    <path d="M4 18l6-6 6 6" />
  </>,
)
const Shooter = glyph(
  <>
    <path d="M2 17 11 8" />
    <circle cx="14.5" cy="5" r="3" />
  </>,
)
const Speaker = glyph(<path d="M2 18 6 2h8l4 16h-5l-1-6H8l-1 6Z" {...solid} />)
const views: Record<string, typeof View> = {
  Perspective,
  Side,
  Front,
  Top,
  Intake,
  Grid,
  Follow,
  Field,
  Overhead: Top,
  Chase,
  Orbit,
  Shooter,
  Speaker,
}
export function CameraIcon({ name }: { name: string }) {
  const Icon = views[name] ?? View
  return <Icon />
}
