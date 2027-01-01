import type { Input, Season } from '../../game'
import { driveProfile } from '../../physics'
import { SoloPad } from '../gamepad'

export type Action = 'intake' | 'eject' | 'special' | 'assist' | 'left' | 'right'
const bindings: Record<string, Action> = {
  KeyF: 'intake',
  KeyV: 'eject',
  KeyX: 'special',
  Space: 'assist',
  KeyQ: 'left',
  KeyE: 'right',
}

/** Positive yaw turns the robot's nose toward screen right. */
export function cameraDrive(
  forward: number,
  right: number,
  turn: number,
  heading: number,
  speed: number,
  omega: number,
) {
  const k = speed / Math.max(1, Math.hypot(forward, right))
  const c = Math.cos(heading),
    s = Math.sin(heading)
  return {
    vx: (forward * c - right * s) * k,
    vz: (forward * s + right * c) * k,
    omega: Math.max(-1, Math.min(1, turn)) * omega,
  }
}

/** Key releases, pointer cancellation and lost focus all disarm held actions. */
export function gameControls(season: Season) {
  const { limits } = driveProfile(season.robot.drivetrain)
  const pad = new SoloPad()
  const keys = new Set<string>()
  const touches = new Set<Action>()
  const stick = { forward: 0, right: 0 }
  let pose: string | undefined, selection: string | undefined
  function select(index: number) {
    if (season.poses[index]) pose = selection = season.poses[index]
  }
  function key(code: string, down: boolean) {
    if (
      !Object.hasOwn(bindings, code) &&
      !/^Key[WASD]$|^Shift(Left|Right)$|^Arrow(Up|Left|Right|Down)$/.test(code)
    )
      return false
    if (down) keys.add(code)
    else keys.delete(code)
    return true
  }
  function touch(action: Action, down: boolean) {
    if (down) touches.add(action)
    else touches.delete(action)
  }
  function clear(reset = false) {
    keys.clear()
    touches.clear()
    stick.forward = stick.right = 0
    if (reset) pose = selection = undefined
  }
  const held = (code: string) => keys.has(code) || touches.has(bindings[code])
  function sample(heading: number, motion: ReturnType<SoloPad['poll']>): Input {
    const slow = held('ShiftLeft') || held('ShiftRight') || pad.down(3)
    const axis = (a: string, b: string) => Number(held(a)) - Number(held(b))
    const move = cameraDrive(
      axis('KeyW', 'KeyS') || axis('ArrowUp', 'ArrowDown') || stick.forward || motion?.forward || 0,
      axis('KeyD', 'KeyA') || axis('ArrowRight', 'ArrowLeft') || stick.right || motion?.right || 0,
      axis('KeyE', 'KeyQ') || motion?.turn || 0,
      heading,
      limits.maxSpeed * (slow ? 0.3 : 1),
      limits.maxOmega * (slow ? 0.35 : 1),
    )
    const input: Input = {
      ...move,
      intake: held('KeyF') || pad.down(0),
      eject: held('KeyV') || pad.down(7),
      assist: held('Space') || pad.down(6),
      special: held('KeyX') || pad.down(1),
      pose,
    }
    pose = undefined
    return input
  }
  function cycle(direction: number) {
    const list = season.poses
    if (!list.length) return
    const index = selection ? list.indexOf(selection) : direction > 0 ? -1 : 0
    select((index + direction + list.length) % list.length)
  }
  return {
    pad,
    stick,
    select,
    cycle,
    get selection() {
      return selection
    },
    key,
    touch,
    clear,
    sample,
  }
}
