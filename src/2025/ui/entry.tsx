import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { Input, Label, Select } from '../../../shared/ui/components'
import { Launch } from '../../../shared/ui/Launch'
import { Runtime } from '../../../shared/ui/Runtime'
import art from './atoll.webp?inline'
import './style.css'

const Simulator = lazy(() =>
  import('./Simulator').then((module) => ({ default: module.Simulator })),
)
const load = () => import('./runtime')
const demo = (host: HTMLElement) => import('./demo').then((m) => m.demo(host))
function App() {
  if (location.search)
    return (
      <Suspense fallback={<div id="loading">Loading simulator…</div>}>
        <Runtime load={load}>
          <Simulator />
        </Runtime>
      </Suspense>
    )
  return (
    <Launch
      art={art}
      demo={demo}
      year={2025}
      settings={
        <>
          <Label>
            Alliance
            <Select
              name="side"
              label="Alliance"
              defaultValue="blue"
              choices={[
                ['blue', 'Blue'],
                ['red', 'Red'],
              ]}
            />
          </Label>
          <Label>
            Match traffic
            <Select
              name="traffic"
              label="Match traffic"
              defaultValue="1"
              choices={[
                ['1', 'Six robots'],
                ['0', 'Atoll alone'],
              ]}
            />
          </Label>
          <Label>
            Seed
            <Input name="seed" type="number" min="0" max="4294967295" placeholder="Random" />
          </Label>
        </>
      }
    />
  )
}
createRoot(document.getElementById('root')!).render(<App />)
