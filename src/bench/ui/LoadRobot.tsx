import { useRef, useState } from 'react'
import { Button } from '../../../shared/ui/components'
import type { Bench } from './bench'

/** Files are read here and go nowhere else. */
export function LoadRobot({ bench, done }: { bench: Bench; done: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [problems, setProblems] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)
  async function read(files: FileList | null) {
    if (!files?.length) return
    setBusy(true)
    const result = await bench.load([...files])
    setBusy(false)
    setProblems(result.problems)
    if (result.robot) done()
  }
  return (
    <div className="fromFiles">
      <Button className="listAction" disabled={busy} onClick={() => input.current!.click()}>
        {busy ? 'Reading…' : 'Load a robot from files'}
      </Button>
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
          Its .json from tools/robots/config.ts and its .bin from pack.py. They stay on this
          computer.
        </p>
      )}
    </div>
  )
}
