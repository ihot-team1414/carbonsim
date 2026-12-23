import { Label, Input, Select } from '../../../shared/ui/components'
import './style.css'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense } from 'react'
import { Launch } from '../../../shared/ui/Launch'
import { Runtime } from '../../../shared/ui/Runtime'
import { loadPhysics } from '../../../shared/physics/rigid'

import art from './carbon.webp?inline'

const Team = lazy(() => import('./team/Team'))
const Simulator = lazy(() =>
  import('./Simulator').then((module) => ({ default: module.Simulator })),
)
// The pieces run on a compiled engine. Have it ready before anything plans.
const load = async () => {
  await loadPhysics()
  return import('./runtime')
}
const demo = (host: HTMLElement) => import('./demo').then((m) => m.demo(host))
function App() {
  if (
    new URLSearchParams(location.search).get('mode') === 'team' ||
    new URLSearchParams(location.hash.slice(1)).has('room')
  )
    return (
      <Suspense fallback={<div id="loading">Joining drive team…</div>}>
        <Team />
      </Suspense>
    )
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
      year={2023}
      settings={
        <>
          <Label>
            Traffic
            <Select
              name="traffic"
              label="Traffic"
              defaultValue="1"
              choices={[
                ['1', 'Championship'],
                ['0', 'Empty field'],
              ]}
            />
          </Label>
          <Label>
            Route
            <Select
              name="route"
              label="Route"
              defaultValue="auto"
              choices={[
                ['auto', 'Auto'],
                ['clear', 'Clear side'],
                ['bump', 'Bump side'],
                ['station', 'Over station'],
              ]}
            />
          </Label>
          <Label>
            Arm timing
            <Select
              name="arm"
              label="Arm timing"
              defaultValue="moving"
              choices={[
                ['moving', 'Overlap'],
                ['stopped', 'Stopped'],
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
