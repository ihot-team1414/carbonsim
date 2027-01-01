// Somebody at the sticks of Carbon on a field of its own, and other robots that follow
// the lines a test gives them, with their own motors.
import { expect } from 'bun:test'
import type { AllianceWorld } from '../src/2023/alliance'
import type { Forecast } from '../src/2023/avoidance'
import { reference, Steer } from '../src/2023/chassis'
import { lineup, LiveContact, pressureOf, type Continuation } from '../src/2023/contacts'
import { Driver } from '../src/2023/drive'
import { FIELD_CENTER_X, FIELD_MAX_Z, HIGH_X } from '../src/2023/fieldLayout'
import { BUMPER, defaults, extent, type Config, type Pose } from '../src/2023/motion'
import type { Order, PieceField } from '../src/2023/pieceField'
import { slice, type Base, type Twist } from '../src/2023/physics'
import { Solo } from '../src/2023/solo'

const made: Solo[] = []
/** WebAssembly memory is not garbage collected. */
export const release = () => made.splice(0).forEach((s) => s.free())

export function live(
  start: Base & Partial<Twist>,
  at: AllianceWorld = () => [],
  {
    c = defaults,
    assist = false,
    load = false,
    forecast,
    initial,
  }: {
    c?: Config
    /** Steer by what the camera has shown. */
    assist?: boolean
    load?: boolean
    /** Steer by this instead, as seen from some moment. */
    forecast?: (now: number) => Forecast
    /** What the crew already knows of the others. */
    initial?: Continuation
  } = {},
) {
  const own = { vx: 0, vz: 0, omega: 0, ...start, mass: 52, half: BUMPER }
  const solo = new Solo(c, own, undefined, lineup(at, 0, own))
  made.push(solo)
  const driver = new Driver(),
    eyes = new LiveContact(initial)
  driver.pose = { x: start.x, z: start.z, yaw: start.yaw }
  let t = 0
  if (load) {
    solo.load(c.piece)
    for (let i = 0; i < 45; i++) solo.advance(slice, () => ({ vx: 0, vz: 0, omega: 0 }))
  }
  driver.read(solo.body)
  driver.held = !!solo.held
  /** Hold some keys for a while. `each` looks at the field after every slice. */
  function hold(keys: string[], seconds: number, each?: (t: number) => void) {
    for (let i = Math.round(seconds / slice); i > 0; i--) {
      t += slice
      const traffic = forecast?.(t - slice) ?? (assist ? eyes.prediction(t - slice) : undefined)
      let prior = { ...solo.body }
      solo.advance(
        slice,
        (own) => {
          prior = { ...own }
          return driver.ask(c, new Set(keys), { traffic })
        },
        () => reference(at, t),
        () => {
          driver.read(solo.body, solo.field.modules)
          driver.held = !!solo.held
          eyes.see(solo.field, t)
          driver.roll?.record(slice, pressureOf(prior, solo.field.bumps))
        },
      )
      each?.(t)
    }
  }
  return { solo, driver, eyes, hold, time: () => t }
}
/** The other alliance loads beside our grid. No route goes there, but a shove can. */
export function shovedAside({ q: [, , , x, z], yaw }: { q: Pose; yaw: number }) {
  const r = extent(yaw)
  return (
    z - r > 2.75 && z + r < FIELD_MAX_Z + 0.06 && x + r < FIELD_CENTER_X - HIGH_X + FIELD_CENTER_X
  )
}

/** Motors leave an arm a little off its setpoint and a chassis beside its line: at most
 *  this many degrees and metres. */
export function expectNear(q: Pose, goal: Pose, joint = 1, base = 0.03) {
  q.slice(0, 3).forEach((v, i) => expect(Math.abs(v - goal[i])).toBeLessThan(joint))
  expect(Math.hypot(q[3] - goal[3], q[4] - goal[4])).toBeLessThan(base)
}

/** Keep the robot of a field on a path of poses by its own motors. Call it once a slice
 *  with where the robot should be by the end of it. */
export function keeper(field: PieceField) {
  const steer = new Steer()
  let last: Base | undefined
  let before: readonly Base[] = []
  const moving = (now: Base, then: Base = now) => ({
    ...now,
    vx: (now.x - then.x) / slice,
    vz: (now.z - then.z) / slice,
    omega: (now.yaw - then.yaw) / slice,
  })
  return (own: Base, order: Omit<Order, 'drive' | 'others'> = {}, others: readonly Base[] = []) => {
    const goal = moving(own, last)
    const dock = !goal.vx && !goal.vz
    field.step({
      ...order,
      drive: steer.ask(field.bodies[0], goal, { dock }),
      others: others.map((b, i) => moving(b, before[i])),
    })
    last = own
    before = others
  }
}
