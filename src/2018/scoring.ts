import type { Alliance } from '../../shared/game'
import type { Base } from '../../shared/physics'
import { cos, sin } from '../../shared/physics/rigid'
import {
  autoLine,
  autonomous,
  duration,
  fromWall,
  opposite,
  sides,
  signs,
  type Layout,
} from './dimensions'
import { Balance } from './balance'
import { bonus, type Support } from './climb'
import { beamIds, type BeamId } from './goals'
import { lit } from './parts'
import { half, halfLength } from './robot'
import { timerLights } from './stations'
import { PowerUps } from './vault'

type Claim = { owner: Alliance; next: number }
export type Owners = Partial<Record<BeamId, Alliance>>
const tally = () => ({
  autoRun: 0,
  ownership: 0,
  autoOwnership: 0,
  boost: 0,
  parked: 0,
  climbed: 0,
  quest: false,
})
export class Scorekeeper {
  readonly crossed = new Set<number>()
  readonly totals = { blue: tally(), red: tally() }
  readonly beams: Record<BeamId, Balance>
  readonly power = new PowerUps()
  readonly owners: Owners = {}
  private claims: Partial<Record<BeamId, Claim>> = {}
  constructor(layout: Layout) {
    this.beams = {
      blue: new Balance('blue', layout.switch),
      scale: new Balance('scale', layout.scale),
      red: new Balance('red', layout.switch),
    }
  }
  autoRun(slot: number, side: Alliance, b: Base) {
    if (this.crossed.has(slot)) return
    const front =
      fromWall(side, b.x) + Math.abs(cos(b.yaw)) * halfLength + Math.abs(sin(b.yaw)) * half
    if (front >= autoLine) {
      this.crossed.add(slot)
      this.totals[side].autoRun += 5
    }
  }
  // A point interval starts at the instant ownership is established, then
  // repeats every full second as long as the claim is continuous (§4.2).
  update(now: number) {
    this.power.advance(now)
    for (const id of beamIds) {
      const beam = this.beams[id]
      beam.judge(now)
      const goal = id === 'scale' ? 'scale' : 'switch'
      const forced = sides.find(
        (side) => (id === 'scale' || side === id) && this.power.affects(side, 'force', goal),
      )
      const owner = forced ?? beam.owner
      this.owners[id] = owner
      if (!owner) {
        delete this.claims[id]
        continue
      }
      let claim = this.claims[id]
      if (!claim || claim.owner !== owner) claim = this.claims[id] = { owner, next: now }
      if (now + 1e-8 >= claim.next) {
        const points = this.totals[owner]
        const auto = now <= autonomous
        const boost = this.power.affects(owner, 'boost', goal)
        if (auto) points.autoOwnership += 2
        else if (boost) points.boost++
        points.ownership += auto || boost ? 2 : 1
        claim.next++
      }
    }
    if (now === autonomous)
      for (const side of sides) {
        this.totals[side].quest = this.totals[side].autoRun === 15 && this.owners[side] === side
      }
  }
  finish(side: Alliance, results: Support[]) {
    const t = this.totals[side]
    t.parked = results.filter((r) => r === 'parked').length
    t.climbed = results.filter((r) => r === 'climbed').length
  }
  score(side: Alliance) {
    const { autoRun, ownership, climbed, parked } = this.totals[side]
    const vault = this.power[side]
    return autoRun + ownership + 5 * vault.cubes + bonus(climbed, parked, vault.played.levitate)
  }
  // Human players fill one column at a time. Save Boost for actual ownership
  // and Force for a denied target, or spend a partial bank before the buzzer.
  strategy(side: Alliance, time: number) {
    const { count, played } = this.power[side]
    if (!played.levitate && count.levitate === 3) this.power.press(side, 'levitate', time)
    for (const power of ['boost', 'force'] as const) {
      if (played[power] || !count[power] || (count[power] < 3 && time < duration - 24)) continue
      const ownsSwitch = this.owners[side] === side
      const ownsScale = this.owners.scale === side
      const wants = power === 'boost' ? ownsSwitch && ownsScale : !ownsScale || !ownsSwitch
      if (wants || time > duration - 23) this.power.press(side, power, time)
    }
  }
  lights(time: number) {
    const lights: Record<string, number> = {}
    for (const id of beamIds)
      for (const s of signs) {
        const side = this.beams[id].blue === s ? 'blue' : 'red'
        const owner = this.owners[id]
        const target = id === 'scale' ? 'scale' : 'switch'
        const selected = id === 'scale' || id === side
        const pulse = 0.5 + 0.5 * cos(time * Math.PI * 3)
        const bright = owner === side ? pulse : 0
        const blue = 0x066eff + Math.floor(bright * 68) * 0x10000 + Math.floor(bright * 84) * 0x100
        const red = 0xff1424 + Math.floor(bright * 94) * 0x100 + Math.floor(bright * 57)
        const full = side === 'blue' ? blue : red
        const dim = side === 'blue' ? 0x0b3682 : 0x851124
        const force = selected && this.power.affects(side, 'force', target)
        const boost = selected && this.power.affects(side, 'boost', target)
        const key = id + s
        const value = owner === opposite(side) ? dim : full
        lights[key] = value
        lights[key + 'Corner'] = force ? lit[opposite(side)] : value
        for (let edge = 0; edge < 4; edge++) {
          lights[key + edge] = boost ? (Math.floor(time * 8) % 4 === edge ? full : dim) : value
        }
      }
    for (const side of sides) this.power.lights(side, lights, lit[side], time)
    timerLights(lights, time)
    return lights
  }
}
