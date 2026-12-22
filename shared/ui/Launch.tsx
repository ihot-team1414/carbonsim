import { Button, Label, Input } from './components'
import { useState, type ReactNode } from 'react'
import { ArrowRight, ChevronDown, Cone, Coral, Note } from './icons'
import { cleanName } from '../multiplayer/name'
import { FieldBackdrop, type Demo } from './FieldBackdrop'
import './arcade.css'

// This module is shared by both seasons and runs before the first React render.
// Keep the webfont kit on the licensed domain, including direct match links.
if (import.meta.env.WEBSITE_FONTS && location.hostname === 'carbon.ihot1414.com') {
  const sheet = document.createElement('link')
  sheet.rel = 'stylesheet'
  sheet.href = '/fonts/waldenburg.css'
  document.head.append(sheet)
}

export function playerName() {
  try {
    return cleanName(localStorage.getItem('1414.player'))
  } catch {
    return ''
  }
}

export function Username({ onName }: { onName?: (name: string) => void }) {
  const [name, setName] = useState(playerName)
  return (
    <Label className="playerName">
      <span>Name</span>
      <Input
        autoComplete="nickname"
        maxLength={16}
        placeholder="Username"
        aria-label="Username"
        value={name}
        onChange={(e) => {
          const next = e.target.value
          setName(next)
          try {
            localStorage.setItem('1414.player', cleanName(next))
          } catch {
            /* Optional in private windows. */
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const value = cleanName(e.currentTarget.value)
          setName(value)
          onName?.(value)
        }}
      />
    </Label>
  )
}

export function menuUrl() {
  const url = new URL(location.href)
  url.search = url.hash = ''
  return url.href
}

const seasons = [2023, 2024, 2025] as const
type Season = (typeof seasons)[number]
const games = {
  2023: ['Carbon', 'Charged Up'],
  2024: ['Encore', 'Crescendo'],
  2025: ['Atoll', 'Reefscape'],
}
// Carbon sits at the root of the site and later seasons in their own folder.
export function seasonUrl(current: Season, year: Season) {
  if (current === year) return menuUrl()
  if (location.protocol === 'file:')
    return year === 2023 ? './Arm%20Lab.html' : `./Arm%20Lab%20${year}.html`
  const root = current === 2023 ? './' : '../'
  return year === 2023 ? root : `${root}${year}/`
}

type Mode = 'team' | 'drive' | 'auto' | 'lab'
type ModeChoice = [Mode, string, string, string]
export function Launch({
  year,
  demo,
  art,
  settings,
}: {
  year: Season
  demo: Demo
  art: string
  settings: ReactNode
}) {
  const carbon = year === 2023
  const [name, game] = games[year]
  // Each season's game piece points at the current choice.
  const Piece = { 2023: Cone, 2024: Note, 2025: Coral }[year]
  const choices: ModeChoice[] = [
    [
      'drive',
      'Solo drive',
      {
        2023: 'Practice pickups and placements',
        2024: 'Intake, aim and fire',
        2025: 'Load, place Coral and climb',
      }[year],
      'Start driving',
    ],
    ['auto', 'Watch auto', 'Let the robots take over', 'Watch match'],
    {
      2023: ['lab', 'Arm lab', 'Kinematics, planning and dynamics', 'Open lab'],
      2024: ['lab', 'Strategy lab', 'Lineups, tactics and replay', 'Open lab'],
      2025: ['lab', 'Cycle lab', 'Cycle times and points as they happen', 'Open lab'],
    }[year] as ModeChoice,
  ]
  if (carbon)
    choices.unshift(['team', 'Multiplayer', 'Driver and operator, three on three', 'Enter lobby'])
  const [mode, setMode] = useState<Mode>(choices[0][0])
  const action = choices.find(([value]) => value === mode)![3]
  return (
    <div className={'launch season' + year}>
      <section className="poster">
        <div className="seasonPicker" role="group" aria-label="Season">
          {seasons.map((y) => (
            <a key={y} aria-current={y === year ? 'page' : undefined} href={seasonUrl(year, y)}>
              {games[y][0]} <span>{y}</span>
            </a>
          ))}
        </div>
        <h1>{name}</h1>
        <img src={art} alt="" />
        <p>
          <b>{game}</b>
          <span>FRC {year}</span>
        </p>
        <p className="teamLogo">
          <b>1414</b>
          <span>Robotics</span>
        </p>
      </section>
      <FieldBackdrop load={demo} />
      <form className="launchBody" method="get" action={menuUrl()}>
        <Input
          type="hidden"
          name="mode"
          value={mode === 'drive' ? (carbon ? 'live' : 'manual') : mode}
        />
        <div className="modeList" role="group" aria-label="Play mode">
          {choices.map(([value, title, subtitle]) => (
            <Button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              <Piece />
              <span>{title}</span> <small>{subtitle}</small>
            </Button>
          ))}
        </div>
        {mode === 'team' ? (
          <Username />
        ) : (
          <details className="preflight">
            <summary>
              Match settings <ChevronDown />
            </summary>
            <div>{settings}</div>
          </details>
        )}
        <Button className="primaryPlay" type="submit">
          {action} <ArrowRight />
        </Button>
      </form>
    </div>
  )
}
