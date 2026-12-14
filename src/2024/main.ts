import { FrameRate } from '../../shared/view/camera'
import { defaultLimits } from '../../shared/physics'
import './style.css'
import {
  scoreBug,
  secondsText,
  playbackRates,
  runSeed,
  seasonLink,
  showStat,
} from '../../shared/ui'
import {
  cameraTools,
  closeMenus,
  installChrome,
  mountTools,
  showPanel,
} from '../../shared/ui/chrome'
import { icon } from '../../shared/ui/icons'
import { Game2024, type Aim } from './game'
import { createScene, views, type View } from './scene'

mountTools()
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
const seed = runSeed(query),
  rates = [...playbackRates, 4]
let rate = rates.find((r) => r === Number(query.get('speed'))) ?? 1
installChrome(rate, rates, (r) => (rate = r))
seasonLink(el('nextSeason'), '2023 Charged Up', '../', 'Arm Lab.html')
const traffic = input('trafficOn'),
  alliance = el<HTMLSelectElement>('alliance')
const play = el<HTMLButtonElement>('play'),
  boost = el<HTMLButtonElement>('boost'),
  setup = el<HTMLDialogElement>('setup')
alliance.value = query.get('side') === 'red' ? 'red' : 'blue'
traffic.checked = query.get('traffic') !== '0'
stat('speedLimit', defaultLimits.maxSpeed + ' m/s')
const makeGame = () =>
  new Game2024({
    seed,
    side: alliance.value === 'red' ? 'red' : 'blue',
    mode: query.get('mode') === 'manual' ? 'manual' : 'auto',
    traffic: traffic.checked,
  })
let game = makeGame(),
  playing = false,
  goal: Aim = 'speaker',
  amplify = false
game.autoAmplify = query.get('timing') !== 'manual'
const aims: Aim[] = ['speaker', 'amp', 'pass']
const keys = new Set<string>()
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
const commands = document.querySelectorAll<HTMLButtonElement>('[data-key]')
for (const btn of commands) {
  const key = btn.dataset.key!
  btn.onpointerdown = (e) => {
    btn.setPointerCapture(e.pointerId)
    keys.add(key)
    btn.classList.add('active')
  }
  btn.onlostpointercapture = () => {
    keys.delete(key)
    btn.classList.remove('active')
  }
}
function releaseKeys() {
  keys.clear()
  releaseStick()
  commands.forEach((b) => b.classList.remove('active'))
}
const shortcuts = [
  [
    'Live drive',
    [
      ['W A S D', 'Move relative to camera'],
      ['Q E', 'Turn'],
      ['F', 'Intake'],
      ['T', 'Cycle Speaker, Amp, Pass'],
      ['Z', 'Aim'],
      ['X', 'Aim and shoot or pass'],
      ['C', 'Climb'],
    ],
  ],
  [
    'Match',
    [
      ['Space', 'Play or pause'],
      ['R', 'Restart'],
      ['M', 'Manual amp timing'],
      ['B', 'Amplify'],
      ['5', 'Practice traffic'],
      ['Dbl-click', 'Play or pause'],
      ['\\', 'Driver station'],
    ],
  ],
  [
    'Camera',
    [
      ['6', 'Next view'],
      ['I', 'Intake camera'],
      ['H', 'Follow 1414'],
      ['+ −', 'Zoom'],
      ['L', 'Mechanism labels'],
      ['N P', 'Drive and Note paths'],
      ['0', 'Traffic predictions'],
      ['V', 'Match bumpers'],
      ['Shift F', 'Fullscreen'],
    ],
  ],
] as const
el('article').innerHTML = shortcuts
  .map(
    ([title, items]) =>
      '<div class="shortcutGroup"><h3>' +
      title +
      '</h3>' +
      items
        .map(([key, label]) => '<div class="shortcut">' + label + '<kbd>' + key + '</kbd></div>')
        .join('') +
      '</div>',
  )
  .join('')
