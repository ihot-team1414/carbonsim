import { Button, Label, Input } from './components'
import { useState, type ReactNode } from 'react'
import { ArrowRight, UserRound } from 'lucide-react'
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
      <UserRound size={17} />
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

type Season = 2023 | 2024
const games = { 2023: ['Carbon', 'Charged Up'], 2024: ['Encore', 'Crescendo'] }
export function seasonUrl(current: Season, year: Season) {
  if (current === year) return menuUrl()
  if (location.protocol === 'file:')
    return year === 2023 ? './Arm%20Lab.html' : './Arm%20Lab%202024.html'
  return year === 2023 ? '../' : './2024/'
}

type Mode = 'team' | 'drive' | 'auto' | 'lab'
type ModeChoice = [Mode, string, string]
const multiplayer: ModeChoice = ['team', 'Multiplayer', 'Driver & operator, 3v3']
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
  const [mode, setMode] = useState<Mode>(carbon ? 'team' : 'drive')
  const choices: ModeChoice[] = [
    ...(carbon ? [multiplayer] : []),
    ['drive', 'Solo drive', carbon ? 'Practice pickups and placements' : 'Intake, aim and fire'],
    ['auto', 'Watch auto', 'Let the robots take over'],
    [
      'lab',
      carbon ? 'Arm lab' : 'Strategy lab',
      carbon ? 'Kinematics, planning & dynamics' : 'Lineups, tactics & replay',
    ],
  ]
  return (
    <>
      <FieldBackdrop load={demo} />
      <div className={'launch season' + year}>
        <div className="launchPanel">
          <div className="launchTitle">
            <h1>{name}</h1>
            <p>
              {game}, FRC {year}
            </p>
            <img src={art} alt="" />
            <div className="teamLogo">
              <b>1414</b> Robotics
            </div>
          </div>
          <form className="launchBody" method="get" action={menuUrl()}>
            <div className="seasonPicker" role="group" aria-label="Season">
              {([2023, 2024] as const).map((y) => (
                <a key={y} aria-current={y === year ? 'page' : undefined} href={seasonUrl(year, y)}>
                  {y}
                  <span> {games[y][0]}</span>
                </a>
              ))}
            </div>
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
                  <span>{title}</span> <small>{subtitle}</small>
                </Button>
              ))}
            </div>
            {mode === 'team' ? (
              <Username />
            ) : (
              <details className="preflight">
                <summary>Match settings</summary>
                <div>{settings}</div>
              </details>
            )}
            <Button className="primaryPlay" type="submit">
              {mode === 'team'
                ? 'Enter lobby'
                : mode === 'lab'
                  ? 'Open lab'
                  : mode === 'auto'
                    ? 'Watch match'
                    : 'Start driving'}{' '}
              <ArrowRight />
            </Button>
          </form>
        </div>
      </div>
    </>
  )
}
