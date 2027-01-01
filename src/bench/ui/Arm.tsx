import { useState } from 'react'
import { Button, Slider } from '../../../shared/ui/components'
import { Arm as ArmIcon, ChevronDown, Close } from '../../../shared/ui/icons'
import { drivenJoints } from '../../../shared/robot'
import { fieldOf } from '../fields'
import { lays, type Lay } from '../placing'
import { poseName, posesFor, programs } from '../robots'
import type { Bench, Config, Tool } from './bench'
import { Drop, PullIn, PushOut, Put, Throw } from './icons'
import { Popover } from './Popover'

export function Arm({ bench, config }: { bench: Bench; config: Config }) {
  const { robot, pose, wheels, program, piece, pieces, tool } = config
  const kinds = pieces.map((p) => p.id)
  const { throws } = programs(robot.spec, kinds)
  const { known, general, rest } = posesFor(robot.spec, piece.id)
  const hasPoses = known.length + general.length + rest.length > 0
  const run = (next: 'in' | 'out' | 'run', name?: string) =>
    bench.setWheels(wheels === next && program === name ? 'stop' : next, name)
  if (tool) return <Placing bench={bench} config={config} tool={tool} />
  return (
    <div className="arm">
      {hasPoses && (
        <Popover
          label="Pose"
          className="poses"
          trigger={
            <>
              <ArmIcon />
              <span>{pose ? poseName(pose) : 'By joint'}</span>
              <ChevronDown />
            </>
          }
        >
          {(close) => (
            <>
              {[
                [`For the ${piece.name}`, known],
                ['Anywhere', general],
                ['For other pieces', rest],
              ].map(([title, names]) =>
                names.length ? (
                  <div key={title as string}>
                    <h3>{title}</h3>
                    {(names as string[]).map((name) => (
                      <Button
                        key={name}
                        aria-pressed={name === pose}
                        onClick={() => {
                          bench.setPose(name)
                          close()
                        }}
                      >
                        {poseName(name)}
                      </Button>
                    ))}
                  </div>
                ) : null,
              )}
            </>
          )}
        </Popover>
      )}
      <Popover label="Joints and wheels" className="joints" trigger="Joints">
        {() => <Joints bench={bench} config={config} />}
      </Popover>
      <Button
        className="wheel"
        aria-pressed={wheels === 'in'}
        title="Run the intake (F)"
        disabled={!robot.spec.rollers.length}
        onClick={() => run('in')}
      >
        <PullIn />
        <span>In</span>
      </Button>
      <Button
        className="wheel"
        aria-pressed={wheels === 'out' && !throws.includes(program ?? '')}
        title="Run the wheels backwards (hold V)"
        disabled={!robot.spec.rollers.length}
        onClick={() => run('out')}
      >
        <PushOut />
        <span>Out</span>
      </Button>
      {throws.map((name) => (
        <Button
          key={name}
          className="wheel"
          aria-pressed={wheels === 'out' && program === name}
          onClick={() => run('out', name)}
        >
          <Throw />
          <span>{poseName(name)}</span>
        </Button>
      ))}
      <Button
        className="add"
        title="Put more pieces on the field"
        onClick={() => bench.setTool({ how: 'place', lay: 'flat', height: 0.6 })}
      >
        <Put />
        <span>Add {piece.name}</span>
      </Button>
    </div>
  )
}

