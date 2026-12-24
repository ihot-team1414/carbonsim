// Connects the game to the page: inputs, the frame loop, the score and the menu.
// URL options: ?seed=5 &side=red &traffic=0 &mode=manual &view=field &speed=2 &paused=1
import { playbackRates, runSeed, showStat } from '../../../shared/ui'
import { cameraMenu, cameraTools, installChrome } from '../../../shared/ui/chrome'
import { driveController } from '../../../shared/ui/controller'
import { SoloPad } from '../../../shared/ui/gamepad'
import { playback } from '../../../shared/ui/Playback'
import { score } from '../../../shared/ui/Scoreboard'
import { FrameRate } from '../../../shared/view/camera'
import { limits } from '../drivetrain'
import { other } from '../field'
import { Game__YEAR__ } from '../game'
import { createScene, stations, views, type View } from '../renderer/scene'
import type { Command } from '../robot'

const el = (id: string) => document.getElementById(id)!
const box = (id: string) => el(id) as HTMLInputElement
const query = new URLSearchParams(location.search)
const rates = [...playbackRates, 4]
let rate = rates.find((r) => r === Number(query.get('speed'))) ?? 1
installChrome(rate, rates, (r) => (rate = r))

let playing = query.get('paused') !== '1'
let game = new Game__YEAR__({
  seed: runSeed(query),
  side: query.get('side') === 'red' ? 'red' : 'blue',
  mode: query.get('mode') === 'manual' ? 'manual' : 'auto',
  traffic: query.get('traffic') !== '0',
})
const scene = createScene(el('scene'))
el('loading').hidden = true

const phases = { auto: 'Auto', teleop: 'Teleop', done: 'Final' }
function update() {
  const { side, phase, mode, traffic, robots } = game
  const { body, intake } = robots[0]
  document.body.classList.toggle('red', side === 'red')
  score({
    label: phases[phase],
    remaining: game.remaining,
    side,
    total: game.score(side),
    values: { away: traffic ? game.score(other(side)) : undefined },
  })
  const doing = mode === 'manual' ? 'You are driving' : game.pilots[0].label
  showStat(el('action'), phase === 'done' ? 'Match complete' : doing)
  const aboard = intake.held ? ` · ${intake.held.kind.name} aboard` : ''
  showStat(el('detail'), Math.hypot(body.vx, body.vz).toFixed(1) + ' m/s' + aboard)
  box('manual').checked = mode === 'manual'
  box('red').checked = side === 'red'
  box('traffic').checked = traffic
  playback.publish(playing)
}
function begin(next: Game__YEAR__) {
  game = next
  update()
}
const restart = () =>
  begin(
    new Game__YEAR__({
      seed: game.seed,
      side: box('red').checked ? 'red' : 'blue',
      mode: game.mode,
      traffic: box('traffic').checked,
    }),
  )
function drive(mode: 'auto' | 'manual') {
  game.mode = mode
  update()
}
box('manual').onchange = () => drive(box('manual').checked ? 'manual' : 'auto')
box('red').onchange = box('traffic').onchange = el('reset').onclick = restart
el('play').onclick = () => {
  playing = !playing
  update()
}

let view: View = 'Follow'
function setView(next: View) {
  view = next
  scene.setView(next)
  menu.active(next)
}
const menu = cameraMenu(views, stations, setView, scene.pin)
setView(views.find((v) => v.toLowerCase() === query.get('view')) ?? 'Follow')
menu.activate(query.get('station'))
cameraTools(scene.zoom)
scene.controls.addEventListener('start', () => view === 'Orbit' || setView('Orbit'))
el('home').onclick = () => setView('Follow')

const pad = new SoloPad()
const { press, held, axis, clear } = driveController('active')
const buttons: Record<string, string> = {
  Space: 'play',
  KeyR: 'reset',
  KeyH: 'home',
  Equal: 'plus',
  Minus: 'minus',
}
window.addEventListener('blur', clear)
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement || e.ctrlKey || e.metaKey || e.altKey || e.repeat)
    return
  if (e.code === 'Digit6') setView(views[(views.indexOf(view) + 1) % views.length])
  if (buttons[e.code]) {
    e.preventDefault()
    el(buttons[e.code]).click()
  }
  // Any driving key takes over from the autopilot.
  if (!/^Key[WASDQEX]$/.test(e.code)) return
  press(e.code)
  if (game.mode === 'auto') drive('manual')
})

/** Sticks and keys steer relative to the camera, like a driver behind the glass. */
function command(sticks: ReturnType<SoloPad['poll']>): Command {
  const free = pad.down(4) ? 0 : 1
  const u = free * (axis('W', 'S') || sticks?.forward || 0),
    w = free * (axis('D', 'A') || sticks?.right || 0),
    turn = free * (axis('E', 'Q') || sticks?.turn || 0)
  const { x, z } = scene.forward()
  const speed = limits.maxSpeed / Math.max(1, Math.hypot(u, w))
  return {
    vx: (u * x - w * z) * speed,
    vz: (u * z + w * x) * speed,
    omega: 0.6 * turn * limits.maxOmega,
    release: held('X') || pad.down(7),
  }
}

const fps = new FrameRate()
let last = performance.now(),
  finished = 0
function frame(now: number) {
  const seconds = Math.max(0, Math.min((now - last) / 1000, 0.12))
  last = now
  const sticks = pad.poll(playing)
  if (sticks && game.mode === 'auto' && Math.hypot(sticks.forward, sticks.right, sticks.turn) > 0.2)
    drive('manual')
  if (playing && game.phase !== 'done') {
    game.step(seconds * rate, command(sticks))
    finished = now
    update()
    // Hold the final score for a moment, then start the next match.
  } else if (playing && now - finished > 6000) begin(game.nextMatch())
  const text = fps.sample(now, scene.draw(game, seconds))
  if (text) showStat(el('fps'), text)
  requestAnimationFrame(frame)
}
update()
requestAnimationFrame(frame)
