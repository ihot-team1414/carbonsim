import { driveController } from '../../../../shared/ui/controller'
import { readControls, idle } from '../../team/controls'
import { Session, type Snapshot } from '../../team/session'
import { preferences } from './controllerSettings'
import { devices } from './devices'
import { displayState, owned, type Room } from './room'
import { matchAudio } from './sound'
import { teamView } from '../../renderer/team/view'

export async function runTeam(room: Room, host: HTMLElement) {
  const controls = driveController('pressed')
  const audio = matchAudio()
  const seat = (role: number) => owned(room.state.read(), role)
  const { feedback, rumble, poll } = devices(seat)
  room.start()
  const view = await teamView(host)
  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.closest('[role=listbox],[role=option]')) return
    const { review, archive } = room.state.read()
    if (review) {
      if (e.code === 'Escape') return room.closeReplay()
      if (
        e.target instanceof HTMLSelectElement ||
        (e.target as HTMLElement)?.closest('[role=slider],button')
      )
        return
      if (e.code === 'Space') room.playback({ playing: !review.playing })
      else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight')
        room.playback({ time: review.time + (e.code === 'ArrowLeft' ? -5 : 5) })
      else return
      e.preventDefault()
      return
    }
    if (archive) {
      if (e.code === 'Escape') room.browse(false)
      return
    }
    if (e.code === 'Escape') {
      room.patch({ open: !room.state.read().open })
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
    if (room.state.read().open || (e.target as HTMLElement)?.closest('[role=slider]')) return
    if (e.code === 'Space' || e.code === 'ArrowDown') e.preventDefault()
    controls.press(e.code)
  })
  function neutral() {
    controls.clear()
    room.send(idle())
  }
  window.addEventListener('blur', neutral)
  window.addEventListener('gamepaddisconnected', neutral)
  let before = performance.now()
  let soundPad: 'keys' | 'xbox' | 'ps' = 'keys'
  setInterval(() => {
    const now = performance.now()
    const [driver, operator] = poll()
    soundPad = !driver
      ? 'keys'
      : /DualSense|PlayStation|PS5|054c|Wireless Controller/i.test(driver.id) &&
          !/Xbox/i.test(driver.id)
        ? 'ps'
        : 'xbox'
    const input = document.hidden
      ? idle()
      : readControls(controls.keys, driver, operator, preferences.read())
    room.tick(now, (now - before) / 1000, input)
    const { snapshot } = room.state.read()
    const enabled = rumble.checked && !document.hidden && !!snapshot?.running
    feedback[0](snapshot?.frame, seat(0), driver, enabled)
    feedback[1](snapshot?.frame, seat(1), operator, enabled)
    before = now
  }, 1000 / 60)

  let waiting: Snapshot | undefined
  function draw() {
    const { snapshot, followed, camera, review } = displayState(room.state.read())
    if (!snapshot) {
      // A guest can see the field before the first host packet. Keep this
      // render-only lineup out of the room's seat and scoring state.
      waiting ??= new Session().snapshot()
      view(waiting.frame, waiting.teams, 'field', followed, false)
      audio(undefined, false, followed, null, false, 'keys')
    } else {
      const { frame, running, teams, owners } = snapshot
      const call = frame.coach?.[+(followed >= 3)]?.calls[followed % 3]
      audio(
        review ? undefined : frame,
        running,
        followed,
        call,
        owners[2 * followed + 1] != null,
        soundPad,
      )
      // Guest extrapolation affects the renderer only, for at most one network interval.
      const lag =
        room.host || !running ? 0 : Math.min(0.05, (performance.now() - room.lastFrame) / 1000)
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
      view(visual, teams, camera, followed, running, call)
    }
    requestAnimationFrame(draw)
  }
  draw()
}
