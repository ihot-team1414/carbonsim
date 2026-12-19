// 1414's 2023 RobotContainer on justin/rerefactor. Browser "standard" buttons
// are physical positions, so Xbox A/B/X/Y map to DualSense cross/circle/square/triangle.
import { clamp } from '../kinematics'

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
export type DriveSetup = {
  translation: 'right' | 'left'
  curve: 'linear' | 'cubic'
  invertRotation?: boolean
}
export const driveSetup: DriveSetup = { translation: 'right', curve: 'cubic' }
const deadband = (x: number) => Math.sign(x) * Math.max(0, (Math.abs(clamp(x, -1, 1)) - 0.1) / 0.9)
const operatorKeys = ['KeyC', 'KeyY', 'KeyX', 'KeyB', 'KeyG', 'KeyR', 'KeyF', 'ArrowDown']
const operatorButtons = [8, 3, 2, 1, 0, 5, 4, 13]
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
  const stick = setup.translation === 'left' ? 0 : 2
  const x = driver?.axes[stick] ?? 0,
    y = driver?.axes[stick + 1] ?? 0
  const t = deadband(driver?.axes[2 - stick] ?? 0)
  const cubic = setup.curve === 'cubic'
  // Cube the post-deadband magnitude once, preserving diagonal heading.
  const r = Math.hypot(x, y)
  const u = deadband(r)
  const gain = r ? u ** 3 / r : 0
  let buttons = 0
  for (let i = 0; i < actions.length; i++) {
    if (keys.has(operatorKeys[i]) || operator?.buttons[operatorButtons[i]]?.pressed)
      buttons |= 1 << i
  }
  return {
    drive: {
      forward: digital('KeyW', 'KeyS') || -(cubic ? y * gain : deadband(y)),
      right: digital('KeyD', 'KeyA') || (cubic ? x * gain : deadband(x)),
      turn: digital('KeyE', 'KeyQ') || (setup.invertRotation ? -t : t),
      lock: down(4) || keys.has('Space'),
      align: down(5) || keys.has('ShiftLeft') || keys.has('ShiftRight'),
      zero: down(9) || keys.has('KeyH'),
      balance: down(2) || keys.has('KeyZ'),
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
