import { Label, Input, Select } from '../../../shared/ui/components'
import { lazy, Suspense } from 'react'
import './style.css'
import './details.css'
import { createRoot } from 'react-dom/client'
import { loadPhysics } from '../../../shared/physics/rigid'
import { Launch } from '../../../shared/ui/Launch'
import { Runtime } from '../../../shared/ui/Runtime'

import art from './encore.webp?inline'
import { strategies, strategyNames } from '../strategy'
const Simulator = lazy(() =>
  import('./Simulator').then((module) => ({ default: module.Simulator })),
)
// The game runs on a compiled engine. Have it ready before the first match.
const load = async () => {
  await loadPhysics()
  return import('./runtime')
}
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
      year={2024}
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
            Strategy
            <Select
              name="homeDefense"
              label="Strategy"
              defaultValue="adaptive"
              choices={[
                ['adaptive', 'Adaptive'],
                ...strategies.map((k) => [k, strategyNames[k]] as const),
              ]}
            />
          </Label>
          <Label>
            Rivals
            <Select
              name="difficulty"
              label="Rivals"
              defaultValue="standard"
              choices={[
                ['standard', 'Standard'],
                ['overpowered', 'Overpowered'],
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
