import { defaultLimits } from '../../shared/physics'
import { clockText } from '../../shared/ui'
import {
  AMPS,
  LENGTH,
  NOTE_RADIUS,
  sides,
  SOURCES,
  SPEAKERS,
  STAGES,
  WIDTH,
  WING_X,
  X,
  type XZ,
} from './field'
import { SHOOTER } from './notes'
import type { Frame } from './replay'
import { counter } from './scout'
import { isStrategy, roleName, strategies, strategyNames, type Strategy } from './strategy'
import type { Defense } from './types'
import guide from './details.html?raw'
import trials from './interceptions2024.csv?raw'

const colors = { blue: '#55aaff', red: '#ff7888' }
const points = (path: readonly XZ[]) => path.map((p) => `${p.x},${p.z}`).join(' ')
const title = (text: string) => text[0].toUpperCase() + text.slice(1)
const tactic = (mode: Defense) =>
  isStrategy(mode)
    ? strategyNames[mode]
    : document.querySelector<HTMLOptionElement>(`#defense option[value="${mode}"]`)!.text

// This is the spectator's view of a recorded frame. No live controllers
// or planner targets are read while the driver is viewing a replay.
function field(frame: Frame) {
  const { blue, red } = SOURCES
  const boundary = points([{ x: 0, z: 0 }, { x: LENGTH, z: 0 }, blue.a, blue.b, red.b, red.a])
  const pitch = sides
    .map((side) => {
      const { posts, zone } = STAGES[side]
      const x = X(side, WING_X)
      const amp = AMPS[side],
        speaker = SPEAKERS[side]
      return `<g stroke="${colors[side]}">
      <path d="M${x} 0V${WIDTH}" opacity=".65" stroke-width=".05"/>
      <path d="M${amp.x - 0.55} .07h1.1 M${X(side, 0.09)} ${speaker.z - 0.75}v1.5" stroke-width=".16"/>
      <polygon points="${points(zone)}" fill="${colors[side]}" fill-opacity=".10" stroke-width=".043"/>
      <path d="M${points([...posts, posts[0]])}" stroke-width=".06" stroke="#829198" fill="none"/>
      ${posts.map((p) => `<circle cx="${p.x}" cy="${p.z}" r=".16" fill="#89949b" stroke="none"/>`).join('')}
    </g>`
    })
    .join('')
  const notes = frame.notes
    .filter((n) => n.state === 'floor' || n.state === 'flight')
    .map(
      (n) =>
        `<circle cx="${n.x}" cy="${n.z}" r="${NOTE_RADIUS}" stroke="#ffa04c" stroke-width=".105" fill="none"/>`,
    )
    .join('')
  const robots = [frame.home, frame.away]
    .flatMap(
      (team) =>
        team?.players.map(({ body, held }, i) => {
          const name = team.names[i]
          return `<g transform="translate(${body.x} ${body.z})">
      <g transform="rotate(${(body.yaw * 180) / Math.PI})">
        <rect x="-.49" y="-.49" width=".98" height=".98" rx=".14" fill="${colors[team.match.side]}" stroke="${name === '1414' ? 'white' : '#0c1114'}" stroke-width=".08"/>
        <path d="M.54 .17L.77 0 .54 -.17Z" fill="${colors[team.match.side]}"/>
      </g>
      <text text-anchor="middle" transform="scale(.01)" y="14" font-size="${name === '1414' ? 35 : 44}" font-weight="800" fill="#071220">${name}</text>
      ${held ? '<circle cx=".42" cy="-.43" r=".155" fill="#101619" stroke="#ffa04c" stroke-width=".1"/>' : ''}
    </g>`
        }) ?? [],
    )
    .join('')
  return `<polygon points="${boundary}" fill="#1e272e" stroke="#66757e" stroke-width=".056"/>
    <path d="M${LENGTH / 2} 0V${WIDTH}" stroke="#95a2ab" stroke-dasharray=".2 .15" stroke-width=".04"/>
    ${pitch}
    <polyline points="${points(frame.path)}" stroke="#60dfbe" stroke-width=".115" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    ${notes}${robots}`
}

