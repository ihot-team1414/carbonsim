import { clockText, playbackRates, runSeed, seasonLink, showStat } from '../../../shared/ui'
import {
  cameraMenu,
  cameraTools,
  closeMenus,
  installChrome,
  showPanel,
} from '../../../shared/ui/chrome'
import { driveController } from '../../../shared/ui/controller'
import { SoloPad } from '../../../shared/ui/gamepad'
import { playback } from '../../../shared/ui/Playback'
import { setRange } from '../../../shared/ui/RangeControl'
import { FrameRate } from '../../../shared/view/camera'
import { inch } from '../design'
import { Driver, goals, type DriverInput, type Goal } from '../driver'
import { atollLimits } from '../drivetrain'
import { Game2025 } from '../game'
import { createScene, robotViews, views, type View } from '../renderer/scene'
import { stations } from '../renderer/stations'
import { fade as trailSeconds } from '../renderer/trail'
import { capture, Recording } from '../replay'
import { showBoard, statistics } from './Dashboard'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const stat = (id: string, value: string | number) => showStat(el(id), String(value))
const pressed = (id: string, on: boolean) => {
  const button = el(id)
  button.classList.toggle('on', on)
  if (button.getAttribute('aria-pressed') !== String(on))
    button.setAttribute('aria-pressed', String(on))
}
const query = new URLSearchParams(location.search)
const rates = [...playbackRates, 4]
let rate = rates.find((r) => r === Number(query.get('speed'))) ?? 1
installChrome(rate, rates, (r) => (rate = r))
seasonLink(el('nextSeason'), '2024 Crescendo', '../2024/', 'Arm Lab 2024.html')

const alliance = el<HTMLSelectElement>('alliance'),
  follow = el<HTMLSelectElement>('follow'),
  seedBox = input('seed'),
  play = el<HTMLButtonElement>('play'),
  setup = el<HTMLDialogElement>('setup'),
  seek = input('seek')
alliance.value = query.get('side') === 'red' ? 'red' : 'blue'
let trafficOn = query.get('traffic') !== '0'
const makeGame = (seed: number, mode = query.get('mode') === 'manual' ? 'manual' : 'auto') =>
  new Game2025({
    seed,
    side: alliance.value === 'red' ? 'red' : 'blue',
    mode: mode === 'manual' ? 'manual' : 'auto',
    traffic: trafficOn,
  })
let game = makeGame(runSeed(query)),
  driver = new Driver(game),
  playing = query.get('paused') !== '1',
  matchNumber = 1,
  goal: Goal = 'L4'
const snapshot = () => capture(game, matchNumber)
let tape = new Recording(snapshot())
let reviewing = false,
  cursor = 0
const displayed = () => (reviewing ? tape.at(cursor) : tape.head)

const gamepad = new SoloPad()
const controller = driveController('active')
const { held, axis } = controller
const stick = el('stick')
let horizontal = 0,
  vertical = 0
function releaseStick() {
  horizontal = vertical = 0
  stick.children[0].removeAttribute('style')
}
function moveStick(e: PointerEvent) {
  if (!stick.hasPointerCapture(e.pointerId)) return
  const r = stick.getBoundingClientRect()
  const x = e.clientX - r.left - r.width / 2,
    y = e.clientY - r.top - r.height / 2
  const scale = Math.max(r.width * 0.33, Math.hypot(x, y))
  horizontal = x / scale
  vertical = -y / scale
  stick.querySelector('i')!.style.transform =
    'translate(' + horizontal * r.width * 0.31 + 'px,' + -vertical * r.width * 0.31 + 'px)'
}
stick.onpointerdown = (e) => {
  stick.setPointerCapture(e.pointerId)
  moveStick(e)
}
stick.onpointermove = moveStick
stick.onlostpointercapture = releaseStick
function releaseKeys() {
  controller.clear()
  releaseStick()
}

let jump: (time: number) => void = () => {}
const showStatistics = statistics((time) => jump(time))
const coralNote = {
  intake: 'Coral on the bumper',
  gate: 'Coral waiting for the tool',
  indexer: 'Coral on the indexer',
  dock: 'Coral docked',
  slot: 'Coral in the tool',
  exit: 'Releasing',
} as const

