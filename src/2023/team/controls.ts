// 1414's 2023 RobotContainer on justin/rerefactor. Browser "standard" buttons
// are physical positions, so Xbox A/B/X/Y map to DualSense cross/circle/square/triangle.
import { driveSetup, sticks, type DriveSetup } from '../../../shared/sim/gamepad'
export { driveSetup, type DriveSetup } from '../../../shared/sim/gamepad'

export type DriverInput = {
  forward: number
  right: number
  turn: number
  lock: boolean
  align: boolean
  zero: boolean
  balance: boolean
  drop: boolean
}
export const actions = [
  'toggle',
  'high',
  'mid',
  'shelf',
  'ground',
  'stow',
  'place',
  'cone',
] as const
export type Action = (typeof actions)[number]
export type Input = { drive: DriverInput; buttons: number }
export const idle = (): Input => ({
  drive: {
    forward: 0,
    right: 0,
    turn: 0,
    lock: false,
    align: false,
    zero: false,
    balance: false,
    drop: false,
  },
  buttons: 0,
})
export type Pad = Pick<Gamepad, 'axes' | 'buttons'>
const operatorKeys = ['KeyC', 'KeyY', 'KeyX', 'KeyB', 'KeyG', 'KeyR', 'KeyF', 'ArrowDown']
const operatorButtons = [8, 3, 2, 1, 0, 5, 4, 13]
// One player in both seats keeps brake, align and drop on the driver
// controls. Use D-pad up to stow, LT to place and D-pad right to balance.
const combinedButtons = [8, 3, 2, 1, 0, 12, 6, 13]
export const bit = (action: Action) => 1 << actions.indexOf(action)

export function readControls(
  keys: ReadonlySet<string>,
  driver?: Pad,
  operator?: Pad,
  setup: DriveSetup = driveSetup,
): Input {
  const down = (index: number) => !!driver?.buttons[index]?.pressed
  const digital = (positive: string, negative: string) =>
    Number(keys.has(positive)) - Number(keys.has(negative))
  const { forward, right, turn } = sticks(driver?.axes ?? [], setup)
  const combined = !!driver && driver === operator
  const bindings = combined ? combinedButtons : operatorButtons
  let buttons = 0
  for (let i = 0; i < actions.length; i++) {
    if (keys.has(operatorKeys[i]) || operator?.buttons[bindings[i]]?.pressed) buttons |= 1 << i
  }
  return {
    drive: {
      forward: digital('KeyW', 'KeyS') || forward,
      right: digital('KeyD', 'KeyA') || right,
      turn: digital('KeyE', 'KeyQ') || turn,
      lock: down(4) || keys.has('Space'),
      align: down(5) || keys.has('ShiftLeft') || keys.has('ShiftRight'),
      zero: down(9) || keys.has('KeyH'),
      balance: down(combined ? 15 : 2) || keys.has('KeyZ'),
      drop: down(7) || keys.has('KeyV'),
    },
    buttons,
  }
}

// Debounce on the rising edge, once per owner. Back and the four face
// buttons latch once. The left bumper and D-pad respond immediately.
export class Operator {
  private ages = actions.map(() => 0)
  update(mask: number, dt: number) {
    let events = 0
    actions.forEach((action, i) => {
      const age = this.ages[i]
      this.ages[i] = mask & (1 << i) ? age + dt : 0
      const threshold = action === 'place' || action === 'cone' ? 0 : 0.1
      if (this.ages[i] && (!age || age + 1e-9 < threshold) && this.ages[i] + 1e-9 >= threshold)
        events |= 1 << i
    })
    return events
  }
}

export function parseInput(value: unknown): Input | undefined {
  if (!value || typeof value !== 'object') return
  const { drive, buttons } = value as Input
  if (!drive || !Number.isInteger(buttons) || buttons < 0 || buttons > 255) return
  const { forward, right, turn, lock, zero, balance, drop = false, align = false } = drive
  if (
    ![forward, right, turn].every((n) => Number.isFinite(n) && Math.abs(n) <= 1.001) ||
    ![lock, zero, balance, drop, align].every((v) => typeof v === 'boolean')
  )
    return
  return { drive: { forward, right, turn, lock, zero, balance, drop, align }, buttons }
}