const lineup: Record<Strategy, string> = {
  double:
    'Two suppliers feed one scorer. Our rail passer can send a short pass to a midfield receiver, who redirects it toward the Speaker.',
  steal:
    'Two cyclers share scoring and hunting. Either can steal, pass home or disrupt an exposed pickup while the guard covers the rail.',
  single:
    'One passer supplies cleanup. The defender tracks one loaded runner between the truss and the wall, then releases and reacquires.',
}

// Derive the numbers and the downloadable rows from the same completed runs.
function results(filter: HTMLSelectElement, table: HTMLElement) {
  for (const key of strategies) filter.add(new Option(strategyNames[key], key))
  const [header, ...lines] = trials
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(','))
  const rows = lines.map((line) => Object.fromEntries(header.map((h, i) => [h, line[i]])))
  const labels = {
    original: 'Previous relay',
    intercept: 'Both steal',
    adapt: 'Adjusted relay',
    area: '1414 only',
  }
  const refresh = () => {
    table.replaceChildren()
    for (const [key, label] of Object.entries(labels)) {
      const games = rows.filter(
        (r) => r.policy === key && (filter.value === 'all' || r.rival === filter.value),
      )
      const wins = games.filter((r) => Number(r.score) > Number(r.away_score)).length
      const total = (key: string) => games.reduce((sum, r) => sum + Number(r[key]), 0)
      const average = (key: string) => (total(key) / games.length).toFixed(1)
      const row = document.createElement('tr')
      row.dataset.policy = key
      for (const value of [
        label,
        `${wins}/${games.length}`,
        `${average('score')}–${average('away_score')}`,
        `${((100 * total('full')) / total('windows')).toFixed(1)}%`,
      ])
        row.insertCell().textContent = value
      table.append(row)
    }
  }
  filter.onchange = refresh
  refresh()
}