function update() {
  const g = displayed()
  const r = g.robots[0],
    a = g.atoll
  document.body.classList.toggle('reviewing', reviewing)
  document.body.classList.toggle('red', g.side === 'red')
  el('replayTag').hidden = !reviewing
  showBoard(g)
  showStatistics(g, tape, !el('telemetry').hidden)
  seek.max = String(tape.head.time)
  const stamp = clockText(Math.floor(g.time + 1e-8))
  stat('elapsed', stamp)
  seek.setAttribute('aria-valuetext', stamp + ' of ' + clockText(Math.floor(tape.head.time)))
  setRange(seek, g.time)
  stat('goLive', reviewing ? 'Go live' : 'Live')
  el<HTMLButtonElement>('goLive').disabled = !reviewing
  el<HTMLButtonElement>('ahead5').disabled = !reviewing || cursor >= tape.head.time
  el<HTMLButtonElement>('back5').disabled = g.time <= 0

  const done = g.phase === 'done'
  const index = Math.max(
    0,
    g.robots.findIndex((x) => x.name === follow.value),
  )
  const subject = g.robots[index]
  const live = g.liveDrive
  const doing = live && !reviewing ? driver.label : r.action
  stat(
    'action',
    done ? 'Match complete' : index ? subject.name + ' · ' + subject.action : doing || 'Preload',
  )
  stat(
    'detail',
    done
      ? '1414 scored ' + g.ownPoints
      : a.algae && !index
        ? a.coral
          ? 'Algae and Coral aboard'
          : 'Algae aboard'
        : a.coral && !index
          ? coralNote[a.coral]
          : Math.hypot(subject.vx, subject.vz).toFixed(1) + ' m/s',
  )
  stat('decisionAction', doing)
  stat(
    'selectedOption',
    g.options
      .filter((o) => o.chosen)
      .map((o) => '● ' + o.label)
      .join(' · '),
  )
  stat(
    'otherOptions',
    g.options
      .filter((o) => !o.chosen)
      .map((o) => '○ ' + o.label)
      .join('   '),
  )
  stat(
    'mechanism',
    `Elevator ${(a.elevator / inch).toFixed(1)} in · Arm ${Math.round((a.arm * 180) / Math.PI)}° · ` +
      `Reach ${(a.reach / inch).toFixed(1)} in past the frame` +
      (a.climb ? ` · ${(a.clearance / inch).toFixed(1)} in off the carpet` : ''),
  )
  const locked = g.mode === 'manual' && !live && !done
  pressed('liveMode', g.mode === 'manual')
  pressed('auto', g.mode === 'auto')
  pressed('trafficToggle', g.traffic)
  stat('intent', locked ? 'Live at Teleop' : live ? 'Live · T' : 'Auto')
  stat('target', goal)
  stat('shoot', a.algae ? 'Shoot' : a.coral ? 'Score' : 'Algae')
  document
    .querySelectorAll<HTMLButtonElement>('[data-goal]')
    .forEach((b) => b.classList.toggle('on', b.dataset.goal === goal))
  stat(
    'simNote',
    live
      ? 'Hold G to fetch loose Coral and X to score. The robot lines itself up while you hold them.'
      : locked
        ? 'Live drive starts at Teleop. Turn traffic off to drive right away.'
        : 'The pilot compares every open Branch, every loose Coral and all staged Algae by points per second.',
  )
  const call = g.calls[0]
  el('foulBanner').hidden = !call || g.time - call.time > 3 || g.time < call.time
  if (call) stat('foulBanner', `${call.name} · ${call.rule} · +${call.points} ${call.to}`)
  const title = playing ? 'Pause match' : done ? 'Replay match' : 'Play match'
  if (play.ariaLabel !== title) {
    play.ariaLabel = title
    playback.publish(playing)
  }
  el('hands').hidden = done || reviewing || !live
}

