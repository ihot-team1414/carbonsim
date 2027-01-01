// Atoll 0232/0236, 44327ab3d:tools/2025/cad/intake.py:204–215. The two
// CANrange windows are 4 in either side of centre, 1.05 in up the slope.
import { add, rotate, turn } from '../../shared/physics/rigid/math'
import {
  Instruments,
  type InstrumentFrame,
  type InstrumentOptions,
} from '../../shared/sim/instruments'
import { rate, type Command, type Run } from '../../shared/trial'
import design from './design.json'
import { atoll } from './robots/atoll'

const inch = 0.0254
const {
  pivot: [px, py],
  hood: [height, slope],
  plate_x: back,
  home,
  floor,
} = design.joints.intake
const c = 1 / Math.sqrt(1 + slope * slope),
  s = c * slope
const folded = turn([0, 0, 1], ((home - floor) * Math.PI) / 180)
// The continuous collision box fills the two holes. Start 0.05 in below
// the inside face, retaining self occlusion along the rest of each ray.
const lip = 0.05
const lens = (0.72 - 0.5 + lip) * inch
function windowAt(left: number) {
  const from = rotate(folded, [
    (back - 0.1 + 1.05 * c + lip * s - px) * inch,
    (height + 0.02 + 1.05 * s - lip * c - py) * inch,
    -left * inch,
  ])
  const to = add(from, rotate(folded, [s, -c, 0]), 0.12)
  return { type: 'range', link: 'intake', from, to } as const
}

export const hood = { left: windowAt(4), right: windowAt(-4) }
export type HoodFrame = InstrumentFrame<typeof hood>

// Short-range mode. Delay and bounded error are assumptions for bench tests.
export function hoodSensors({
  noise = 0.001,
  ...timing
}: InstrumentOptions & { noise?: number } = {}) {
  return new Instruments(
    { left: { ...hood.left, noise }, right: { ...hood.right, noise } },
    { framePeriod: 0.01, latency: 0.01, ...timing },
  )
}

// The printed mounts place the lenses very close to a seated pipe. Pass 0
// for the drawing or 0.00635 m to test a quarter-inch shim behind each eye.
export function hoodGate(shim: number) {
  if (!Number.isFinite(shim) || shim < 0)
    throw new RangeError('Expected a nonnegative shim in metres')
  const setback = lens + shim
  // Reject measurements inside the 10 mm blind zone, quantize at the lens
  // to 1 mm, then express the result as clearance below the hood.
  function clearance(value: number | null) {
    if (value === null || !Number.isFinite(value) || value <= 0 || value + setback < 0.01)
      return Infinity
    return Math.round((value + setback) * 1000) / 1000 - setback
  }
  const blocked = { close: false, fold: false }
  const near = 0.032
  let last = -Infinity,
    clear = false,
    leftEntered = false,
    rightEntered = false,
    paired = false
  let since = 0,
    count = 0,
    decision = blocked
  function reject() {
    paired = false
    count = 0
    decision = blocked
    return decision
  }
  return (now: number, frame?: HoodFrame) => {
    if (
      !frame ||
      !Number.isFinite(frame.time) ||
      !Number.isFinite(now) ||
      frame.time < 0 ||
      frame.time < last ||
      frame.time > now + 1e-9 ||
      now - frame.time > 0.04 + 1e-9
    ) {
      leftEntered = rightEntered = false
      return reject()
    }
    if (frame.time === last) return decision
    if (frame.time - last > 0.03 + 1e-9) {
      leftEntered = rightEntered = false
      reject()
    }
    last = frame.time
    const { left, right } = frame.values
    if (left === null && right === null) {
      clear = true
      leftEntered = rightEntered = false
    }
    const a = clearance(left),
      b = clearance(right)
    const far = Math.max(a, b)
    // Each eye must witness an approach. A stuck near value on one
    // side must not borrow the history of the other, functioning eye.
    if (!clear) return reject()
    if (a > near && a <= 0.1) leftEntered = true
    if (b > near && b <= 0.1) rightEntered = true
    if (!leftEntered || !rightEntered || far > 0.1) return reject()
    // Start closing only after two exposures span the mouth and the mean
    // surface has lifted about half an inch above a pipe lying on carpet.
    const close = paired && (a + b) / 2 <= 0.075
    paired = true
    if (far > near || Math.abs(a - b) > 0.022 + 1e-9) count = 0
    else {
      if (!count) since = last
      count++
    }
    decision = { close, fold: count >= 3 && last - since >= 0.025 - 1e-9 }
    return decision
  }
}

// Insert waits into a pickup without changing the fixed recording. Call once per
// 120 Hz step, starting at zero. Record the result with Trial.advance and
// use ordinary Trial.repeat for playback, without running this policy again.
export function guardedPickup(run: Run, { shim = 0, guardNose = true } = {}) {
  const gate = hoodGate(shim)
  function startOf(pose: string) {
    return run.log.find(({ command }) => command.joints.every((q, i) => q === atoll.poses[pose][i]))
      ?.step
  }
  const close = startOf('floor'),
    fold = startOf('hover')
  if (!fold || (guardNose && (!close || close >= fold)) || run.changes.length)
    throw new Error('Expected a Coral pickup recording')
  const stop: Command = {
    ...run.log[0].command,
    vx: 0,
    vz: 0,
    omega: 0,
    wheels: 'stop',
    program: undefined,
  }
  let clock = 0,
    step = 0,
    index = 0,
    waiting = 0,
    parked = 0
  return (frame?: HoodFrame): Command | undefined => {
    if (step === run.length) return
    if (parked) return parked++ < rate / 4 ? stop : undefined
    const ready = gate(clock++ / rate, frame)
    if ((guardNose && step === close && !ready.close) || (step === fold && !ready.fold)) {
      if (waiting++ < rate / 4) return { ...run.log[index].command, vx: 0, vz: 0, omega: 0 }
      // On timeout, return to the pickup pose with the drive and rollers stopped.
      parked = 1
      return stop
    }
    waiting = 0
    if (run.log[index + 1]?.step === step) index++
    step++
    return run.log[index].command
  }
}
