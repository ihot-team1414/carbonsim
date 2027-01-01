import { useRef, useState, useSyncExternalStore } from 'react'
import { Button, Input, Kbd, Label } from '../../../shared/ui/components'
import { configure, preferences, soloDevice } from '../../../shared/ui/gamepad'
import { Check, Controller, Minus, Plus, View as ViewIcon } from '../../../shared/ui/icons'
import { views } from '../renderer/scene'
import type { Bench, Config } from './bench'
import { Share } from './icons'
import { Popover } from './Popover'
import { useValue } from './useValue'

const keys: [string, string][] = [
  ['W A S D', 'Drive, as the camera sees it'],
  ['Q E', 'Turn'],
  ['Shift', 'Slowly'],
  ['F', 'Intake on and off'],
  ['V', 'Hold to push out'],
  ['↑ ↓', 'Change pose'],
  ['Space', 'Pause'],
  ['← →', 'One step back or forward'],
  ['R', 'Reset. With Shift, repeat'],
  ['I', 'Look into the intake'],
  ['X', 'Show collision shapes'],
]

export function Menus({ bench, config }: { bench: Bench; config: Config }) {
  return (
    <div className="menus">
      <Popover label="View" className="viewMenu" trigger={<ViewIcon />}>
        {() => <ViewPanel bench={bench} config={config} />}
      </Popover>
      <Popover label="Controls" className="keysMenu" trigger={<Controller />}>
        {() => <Controls />}
      </Popover>
      <Popover label="Save and share" className="shareMenu" trigger={<Share />}>
        {(close) => <SharePanel bench={bench} close={close} />}
      </Popover>
    </div>
  )
}

function ViewPanel({ bench, config }: { bench: Bench; config: Config }) {
  const { fps } = useValue(bench.display)
  return (
    <>
      <h3>
        Camera <output title="Pictures drawn each second">{fps}</output>
      </h3>
      <div className="seg" role="group" aria-label="Camera">
        {views.map((v) => (
          <Button key={v} aria-pressed={config.view === v} onClick={() => bench.setView(v)}>
            {v}
          </Button>
        ))}
      </div>
      <div className="seg" role="group" aria-label="Zoom">
        <Button aria-label="Zoom out" onClick={() => bench.zoom(1.22)}>
          <Minus />
        </Button>
        <Button aria-label="Zoom in" onClick={() => bench.zoom(0.82)}>
          <Plus />
        </Button>
      </div>
      <Label>
        <Input
          type="checkbox"
          checked={config.forces}
          onChange={(e) => bench.setForces(e.target.checked)}
        />
        Wheel forces
      </Label>
      <Label>
        <Input
          type="checkbox"
          checked={config.shapes}
          onChange={(e) => bench.setShapes(e.target.checked)}
        />
        Collision shapes
      </Label>
    </>
  )
}

function Controls() {
  const pad = useSyncExternalStore(soloDevice.subscribe, soloDevice.read)
  const setup = useSyncExternalStore(preferences.subscribe, preferences.read)
  const left = setup.translation === 'left'
  return (
    <>
      <h3>{pad ? `${pad} is connected` : 'Controller'}</h3>
      {pad ? (
        <dl>
          <dt>{left ? 'Left' : 'Right'} stick</dt>
          <dd>Drive</dd>
          <dt>{left ? 'Right' : 'Left'} stick</dt>
          <dd>Turn. Up and down moves the joint you last touched</dd>
          <dt>A or RB</dt>
          <dd>Intake in</dd>
          <dt>B or RT</dt>
          <dd>Push out</dd>
          <dt>Y, X</dt>
          <dd>Floor pose, stow</dd>
          <dt>D-pad</dt>
          <dd>Change pose</dd>
          <dt>LT, LB</dt>
          <dd>Slowly, hold still</dd>
        </dl>
      ) : (
        <p>Connect one by USB or Bluetooth, then press any button on it.</p>
      )}
      <div className="seg" role="group" aria-label="Drive stick">
        <Button aria-pressed={!left} onClick={() => configure({ translation: 'right' })}>
          Drive right
        </Button>
        <Button aria-pressed={left} onClick={() => configure({ translation: 'left' })}>
          Drive left
        </Button>
      </div>
      <h3>Keyboard</h3>
      <dl>
        {keys.map(([key, what]) => (
          <div key={key}>
            <dt>
              <Kbd>{key}</Kbd>
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function SharePanel({ bench, close }: { bench: Bench; close: () => void }) {
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    setCopied(false)
    const link = await bench.link().catch((error: Error) => {
      setNote(error.message)
    })
    if (!link) return
    const { url, whole, run, mesh } = link
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setNote(
        (!whole
          ? 'This link keeps the start. Save a file to keep the full run.'
          : run
            ? 'It opens this start and plays your run.'
            : 'It opens this start.') +
          (mesh ? ' The link uses collision shapes. Save a file to include the field CAD.' : ''),
      )
    } catch {
      setNote(url)
    }
  }
  function save() {
    let file: File
    try {
      file = bench.file()
    } catch (error) {
      setNote((error as Error).message)
      return
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = file.name
    link.click()
    URL.revokeObjectURL(link.href)
  }
  return (
    <>
      <Button onClick={copy}>Copy a link {copied && <Check />}</Button>
      <Button onClick={save}>Save a file</Button>
      <Button onClick={() => input.current!.click()}>Open a file</Button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".json,application/json"
        data-load="setup"
        onChange={async (e) => {
          const [file] = e.currentTarget.files ?? []
          e.currentTarget.value = ''
          if (!file) return
          const problem = await bench.openFile(file)
          if (problem) setNote(problem)
          else close()
        }}
      />
      <p role="status">
        {note || 'Both hold the robot, piece, field, start and your run. Nothing is uploaded.'}
      </p>
    </>
  )
}
