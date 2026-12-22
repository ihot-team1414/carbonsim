import { BRANCHES, FACES, REEFS, STATIONS, type BranchLevel } from './field'
import type { Game2025 } from './game'
import { Pilot, type Job, type View } from './policy'
import { idle, type Command } from './robot'

const { hypot } = Math
export const goals = ['L4', 'L3', 'L2', 'L1', 'Algae'] as const
export type Goal = (typeof goals)[number]
export type DriverInput = {
  vx: number
  vz: number
  omega: number
  goal: Goal
  /** Lower the rollers and keep steering. */
  floor?: boolean
  /** Drive to the nearest loose Coral and take it. */
  fetch?: boolean
  /** Line up with the goal and raise the tool. */
  align?: boolean
  /** Line up and release. */
  score?: boolean
  climb?: boolean
}

// Solo drive. The driver steers. Holding a button hands one job to the same
// motion code that the pilot uses, with the same pose error and joint limits.
export class Driver {
  private assist: Pilot
  private job?: Job
  constructor(private readonly game: Game2025) {
    this.assist = new Pilot(game.side)
  }
  get label() {
    return this.job ? this.assist.label : 'Driver control'
  }
  private pick(v: View, input: DriverInput): Job | undefined {
    const { side } = this.game
    const own = v.pose
    if (input.climb) {
      if (this.job?.kind === 'climb') return this.job
      const free = [0, 1, 2].filter((i) => !v.claims.cages.has(i))
      return { kind: 'climb', cage: free[0] ?? 1 }
    }
    if (input.fetch) {
      if (v.coral !== 'none') return
      const job = this.job
      if (job?.kind === 'floor' && v.floor.some((f) => f.id === job.id)) return job
      const near = [...v.floor].sort(
        (a, b) => hypot(a.x - own.x, a.z - own.z) - hypot(b.x - own.x, b.z - own.z),
      )[0]
      if (near) return { kind: 'floor', id: near.id }
      const [a, b] = STATIONS[side].map((s) => hypot(s.center.x - own.x, s.center.z - own.z))
      return { kind: 'feed', bay: a < b ? 0 : 1 }
    }
    if (!input.align && !input.score) return
    if (v.algae) {
      if (this.job?.kind === 'net' || this.job?.kind === 'processor') return this.job
      const processor: Job = { kind: 'processor' }
      const net: Job = { kind: 'net', z: own.z }
      const d = (j: Job) => {
        const t = this.assist.target(j, v)
        return hypot(t.x - own.x, t.z - own.z)
      }
      const z = this.assist.netZ(own.z)
      return d(processor) < d({ ...net, z }) ? processor : { kind: 'net', z }
    }
    const c = REEFS[side]
    if (input.goal === 'Algae' || v.coral === 'none') {
      if (this.job?.kind === 'algae' && v.staged(this.job.face)) return this.job
      const face = FACES[side]
        .filter((f) => v.staged(f.id))
        .sort(
          (a, b) =>
            hypot(c.x + a.n.x * 1.3 - own.x, c.z + a.n.z * 1.3 - own.z) -
            hypot(c.x + b.n.x * 1.3 - own.x, c.z + b.n.z * 1.3 - own.z),
        )[0]
      return face && v.coral === 'none' ? { kind: 'algae', face: face.id } : undefined
    }
    if (input.goal === 'L1') {
      if (this.job?.kind === 'trough') return this.job
      const face = [...FACES[side]].sort(
        (a, b) =>
          hypot(c.x + a.n.x * 1.3 - own.x, c.z + a.n.z * 1.3 - own.z) -
          hypot(c.x + b.n.x * 1.3 - own.x, c.z + b.n.z * 1.3 - own.z),
      )[0]
      return { kind: 'trough', face: face.id }
    }
    if (this.job?.kind === 'score') {
      const b = BRANCHES[side][this.job.branch]
      if (b.level === input.goal && (v.open(b) || v.coral === 'leaving')) return this.job
    }
    const level = input.goal as BranchLevel
    const best = BRANCHES[side]
      .filter((b) => b.level === level && v.open(b))
      .sort((a, b) => {
        const d = (q: typeof a) => {
          const t = this.assist.target({ kind: 'score', branch: q.id }, v)
          return hypot(t.x - own.x, t.z - own.z)
        }
        return d(a) - d(b)
      })[0]
    return best ? { kind: 'score', branch: best.id } : undefined
  }
  command(input: DriverInput): Command {
    const v = this.game.view()
    this.job = this.pick(v, input)
    if (this.job) {
      const cmd = this.assist.decide(v, this.job)
      if (!input.score && this.job.kind !== 'algae') cmd.eject = v.coral === 'leaving'
      return cmd
    }
    return {
      ...idle,
      vx: input.vx,
      vz: input.vz,
      omega: input.omega,
      pose: v.algae
        ? 'carry_algae'
        : v.coral !== 'ready'
          ? 'hover'
          : v.lift.arm > 0.8
            ? 'start'
            : 'carry_coral',
      intake: input.floor ? 'floor' : 'stow',
      collect: input.floor || v.coral === 'loading',
    }
  }
}
