import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { defaultDrive, mini, neo } from '../shared/physics/drive'
import {
  availableTorque,
  defaultBattery,
  motors,
  motorTemperature,
  powertrain,
  type Battery,
  type MotorLoad,
} from '../shared/physics/powertrain'

const fixed = { openVolts: 12, resistance: 0 }
// Independently soluble DC motor. Kt = Ke = 0.1 in SI, R = 0.1 ohm.
const ideal = { rpm: (120 * 30) / Math.PI, stall: 12, amps: 120, idle: 0 }
const direct = { motor: ideal, ratio: 1, efficiency: 1 }
const example = { ...direct, speed: 30, torque: 3 }
const geared = { ...direct, ratio: 10, efficiency: 0.8, count: 2 }

test('12 V endpoints and the linear motoring curve match the catalog in either direction', () => {
  expect(motors.neo).toEqual(neo)
  expect(motors.neo550).toEqual(mini)
  expect(motors.neoVortex).toEqual({ rpm: 6784, stall: 3.6, amps: 211, idle: 3.6 })
  expect(motors.falcon500).toEqual({ rpm: 6380, stall: 4.69, amps: 257, idle: 1.5 })
  for (const motor of Object.values(motors)) {
    for (const sign of [1, -1]) {
      const setup = { ...direct, motor }
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        const speed = (sign * fraction * motor.rpm * Math.PI) / 30
        const torque = sign * (1 - fraction) * motor.stall
        const [m] = powertrain([{ ...setup, speed, torque }], fixed).loads
        expect(m.feasible).toBeTrue()
        expect(m.volts).toBeCloseTo(sign * 12, 10)
        expect(m.current).toBeCloseTo(
          sign * (motor.amps * (1 - fraction) + motor.idle * fraction),
          10,
        )
        const available = availableTorque(setup, speed, fixed)
        if (fraction === 1) expect(available).toBe(0)
        else expect(available).toBeCloseTo(Math.abs(torque), 8)
      }
    }
  }
})

test('interior CTRE CSV points exercise both control modes through a gearbox', () => {
  // Independent samples from the vendor tables in docs/kickoff/power.md.
  for (const [motor, rpm, nm, amps] of [
    ['krakenX60', 2900, 4.6683409454, 239.169924941],
    ['krakenX60', 5000, 1.269827294, 67.60113935],
    ['krakenX60Standard', 2000, 4.797206953, 251.86712668],
    ['krakenX44', 2000, 3.6508140164, 240.70361602],
    ['krakenX44Standard', 2000, 3.0528861896, 207.95749642],
  ] as const) {
    const [m] = powertrain(
      [
        {
          ...geared,
          motor,
          speed: (rpm * Math.PI) / (30 * geared.ratio),
          torque: nm * geared.ratio * geared.count * geared.efficiency,
        },
      ],
      fixed,
    ).loads
    expect(m.rpm).toBeCloseTo(rpm, 8)
    expect(m.shaftTorque).toBeCloseTo(nm, 8)
    expect(m.current).toBeCloseTo(amps, 6)
    expect(m.volts).toBeCloseTo(12, 6)
  }
})

test('idle, loaded holds and motion have distinct electrical costs', () => {
  const idle = { ...direct, motor: 'neo' as const, speed: 0, torque: 0 }
  expect(powertrain([]).busVolts).toBe(defaultBattery.openVolts)
  expect(powertrain([idle]).watts).toBe(0)
  expect(powertrain([{ ...idle, speed: 10 }]).loads[0].current).toBe(neo.idle)
  const [hold] = powertrain([{ ...geared, speed: 0, torque: -48 }], fixed).loads
  expect(hold.current).toBeCloseTo(-30)
  expect(hold.volts).toBeCloseTo(-3)
  expect(hold.copperWatts).toBeCloseTo(90)
  expect(hold.supplyAmps).toBeCloseTo(7.5)
  expect(Math.abs(hold.outputWatts)).toBe(0)
  expect(hold.gearboxWatts).toBe(0)
})

