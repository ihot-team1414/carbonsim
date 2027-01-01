import { useId, useMemo, useState } from 'react'
import { Button, Input, Slider } from '../../../shared/ui/components'
import { ArrowRight } from '../../../shared/ui/icons'
import { cagePull, cageRobot, type CagePoint, type CagePull, type CageRobot } from '../../2025/cage'
import { saveCsv, TrialDialog, type TrialControls } from './TrialDialog'
import './cageTest.css'

const steps = 1000
const percent = (step: number) => ((100 * step) / steps).toFixed(1) + '%'

function support(p: CagePull) {
  if (p.support === 'free') return 'Free hang'
  if (p.support === 'wheels') return 'Both axles'
  const tyre = p.wheels.findIndex(([, h]) => h - p.wheelRadiusIn < 1e-8)
  if (tyre < 0) return 'Bumper'
  if (p.bumper.some(([, h]) => h < 1e-8)) return 'Tyre + bumper'
  return tyre ? 'Front tyre' : 'Rear tyre'
}

function save(poses: CagePull[], robot: CageRobot) {
  const rows = [
    'travel_pct,mass_lb,com_x_in,com_height_in,arm_deg,pitch_nose_down_deg,relative_lean_deg,clearance_in,support,prop,chain_lbf,carpet_lbf,ears_lbf,prop_lbf,axial_lbf,arm_torque_in_lbf,required_mu',
  ]
  for (const p of poses)
    rows.push(
      [
        (100 * p.progress).toFixed(1),
        robot.massLb,
        robot.xIn,
        robot.heightIn,
        p.armDeg,
        p.pitchDeg,
        p.leanDeg,
        p.clearanceIn,
        p.support,
        p.prop ?? 'none',
        p.chainLbf,
        p.groundLbf,
        p.earsLbf,
        p.propLbf,
        p.slideLbf,
        p.torqueInLb,
        p.grip,
      ].join(','),
    )
  saveCsv('atoll-cage-pull.csv', rows.join('\n'))
}

function along([x, h]: CagePoint, [toX, toH]: CagePoint, distance: number): CagePoint {
  const f = distance / Math.hypot(toX - x, toH - h)
  return [x + (toX - x) * f, h + (toH - h) * f]
}

