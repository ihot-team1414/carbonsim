import { FieldContacts, type Field } from '../../shared/physics/field'
import type { Base, Twist } from './physics'
import { FIELD_MIN_Z, FIELD_MAX_Z, GRID, HIGH_X, FIELD_CENTER_X } from './fieldLayout'
import { fieldBarriers, fieldClear, fitField, oppositeBay } from './navigation'

type Bumper = Base & Twist & { half: number }

const field: Field = {
  bounds: [HIGH_X, GRID, FIELD_MIN_Z, FIELD_MAX_Z],
  obstacles: fieldBarriers,
}
// The planner permits one micrometre of rounding error at a wall.
const clear = (x: number, z: number, radius: number) => fieldClear(x, z, radius + 1e-6)
const own = new FieldContacts(field, clear, fitField)

// A mirrored recording can visit the opposite loading lane above the
// divider. Keep the driver's scoring plane and the replay bay distinct.
const peer = new FieldContacts(
  {
    bounds: [HIGH_X, oppositeBay[1], FIELD_MIN_Z, FIELD_MAX_Z],
    obstacles: [...fieldBarriers, oppositeBay],
  },
  clear,
  (b, radius) => {
    const reflect = b.x > FIELD_CENTER_X
    if (reflect) b.x = 2 * FIELD_CENTER_X - b.x
    fitField(b, radius)
    if (reflect) b.x = 2 * FIELD_CENTER_X - b.x
  },
)

export function constrainField(b: Bumper, from?: Base, exposed = false, motion?: 'own' | 'peer') {
  const contacts = motion === 'peer' ? peer : own
  contacts.constrain(b, from, exposed, !!motion)
}

export function clearExit(a: Base, x: number, z: number, half: number) {
  return own.clearExit(a, x, z, half)
}

export function fieldCoast(initial: Bumper, duration: number, exposed: boolean) {
  return own.coast(initial, duration, exposed)
}
