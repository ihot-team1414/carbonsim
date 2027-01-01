import { RangeControl } from '../../../shared/ui/RangeControl'
import {
  Button,
  Label,
  Table,
  TableHeader,
  TableRow,
  TableHead,
} from '../../../shared/ui/components'
import { Load, Modules, Motors } from './Instruments'
import { useSyncExternalStore, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { Restart, Play, Cone, Cube } from '../../../shared/ui/icons'
import { store } from '../../../shared/ui/store'
import {
  GRID,
  BUMPER,
  minReach,
  names,
  limits,
  fk,
  DRIVE_SPEED,
  type Config,
  type Plan,
  type Pose,
} from '../motion'
import { weights, gearing } from '../physics'
import { INCH } from '../drive'
import { DriveProfile, ImpactProfile } from './profile'

type Lesson =
  | { tab: 'kin'; lab: Pose; piece: Config['piece']; forward: boolean; colors: readonly string[] }
  | { tab: 'plan' | 'power'; config: Config; cycle: Plan }
const contents = store<{ lesson?: Lesson; revision: number }>({ revision: 0 })
// The solver attaches a slider to the current plan immediately. Replace the
// previous plan's controls atomically, retaining keyboard focus across edits.
export function showLesson(lesson: Lesson) {
  const focus = document.activeElement
  const slider = focus?.closest<HTMLElement>(
    '#kin [data-control],#plan [data-control],#power [data-control]',
  )?.dataset.control
  flushSync(() => contents.publish({ lesson, revision: contents.read().revision + 1 }))
  if (slider)
    document
      .querySelector<HTMLElement>('[data-control="' + slider + '"] [role=slider]')
      ?.focus({ preventScroll: true })
}
export function Lessons() {
  const { lesson, revision } = useSyncExternalStore(contents.subscribe, contents.read)
  return (
    <>
      <section id="kin" hidden>
        {lesson?.tab === 'kin' && <Kinematics key={revision} {...lesson} />}
      </section>
      <section id="plan" hidden>
        {lesson?.tab === 'plan' && <Planning key={revision} {...lesson} />}
      </section>
      <section id="power" hidden>
        {lesson?.tab === 'power' && <Dynamics key={revision} {...lesson} />}
      </section>
    </>
  )
}
const num = (n: number) => n.toFixed(2)
export function Slider({
  id,
  label,
  min,
  max,
  value,
  unit,
  step = 1,
  color = 'var(--signal)',
}: {
  id: string
  label: string
  min: number
  max: number
  value: number
  unit: string
  step?: number
  color?: string
}) {
  return (
    <Label className="slider" style={{ '--c': color } as CSSProperties}>
      <span className="row">
        <span>{label}</span>
        <output id={id + 'Val'}>
          {step < 1 ? num(value) : Math.round(value)}
          {unit}
        </output>
      </span>
      <RangeControl id={id} label={label} min={min} max={max} step={step} initial={value} />
    </Label>
  )
}
function Kinematics({ lab, piece, forward, colors }: Extract<Lesson, { tab: 'kin' }>) {
  const f = fk(lab, piece)
  return (
    <>
      <div className="heading">
        <h1>Kinematics</h1>
        <Button id="resetLab" title="Reset lab">
          <Restart />
        </Button>
      </div>
      <div className="seg">
        <Button id="forward" className={forward ? 'on' : ''}>
          Forward
        </Button>
        <Button id="inverse" className={!forward ? 'on' : ''}>
          Inverse
        </Button>
      </div>
      <p>
        {forward
          ? 'Set three joint angles and watch where the gripper lands. The elbow and wrist angles are relative to the link before them.'
          : 'Drag the white target or set a grip point and pitch. The solver subtracts the tool offset, then finds the two angles that put the wrist there.'}
      </p>
      {forward ? (
        names.map((name, i) => (
          <Slider
            key={name}
            id={'j' + i}
            label={name}
            min={limits[i][0]}
            max={limits[i][1]}
            value={lab[i]}
            unit="°"
            color={colors[i]}
          />
        ))
      ) : (
        <>
          <Slider id="j0" label="Target X" min={-2.4} max={2.4} value={f.x} unit=" m" step={0.01} />
          <Slider id="j1" label="Target Y" min={0} max={2.5} value={f.y} unit=" m" step={0.01} />
          <Slider
            id="j2"
            label="Tool pitch"
            min={-180}
            max={180}
            value={((f.pitch + 540) % 360) - 180}
            unit="°"
          />
        </>
      )}
      <div id="labNote" className="tip"></div>
      <div className="formula" id="math"></div>
      <p className="note">
        {forward
          ? 'Try rotating only the shoulder. All three links turn together. What stays constant?'
          : 'Only the front elbow solution is enabled. Move the target toward full extension to investigate the reach limit.'}
      </p>
    </>
  )
}
type PlanProps = { cycle: Plan; config: Config }
function Planning({ cycle, config }: PlanProps) {
  const route = cycle.route
  const direct = !cycle.comparison.some((s) => s.reason)
  const peak = Math.max(
    ...cycle.comparison.map((s) => Math.max(s.f.my + 0.067, s.f.wy + 0.059, s.f.ey + 0.061)),
  )
  const actual = (GRID - BUMPER - cycle.place[3]) / INCH
  const error = cycle.comparison.find((s) => s.reason)?.reason
  const deployment = cycle.phases.find((s) => s.name === 'Deploy')?.approach
  const phases = cycle.phases.filter((s) =>
    ['Grip', 'Drive', 'Strafe', 'Deploy', 'Place', 'Stow'].includes(s.name),
  )

  return (
    <>
      <div className="heading">
        <h1>Path planning</h1>
        <Button id="resetPlan" title="Reset planner">
          <Restart />
        </Button>
      </div>
      <p>
        The arm moves in one plane. Try a 2″ error in each direction and watch which part of the
        robot corrects it.
      </p>
      <Slider
        id="back"
        label="Behind grid"
        min={0}
        max={6}
        value={config.gap / INCH}
        unit="″"
        step={0.5}
      />
      <Slider
        id="across"
        label="Lateral error"
        min={-6}
        max={6}
        value={config.lateral / INCH}
        unit="″"
        step={0.5}
      />
      <Button className="inlineAction" id="offsetDemo">
        Try 2″ back and 2″ to the side
      </Button>
      <div className="tip">
        {Math.abs(actual - config.gap / INCH) > 0.01
          ? 'Beyond reach. Swerve closes the gap to ' + actual.toFixed(1) + '″.'
          : 'The bumper stops ' + actual.toFixed(1) + '″ from the grid.'}{' '}
        {config.lateral
          ? 'Swerve corrects ' + Math.abs(config.lateral / INCH).toFixed(1) + '″ sideways.'
          : ''}{' '}
        {deployment
          ? 'The arm starts opening ' + deployment.distance.toFixed(2) + ' m before the stop.'
          : 'The arm waits for a clear approach.'}{' '}
        The arm aims for the predicted stop. Speed and turning limit how far it can reach on the
        way.
      </div>
      {config.source === 'floor' && (
        <>
          <Slider
            id="distance"
            label="Floor pickup reach"
            min={minReach(config.piece)}
            max={1.34}
            value={config.distance}
            unit=" m"
            step={0.01}
          />
          <Button id="optimize" className="inlineAction">
            Find best pickup distance
          </Button>
        </>
      )}
      <Slider
        id="limit"
        label="Robot height limit"
        min={1.7}
        max={2.2}
        value={config.limit}
        unit=" m"
        step={0.01}
      />
      <p id="plannerNote" className="note">
        {direct ? (
          'Direct interpolation clears this deployment.'
        ) : (
          <>
            <b style={{ color: 'var(--red)' }}>Red</b> is direct interpolation.{' '}
            {peak > config.limit ? 'Peak ' + num(peak) + ' m exceeds the limit.' : error + '.'}{' '}
            <b style={{ color: 'var(--blue)' }}>Blue</b> uses A* with {route.length - 2}{' '}
            intermediate poses.
          </>
        )}{' '}
        The curves track the roller envelope during deployment.
      </p>
      <div className="steps">
        {phases.map((ph) => (
          <Button key={cycle.phases.indexOf(ph)} data-phase={cycle.phases.indexOf(ph)}>
            {ph.name}
            <span className="mono">{num(ph.start)} s</span>
          </Button>
        ))}
      </div>
      <p className="note">
        {cycle.feasible} of {cycle.tests} sampled pitch options passed the pickup and placement
        checks.
      </p>
    </>
  )
}
function Dynamics({ cycle, config }: PlanProps) {
  const m = weights(config, true)
  const speedLabel = DRIVE_SPEED.toFixed(2) + ' m/s'
  return (
    <>
      <div className="heading">
        <h1>Dynamics</h1>
        <Button id="resetPower" title="Reset estimates">
          <Restart />
        </Button>
      </div>
      <p>
        Blue marks the center of mass. Orange marks the load on the carpet. The blue planes follow
        the bumpers.
      </p>
      <h3>Roller release</h3>
      <div className="seg releases">
        {(['cone', 'cube'] as const).map((piece) => (
          <Button
            key={piece}
            data-release={piece}
            className={config.piece === piece ? 'on' : ''}
            aria-pressed={config.piece === piece}
          >
            {piece === 'cone' ? (
              <>
                <Cone /> Cone
              </>
            ) : (
              <>
                <Cube /> Cube
              </>
            )}
          </Button>
        ))}
      </div>
      <Slider
        id="exitSpeed"
        label="Exit speed"
        min={0.1}
        max={1.5}
        value={cycle.flight.exitSpeed}
        unit=" m/s"
        step={0.01}
      />
      <div id="impactPlot">
        <ImpactProfile plan={cycle} />
      </div>
      <div className="row replayActions">
        <Button className="secondary" id="watchGrip">
          Intake
        </Button>
        <Button className="secondary" id="watchExit">
          <Play /> Replay release
        </Button>
      </div>
      <p className="note">
        Drag the chart to inspect each impact. Above the dashed line, the{' '}
        {config.piece === 'cone' ? 'open rim' : 'cube center'} is moving up. Change speed to repeat
        the same throw. This experiment leaves your match untouched.
      </p>
      <DriveProfile plan={cycle} />
      <Load />
      <h3>Arm motors</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Joint</TableHead>
            <TableHead>N·m</TableHead>
            <TableHead>RPM</TableHead>
            <TableHead>A</TableHead>
            <TableHead>V</TableHead>
          </TableRow>
        </TableHeader>
        <Motors />
      </Table>
      <p className="note">
        Torque is at the output. Speed, current and voltage are per motor. Negative values indicate
        direction.
      </p>
      <h3>Mass estimates</h3>
      <Slider
        id="ballast"
        label="Chassis and belly pan"
        min={20}
        max={58}
        value={config.ballast}
        unit=" kg"
      />
      <Slider
        id="massScale"
        label="Moving mass scale"
        min={0.65}
        max={1.6}
        value={config.massScale}
        unit="×"
        step={0.05}
      />
      <div className="steps masslist">
        {['Upper arm', 'Forearm', 'Wrist and intake', 'Game piece'].map((label, i) => (
          <div key={label} className="row">
            {label}
            <span className="mono">{m[i + 1].toFixed(3)} kg</span>
          </div>
        ))}
      </div>
      <h3>Swerve modules</h3>
      <Modules />
      <details>
        <summary>Motor and stability model</summary>
        <p>
          Two NEOs per shoulder and elbow drive, one NEO 550 for wrist motion and another for the
          rollers. Estimated reductions are {gearing.map((x) => x.toFixed(1)).join(', ')} to 1. The
          rollers use a 40∶6 reduction with assumed feed resistance of 18 N for a cone and 10 N for
          a cube. The drive model uses{' '}
          <a
            href="https://www.swervedrivespecialties.com/products/mk5i-swerve-module"
            target="_blank"
            rel="noreferrer"
          >
            SDS MK5 R2
          </a>{' '}
          gearing (6.03 to 1), 4″ wheels and NEOs. Free speed is 16.9 ft/s, and software stops at{' '}
          {speedLabel}. Voltage and acceleration limit actual travel. The CAD retains its original
          REV modules.
        </p>
        <p>
          Inverse dynamics sums gravity, inertia and acceleration at each joint. The timing pass
          slows moves near motor limits or a wheel contact edge. A negative tip margin predicts
          wheel lift. This is an estimate with rigid links and ideal traction.
        </p>
      </details>
    </>
  )
}