function Joints({ bench, config }: { bench: Bench; config: Config }) {
  const { robot, joints, joint, output, program, pieces } = config
  const driven = drivenJoints(robot.spec)
  const { feed } = programs(
    robot.spec,
    pieces.map((p) => p.id),
  )
  return (
    <>
      {driven.map((j, i) => {
        const turns = j.type === 'revolute'
        const shown = turns
          ? Math.round((joints[i] * 180) / Math.PI) + '°'
          : Math.round(joints[i] * 1000) + ' mm'
        return (
          <label key={j.id} data-on={i === joint || undefined}>
            <span>{poseName(j.id)}</span>
            <output>{shown}</output>
            <Slider
              aria-label={poseName(j.id)}
              aria-valuetext={shown}
              min={j.min}
              max={j.max}
              step={(j.max - j.min) / 400 || 0.001}
              value={[joints[i]]}
              onValueChange={([v]) => bench.setJoint(i, v)}
            />
          </label>
        )
      })}
      {!driven.length && <p>This robot has no moving joints.</p>}
      <label>
        <span>Wheel speed</span>
        <output>{Math.round(output * 100)}%</output>
        <Slider
          aria-label="Wheel speed"
          min={0.1}
          max={1}
          step={0.05}
          value={[output]}
          onValueChange={([v]) => bench.setOutput(v)}
        />
      </label>
      {robot.spec.manualStrokes?.length ? (
        <div className="programs" role="group" aria-label="Run rollers">
          <span>Run rollers</span>
          {robot.spec.manualStrokes.map((name) => (
            <Button
              key={name}
              aria-pressed={config.wheels === 'run' && program === name}
              onClick={() =>
                config.wheels === 'run' && program === name
                  ? bench.setWheels('stop')
                  : bench.setWheels('run', name)
              }
            >
              {poseName(name)}
            </Button>
          ))}
        </div>
      ) : null}
      {feed.length > 1 && (
        <div className="programs" role="group" aria-label="Wheel program">
          <span>Wheel program</span>
          {[undefined, ...feed].map((name) => (
            <Button
              key={name ?? 'auto'}
              aria-pressed={program === name}
              onClick={() => bench.setProgram(name)}
            >
              {name ? poseName(name) : 'Automatic'}
            </Button>
          ))}
        </div>
      )}
    </>
  )
}

const hints: Record<Tool['how'], string> = {
  place: 'Press on the carpet. Drag to turn it.',
  drop: 'Press where it should fall.',
  throw: 'Drag from where it starts. Longer is faster.',
}
function Placing({ bench, config, tool }: { bench: Bench; config: Config; tool: Tool }) {
  const { piece, place } = config
  // A match may also use internal carriers and many slots in one chute.
  const seen = new Set<string>()
  const feeders = (fieldOf(place).physics.feeders ?? []).filter((f) => {
    if (f.supply === 0) return false
    const group = f.gate ? f.id.replace(/-\d+$/, '') : f.id
    if (seen.has(group)) return false
    seen.add(group)
    return true
  })
  const set = (change: Partial<Tool>) => bench.setTool({ ...tool, ...change })
  return (
    <div className="arm placing">
      <div className="seg" role="group" aria-label={`How to add the ${piece.name}`}>
        {(
          [
            ['place', 'Place', Put],
            ['drop', 'Drop', Drop],
            ['throw', 'Throw', Throw],
          ] as const
        ).map(([how, name, Icon]) => (
          <Button key={how} aria-pressed={tool.how === how} onClick={() => set({ how })}>
            <Icon />
            <span>{name}</span>
          </Button>
        ))}
      </div>
      <Popover
        label="Which way up"
        trigger={
          <>
            <span>{lays[tool.lay]}</span>
            <ChevronDown />
          </>
        }
      >
        {(close) =>
          (Object.keys(lays) as Lay[]).map((lay) => (
            <Button
              key={lay}
              aria-pressed={tool.lay === lay}
              onClick={() => {
                set({ lay })
                close()
              }}
            >
              {lays[lay]}
            </Button>
          ))
        }
      </Popover>
      {tool.how !== 'place' && (
        <label className="height">
          <output>{tool.height.toFixed(1)} m</output>
          <Slider
            aria-label="Height"
            min={0.1}
            max={2}
            step={0.1}
            value={[tool.height]}
            onValueChange={([height]) => set({ height })}
          />
        </label>
      )}
      <Popover
        label="More places"
        trigger={
          <>
            <span>More places</span>
            <ChevronDown />
          </>
        }
      >
        {(close) => (
          <>
            <Button
              onClick={() => {
                bench.putInHand()
                bench.setTool()
                close()
              }}
            >
              In the hand
            </Button>
            {feeders.map((f) => (
              <Button
                key={f.id}
                onClick={() => {
                  bench.feed(f.id)
                  close()
                }}
              >
                {poseName(f.id)}
              </Button>
            ))}
            <Button
              onClick={() => {
                bench.clearPieces()
                close()
              }}
            >
              Remove every piece
            </Button>
          </>
        )}
      </Popover>
      <p>{hints[tool.how]}</p>
      <Button className="done" onClick={() => bench.setTool()}>
        <Close />
        <span>Done</span>
      </Button>
    </div>
  )
}
