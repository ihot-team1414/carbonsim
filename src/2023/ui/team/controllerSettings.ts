import { store } from '../../../../shared/ui/store'
export { configure, preferences } from '../../../../shared/ui/gamepad'

type Device = Pick<Gamepad, 'id' | 'index'>
type Roles = (Device | null)[]
const key = 'carbon.team.pads'
function remembered(): Roles | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      Array.isArray(saved) &&
      saved.length === 2 &&
      saved.every(
        (p) =>
          p === null || (typeof p?.id === 'string' && Number.isInteger(p.index) && p.index >= 0),
      )
    )
      return saved
  } catch {
    // Storage is optional.
  }
}

// Keep requested devices separate from the pads connected this frame.
// A missing device produces neutral input without clearing its assignment.
export const controllers = store({
  choices: [] as [string, string][],
  assigned: [-1, -1],
  combined: false,
  pads: [] as Device[],
  preferred: remembered(),
  primary: 0,
  both: false,
})
export function assign(role: number, index: number) {
  const state = controllers.read()
  const preferred =
    state.preferred?.slice() ??
    state.assigned.map((n) => state.pads.find((p) => p.index === n) ?? null)
  preferred[role] = state.pads.find((p) => p.index === index) ?? null
  if (state.assigned[1 - role] === index && index >= 0) preferred[1 - role] = null
  save(preferred)
}

export function automaticPads() {
  save(undefined)
}

function save(preferred?: Roles) {
  try {
    if (preferred) localStorage.setItem(key, JSON.stringify(preferred))
    else localStorage.removeItem(key)
  } catch {
    // Private browsing.
  }
  const { pads, primary, both } = controllers.read()
  match(pads, primary, both, preferred)
}

export function reconnect(devices: Device[], primary: number, both = false) {
  const pads = devices.map(({ index, id }) => ({ index, id }))
  match(pads, primary, both, controllers.read().preferred)
}

function match(pads: Device[], primary: number, both: boolean, preferred?: Roles) {
  const { pads: prior, assigned: before } = controllers.read()
  const wanted = preferred ?? before.map((n) => prior.find((p) => p.index === n))
  const assigned = [-1, -1]
  const order = [primary, 1 - primary]
  // Reserve exact matches first so a remaining identical pad keeps its role.
  for (const role of order) {
    const d = wanted[role]
    if (d && !assigned.includes(d.index) && pads.some((p) => p.index === d.index && p.id === d.id))
      assigned[role] = d.index
  }
  for (const role of order) {
    if (assigned[role] >= 0) continue
    const matches = pads.filter((p) => !assigned.includes(p.index) && p.id === wanted[role]?.id)
    if (matches.length === 1) assigned[role] = matches[0].index
  }
  const single = !preferred && pads.length === 1 && prior.length <= 1
  const combined = single && both
  if (single) {
    assigned[primary] = pads[0].index
    assigned[1 - primary] = combined ? pads[0].index : -1
  } else if (!preferred) {
    for (const role of order) {
      if (assigned[role] < 0)
        assigned[role] = pads.find((p) => !assigned.includes(p.index))?.index ?? -1
    }
  }
  controllers.publish({
    choices: pads.map((p) => [String(p.index), 'Pad ' + (p.index + 1) + ' · ' + p.id]),
    pads,
    assigned,
    preferred,
    combined,
    primary,
    both,
  })
}