test('shared voltage solves the high root and balances source, wiring, copper and output power', () => {
  // Two motors at 6 V × 30 A each, plus 190 W. 550 W = 11 V × 50 A.
  const battery = Object.freeze({ openVolts: 12, resistance: 0.02, otherWatts: 190 })
  const request = Object.freeze([Object.freeze({ ...geared, torque: 48, speed: 3 })])
  const r = powertrain(request, battery)
  expect(powertrain(request, battery)).toEqual(r)
  const [m] = r.loads
  expect(r.feasible).toBeTrue()
  expect(r.watts).toBeCloseTo(550)
  expect(r.busVolts).toBeCloseTo(11)
  expect(r.supplyAmps).toBeCloseTo(50)
  expect(r.batteryLossWatts).toBeCloseTo(50)
  expect(m.shaftWatts).toBeCloseTo(90)
  expect(m.copperWatts).toBeCloseTo(90)
  expect(m.outputWatts).toBeCloseTo(144)
  expect(m.gearboxWatts).toBeCloseTo(36)
  expect(m.supplyAmps).toBeCloseTo(180 / 11)
  expect(
    m.count * m.copperWatts +
      m.outputWatts +
      m.gearboxWatts +
      battery.otherWatts +
      r.batteryLossWatts!,
  ).toBeCloseTo(battery.openVolts * r.supplyAmps, 9)
  const separate = powertrain([example, example], battery)
  expect(separate.busVolts).toBeCloseTo(r.busVolts)
  expect(separate.supplyAmps).toBeCloseTo(r.supplyAmps)
})

test('wheel limits use each simultaneous substep, even when peak voltage and bus draw differ', () => {
  const battery = { openVolts: 12, resistance: 0.02, otherWatts: 190 }
  const idle = { volts: 0, current: 0 }
  // 180 W from one wheel. The braking wheel returns no credit.
  const accelerating = [{ volts: 6, current: 30 }, { volts: 6, current: -15 }, idle, idle]
  const coasting = (volts: number) => [{ volts, current: 5 }, idle, idle, idle]
  const swerve = { drive: defaultDrive, steps: [accelerating, coasting(11.4)] }
  expect(powertrain([], battery, swerve).feasible).toBeTrue()
  const combined = powertrain([example], battery, swerve)
  expect(combined.swerve!.watts).toBe(180)
  expect(combined.watts).toBeCloseTo(550, 10)
  expect(combined.busVolts).toBeCloseTo(11, 10)
  expect(combined.loads[0].feasible).toBeTrue()
  // 57 W of coasting draw plus 370 W from the other loads leaves about 11.24 V.
  expect(combined.feasible).toBeFalse()
  expect(combined.swerve!.exceeded).toEqual(['voltage'])
  expect(
    powertrain([example], battery, {
      drive: defaultDrive,
      steps: [coasting(11.1), accelerating],
    }).feasible,
  ).toBeTrue()
  const { openVolts, resistance } = battery
  const drive = {
    ...defaultDrive,
    power: { openVolts, resistance, supplyLimit: 16, grip: 1 },
  }
  expect(powertrain([], battery, { ...swerve, drive }).feasible).toBeTrue()
  const loaded = powertrain([example], battery, { drive, steps: [accelerating] })
  expect(loaded.swerve!.exceeded).toEqual(['supply current'])
  expect(loaded.feasible).toBeFalse()
  const braking = [{ volts: 1, current: -drive.currentLimit - 1 }, idle, idle, idle]
  const brake = powertrain([], battery, { drive, steps: [braking] })
  expect(brake.swerve!.watts).toBe(0)
  expect(brake.swerve!.exceeded).toEqual(['stator current'])
  expect(() => powertrain([], battery, { drive, steps: [[idle]] })).toThrow(/module/)
  expect(() => powertrain([], battery, { drive, steps: [coasting(NaN)] })).toThrow(/volts/)
})

test('braking dissipates gearbox work in the right direction and cannot subsidize other axes', () => {
  for (const sign of [1, -1]) {
    const braking = { ...geared, speed: 8 * sign, torque: -50 * sign }
    const mixed = powertrain([braking, example])
    const [m] = mixed.loads
    expect(m.current).toBeCloseTo(-20 * sign)
    expect(m.volts).toBeCloseTo(6 * sign)
    expect(m.outputWatts).toBeCloseTo(-400)
    expect(m.gearboxWatts).toBeCloseTo(80)
    expect(m.shaftWatts).toBeCloseTo(-160)
    expect(m.terminalWatts).toBeCloseTo(-120)
    expect(m.copperWatts).toBeCloseTo(40)
    expect(m.supplyAmps).toBe(0)
    expect(mixed.busVolts).toBe(powertrain([example]).busVolts)
    // Stronger countertorque than a short circuit needs active power.
    const plugged = powertrain([{ ...direct, speed: 10 * sign, torque: -3 * sign }], fixed)
    expect(plugged.watts).toBeCloseTo(60)
    expect(plugged.supplyAmps).toBeCloseTo(5)
  }
})