async function start() {
  const scene = await createScene(el('scene'))
  el('loading').hidden = true
  play.disabled = false
  stat('speedLimit', atollLimits.maxSpeed + ' m/s')
  let camera: View = views.find((v) => v.toLowerCase() === query.get('view')) ?? 'Follow'
  // The trail follows the camera until someone picks a setting.
  let trailChosen = query.has('trail')
  function setView(view: View, watch = view === 'Orbit' ? 'free' : follow.value) {
    if (watch === 'free' && view !== 'Orbit') watch = '1414'
    follow.value = watch
    camera = view
    scene.setView(view, watch)
    if (!trailChosen) {
      const box = input('trailOn')
      box.checked = scene.layers.trail = robotViews.includes(view)
    }
    menu.active(watch === 'roam' ? undefined : view)
    update()
  }
  const menu = cameraMenu(views, stations, setView, (where) => {
    scene.pin(where)
    update()
  })
  follow.onchange = () => {
    setView(
      follow.value === 'free' ? 'Orbit' : camera === 'Orbit' ? 'Follow' : camera,
      follow.value,
    )
    follow.blur()
  }
  const subject = query.get('follow')
  setView(camera, subject && trafficOn && scene.subjects.includes(subject) ? subject : '1414')
  menu.activate(query.get('station'))
  scene.controls.addEventListener('start', () => {
    if (camera !== 'Orbit') setView('Orbit')
  })
  el('home').onclick = () => setView('Follow', '1414')
  cameraTools(scene.zoom)

  function panel(open: boolean, section = 'sim') {
    el('sim').hidden = section !== 'sim'
    el('telemetry').hidden = section !== 'telemetry'
    update()
    showPanel(open)
    scene.panel(open, matchMedia('(prefers-reduced-motion:reduce)').matches)
    document
      .querySelectorAll('nav button')
      .forEach((b) =>
        b.classList.toggle(
          'active',
          b.id === (open && section === 'telemetry' ? 'stats' : 'simulator'),
        ),
      )
    el('controls').querySelector('.panelBody')!.scrollTop = 0
  }
  el('telemetry').hidden = true
  el('panelToggle').onclick = () => panel(document.body.classList.contains('quiet'))
  el('stats').onclick = () => panel(true, 'telemetry')
  el('simulator').onclick = () => panel(false)

  for (const key of Object.keys(scene.layers) as (keyof typeof scene.layers)[]) {
    const box = input(key + 'On')
    if (query.has(key)) box.checked = query.get(key) !== '0'
    const sync = () => {
      scene.layers[key] = box.checked
      scene.refresh()
    }
    if (key === 'trail') box.addEventListener('input', () => (trailChosen = true))
    box.onchange = sync
    sync()
  }
  const links = () => {
    const url = new URL(location.href)
    url.searchParams.set('seed', String(game.seed))
    url.searchParams.set('side', game.side)
    url.searchParams.set('mode', game.mode)
    url.searchParams.set('traffic', String(Number(game.traffic)))
    el<HTMLAnchorElement>('repeatRun').href = url.href
    url.searchParams.delete('seed')
    el<HTMLAnchorElement>('shuffleRun').href = url.href
  }
  const startMatch = (next: Game2025) => {
    game = next
    driver = new Driver(game)
    reviewing = false
    releaseKeys()
    tape = new Recording(snapshot())
    seedBox.value = String(game.seed)
    for (const o of follow.options)
      if (/^[PR]\d$/.test(o.value)) o.hidden = o.disabled = !game.traffic
    if (!game.traffic && follow.selectedOptions[0]?.hidden) setView('Follow', '1414')
    links()
    scene.reset()
    update()
  }
  const reset = (seed = game.seed) => startMatch(makeGame(seed, game.mode))
  alliance.onchange = () => {
    reset()
    alliance.blur()
  }
  seedBox.onchange = () => {
    reset(Number(seedBox.value) >>> 0)
    seedBox.blur()
  }
  el('trafficToggle').onclick = () => {
    trafficOn = !trafficOn
    reset()
  }
  el('reset').onclick = () => reset()
  const mode = (live: boolean) => {
    if (reviewing) return
    game.mode = live ? 'manual' : 'auto'
    driver = new Driver(game)
    releaseKeys()
    links()
    tape.record(snapshot())
    scene.refresh()
    if (live && follow.value !== '1414') setView('Chase', '1414')
    update()
    if (live && innerWidth <= 800) panel(false)
  }
  el('liveMode').onclick = () => mode(true)
  el('auto').onclick = () => mode(false)
  document.querySelectorAll<HTMLButtonElement>('[data-goal]').forEach(
    (b) =>
      (b.onclick = () => {
        goal = b.dataset.goal as Goal
        update()
      }),
  )
  el('target').onclick = () => {
    goal = goals[(goals.indexOf(goal) + 1) % goals.length]
    update()
  }

  jump = (time) => {
    playing = false
    releaseKeys()
    cursor = Math.max(0, Math.min(tape.head.time, time))
    reviewing = cursor < tape.head.time
    scene.reset()
    for (let t = Math.max(0, cursor - trailSeconds); t < cursor; t += 1 / 30) scene.warm(tape.at(t))
    update()
  }
  document.querySelector<HTMLElement>('[data-control="seek"]')!.onpointerdown = () => {
    playing = false
    update()
  }
  seek.oninput = () => jump(Number(seek.value))
  el('back5').onclick = () => jump((reviewing ? cursor : tape.head.time) - 5)
  el('ahead5').onclick = () => jump(cursor + 5)
  el('goLive').onclick = () => jump(tape.head.time)
  const toggle = () => {
    if (!playing && !reviewing && game.phase === 'done') jump(0)
    playing = !playing
    update()
  }
  play.onclick = toggle
  el('scene').ondblclick = toggle

  function openGuide() {
    if (setup.open) return
    const resume = playing
    playing = false
    releaseKeys()
    closeMenus()
    update()
    setup.onclose = () => {
      playing = resume
      update()
    }
    setup.showModal()
  }
  el('help').onclick = el('keyboard').onclick = openGuide
  el('close').onclick = () => setup.close()
  window.addEventListener('blur', releaseKeys)

  const actions: Record<string, string> = {
    Space: 'play',
    KeyR: 'reset',
    ArrowLeft: 'back5',
    ArrowRight: 'ahead5',
    End: 'goLive',
    KeyJ: 'decisionsOn',
    KeyT: 'target',
    Backslash: 'panelToggle',
    KeyH: 'home',
    KeyN: 'driveOn',
    KeyV: 'bumpersOn',
    KeyK: 'zonesOn',
    KeyP: 'poseOn',
    KeyL: 'trailOn',
    Digit5: 'trafficToggle',
    Digit0: 'predictionsOn',
    Equal: 'plus',
    Minus: 'minus',
    Slash: 'keyboard',
  }
  window.addEventListener('keydown', (e) => {
    if (
      setup.open ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.defaultPrevented ||
      e.target instanceof HTMLSelectElement ||
      e.target === seedBox
    )
      return
    if (['Space', 'ArrowLeft', 'ArrowRight', 'End'].includes(e.code)) e.preventDefault()
    if (e.repeat) return
    if (e.code === 'Escape') {
      closeMenus()
      panel(false)
      return
    }
    if (e.code === 'Digit6') setView(views[(views.indexOf(camera) + 1) % views.length])
    if (e.code === 'KeyF' && e.shiftKey) {
      el('fullscreen').click()
      return
    }
    if (actions[e.code]) el(actions[e.code]).click()
    if (!reviewing) controller.press(e.code)
  })

  function inputs(pad: ReturnType<SoloPad['poll']>): DriverInput {
    const brake = gamepad.down(4)
    const u = brake ? 0 : axis('W', 'S') + vertical || pad?.forward || 0,
      w = brake ? 0 : axis('D', 'A') + horizontal || pad?.right || 0
    const { x, z } = scene.forward()
    const speed = atollLimits.maxSpeed / Math.max(1, Math.hypot(u, w))
    return {
      vx: (u * x - w * z) * speed,
      vz: (u * z + w * x) * speed,
      omega: brake ? 0 : (axis('E', 'Q') || pad?.turn || 0) * atollLimits.maxOmega * 0.6,
      goal,
      floor: held('F') || gamepad.down(0),
      fetch: held('G') || gamepad.down(2),
      align: held('Z') || gamepad.down(6),
      score: held('X') || gamepad.down(7),
      climb: held('C') || gamepad.down(1),
    }
  }
  // One simulated step of the live match, shared by playback and captures.
  function advance(seconds: number, pad?: ReturnType<SoloPad['poll']>) {
    for (let left = seconds; left > 1e-9; left -= 1 / 60) {
      if (game.phase === 'done') break
      const step = Math.min(1 / 60, left)
      game.step(step, game.liveDrive ? driver.command(inputs(pad)) : undefined)
    }
    tape.record(snapshot())
  }
  let last = performance.now(),
    finished = 0
  const fps = new FrameRate()
  function frame(now: number) {
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.12))
    last = now
    const pad = gamepad.poll(playing && !reviewing && game.liveDrive)
    if (gamepad.pressed(3)) el('target').click()
    if (playing && reviewing) {
      cursor = Math.min(cursor + dt * rate, tape.head.time)
      if (cursor >= tape.head.time) {
        reviewing = false
        playing = game.phase !== 'done'
      }
      update()
    } else if (playing) {
      if (game.phase !== 'done') {
        advance(dt * rate, pad)
        finished = 0
        update()
      } else if (!finished) {
        finished = now
        update()
      } else if (now - finished > 6000 && query.get('loop') !== '0') {
        // Hold the final score, then start the next seed.
        finished = 0
        matchNumber++
        startMatch(game.nextMatch())
      }
    }
    const text = fps.sample(now, scene.draw(displayed(), dt))
    if (text) stat('fps', text)
    requestAnimationFrame(frame)
  }
  startMatch(game)
  if (query.get('mode') === 'lab') panel(true, 'telemetry')

  if (query.get('capture') === '1') {
    // tools/2025/clip.mjs steps the match itself, one video frame at a time.
    document.body.classList.add('capture')
    Object.assign(window, {
      atoll: {
        skip(to: number) {
          scene.reset()
          while (game.time < to - 1e-6 && game.phase !== 'done') {
            game.step(1 / 60)
            if (game.time > to - trailSeconds) scene.warm(snapshot())
          }
          tape.record(snapshot())
          update()
          scene.draw(displayed(), 1 / 60)
        },
        frame(count = 1) {
          advance(count / 60)
          update()
          scene.draw(displayed(), count / 60)
          return game.time
        },
        view: setView,
        zoom: scene.zoom,
        scene: scene.scene,
        camera: scene.camera,
        renderer: scene.renderer,
      },
    })
    return
  }
  requestAnimationFrame(frame)
}
start().catch((e) => {
  stat('loading', 'Unable to load the simulator · ' + e.message)
  console.error(e)
})
