import { useRef, useState } from 'react'
import { Button, Input } from '../../../shared/ui/components'
import type { Bench } from './bench'
import { comparison } from '../robots'
import { useValue } from './useValue'

/** Files are read here and go nowhere else. */
export function LoadRobot({ bench, done }: { bench: Bench; done: () => void }) {
  const { length } = useValue(bench.display)
  const other = comparison(useValue(bench.config).robot)
  const [replay, setReplay] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [problems, setProblems] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  async function read(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    const result = await bench.load([...files], replay && length > 0)
    setBusy(false)
    setProblems(result.problems)
    if (result.robot) done()
  }
  return (
    <div className="fromFiles">
      {other && length > 0 && (
        <Button
          className="listAction"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const changed = await bench.compareRobot()
            setBusy(false)
            if (changed) done()
          }}
        >
          {other.label}
        </Button>
      )}
      <Button className="listAction" disabled={busy} onClick={() => input.current!.click()}>
        {busy ? 'Reading…' : 'Load a robot from files'}
      </Button>
      {length > 0 && (
        <label className="testRevision">
          <Input
            type="checkbox"
            checked={replay}
            disabled={busy}
            onChange={(e) => setReplay(e.currentTarget.checked)}
          />
          Replay this run with the new robot
        </label>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".json,.bin,.ts,application/json"
        data-load="robot"
        onChange={(e) => {
          read(e.currentTarget.files)
          e.currentTarget.value = ''
        }}
      />
      {problems.length > 0 ? (
        <ul role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : (
        <p>
          {replay && length > 0
            ? 'Choose a revision with matching joints and roller programs.'
            : 'Choose the robot JSON and optional packed mesh. Both stay on this computer.'}
        </p>
      )}
    </div>
  )
}
