// Measure Encore and a Note in the physics engine. The tables in src/2024/shots.ts,
// the Source landings in field.ts and the timings in calibration.ts come from here.
//   bun tools/2024/shots.ts pickup | passes | source | speaker | amp | climb
import { loadPhysics, Simulation, type RigidRobot } from '../../shared/physics/rigid'
import { relative } from '../../shared/physics/rigid/math'
import type { Twist } from '../../shared/physics'
import { climbSpots, Climber } from '../../src/2024/climb'
import { AMPS, FIELD, SPEAKERS, X, sides } from '../../src/2024/field'
import { Stock } from '../../src/2024/notes'
import { crescendo, goalRegion } from '../../src/2024/pieces'
import { encore, hookPoses, loaded, travel } from '../../src/2024/robots/encore'
import { ampDock, ampWall, flat, lob, solveShot } from '../../src/2024/shots'

await loadPhysics()
const { PI, abs, atan2, cos, hypot, max, min, sign, sin } = Math
const still: Twist = { vx: 0, vz: 0, omega: 0 }
const fastest = 14
const isFlywheel = (id: string) => id.startsWith('flywheel')
const run = (tread: number, feed: number) =>
  Object.fromEntries(encore.rollers.map(({ id }) => [id, isFlywheel(id) ? tread / fastest : feed]))
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
const show = (v: number[], digits = 2) =>
  `${mean(v).toFixed(digits)} ±${Math.sqrt(mean(v.map((x) => (x - mean(v)) ** 2))).toFixed(digits)}`
/** A spread of numbers from -size to size in a shuffled order. */
const offset = (k: number, n: number, size: number) => size * ((2 * ((k * 3) % n)) / (n - 1) - 1)

type Trial = { sim: Simulation; robot: RigidRobot; note: number; seconds: number }
/** Set a robot down `back` metres short of a Note and have it pick that up. */
function pickup(at: { x: number; z: number; yaw: number }, side: number, pace = 1.5): Trial {
  const sim = new Simulation({ ...crescendo, walls: FIELD })
  const c = cos(at.yaw),
    s = sin(at.yaw)
  const note = sim.world.add('note', {
    position: [at.x + 0.9 * c - side * s, 0.0254, at.z + 0.9 * s + side * c],
  })
  const robot = sim.addRobot(encore, at)
  robot.intake('note')
  let touched = 0,
    tick = 0
  for (; tick < 400 && !robot.held.length; tick++) {
    const go = touched && tick > touched + 20 ? 0 : pace
    sim.step([{ vx: go * c, vz: go * s, omega: 0 }])
    if (!touched && robot.gripping.length) touched = tick
  }
  return { sim, robot, note, seconds: (tick - touched) / sim.world.rate }
}
/** Raise the shooter and spin up while the chassis does what `drive` says. */
function ready(
  t: Trial,
  pitch: number,
  tread: number,
  hook: number,
  drive: () => Twist = () => still,
) {
  const goal = travel(pitch)
  for (let i = 0; i < 240 && (i < 60 || abs(t.robot.joints[0] - goal) > 0.01); i++) {
    t.robot.aim([goal, hook])
    t.robot.runRollers(run(tread, 0))
    t.sim.step([drive()])
  }
}
type Exit = { seconds: number; speed: number; elevation: number; yaw: number }
function feed(t: Trial, tread: number, drive: () => Twist, each: (time: number) => boolean) {
  const { sim, robot, note } = t
  let exit: Exit | undefined
  for (let i = 1; i < 720; i++) {
    robot.runRollers(run(tread, i < 60 ? 1 : 0))
    sim.step([drive()])
    const [vx, vy, vz] = sim.world.get(note)!.velocity
    const speed = hypot(vx, vy, vz)
    if (!exit && speed > 1.5 && !robot.gripping.length)
      exit = {
        seconds: i / sim.world.rate,
        speed,
        elevation: atan2(vy, hypot(vx, vz)),
        yaw: atan2(-vz, -vx) - sim.bodies[0].yaw,
      }
    if (each(i / sim.world.rate)) break
  }
  return exit
}
const degrees = 180 / PI
const turned = (a: number) => atan2(sin(a), cos(a))

