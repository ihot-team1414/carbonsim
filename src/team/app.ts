import '../style.css'
import './team.css'
import layout from './layout.html?raw'
import { Table, roomName, validRoom } from '../../shared/multiplayer/peer'
import { driveController } from '../../shared/ui/controller'
import { teamView } from './view'
import { lineup, Session, type Snapshot } from './session'
import { names, duration } from './game'
import { driveSetup, idle, readControls } from './controls'
import { rumbleControls } from './rumble'
import { matchAudio } from './sound'
import { endgame } from './balance'
import { driveCoach } from './coachView'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const select = (id: string) => el<HTMLSelectElement>(id)
const button = (id: string) => el<HTMLButtonElement>(id)
const label = (id: string, value: string) => {
  if (el(id).textContent !== value) el(id).textContent = value
}

export async function playTeam() {
  const invite = new URLSearchParams(location.hash.slice(1)).get('room')
  const host = invite === null
  document.title = 'Drive team · Carbon'
  document.body.className = 'teamMode'
  document.body.innerHTML = layout
  const home = new URL(location.href)
  home.hash = ''
  home.searchParams.delete('mode')
  el<HTMLAnchorElement>('leaveCrew').href = home.href
  const session = host ? new Session() : undefined
  let snapshot = session?.snapshot()
  let player = host ? 0 : -1
  let table: Table | undefined
  let lastSync = 0
  let show: Awaited<ReturnType<typeof teamView>> | undefined
  let lastRoster = ''
  let mySeats: number[] = []
  let lastFrame = 0
  let wasRunning = false
  let followed = 1
  const controls = driveController('pressed')
  const camera = select('crewCamera')
  const follow = select('crewFollow')
  names.forEach((name) => follow.add(new Option(name, name)))
  follow.selectedIndex = followed
  follow.onchange = () => {
    followed = follow.selectedIndex
    follow.blur()
  }
  camera.onchange = () => camera.blur()
  const start = button('crewStart')
  const seats = el('seats')
  const panel = el('crewPanel')
  const audio = matchAudio()
  const coach = driveCoach(el('coach'))
  const network = (msg: string) => label('network', msg)
  el('hostActions').hidden = !host
  el('inviteArea').hidden = !host || location.protocol === 'file:'
  network(
    host
      ? location.protocol === 'file:'
        ? 'Local practice · Open the hosted site for invites.'
        : 'Local practice · 2:15 teleop'
      : 'Joining the host…',
  )

  function toggle(open: boolean) {
    panel.hidden = !open
    document.body.classList.toggle('crewOpen', open)
    el('showSeats').setAttribute('aria-expanded', String(open))
  }
  button('showSeats').onclick = () => toggle(!!panel.hidden)
  button('closeSeats').onclick = () => toggle(false)
  toggle(true)
  const setup = { ...driveSetup }
  const stick = select('stickLayout'),
    curve = select('response')
  const rumble = el<HTMLInputElement>('rumble')
  const invert = el<HTMLInputElement>('invertRotation')
  const preferences = 'carbon.team.drive'
  try {
    const saved = JSON.parse(localStorage.getItem(preferences) ?? '{}')
    if (saved?.translation === 'left') stick.value = 'left'
    if (saved?.curve === 'linear') curve.value = 'linear'
    invert.checked = saved?.invertRotation === true
    rumble.checked = saved?.rumble !== false
  } catch {
    /* Storage may be disabled in portable mode. */
  }
  function configure() {
    setup.translation = stick.value === 'left' ? 'left' : 'right'
    setup.curve = curve.value === 'linear' ? 'linear' : 'cubic'
    setup.invertRotation = invert.checked
    label('translateStick', setup.translation === 'left' ? 'Left stick' : 'Right stick')
    const turn = setup.translation === 'left' ? 'Right stick' : 'Left stick'
    label('rotateStick', invert.checked ? turn + ' (inverted)' : turn)
  }
  configure()
  const { update: updateRumble, feedback } = rumbleControls(rumble)
  for (const menu of [stick, curve, invert, rumble]) {
    menu.onchange = () => {
      configure()
      menu.blur()
      try {
        localStorage.setItem(preferences, JSON.stringify({ ...setup, rumble: rumble.checked }))
      } catch {
        /* Current controls still work without persistence. */
      }
    }
  }
  const pads = [select('driverPad'), select('operatorPad')]
  let padKey = ''
  let explicit = false
  let previousCount = 0
  function updatePads() {
    const controllers = Array.from(navigator.getGamepads?.() ?? []).filter(
      (v): v is Gamepad => !!v && v.connected,
    )
    const key = JSON.stringify([controllers.map((p) => [p.index, p.id]), owned(0), owned(1)])
    if (key !== padKey) {
      padKey = key
      const primary = owned(1) >= 0 && owned(0) < 0 ? 1 : 0
      label('padCount', controllers.length ? controllers.length + ' connected' : 'Keyboard ready')
      el('padHelp').hidden = controllers.length > 1
      label(
        'padHelp',
        controllers.length
          ? 'Check your role below. To add a second pad, connect it and press any button.'
          : 'Connect an Xbox or PS5 pad by USB or Bluetooth. Press any button here, then check your role below.',
      )
      pads.forEach((menu, i) => {
        const prior = menu.value
        menu.replaceChildren(new Option('Keyboard', ''))
        controllers.forEach((p) =>
          menu.add(new Option('Pad ' + (p.index + 1) + ' · ' + p.id, String(p.index))),
        )
        const preferred = controllers[i === primary ? 0 : 1]
        const priorPresent = controllers.some((p) => String(p.index) === prior)
        if (explicit || controllers.length < previousCount) menu.value = priorPresent ? prior : ''
        else if (controllers.length > 1 && priorPresent) menu.value = prior
        else menu.value = preferred ? String(preferred.index) : ''
      })
      previousCount = controllers.length
      if (pads[0].value && pads[0].value === pads[1].value) {
        const other = controllers.find((p) => String(p.index) !== pads[0].value)
        pads[1 - primary].value = other ? String(other.index) : ''
      }
    }
    return controllers
  }
  pads.forEach(
    (menu, i) =>
      (menu.onchange = () => {
        explicit = true
        if (menu.value && pads[1 - i].value === menu.value) pads[1 - i].value = ''
        menu.blur()
      }),
  )
  function owned(role: number) {
    return snapshot?.owners.findIndex((v, i) => v === player && i % 2 === role) ?? -1
  }
  function roster() {
    const key = JSON.stringify([snapshot?.owners, snapshot?.teams, player])
    if (lastRoster === key) return
    lastRoster = key
    // Wait for the host to grant a seat. Other players joining shouldn't
    // override a camera the local player selected after taking their seat.
    const current = [owned(0), owned(1)].filter((seat) => seat >= 0)
    const joined = current.find((seat) => !mySeats.includes(seat))
    const released = mySeats.some((seat) => seat >> 1 === followed && !current.includes(seat))
    const next =
      joined ??
      (released && !current.some((seat) => seat >> 1 === followed) ? current[0] : undefined)
    mySeats = current
    if (next !== undefined) {
      follow.selectedIndex = followed = next >> 1
      camera.value = 'station'
    }
    seats.replaceChildren()
    for (let i = 0; i < names.length; i++) {
      const name = document.createElement('strong')
      name.textContent = names[i]
      const number = snapshot?.teams[i]
      const caption = number ? names[i] + ' · ' + number : names[i]
      follow.options[i].text = caption
      if (number) {
        const tag = document.createElement('small')
        tag.textContent = String(number)
        name.append(tag)
      }
      name.className = i < 3 ? 'blue' : 'red'
      seats.append(name)
      for (let j = 0; j < 2; j++) {
        const seat = i * 2 + j,
          owner = snapshot?.owners[seat]
        const mine = owner === player
        const b = document.createElement('button')
        const role = j ? 'Operator' : 'Driver'
        b.dataset.seat = String(seat)
        b.textContent = role
        b.setAttribute('aria-pressed', String(mine))
        const status = owner == null ? 'AI' : mine ? 'You' : owner === 0 ? 'Host' : 'P' + owner
        const tag = document.createElement('small')
        tag.textContent = status
        b.append(tag)
        b.setAttribute('aria-label', caption + ' ' + role + ' · ' + status)
        b.disabled = player < 0 || !snapshot || (!mine && owner != null)
        b.onclick = () => {
          if (session) {
            session.receive(0, { seat }, performance.now())
            sync()
          } else table?.send(0, { seat })
        }
        seats.append(b)
      }
    }
    button('spectate').disabled = owned(0) < 0 && owned(1) < 0
  }
  button('spectate').onclick = () => {
    if (session) {
      session.seats.leave(0)
      sync()
    } else table?.send(0, { spectate: true })
  }
  function sync() {
    if (!session) return
    snapshot = session.snapshot()
    roster()
    table?.broadcast(snapshot)
  }
  start.onclick = () => {
    if (!session || !show) return
    if (session.game.time >= duration) session.reset()
    session.running = !session.running
    sync()
  }
  start.disabled = true
  button('crewReset').onclick = () => {
    session?.reset()
    sync()
  }
  const invitation = el<HTMLInputElement>('invitation')
  const inviteButton = button('invite')
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(invitation.value)
      label('invite', 'Invite copied · Copy again')
    } catch {
      invitation.hidden = false
      invitation.select()
      label('invite', 'Copy link')
    }
  }
  function open(room: string) {
    if (!validRoom(room)) {
      network('Invalid invite. Ask the host for a new link.')
      return
    }
    table?.close()
    let ready = false
    const peers = new Set<number>()
    const announce = () =>
      network(
        'Hosting · ' +
          peers.size +
          ' remote ' +
          (peers.size === 1 ? 'player' : 'players') +
          ' · Keep this tab open',
      )
    const failed = (message: string) => {
      network(message)
      if (!host) el('retry').hidden = false
      if (host && !ready) inviteButton.disabled = false
    }
    try {
      table = new Table(
        room,
        {
          connected(id) {
            ready = true
            if (host) {
              if (id === 0) {
                if (invitation.value) return announce()
                const url = new URL(location.href)
                url.hash = 'room=' + room
                invitation.value = url.href
                invitation.hidden = false
                inviteButton.disabled = false
                label('invite', 'Copy link')
                void copyLink()
              } else {
                peers.add(id)
                table?.send(id, { you: id })
                sync()
              }
              announce()
            } else {
              network('Connected · Waiting for the host')
              el('retry').hidden = true
            }
          },
          received(id, data) {
            if (!data || typeof data !== 'object') return
            if (session) {
              if ('spectate' in data) {
                session.seats.leave(id)
                sync()
              } else if (session.receive(id, data, performance.now()) !== undefined) sync()
            } else if ('you' in data && typeof data.you === 'number') {
              player = data.you
              network('Connected · Player ' + player)
            } else if (
              'frame' in data &&
              'owners' in data &&
              Array.isArray(data.owners) &&
              data.owners.length === 12
            ) {
              const incoming = data as Snapshot
              if (!Array.isArray(incoming.frame?.robots) || incoming.frame.robots.length !== 6)
                return
              incoming.teams = lineup(incoming.owners, incoming.teams)
              snapshot = incoming
              lastFrame = performance.now()
            }
          },
          left(id) {
            if (session) {
              session.seats.leave(id)
              peers.delete(id)
              announce()
              sync()
            } else {
              player = -1
              snapshot = undefined
              roster()
              failed('Disconnected. Reconnect to reclaim a seat.')
            }
          },
          status: failed,
        },
        host,
      )
      const current = table
      setTimeout(() => {
        if (!ready && current === table) {
          current.close()
          failed('Connection timed out. Check your network and try again.')
        }
      }, 18000)
    } catch {
      failed('WebRTC is unavailable in this browser.')
    }
  }
  inviteButton.onclick = () => {
    if (invitation.value) {
      void copyLink()
      return
    }
    inviteButton.disabled = true
    network('Creating invite…')
    open(roomName())
  }
  button('retry').onclick = () => location.reload()
  if (invite !== null) open(invite)
  roster()
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      toggle(!!panel.hidden)
      return
    }
    if (
      e.metaKey ||
      e.altKey ||
      e.ctrlKey ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return
    if (e.code === 'Space' || e.code === 'ArrowDown') e.preventDefault()
    controls.press(e.code)
  })
  const neutral = () => {
    controls.clear()
    if (session) session.receive(0, idle(), performance.now())
    else table?.send(0, idle())
  }
  window.addEventListener('blur', neutral)
  window.addEventListener('gamepaddisconnected', neutral)
  let before = performance.now(),
    lastInput = 0
  function pump() {
    const now = performance.now()
    const devices = updatePads()
    updateRumble(devices)
    const [driver, op] = pads.map((menu) => devices.find((p) => String(p.index) === menu.value))
    const input = document.hidden ? idle() : readControls(controls.keys, driver, op, setup)
    if (session) {
      session.receive(0, input, now)
      session.advance(now, (now - before) / 1000)
      if (now - lastSync > (session.running ? 40 : 500)) {
        lastSync = now
        sync()
      }
    } else if (player >= 0 && now - lastInput > 24 && (owned(0) >= 0 || owned(1) >= 0)) {
      lastInput = now
      table?.send(0, input)
    }
    const enabled = rumble.checked && !document.hidden && !!snapshot?.running
    feedback[0](snapshot?.frame, owned(0), driver, enabled)
    feedback[1](snapshot?.frame, owned(1), op, enabled)
    before = now
  }
  function drawFrame({ frame, running, teams }: Snapshot) {
    if (running && !wasRunning && innerWidth <= 800) toggle(false)
    wasRunning = running
    const left = Math.ceil(duration - frame.time)
    label('crewClock', Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'))
    label(
      'phase',
      !left
        ? 'FINAL'
        : running
          ? left <= endgame
            ? 'ENDGAME'
            : 'TELEOP'
          : frame.time
            ? 'PAUSED'
            : 'LOBBY',
    )
    label('blueScore', String(frame.scores[0]))
    label('redScore', String(frame.scores[1]))
    label(
      'crewStart',
      !left ? 'Rematch' : running ? 'Pause' : frame.time ? 'Resume' : 'Start match',
    )
    const b = frame.robots[followed]
    const call = coach(
      frame,
      followed,
      snapshot?.owners[2 * followed + 1] != null,
      !!mySeats.length || frame.time > 0 || camera.value === 'station' || camera.value === 'fixed',
      snapshot?.owners[2 * followed] != null,
    )
    const pad = pads[0].selectedOptions[0]?.text ?? ''
    audio(
      frame,
      running,
      followed,
      call,
      snapshot?.owners[2 * followed + 1] != null,
      !pads[0].value
        ? 'keys'
        : /DualSense|PlayStation|PS5|054c|Wireless Controller/i.test(pad) && !/Xbox/i.test(pad)
          ? 'ps'
          : 'xbox',
    )
    const roles = ['Driver', 'Operator'].filter((_, i) => owned(i) >> 1 === followed)
    const readout = [
      follow.options[followed].text,
      roles.join(' + ') || 'Watching',
      b.held ? 'Holding ' + b.held : 'Empty',
      b.mode + ' mode',
      b.docking ?? b.status,
      b.limited ? '70% drive' : '',
    ]
    label('crewReadout', readout.filter(Boolean).join(' · '))
    // Coast displayed chassis for at most one network interval. The host
    // alone advances contacts, game pieces, scoring and the clock.
    const lag = session || !running ? 0 : Math.min(0.05, (performance.now() - lastFrame) / 1000)
    const visual = lag
      ? {
          ...frame,
          robots: frame.robots.map((b) => ({
            ...b,
            x: b.x + b.vx * lag,
            z: b.z + b.vz * lag,
            yaw: b.yaw + b.omega * lag,
          })),
        }
      : frame
    show?.(visual, teams, camera.value, followed, running, call)
  }
  function render() {
    if (snapshot) {
      roster()
      drawFrame(snapshot)
    } else audio(undefined, false, followed, null, false, 'keys')
    requestAnimationFrame(render)
  }
  setInterval(pump, 1000 / 60)
  try {
    show = await teamView(el('crewWorld'))
    start.disabled = false
    el('loading').hidden = true
    requestAnimationFrame(render)
  } catch (err) {
    console.error(err)
    label('loading', 'Could not load the field. Check WebGL 2 support and reload.')
  }
}