const metricRows = (id: string, labels: string[]) => {
  el(id).innerHTML = labels
    .map((label) => '<div class="row"><span>' + label + '</span><b></b></div>')
    .join('')
  const values = el(id).querySelectorAll('b')
  return (...data: (string | number)[]) =>
    data.forEach((value, i) => showStat(values[i], String(value)))
}
const metrics = metricRows('metrics', [
  'Notes scored',
  'Boosted Speaker',
  'Amplified runs',
  'Last run · shot times',
  '1414 passes',
  'Teammate passes',
  'Notes staged',
  'Last cycle',
  'Average cycle',
  'Endgame',
])
const readings = metricRows('readings', [
  'Drivetrain',
  'Yaw rate',
  'Shooter pitch',
  'Exit speed',
  'Flight time',
  'Note',
])
const score = scoreBug()
const targets = document.querySelectorAll<HTMLButtonElement>('[data-aim]')
function update() {
  const m = game.match,
    c = m.counts,
    live = game.mode === 'manual',
    done = m.phase === 'done'
  const speed = Math.hypot(game.robot.vx, game.robot.vz).toFixed(1)
  const times = game.credits,
    n = times.length
  const avg = n > 1 ? (times[n - 1] - times[0]) / (n - 1) : undefined
  const last = n > 1 ? times[n - 1] - times[n - 2] : undefined
  stat('phase', { auto: 'Auto', teleop: 'Teleop', endgame: 'Endgame', done: 'Final' }[m.phase])
  score(m.remaining, m.score, avg, last)
  stat('speaker', c.speaker + c.autoSpeaker + c.amplified)
  stat('amp', c.amp + c.autoAmp)
  stat('charge', m.charge + ' / 2')
  stat('gridLabel', m.amplified ? 'Amplified · ' + m.ampShotsLeft + ' left' : 'Crescendo · 2024')
  stat(
    'gridPoints',
    m.amplified
      ? m.ampRemaining.toFixed(1) + 's'
      : done
        ? 'Final score'
        : m.charge === 2
          ? 'Amp ready'
          : game.autoAmplify
            ? 'Auto timing'
            : 'Manual timing',
  )
  el('gridTotal').classList.toggle('boosted', m.amplified)
  stat(
    'action',
    done ? 'Match complete' : !game.time ? (live ? 'Live drive' : 'Auto cycle') : game.action,
  )
  stat(
    'detail',
    done
      ? 'Play again'
      : game.ready
        ? 'Ready · ' + game.target
        : game.speed > 0.1
          ? Math.round((game.pitch * 180) / Math.PI) + '° · ' + game.speed.toFixed(1) + ' m/s'
          : game.held
            ? 'Note aboard'
            : speed + ' m/s',
  )
  const title = playing ? 'Pause match' : done ? 'Replay match' : 'Play match'
  if (play.ariaLabel !== title) {
    play.ariaLabel = title
    play.innerHTML = icon(playing ? 'Pause' : 'Play')
  }
  if (el('hands').hidden !== (done || !live)) el('hands').hidden = done || !live
  const unavailable = m.charge < 2 || m.phase === 'auto' || done || m.amplified
  if (boost.disabled !== unavailable) boost.disabled = unavailable
  const target = live ? goal : game.target
  stat('target', goal[0].toUpperCase() + goal.slice(1))
  stat('shoot', goal === 'pass' ? 'Pass' : 'Shoot')
  stat('intent', live ? 'Live · T' : 'Auto')
  targets.forEach((btn) => btn.classList.toggle('on', btn.dataset.aim === target))
  pressed('liveMode', live)
  pressed('auto', !live)
  pressed('timing', !game.autoAmplify)
  pressed('trafficToggle', game.traffic)
  stat(
    'simNote',
    live
      ? 'Hold F to collect. Hold X to ' +
          (goal === 'pass'
            ? 'pass to the marked staging spot.'
            : 'aim and shoot at the ' + goal + '.')
      : game.autoAmplify
        ? 'Score twice in the Amp. Auto waits for nearby Notes, then starts a 10-second boost for up to four Speaker shots.'
        : 'After two Amp scores, press B anytime in Teleop. Aim for four Speaker shots in 10 seconds.',
  )
  metrics(
    n,
    c.amplified,
    m.windows.map((w) => w.shots.length).join(' · ') || '—',
    m.lastWindow?.shots.map((t) => t.toFixed(1) + 's').join('  ') || '—',
    game.passes,
    game.supplyPasses,
    game.staged,
    secondsText(last),
    secondsText(avg),
    m.endgame,
  )
  readings(
    speed + ' / ' + defaultLimits.maxSpeed + ' m/s',
    (Math.round(game.robot.omega * 10) / 10).toFixed(1) + ' / ' + defaultLimits.maxOmega + ' rad/s',
    Math.round((game.pitch * 180) / Math.PI) + '°',
    game.speed.toFixed(1) + ' m/s',
    game.solution.time.toFixed(2) + 's',
    game.held?.state ?? 'Empty',
  )
}
async function start() {
  const scene = await createScene(el('scene'))
  el('loading').hidden = true
  play.disabled = false
  let camera: View = views.find((v) => v.toLowerCase() === query.get('view')) ?? 'Follow'
  const follow = el<HTMLSelectElement>('follow')
  for (const [i, name] of scene.subjects.entries())
    follow.add(new Option('Follow ' + name, String(i)))
  function setView(view: View, watch = view === 'Orbit' ? 'free' : '1414') {
    follow.value = watch
    camera = view
    scene.setView(view, watch)
    el('view').title = view + ' · Camera, layers and help'
    for (const button of el('views').children)
      button.classList.toggle('on', watch !== 'roam' && button.textContent === view)
  }
  for (const v of views) {
    const b = document.createElement('button')
    b.textContent = v
    b.onclick = () => {
      setView(v)
      closeMenus()
      el('view').focus()
    }
    el('views').append(b)
  }
  follow.onchange = () => {
    setView(follow.value === 'free' ? 'Orbit' : 'Follow', follow.value)
    follow.blur()
  }
  setView(camera)
  scene.controls.addEventListener('start', () => {
    if (camera !== 'Orbit') setView('Orbit')
  })
  el('home').onclick = () => setView('Follow')
  cameraTools(scene.zoom)
  el('fullscreen').title = 'Fullscreen (Shift + F)'
  function panel(open: boolean, section = 'sim') {
    showPanel(open)
    scene.panel(open, matchMedia('(prefers-reduced-motion:reduce)').matches)
    document
      .querySelectorAll('nav button')
      .forEach((b) =>
        b.classList.toggle(
          'active',
          b.id === (open ? (section === 'sim' ? 'strategy' : 'stats') : 'simulator'),
        ),
      )
    el('controls').querySelector('.panelBody')!.scrollTop =
      section === 'sim' ? 0 : el(section).offsetTop
  }
  el('panelToggle').onclick = () => panel(document.body.classList.contains('quiet'))
  el('strategy').onclick = () => panel(true)
  el('stats').onclick = () => panel(true, 'telemetry')
  el('simulator').onclick = () => panel(false)
  input('bumpersOn').checked = query.get('bumpers') !== '0'
  for (const key of Object.keys(scene.layers) as (keyof typeof scene.layers)[]) {
    const control = input(key + 'On')
    const sync = () => {
      scene.layers[key] = control.checked
      el('labels').hidden = !scene.layers.labels
      document.body.classList.toggle('lab', scene.layers.labels)
      scene.refresh()
    }
    control.onchange = sync
    sync()
  }
  const setupLinks = () => {
    const url = new URL(location.href)
    url.searchParams.set('seed', String(seed))
    url.searchParams.set('side', game.side)
    url.searchParams.set('mode', game.mode)
    url.searchParams.set('traffic', String(Number(game.traffic)))
    url.searchParams.set('timing', game.autoAmplify ? 'auto' : 'manual')
    el<HTMLAnchorElement>('repeatRun').href = url.href
    url.searchParams.delete('seed')
    el<HTMLAnchorElement>('shuffleRun').href = url.href
  }
  const reset = () => {
    playing = amplify = false
    releaseKeys()
    goal = 'speaker'
    game = Object.assign(makeGame(), { mode: game.mode, autoAmplify: game.autoAmplify })
    document.body.classList.toggle('red', game.side === 'red')
    for (const o of follow.options)
      if (Number.isInteger(Number(o.value)) && o.value !== '1414') o.hidden = !game.traffic
    if (!game.traffic && follow.selectedOptions[0]?.hidden) setView('Follow')
    setupLinks()
    scene.reset()
    update()
  }
  traffic.onchange = reset
  alliance.onchange = () => {
    reset()
    alliance.blur()
  }
  el('trafficToggle').onclick = () => traffic.click()
  el('reset').onclick = reset
  const mode = (live: boolean) => {
    game.mode = live ? 'manual' : 'auto'
    releaseKeys()
    setupLinks()
    scene.refresh()
    update()
    if (live && follow.value !== '1414' && follow.value !== 'free') setView('Follow')
    if (live && innerWidth <= 800) panel(false)
  }
  el('liveMode').onclick = () => mode(true)
  el('auto').onclick = () => mode(false)
  targets.forEach(
    (btn) =>
      (btn.onclick = () => {
        goal = btn.dataset.aim as Aim
        mode(true)
      }),
  )
  const toggle = () => {
    if (game.match.phase === 'done') reset()
    playing = !playing
    update()
  }
  play.onclick = toggle
  el('scene').ondblclick = toggle
  el('target').onclick = () => {
    const live = game.mode === 'manual'
    goal = aims[(aims.indexOf(live ? goal : game.target) + 1) % aims.length]
    if (!live) mode(true)
    else {
      scene.refresh()
      update()
    }
  }
  el('timing').onclick = () => {
    game.autoAmplify = !game.autoAmplify
    setupLinks()
    update()
  }
  boost.onclick = () => {
    amplify = true
    if (!playing) toggle()
  }
  el('help').onclick = el('keyboard').onclick = () => {
    playing = false
    releaseKeys()
    closeMenus()
    update()
    setup.showModal()
  }
  el('close').onclick = () => setup.close()
  window.addEventListener('blur', releaseKeys)
  const actions: Record<string, string> = {
    Space: 'play',
    KeyR: 'reset',
    KeyT: 'target',
    KeyB: 'boost',
    KeyM: 'timing',
    Backslash: 'panelToggle',
    KeyH: 'home',
    KeyL: 'labelsOn',
    KeyP: 'traceOn',
    KeyN: 'driveOn',
    KeyV: 'bumpersOn',
    Digit5: 'trafficOn',
    Digit0: 'predictionsOn',
    Equal: 'plus',
    Minus: 'minus',
    Slash: 'keyboard',
  }
  window.addEventListener('keydown', (e) => {
    if (setup.open || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLSelectElement)
      return
    if (e.code === 'Space') e.preventDefault()
    if (e.repeat) return
    if (e.code === 'Escape') {
      closeMenus()
      panel(false)
      return
    }
    if (e.code === 'KeyI') setView('Intake')
    if (e.code === 'Digit6') setView(views[(views.indexOf(camera) + 1) % views.length])
    if (e.code === 'KeyF' && e.shiftKey) {
      el('fullscreen').click()
      return
    }
    if (actions[e.code]) el(actions[e.code]).click()
    keys.add(e.code)
  })
  window.addEventListener('keyup', (e) => keys.delete(e.code))
  const held = (k: string) => keys.has('Key' + k)
  const axis = (a: string, b: string) => Number(held(a)) - Number(held(b))
  let last = performance.now()
  const fps = new FrameRate()
  function frame(now: number) {
    const dt = Math.max(0, Math.min((now - last) / 1000, 0.12))
    last = now
    if (playing) {
      const u = axis('W', 'S') + vertical,
        w = axis('D', 'A') + horizontal
      const { x, z } = scene.forward()
      const speed = defaultLimits.maxSpeed / Math.max(1, Math.hypot(u, w))
      const before = game.time
      game.step(dt * rate, {
        vx: (u * x - w * z) * speed,
        vz: (u * z + w * x) * speed,
        omega: axis('E', 'Q') * defaultLimits.maxOmega,
        aim: held('Z') || held('X'),
        shoot: held('X'),
        target: goal,
        intake: held('F'),
        amplify,
        climb: held('C'),
      })
      if (game.time > before) amplify = false
      if (game.match.phase === 'done') playing = false
      update()
    }
    const rateText = fps.sample(now, scene.draw(game, dt, goal))
    if (rateText) stat('fps', rateText)
    requestAnimationFrame(frame)
  }
  reset()
  requestAnimationFrame(frame)
}
start().catch((e) => {
  stat('loading', 'Unable to load the simulator · ' + e.message)
  console.error(e)
})