export function simulationDetails(dialog: HTMLDialogElement) {
  dialog.innerHTML = guide
  const find = <T extends Element = HTMLElement>(selector: string) =>
    dialog.querySelector<T>(selector)!
  const text = (selector: string, value: string) => (find(selector).textContent = value)
  const body = find('.guideBody')
  const topics = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.guideTopics button'))
  function choose(button: HTMLButtonElement) {
    for (const topic of topics) {
      topic.setAttribute('aria-pressed', String(button === topic))
      find('#' + topic.getAttribute('aria-controls')).hidden = button !== topic
    }
    body.scrollTop = 0
  }
  for (const button of topics) button.onclick = () => choose(button)
  find('#guideClose').onclick = () => dialog.close()
  dialog.onclick = (e) => {
    if (e.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      dialog.close()
  }
  find('#guideCounters').innerHTML = strategies
    .map(
      (key) =>
        `<div><h3>${strategyNames[key]}</h3><p>${lineup[key]}</p><small>Preferred against ${strategyNames[strategies.find((s) => counter[s] === key)!]}</small></div>`,
    )
    .join('')
  text('#guideSpeed', defaultLimits.maxSpeed + ' m/s')
  text(
    '#guideMechanism',
    `The intake takes ${SHOOTER.intakeSeconds * 1000} ms and the feed takes ${SHOOTER.feedSeconds * 1000} ms. The modeled exit speed ranges from ${SHOOTER.minSpeed} to ${SHOOTER.maxSpeed} m/s. The robot steers the shooter by turning its chassis and tilting the arm about the sector gear.`,
  )
  results(find<HTMLSelectElement>('#trialFilter'), find('#guideTrials'))
  find<HTMLAnchorElement>('#guideDownload').href =
    'data:text/csv;charset=utf-8,' + encodeURIComponent(trials)
  const map = find<SVGElement>('#guideField')
  map.setAttribute('viewBox', `-.35 -.35 ${LENGTH + 0.7} ${WIDTH + 0.7}`)
  return (frame: Frame, reviewing: boolean) => {
    const { home, away, scout, match } = frame
    choose(topics[0])
    text(
      '#guideTime',
      `${reviewing ? 'Replay' : 'Match'} ${frame.matchNumber} · ${clockText(Math.floor(frame.time + 1e-8))}`,
    )
    map.innerHTML = field(frame)
    find('.guideKey').lastElementChild!.toggleAttribute('hidden', frame.path.length < 2)
    const roster = find('.guideRoster')
    roster.replaceChildren()
    for (const team of [home, away]) {
      if (!team) continue
      const box = document.createElement('div')
      box.style.setProperty('--team', colors[team.match.side])
      const heading = document.createElement('h2')
      heading.textContent =
        (frame.traffic ? tactic(team.tactic) : 'Solo practice') + ' · ' + team.match.score
      box.append(heading)
      for (const [i, name] of team.names.slice(0, team.players.length).entries()) {
        const line = document.createElement('div'),
          label = document.createElement('b')
        label.textContent = name
        line.append(label, name === '1414' ? frame.action : team.actions[i])
        box.append(line)
      }
      roster.append(box)
    }
    text('#guideJob', `1414 · ${frame.liveDrive ? 'Live drive' : roleName(home.tactic, home.role)}`)
    const chosen = frame.insight.options.find((o) => o.chosen)
    const info = [
      chosen && !frame.liveDrive ? 'Target · ' + chosen.label : '',
      Math.hypot(frame.robot.vx, frame.robot.vz).toFixed(1) + ' m/s',
      frame.held ? 'Note in robot' : frame.sightings.length + ' floor Notes seen',
      match.amplified
        ? match.ampShotsLeft + ' amplified shots left'
        : match.charge + '/2 Amp charge',
    ]
    text('#guideChoice', info.filter(Boolean).join('  ·  '))
    text(
      '#guideScout',
      scout
        ? [
            scout.estimate
              ? '1414 reads ' + strategyNames[scout.estimate] + '.'
              : match.phase === 'auto'
                ? 'Scouting starts in Teleop.'
                : 'No confirmed opponent read.',
            match.phase !== 'auto' && scout.reason,
            match.phase !== 'auto' &&
              scout.plan &&
              scout.plan !== home.tactic &&
              'Proposed switch to ' + strategyNames[scout.plan] + '.',
            match.phase !== 'auto' &&
              (frame.liveDrive ? 'Live drive holds the lineup.' : scout.hold),
          ]
            .filter(Boolean)
            .join(' ')
        : '',
    )
    find('#guideTrials').setAttribute(
      'data-highlight',
      frame.passVision === 'area' ? 'area' : 'adapt',
    )
    const calls = title(frame.comms)
    const vision = away?.perfect ? 'Overpowered' : 'Standard'
    text(
      '#guideConfig',
      [
        'Seed ' + frame.seed,
        frame.traffic && frame.homeDefense === 'adaptive' ? 'Adaptive' : '',
        frame.traffic ? calls + ' calls' : 'Solo practice',
        away ? vision + ' vision' : '',
        away &&
          (frame.passVision === 'area' ? 'Precise forecasts · 1414 only' : 'Previous pass model'),
        (frame.autoAmplify ? 'Auto' : 'Manual') + ' amplification',
      ]
        .filter(Boolean)
        .join(' · '),
    )
    text(
      '#guideForecast',
      !away
        ? ''
        : frame.passVision === 'area'
          ? 'P1, P2 and all three rivals get a direction and one square on an 8 × 4 grid. Each square is about 2 m wide. They can move toward it, but must see the Note on the floor to target the pickup. Even instant calls and Overpowered vision leave the bounce location and time uncertain.'
          : 'The previous model lets both teams predict individual landing points for interceptions. Overpowered rivals can project a flight from one observation. The other robots need two.',
    )
    const radio = home.radio
    text(
      '#guideSensors',
      away
        ? `This match uses ${calls} calls and ${vision} rival vision.` +
            (radio?.sent ? ` Our radio has lost ${radio.lost} of ${radio.sent} transmissions.` : '')
        : 'Solo practice uses 1414’s own camera. Team calls and rival vision apply when match traffic is on.',
    )
  }
}