test('inconsistent endpoint fits cannot budget less electrical power than work plus resistive loss', () => {
  const [m] = powertrain(
    [{ ...direct, motor: 'neo', speed: (neo.rpm * Math.PI) / 60, torque: neo.stall / 2 }],
    fixed,
  ).loads
  expect(m.terminalWatts).toBeLessThan(m.shaftWatts + m.copperWatts)
  expect(m.supplyWatts).toBeCloseTo(m.shaftWatts + m.copperWatts, 8)
})

test('terminal, stator, supply and bus limits distinguish requested and available torque', () => {
  const exact = { ...example, voltageLimit: 6, currentLimit: 30, supplyLimit: 15 }
  const atLimit = powertrain([exact], fixed)
  expect(atLimit.feasible).toBeTrue()
  expect(atLimit.usage).toBe(1)
  const failures = [
    [{ voltageLimit: 5 }, 'voltage', 2],
    [{ currentLimit: 20 }, 'stator current', 2],
    [{ supplyLimit: 5 }, 'supply current', (Math.sqrt(33) - 3) / 2],
  ] as const
  for (const [settings, reason, limit] of failures) {
    const request = { ...example, ...settings }
    const result = powertrain([request], fixed)
    expect(result.feasible).toBeFalse()
    expect(result.usage).toBeGreaterThan(1)
    expect(result.loads[0].torque).toBe(3)
    expect(result.loads[0].exceeded).toEqual([reason])
    expect(availableTorque(request, request.speed, fixed)).toBeCloseTo(limit, 8)
  }
  // A PWM-limited hold draws 15 supply A at sqrt(180 / 0.1) stator A.
  expect(availableTorque({ ...direct, supplyLimit: 15 }, 0, fixed)).toBeCloseTo(Math.sqrt(18), 8)
  expect(availableTorque(direct, 121, fixed)).toBeNull()
  const peer = { ...direct, speed: 105, torque: 0.5 }
  const source = { ...fixed, resistance: 0.02 }
  // Peer requires 11 V and 55 W. Only 495 W remains at that bus voltage.
  const capacity = availableTorque(direct, 0, source, [peer])!
  expect(capacity).toBeCloseTo(Math.sqrt(49.5), 8)
  const near = { ...direct, speed: 0, torque: capacity + 0.01 }
  expect(powertrain([near], source).feasible).toBeTrue()
  expect(powertrain([near, peer], source).loads[1].exceeded).toEqual(['voltage'])
  expect(availableTorque(direct, 30, fixed, [{ ...peer, currentLimit: 4 }])).toBeNull()
})

test('brownout and peak source power are distinct constraints, including an empty motor list', () => {
  const battery = { ...fixed, resistance: 0.02 }
  const testBus = (otherWatts: number, brownoutVolts?: number) =>
    powertrain([], { ...battery, otherWatts, brownoutVolts })
  const edge = testBus(1771.875)
  expect(edge.busVolts).toBeCloseTo(6.75)
  expect(edge.feasible).toBeTrue()
  const low = testBus(1787.5)
  expect(low.busVolts).toBeCloseTo(6.5)
  expect(low.brownout).toBeTrue()
  expect(low.overloaded).toBeFalse()
  expect(low.feasible).toBeFalse()
  expect(testBus(1787.5, 6.3).feasible).toBeTrue()
  expect(testBus(1800, 5).feasible).toBeTrue()
  const collapse = testBus(1801, 5)
  expect(collapse.overloaded).toBeTrue()
  expect(collapse.feasible).toBeFalse()
  expect(collapse.busVolts).toBe(6)
  expect(collapse.batteryLossWatts).toBeNull()
  expect(collapse.usage).toBeCloseTo(1801 / 1800, 10)
  expect(powertrain([example], { ...battery, otherWatts: 1800 }).loads[0].exceeded).toEqual([
    'source power',
  ])
})

