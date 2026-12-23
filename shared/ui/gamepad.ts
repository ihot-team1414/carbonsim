import { driveSetup, sticks, type DriveSetup } from '../sim/gamepad'
import { store } from './store'

export function connectedPads() {
  try {
    return Array.from(navigator.getGamepads?.() ?? []).filter(
      (v): v is Gamepad => !!v && v.connected,
    )
  } catch {
    // A browser policy can block gamepads. Keep keyboard and touch controls live.
    return []
  }
}

const key = 'carbon.team.drive'
type Preferences = DriveSetup & { rumble: boolean }
function load(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      translation:
        saved.translation === 'left'
          ? 'left'
          : saved.translation === 'right'
            ? 'right'
            : driveSetup.translation,
      curve: saved.curve === 'linear' ? 'linear' : 'cubic',
      invertRotation: saved.invertRotation === true,
      rumble: saved.rumble !== false,
    }
  } catch {
    return { ...driveSetup, rumble: true }
  }
}

export const preferences = store(load())
export function configure(change: Partial<Preferences>) {
  const next = { ...preferences.read(), ...change }
  preferences.publish(next)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    /* Current session only. */
  }
}

// A held action must not fire again after a planned move, a camera change,
// or a return from the background. Sample button edges even while disarmed.
export const soloDevice = store('')
export class SoloPad {
  private id = ''
  private index = -1
  private previous = 0
  private buttons = 0
  private edges = 0
  /** Up and down on the stick that turns the robot, which driving leaves free. */
  spare = 0
  poll(active: boolean) {
    const pads = connectedPads()
    const pad =
      pads.find((p) => p.index === this.index && p.id === this.id) ??
      pads.find((p) => p.id === this.id) ??
      pads[0]
    soloDevice.publish(pad ? 'Pad ' + (pad.index + 1) : '')
    let buttons = 0
    pad?.buttons.forEach((b, i) => {
      if (b.pressed) buttons |= 1 << i
    })
    if (pad?.index !== this.index || pad?.id !== this.id) this.previous = buttons
    this.id = pad?.id ?? ''
    this.index = pad?.index ?? -1
    const enabled = active && !document.hidden && !!pad
    this.buttons = enabled ? buttons : 0
    this.edges = this.buttons & ~this.previous
    this.previous = buttons
    const turning = preferences.read().translation === 'left' ? 2 : 0
    this.spare = enabled ? (pad.axes[turning + 1] ?? 0) : 0
    return enabled ? sticks(pad.axes, preferences.read()) : undefined
  }
  down(index: number) {
    return !!(this.buttons & (1 << index))
  }
  pressed(index: number) {
    return !!(this.edges & (1 << index))
  }
}
