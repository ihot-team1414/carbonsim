import { expect, test } from 'bun:test'
import { makeSimulation, neutral } from '../shared/game'
import { loadPhysics } from '../shared/physics/rigid'
import { dot } from '../shared/physics/rigid/math'
import { gap, placed } from '../shared/physics/rigid/rapier'
import { DepotView } from '../src/2019/depot'
import { approach } from '../src/2019/drive'
import type { Report } from '../src/2019/feedback'
import { field, verticalPanel } from '../src/2019/field'
import { bays, hatchHeight, local, offset } from '../src/2019/layout'
import { Pilot } from '../src/2019/pilot'
import { pieces } from '../src/2019/pieces'
import { Loaders, Referee } from '../src/2019/referee'
import { open, panelPose, panelPress, panelReach, robot } from '../src/2019/robot'
import { hookId, panelSeat } from '../src/2019/spacecraft'

await loadPhysics()

for (const [name, rate, seed, across, link] of [
  ['blue-north-bow', 120, undefined, 0, 'plunger'],
  ['blue-rocket-north-far-0', 240, 137, 0.06, 'opposite'],
] as const) {
  test(`a scored panel stops the returning hand at ${name} · ${rate} Hz`, () => {
    const sim = makeSimulation({ ...field, rate }, pieces, seed)
    try {
      const { world } = sim
      const b = bays.find((b) => b.id === name)!
      const yaw = b.yaw + Math.PI
      const at = (out: number, lateral = 0) => ({ ...offset(b, out, lateral), yaw })
      const r = sim.addRobot(robot, at(0.975), 'Hatch 1')
      const pilot = new Pilot(r, 'blue', 17, new Map(), new DepotView())
      const loaders = new Loaders(world)
      const board: Report = { panels: new Set(), cargo: new Set(), left: new Set([r.id]) }
      const ref = new Referee(world, ['blue'])
      const id = world.add('hatch', {
        position: r.link('plunger').position,
        rotation: verticalPanel(yaw),
      })
      const panel = world.get(id)!
      const press = at(panelReach + panelSeat - panelPress)
      const away = at(1, across)
      while (world.time < 2.4) {
        const t = world.time
        const drive = approach(r.chassis, t < 1.48 ? press : away, 0.405)
        sim.step([pilot.step(t, board, loaders, { ...neutral, ...drive, eject: t === 1.25 })])
        ref.update()
      }
      expect(ref.panels.get(b)).toBe(id)
      expect(r.held).toHaveLength(0)
      const plunger = r.spec.colliders.filter((c) => c.link === 'plunger').flatMap(placed)
      const ring = world.pieceSpec(id).body.flatMap(placed)
      const into = at(0.61, across)
      let deepest = 0,
        impulse = 0,
        error = 0
      // Open fingers clear the bore on centre. Off axis, a roller arrives first.
      r.aim(panelPose(hatchHeight, open))
      while (world.time < 4.85) {
        sim.step([approach(r.chassis, world.time < 3.35 ? away : into, 0.405)])
        ref.update()
        const hand = r.link('plunger')
        for (const part of plunger)
          for (const s of ring)
            deepest = Math.max(deepest, -(gap(part, hand, s, panel)?.distance ?? 0))
        const hit = r.clashes.find(
          (c) => c.link === link && c.other.type === 'piece' && c.other.id === id,
        )
        if (!hit?.impulse) continue
        if (!impulse) expect(world.touching(id)).toContainEqual({ type: 'robot', id: r.id, link })
        impulse += hit.impulse
        const points = world
          .contacts(id)
          .filter((c) => c.other.type === 'robot' && c.other.id === r.id && c.other.link === link)
        const reaction = points.reduce((sum, c) => sum + c.force * world.dt, 0)
        error = Math.max(error, Math.abs(reaction - hit.impulse))
        expect(points.some((c) => dot(c.normal, hit.normal) > 0.9)).toBeTrue()
      }
      expect(impulse).toBeGreaterThan(0)
      expect(error).toBeLessThan(1e-5)
      expect(deepest).toBeLessThan(0.002)
      expect(local(b, r.chassis).out).toBeGreaterThan(0.68)
      expect(world.waiting(hookId(b))).toBe(id)
      expect(ref.panels.get(b)).toBe(id)
      world.remove(id)
      while (world.time < 5.55) {
        sim.step([approach(r.chassis, into, 0.405)])
        ref.update()
      }
      expect(local(b, r.chassis).out).toBeLessThan(0.65)
      expect(ref.scores.blue.panels).toBe(0)
    } finally {
      sim.free()
    }
  })
}