// One SVG unit per drawing inch. Keep the eye, carpet and scale stationary
// across the whole sweep, including the high, forward CoM case.
function Elevation({ p }: { p: CagePull }) {
  const grid = useId()
  const [rear, front, top, corner] = p.bumper
  const r = p.edgeRadiusIn
  const fillet = `L${along(corner, top, r)}A${r},${r} 0 0 1 ${along(corner, rear, r)}`
  const centerX = (rear[0] + top[0]) / 2
  const centerY = -(rear[1] + top[1]) / 2
  const eye = p.eye[1]
  const [x, h] = p.lowest
  return (
    <figure className="cageElevation">
      <figcaption>
        <span>2025 Atoll</span>
        <span>Deep cage</span>
        <span>Robot CoM</span>
        <span>5 in grid</span>
      </figcaption>
      <svg
        viewBox="-30 -46 76 50"
        role="img"
        aria-label={`Atoll side view. ${support(p)}, ${p.clearanceIn.toFixed(3)} in above carpet.`}
      >
        <defs>
          <pattern id={grid} width="5" height="5" patternUnits="userSpaceOnUse">
            <path d="M5 0H0V5" fill="none" stroke="var(--line)" strokeWidth=".22" />
          </pattern>
        </defs>
        <rect x="-30" y="-46" width="76" height="46" fill={`url(#${grid})`} />
        <g transform="scale(1 -1)" fill="none" strokeLinejoin="round">
          <g stroke="var(--mist-400)" strokeWidth=".18">
            <path d={`M-30 0H46M42 0V${eye}h-1.2m1.2 0h1.2`} />
            <path d={`M0 0V${eye}H42`} strokeDasharray=".65 .65" strokeOpacity=".55" />
          </g>
          <g stroke="var(--b)">
            <path d={`M0 46V${eye}`} strokeWidth=".65" strokeDasharray="1.25 .25" />
            <path d="M0 40H5" strokeWidth=".18" />
            <path
              d={`M${p.far[0]}L${p.near[0]}M${p.far[1]}L${p.eye} ${p.near[1]}Z`}
              strokeWidth=".5"
            />
            <path d={`M${p.far.join('L')}M${p.near.join('L')}`} strokeWidth={2 * p.pipeRadiusIn} />
          </g>
          <g stroke="var(--a)">
            <path
              d={`M${p.saddle}L${p.wheels[0]} ${p.pivot} ${p.wheels[1]}`}
              strokeWidth=".65"
              strokeOpacity=".6"
            />
            <path d={`M${rear}L${front} ${top}${fillet}Z`} fill="#203b58" strokeWidth=".24" />
            {p.wheels.map(([cx, cy], i) => (
              <g key={i} transform={`translate(${cx} ${cy})`}>
                <circle r={p.wheelRadiusIn} fill="var(--well)" strokeWidth=".2" />
                <circle r={p.wheelRadiusIn * 0.55} strokeWidth=".23" />
                <circle r=".34" fill="var(--a)" stroke="none" />
              </g>
            ))}
            <circle
              cx={p.saddle[0]}
              cy={p.saddle[1]}
              r={p.saddleRadiusIn}
              fill="var(--a)"
              stroke="none"
            />
            <path d={`M${p.pivot}L${p.pin} ${p.latch}`} strokeWidth="1.2" />
          </g>
          <g fill="var(--well)" strokeWidth=".4">
            {[p.eye, p.latch, p.pin, p.pivot].map(([cx, cy], i) => (
              <circle key={i} cx={cx} cy={cy} r=".87" stroke={i < 2 ? 'var(--b)' : 'var(--a)'} />
            ))}
          </g>
          <g transform={`translate(${p.robotCom})`} fill="var(--ink)">
            <circle r="1.25" stroke="var(--ink)" strokeWidth=".22" fill="var(--well)" />
            <path d="M0 0V1.25A1.25 1.25 0 0 0 1.25 0ZM0 0V-1.25A1.25 1.25 0 0 0 -1.25 0Z" />
          </g>
          {p.groundPoint ? (
            <path
              transform={`translate(${p.groundPoint})`}
              d="M0 -3.5V0M-1.2 -1.6L0 0L1.2 -1.6"
              stroke="var(--ink)"
              strokeWidth=".43"
            />
          ) : (
            <path d={`M${x} 0V${h}m-1 0h2M${x - 1} 0h2`} stroke="var(--ink)" strokeWidth=".28" />
          )}
        </g>
        <g dominantBaseline="central">
          <text
            fill="var(--a)"
            textAnchor="middle"
            transform={`translate(${centerX} ${centerY}) rotate(${p.pitchDeg})`}
          >
            1414
          </text>
          <text fill="var(--b)" x="6" y="-40">
            Chain {p.chainLbf.toFixed(1)} lbf
          </text>
          <text
            fill="var(--mist-300)"
            textAnchor="middle"
            transform={`translate(44 ${-eye / 2}) rotate(-90)`}
          >
            {eye.toFixed(2)} in
          </text>
          {h > 3 && (
            <text fill="var(--ink)" x={x + 1.4} y={-h / 2}>
              {h.toFixed(2)} in
            </text>
          )}
        </g>
      </svg>
    </figure>
  )
}

const fields = [
  ['massLb', 'Mass', 120, 155, 0.1, 'lb'],
  ['xIn', 'CoM X', -3, 3, 0.01, 'in'],
  ['heightIn', 'CoM height', 9, 15, 0.01, 'in'],
] as const

