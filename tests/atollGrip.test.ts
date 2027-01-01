import { expect, test } from 'bun:test'
import { stop } from '../shared/physics'
import { emptyField, loadPhysics, Simulation } from '../shared/physics/rigid'
import { compose, identity } from '../shared/physics/rigid/math'
import { Trial } from '../shared/trial'
import { pieces } from '../src/2025/pieces'
import { atoll } from '../src/2025/robots/atoll'
import { flexibleAtoll } from '../src/2025/robots/atollFlex'
import { algaeTrial, reefPickup } from '../src/2025/trial'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'

await loadPhysics()

test('nominal low Reef pickup keeps one continuous grip after retracting', () => {
  const { start, run } = reefPickup('low')
  const sample = { mode: 'nominal', seed: 0 } as const
  const trial = new Trial(experiment('2025', atoll, seasonPieces, sample), start, run)
  try {
    while (trial.repeat()) {}
    expect(trial.events.filter((e) => e.type === 'gripped')).toHaveLength(1)
    expect(trial.events.filter((e) => e.type === 'slipped')).toHaveLength(0)
    expect(trial.robot.held).toHaveLength(1)
  } finally {
    trial.free()
  }
})

function passiveAtoll(rate: number) {
  return new Simulation({
    ...emptyField,
    rate,
    reactions: true,
    walls: { bounds: [-5, 5, -5, 5] },
    pieces: { algae: pieces.algae.spec },
  })
}

for (const rate of [240, 480]) {
  test(`the unloaded motors let a ball settle into flexing jaws at ${rate} Hz`, () => {
    const { start } = algaeTrial()
    const sim = passiveAtoll(rate)
    try {
      const arm = sim.addRobot(flexibleAtoll, start.robot, start.joints)
      const id = sim.world.add('algae', start.pieces[0])
      for (let i = 0; i < rate / 2; i++) {
        sim.step([stop])
        if (i >= rate / 5) expect(arm.held[0]?.id).toBe(id)
      }
      expect(arm.treads.every((speed) => speed === 0)).toBeTrue()
      arm.eject()
      sim.step([stop])
      expect(arm.held).toHaveLength(0)
    } finally {
      sim.free()
    }
  })
}

for (const rate of [60, 120]) {
  test(`a passive Algae grip survives the start of a turn at ${rate} Hz`, () => {
    const sim = passiveAtoll(rate)
    let copy: Simulation | undefined
    try {
      const arm = sim.addRobot(flexibleAtoll, { x: 0, z: 0, yaw: 0 }, 'carry_algae')
      const seat = arm.spec.pockets.find((p) => p.piece === 'algae' && p.link === 'arm')!
      const id = sim.world.add(
        'algae',
        compose(arm.link(seat.link), { position: seat.at, rotation: identity }),
      )
      // Allow a loose ball to settle for half a second. Both clocks receive
      // the same 60 Hz commands as the robot accelerates into the turn.
      for (let i = -rate / 2; i < 1.5 * rate; i++) {
        const t = Math.floor((i * 60) / rate) / 60
        const v = Math.max(0, Math.min(4 * t, 3.35))
        const angle = 2.8 * Math.max(0, t - 1)
        const command = { vx: v * Math.cos(angle), vz: v * Math.sin(angle), omega: t < 1 ? 0 : 2.8 }
        if (i === rate) copy = new Simulation(sim.spec, structuredClone(sim.save()))
        sim.step([command])
        if (i >= 0) expect(arm.held[0]?.id).toBe(id)
        if (copy) {
          copy.step([command])
          expect(copy.world.hash()).toBe(sim.world.hash())
          expect(copy.world.robots[0].grips).toEqual(arm.grips)
        }
      }
    } finally {
      copy?.free()
      sim.free()
    }
  })
}