const jobs: Record<string, () => void> = {
  pickup() {
    const times: number[] = []
    for (let k = 0; k < 8; k++) {
      const t = pickup({ x: 4, z: 1.5, yaw: 0 }, offset(k, 8, 0.15), 1 + (k % 4))
      times.push(t.seconds)
      if (k === 7) {
        for (let i = 0; i < 60; i++) t.sim.step([still])
        const piece = t.sim.world.get(t.note)!
        const { position, rotation } = relative(t.robot.link('shooter'), piece)
        console.log('seat now', position, rotation, 'loaded uses', loaded.position)
      }
      t.sim.free()
    }
    console.log('front roller to seat', show(times), 's')
  },
  passes() {
    console.log(
      'pitch°  tread  exit  elevation-pitch  yaw°  feed s  air s  lands m  rests m  rests after s',
    )
    for (const [pitch, tread] of [
      ...[3, 4.9, 7, 9.1, 11.2, 12].map((v) => [flat.pitch, v]),
      ...[7, 9.1, 11.2, 12].map((v) => [lob.pitch, v]),
    ]) {
      const rows = Array.from({ length: 5 }, (_, k) => {
        const t = pickup({ x: 12.6, z: 1.5, yaw: 0 }, offset(k, 5, 0.12))
        ready(t, pitch, tread, hookPoses.shot)
        const { x } = t.sim.bodies[0]
        let air = 0,
          lands = 0,
          end = 0
        const exit = feed(
          t,
          tread,
          () => still,
          (time) => {
            const { position, velocity } = t.sim.world.get(t.note)!
            end = time
            if (!air && time > 0.3 && position[1] < 0.09 && velocity[1] > -1) {
              air = time
              lands = x - position[0]
            }
            return air > 0 && hypot(...velocity) < 0.05
          },
        )!
        const rests = x - t.sim.world.get(t.note)!.position[0]
        t.sim.free()
        return { exit, air: air - exit.seconds, lands, rests, slide: end - air }
      })
      console.log(
        [
          (pitch * degrees).toFixed(0),
          tread,
          show(rows.map((r) => r.exit.speed)),
          show(rows.map((r) => (r.exit.elevation - pitch) * degrees)),
          show(rows.map((r) => turned(r.exit.yaw) * degrees)),
          show(rows.map((r) => r.exit.seconds)),
          show(rows.map((r) => r.air)),
          show(rows.map((r) => r.lands)),
          show(rows.map((r) => r.rests)),
          show(rows.map((r) => r.slide)),
        ].join('  '),
      )
    }
  },
  source() {
    for (const side of sides)
      for (const bay of [1, 2, 3]) {
        const rows = Array.from({ length: 8 }, (_, seed) => {
          const sim = new Simulation({ ...crescendo, walls: FIELD })
          // The seed is how the human player happens to lay it in the chute.
          const note = new Stock(sim.world, seed).feed(`${side} source ${bay}`)
          for (let i = 0; i < 6; i++) sim.step([])
          sim.world.open(`${side} source ${bay}`)
          let down = 0,
            i = 0
          for (; i < 600; i++) {
            sim.step([])
            const { position, velocity } = sim.world.get(note.piece)!
            if (!down && position[1] < 0.06) down = i
            if (down && hypot(...velocity) < 0.05) break
          }
          const [x, , z] = sim.world.get(note.piece)!.position
          sim.free()
          return { down: down / 120, still: i / 120, x: X(side, x), z }
        })
        console.log(
          `${side} bay ${bay}`,
          'down after',
          show(rows.map((r) => r.down)),
          's, still after',
          show(rows.map((r) => r.still)),
          's at own-side x',
          show(rows.map((r) => r.x)),
          'z',
          show(rows.map((r) => r.z)),
        )
      }
  },
  speaker() {
    const goal = SPEAKERS.blue
    for (const bearing of [0, 25, 50]) {
      const line: string[] = []
      for (const range of [1.3, 1.7, 2.1, 2.5, 2.9]) {
        let scored = 0
        const tries = 8
        for (let k = 0; k < tries; k++) {
          const a = bearing / degrees
          const at = { x: goal.x + range * cos(a), z: goal.z + range * sin(a), yaw: a }
          const t = pickup(
            { ...at, x: at.x + 0.2 * cos(a), z: at.z + 0.2 * sin(a) },
            offset(k, tries, 0.13),
          )
          const aim = (): Twist => {
            const b = t.sim.bodies[0]
            const e = turned(solveShot(b, 'blue').yaw - b.yaw)
            return {
              vx: 3 * (at.x - b.x),
              vz: 3 * (at.z - b.z),
              omega: sign(e) * min(3, 6 * abs(e)),
            }
          }
          for (let i = 0; i < 90; i++) t.sim.step([aim()])
          const { pitch, speed } = solveShot(t.sim.bodies[0], 'blue')
          ready(t, pitch, speed, hookPoses.shot, aim)
          feed(t, speed, aim, (time) => {
            const [x, y, z] = t.sim.world.get(t.note)!.position
            const inside = x < -0.18 && x > -1 && y > 1.24 && y < 2.5 && abs(z - goal.z) < 0.53
            if (inside) scored++
            return inside || time > 1.2
          })
          t.sim.free()
        }
        line.push(`${range} m ${scored}/${tries}`)
      }
      console.log(`${bearing}° off square:`, line.join('  '))
    }
  },
  amp() {
    const dock = ampDock('blue')
    const best = solveShot({ ...still, ...dock, yaw: -PI / 2, half: 0, mass: 0 }, 'blue', 'amp')
    for (const pitch of [-3, 0, 3].map((d) => best.pitch + d / degrees))
      for (const tread of [best.speed - 0.7, best.speed, best.speed + 0.9]) {
        let scored = 0
        const tries = 8,
          times: number[] = []
        for (let k = 0; k < tries; k++) {
          const x = AMPS.blue.x + offset(k + 2, tries, 0.06)
          const t = pickup({ x, z: 2.4, yaw: -PI / 2 }, offset(k, tries, 0.14))
          // Lean on the wall, as a driver does.
          const press = (): Twist => {
            const b = t.sim.bodies[0]
            return {
              vx: 4 * (x - b.x),
              vz: -max(0.08, min(1.5, 2 * (b.z - ampWall))),
              omega: 4 * turned(-PI / 2 - b.yaw),
            }
          }
          for (let i = 0; i < 150; i++) t.sim.step([press()])
          ready(t, pitch, tread, hookPoses.amp, press)
          feed(t, tread, press, (time) => {
            const inside = t.sim.world.settled(goalRegion('blue', 'amp')).includes(t.note)
            if (inside) {
              scored++
              times.push(time)
            }
            return inside || time > 2.5
          })
          t.sim.free()
        }
        console.log(
          `${(pitch * degrees).toFixed(1)}° ${tread.toFixed(1)} m/s ${scored}/${tries}`,
          times.length ? `after ${show(times)} s` : '',
        )
      }
  },
  climb() {
    for (const side of sides)
      for (const spot of climbSpots(side)) {
        const sim = new Simulation({ ...crescendo, walls: FIELD })
        const robot = sim.addRobot(encore, {
          x: spot.x - 0.4 * cos(spot.yaw),
          z: spot.z - 0.4 * sin(spot.yaw),
          yaw: spot.yaw + 0.2,
        })
        const climber = new Climber(side, robot)
        let up = 0
        for (let i = 1; i < 720; i++) {
          const plan = climber.run(sim.bodies[0], true)
          if (plan) robot.aim(plan.joints)
          sim.step([plan?.drive ?? still])
          if (!up && climber.onstage) up = i / 120
        }
        console.log(
          side,
          'chain',
          spot.chain + 1,
          up ? `off the carpet after ${up.toFixed(2)} s` : 'never left the carpet',
          climber.onstage ? 'and still hanging' : 'and not hanging',
          `${robot.link('base').position[1].toFixed(2)} m up`,
        )
        sim.free()
      }
  },
}
const job = jobs[process.argv[2]]
if (job) job()
else console.log('Expected one of', Object.keys(jobs).join(', '))