function Setup({ robot, set }: { robot: CageRobot; set: (r: CageRobot) => void }) {
  const [edit, setEdit] = useState<{ key: keyof CageRobot; text: string }>()
  return (
    <div className="cageSetup">
      <div className="cageRow">
        <h3>Robot setup (+X forward)</h3>
        <Button onClick={() => set(cageRobot)}>Reset</Button>
      </div>
      {fields.map(([key, name, min, max, step, unit]) => {
        const change = (v: number) => set({ ...robot, [key]: Math.min(max, Math.max(min, v)) })
        return (
          <div key={key}>
            <label title={`${min} to ${max} ${unit}`}>
              {name}
              <span>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={min}
                  max={max}
                  step={step}
                  aria-label={name + ' (' + unit + ')'}
                  value={edit?.key === key ? edit.text : robot[key]}
                  onChange={(e) => {
                    const { value, valueAsNumber: v } = e.currentTarget
                    setEdit({ key, text: value })
                    if (v >= min && v <= max) change(v)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  onBlur={(e) => {
                    const v = e.currentTarget.valueAsNumber
                    setEdit(undefined)
                    if (Number.isFinite(v) && v !== robot[key]) change(v)
                  }}
                />
                {unit}
              </span>
            </label>
            <Slider
              min={min}
              max={max}
              step={step}
              value={[robot[key]]}
              aria-label={name}
              aria-valuetext={robot[key] + ' ' + unit}
              onValueChange={([v]) => change(v)}
            />
          </div>
        )
      })}
    </div>
  )
}

function Readings({ p }: { p: CagePull }) {
  const pitch =
    Math.abs(p.pitchDeg).toFixed(2) + '°' + (p.pitchDeg ? (p.pitchDeg > 0 ? ' down' : ' up') : '')
  const rows = [
    ['Robot pitch', pitch],
    ['Relative cage lean', p.leanDeg.toFixed(2) + '°'],
    ['Chain tension', p.chainLbf.toFixed(2) + ' lbf'],
    ['Carpet reaction', p.groundLbf.toFixed(2) + ' lbf'],
    ['Both ears', p.earsLbf.toFixed(2) + ' lbf'],
    ['Prop load', p.propLbf.toFixed(2) + ' lbf'],
    ['Axial demand', p.slideLbf.toFixed(2) + ' lbf'],
    ['Estimated arm torque', p.torqueInLb.toFixed(2) + ' in·lbf'],
    ['Required grip μ', p.grip.toFixed(3)],
  ]
  return (
    <>
      <div className="cageBalance">
        <div>
          <h3>Carpet clearance</h3>
          <output aria-label="Carpet clearance">
            {p.clearanceIn.toFixed(3)} <small>in</small>
          </output>
        </div>
        <div>
          <h3>Support</h3>
          <output aria-label="Support">{support(p)}</output>
        </div>
      </div>
      <dl className="cageReadings">
        {rows.map(([name, value]) => (
          <div className="cageRow" key={name}>
            <dt>
              {name}
              {name === 'Prop load' && ` (${p.prop ?? 'clear'})`}
            </dt>
            <dd>
              <output aria-label={name}>{value}</output>
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function Peak({
  poses,
  field,
  tick,
  seek,
}: {
  poses: CagePull[]
  field: 'earsLbf' | 'torqueInLb'
  tick: number
  seek: (step: number) => void
}) {
  const { peak, points } = useMemo(() => {
    let peak = 0
    for (let i = 1; i < poses.length; i++) if (poses[i][field] > poses[peak][field]) peak = i
    const points = poses
      .map((p, i) => i + ',' + (100 - (100 * p[field]) / poses[peak][field]).toFixed(2))
      .join(' ')
    return { peak, points }
  }, [poses, field])
  const [name, unit] = field === 'earsLbf' ? ['Ear load', 'lbf'] : ['Arm torque', 'in·lbf']
  return (
    <Button className="cagePeak" onClick={() => seek(peak)} aria-pressed={tick === peak}>
      <span>
        {name}
        <b>
          {poses[peak][field].toFixed(2)} {unit}
        </b>
      </span>
      <svg viewBox={`0 0 ${steps} 100`} preserveAspectRatio="none" aria-hidden="true">
        <polyline points={points} vectorEffect="non-scaling-stroke" />
        <path d={`M${tick} 0V100`} vectorEffect="non-scaling-stroke" />
      </svg>
      {percent(peak)} <ArrowRight />
    </Button>
  )
}

export function CageTest(controls: TrialControls) {
  const [robot, setRobot] = useState<CageRobot>(cageRobot)
  const [tick, seek] = useState(steps)
  const poses = useMemo(
    () => Array.from({ length: steps + 1 }, (_, i) => cagePull(i / steps, robot)),
    [robot],
  )
  const p = poses[tick]
  return (
    <TrialDialog {...controls} title="Cage pull">
      <div className="cageTest">
        <div>
          <Elevation p={p} />
          <div className="cageTravel">
            <div className="cageRow">
              <h3>
                Arm travel <output>{percent(tick)}</output>
              </h3>
              <output aria-label="Arm angle">{p.armDeg.toFixed(1)}° out</output>
            </div>
            <Slider
              min={0}
              max={100}
              step={100 / steps}
              value={[(100 * tick) / steps]}
              aria-label="Arm travel"
              aria-valuetext={percent(tick)}
              onValueChange={([v]) => seek(Math.round((v * steps) / 100))}
            />
            <div className="cageRow">
              <Button onClick={() => seek(0)}>Latched</Button>
              <Button onClick={() => seek(steps)}>Full pull</Button>
            </div>
          </div>
          <Setup robot={robot} set={setRobot} />
        </div>
        <div>
          <Readings p={p} />
          <div className="cagePeaks" role="group" aria-label="Jump to peak">
            <div className="cageRow">
              <h3>Jump to peak</h3>
              <span>0.1% steps</span>
            </div>
            <Peak field="earsLbf" poses={poses} tick={tick} seek={seek} />
            <Peak field="torqueInLb" poses={poses} tick={tick} seek={seek} />
          </div>
        </div>
        <div className="cageFoot">
          <p>
            Both near pipes are prelatched. Quasi-static loads include both sides. Torque uses ear
            normals only. Grip μ assumes friction alone prevents sliding. Clearance covers tyres and
            bumpers only. No strength prediction.
          </p>
          <Button onClick={() => save(poses, robot)}>Save CSV</Button>
        </div>
      </div>
    </TrialDialog>
  )
}
