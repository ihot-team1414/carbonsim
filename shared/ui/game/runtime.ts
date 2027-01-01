import { MatchSession, neutral, type GameFrame, type Season } from '../../game'
import { loadPhysics } from '../../physics/rigid'
import { gameScene, type GameCamera } from '../../view/gameScene'
import { gameControls } from './controls'
import { store } from '../store'

export type Mode = 'drive' | 'auto'
const maxElapsed = 0.15 // wall seconds
const cameras: GameCamera[] = ['Field', 'Follow', 'Overhead', 'Close']
export const speeds = [0.25, 0.5, 1, 2, 4]
export type Display = {
  mode: Mode | 'menu'
  seed: number
  speed: number
  camera: GameCamera
  running: boolean
  replay: boolean
  final: boolean
  skipping: boolean
  live: number
  time: number
  remaining: number
  score: GameFrame['score']
  selection?: string
  driver: { x: number; z: number; yaw: number }
  count: number
  lineup: string
}

const normalizedSeed = (seed: number) =>
  Number.isSafeInteger(seed) && seed >= 0 && seed <= 0x7fffffff ? seed : 0

/** The only wall clock in the match. Camera movement remains live during
 * pause. Slow frames spend whole solver ticks and keep the fractional tick. */
export async function runSeason(season: Season, host: HTMLElement) {
  const query = new URLSearchParams(location.search)
  const asked = query.get('mode')
  let mode: Display['mode'] = asked === 'drive' || asked === 'auto' ? asked : 'menu'
  let seed = query.has('seed')
    ? normalizedSeed(Number(query.get('seed')))
    : crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff
  let speed = speeds.find((v) => v === Number(query.get('speed'))) ?? 1
  const defaultCamera = () => (mode === 'drive' ? ('Follow' as const) : ('Field' as const))
  let camera: GameCamera =
    cameras.find((c) => c.toLowerCase() === query.get('camera')) ?? defaultCamera()
  const autoEnd = season.autoSeconds ?? 0
  const pilot = gameControls(season)
  let running = mode !== 'menu' && query.get('paused') !== '1'
  // Fast-forward counts down whole ticks. Live play carries fractional ticks.
  let replay: number | undefined, skip: number | undefined
  let last = 0,
    carry = 0,
    updateTime = 0
  await loadPhysics()
  const create = () => new MatchSession(season, { seed, auto: mode !== 'drive' })
  let session = create(),
    frame = session.frame()
  function lineup() {
    const { sides } = session.match
    const blue = sides.filter((side) => side === 'blue').length
    return blue === sides.length
      ? blue === 1
        ? 'Solo'
        : blue + ' robots'
      : blue + ' vs ' + (sides.length - blue)
  }
  function snapshot(): Display {
    const { x, z, yaw } = frame.robots[0].chassis
    return {
      mode,
      seed,
      speed,
      camera,
      running,
      replay: replay !== undefined,
      final: session.done && replay === undefined,
      skipping: skip !== undefined,
      live: replay === undefined ? frame.time : session.time,
      time: frame.time,
      remaining: frame.remaining,
      score: frame.score,
      selection: replay === undefined ? pilot.selection : undefined,
      driver: { x, z, yaw },
      count: frame.pieces.length,
      lineup: lineup(),
    }
  }
  const state = store(snapshot())
  const view = () => (mode === 'menu' ? 'Menu' : camera)
  const scene = await gameScene(host, season, session.match, frame, view(), mode === 'drive')
  function publish() {
    state.publish(snapshot())
  }
  function show(seek = true) {
    frame = session.frame(replay)
    scene.show(frame, view(), mode === 'drive', seek)
    if (seek) publish()
  }
  function disarm() {
    pilot.clear()
    skip = undefined
    running = false
    last = carry = 0
  }
  function start(next: Display['mode'], layout = seed) {
    disarm()
    pilot.clear(true)
    mode = next
    seed = normalizedSeed(layout)
    camera = defaultCamera()
    speed = 1
    replay = undefined
    const old = session
    session = create()
    old.dispose()
    scene.roster(session.match)
    running = mode !== 'menu'
    show()
    scene.aim()
    const url = new URL(location.href)
    for (const key of ['paused', 'speed', 'camera']) url.searchParams.delete(key)
    if (mode === 'menu') url.searchParams.delete('mode')
    else url.searchParams.set('mode', mode)
    url.searchParams.set('seed', String(seed))
    // A file: document can be denied history access by its browser.
    try {
      history.replaceState(null, '', url)
    } catch {}
  }
  function seek(time?: number) {
    disarm()
    replay = time === undefined || time >= session.time ? undefined : Math.max(0, time)
    show()
  }
  function pause() {
    disarm()
    // Physics can finish between draws. Freeze the actual last tick.
    if (replay === undefined && frame.time !== session.time) show(false)
    publish()
  }
  function toggle() {
    if (mode === 'menu') return
    if (running) {
      pause()
      return
    }
    if (session.done && replay === undefined) seek(0)
    running = true
    last = 0
    publish()
  }
  function nextCamera() {
    camera = cameras[(cameras.indexOf(camera) + 1) % cameras.length]
    show()
  }
  function pick(index: number) {
    if (mode !== 'drive' || replay !== undefined || session.done) return
    pilot.select(index)
    publish()
  }
  function fastForward(to: number) {
    const ticks = Math.round((Math.min(to, season.duration) - session.time) / session.dt)
    if (replay !== undefined || ticks <= 0) return
    pilot.clear()
    skip = ticks
    running = true
    carry = last = 0
    publish()
  }
  const active = () =>
    mode !== 'menu' && !document.hidden && !document.querySelector('dialog[open]')
  // Schedule at most one physics task. Give the browser a chance to handle
  // input and paint between expensive ticks, even during fast-forward.
  const jobs = new MessageChannel()
  let queued = false
  let motion: ReturnType<typeof pilot.pad.poll>
  function schedule() {
    if (queued || (skip === undefined && carry < 1)) return
    queued = true
    jobs.port2.postMessage(null)
  }
  jobs.port1.onmessage = () => {
    queued = false
    if (!running || replay !== undefined || !active()) return
    // Fast-forward can spend longer per task. Check after each complete
    // tick so only one expensive tick can overrun the budget.
    const deadline = performance.now() + (skip === undefined ? 8 : 24)
    while (skip !== undefined || carry >= 1) {
      const drive =
        skip === undefined &&
        mode === 'drive' &&
        Math.round((autoEnd - session.time) / session.dt) <= 0
      session.advance(1, drive ? pilot.sample(scene.heading(), motion) : neutral)
      if (session.done) {
        pause()
        return
      }
      if (skip === undefined) carry--
      else if (--skip === 0) {
        skip = undefined
        last = carry = 0
      }
      if (performance.now() >= deadline) break
    }
    schedule()
  }
  function step(wallSeconds: number) {
    if (replay !== undefined) {
      replay += wallSeconds * speed
      if (replay >= session.time) {
        replay = undefined
        pause()
        return false
      }
      return true
    }
    if (skip === undefined) {
      carry += (wallSeconds * speed) / session.dt
      // Retain at most one slow frame of debt plus the fractional tick.
      const limit = Math.ceil((maxElapsed * speed) / session.dt)
      if (carry >= limit + 1) carry = limit + (carry % 1)
    }
    schedule()
    return frame.time !== session.time
  }
  function animate(now: number) {
    const elapsed = last ? Math.max(0, Math.min(maxElapsed, (now - last) / 1000)) : 0
    last = now
    const enabled = active()
    const pad = pilot.pad
    motion = pad.poll(enabled)
    if (pad.pressed(9)) toggle()
    if (pad.pressed(8)) nextCamera()
    if (
      mode === 'drive' &&
      replay === undefined &&
      !session.done &&
      (pad.pressed(4) || pad.pressed(5))
    ) {
      pilot.cycle(pad.pressed(4) ? -1 : 1)
      // Selecting a pose while paused queues the command for the next tick.
      // Reflect the choice immediately, just like keyboard and touch.
      publish()
    }
    if (enabled && running && step(elapsed)) {
      show(false)
      if (now - updateTime >= 1000 / 24) {
        publish()
        updateTime = now
      }
    }
    scene.draw()
    requestAnimationFrame(animate)
  }
  addEventListener('blur', () => pilot.clear())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && running) pause()
  })
  addEventListener('keyup', (e) => pilot.key(e.code, false))
  addEventListener('keydown', (e) => {
    if (
      mode === 'menu' ||
      e.metaKey ||
      e.altKey ||
      e.ctrlKey ||
      document.querySelector('dialog[open]')
    )
      return
    const target = e.target as HTMLElement
    if (target.matches('input, select, textarea') && e.code !== 'Escape' && e.code !== 'KeyP')
      return
    if (e.code === 'Space' && target.matches('button:focus-visible,a:focus-visible')) return
    if (e.code === 'Space') e.preventDefault()
    if (mode === 'drive' && pilot.key(e.code, true)) {
      e.preventDefault()
      return
    }
    if (e.repeat) return
    if (e.code === 'KeyP' || e.code === 'Escape') toggle()
    else if (e.code === 'KeyC') nextCamera()
    else if (e.code === 'KeyR') scene.aim()
    else if (/^Digit[1-9]$/.test(e.code)) pick(Number(e.code.at(-1)) - 1)
  })
  requestAnimationFrame(animate)
  return {
    state,
    start,
    seek,
    toggle,
    pause,
    nextCamera,
    pick,
    stick: pilot.stick,
    touch: pilot.touch,
    skipAuto: () => fastForward(autoEnd),
    finish: () => fastForward(season.duration),
    rate(next: number) {
      if (speeds.includes(next)) speed = next
      publish()
    },
    recenter: scene.aim,
  }
}
export type GameRuntime = Awaited<ReturnType<typeof runSeason>>
