import { store } from '../../../../shared/ui/store'
import { driveSetup, type DriveSetup } from '../../team/controls'

const key = 'carbon.team.drive'
type Preferences = DriveSetup & { rumble: boolean }
function load(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      translation: saved.translation === 'left' ? 'left' : 'right',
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

// Only publish identity and assignments when hardware or roles change. The
// physics loop samples the actual sticks directly from the Gamepad API.
export const controllers = store({
  choices: [] as [string, string][],
  assigned: [-1, -1],
  manual: false,
})
export function assign(role: number, index: number) {
  const state = controllers.read()
  const assigned = [...state.assigned]
  assigned[role] = index
  if (assigned[1 - role] === index) assigned[1 - role] = -1
  controllers.publish({ ...state, assigned, manual: true })
}

export function reconnect(pads: Gamepad[], primary: number) {
  const { choices, assigned: before, manual } = controllers.read()
  const assigned = before.map((index, role) => {
    const present = pads.some((p) => p.index === index)
    if (manual || pads.length < choices.length) return present ? index : -1
    if (pads.length > 1 && present) return index
    return pads[role === primary ? 0 : 1]?.index ?? -1
  })
  if (assigned[0] >= 0 && assigned[0] === assigned[1]) {
    assigned[1 - primary] = pads.find((p) => p.index !== assigned[primary])?.index ?? -1
  }
  controllers.publish({
    choices: pads.map((p) => [String(p.index), 'Pad ' + (p.index + 1) + ' · ' + p.id]),
    assigned,
    manual,
  })
}