test('measured one-node thermal response has the correct time constant, cooling and step invariance', () => {
  const model = { ambientC: 20, joulesPerDegree: 100, degreesPerWatt: 2 }
  const heat = (t: number, seconds: number) => motorTemperature(t, 50, seconds, model)
  expect(heat(20, 0)).toBe(20)
  expect(heat(20, 200)).toBeCloseTo(120 - 100 / Math.E, 10)
  expect(heat(heat(20, 50), 150)).toBeCloseTo(heat(20, 200), 10)
  expect(heat(20, 100_000)).toBeCloseTo(120, 10)
  expect(motorTemperature(120, 0, 200, model)).toBeCloseTo(20 + 100 / Math.E, 10)
  for (const invalid of [NaN, Infinity, -1]) {
    expect(() => motorTemperature(20, invalid, 3, model)).toThrow(RangeError)
    expect(() => motorTemperature(20, 10, invalid, model)).toThrow(RangeError)
    expect(() => motorTemperature(20, 10, 1, { ...model, joulesPerDegree: invalid })).toThrow(
      RangeError,
    )
  }
  expect(() => motorTemperature(20, 10, 1, { ...model, degreesPerWatt: 0 })).toThrow(RangeError)
})

test('invalid data fails before numeric operations and names the mistaken setting', () => {
  for (const patch of [
    { motor: 'typo' },
    { motor: 'toString' },
    { motor: null },
    { motor: { rpm: 500 } },
    { motor: { ...ideal, idle: 120 } },
    { motor: { ...ideal, stall: 0 } },
    { motor: { ...ideal, rpm: 1e300 } },
    { count: null },
    { count: 0 },
    { count: 2.2 },
    { efficiency: 0 },
    { efficiency: 1.01 },
    { ratio: -1 },
    { ratio: 1e-300 },
    { speed: NaN },
    { torque: Infinity },
    { currentLimit: null },
    { currentLimit: 0 },
    { supplyLimit: -1 },
    { voltageLimit: 14 },
    { wrongUnit: 10 },
  ]) {
    expect(() => powertrain([{ ...example, ...patch } as MotorLoad])).toThrow(/loads\[0\]/)
  }
  for (const patch of [
    { resistance: -0.001 },
    { resistance: '0' },
    { openVolts: 0 },
    { openVolts: 1e300 },
    { otherWatts: -1 },
    { brownoutVolts: NaN },
    { openV: 12 },
  ]) {
    expect(() => powertrain([], { ...fixed, ...patch } as Battery)).toThrow(/battery/)
  }
  expect(() => powertrain(Array(2))).toThrow(/loads\[0\]/)
  expect(() => powertrain([null as unknown as MotorLoad])).toThrow(RangeError)
  expect(() => powertrain([], null as unknown as Battery)).toThrow(RangeError)
})

test('CLI round-trips the example and distinguishes failed sizing from a malformed file', () => {
  const run = (args: string[], input = '') =>
    spawnSync(process.execPath, ['tools/kickoff/power.ts', ...args], { input, encoding: 'utf8' })
  const saved = run(['--example'])
  expect(saved.status).toBe(0)
  const good = run(['--json', '-'], saved.stdout)
  expect(good.status, good.stderr).toBe(0)
  const report = JSON.parse(good.stdout)
  expect(report.feasible).toBeTrue()
  expect(report.loads[0].availableTorque).toBeGreaterThan(report.loads[0].torque)
  const bad = run(['-'], JSON.stringify({ loads: [{ ...example, currentLimit: 5 }] }))
  expect(bad.status).toBe(1)
  expect(bad.stdout).toContain('stator current')
  const collapse = run(['-'], JSON.stringify({ loads: [{ ...example, torque: 20 }] }))
  expect(collapse.status).toBe(1)
  expect(collapse.stdout).toContain('no steady bus voltage')
  expect(collapse.stdout).toContain('supply unavailable')
  const malformed = run(['-'], '{"loads":[],"batery":{}}')
  expect(malformed.status).toBe(2)
  expect(malformed.stderr).toContain('batery')
})
