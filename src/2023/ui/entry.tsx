import './style.css'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense } from 'react'
import { Launch } from '../../../shared/ui/Launch'
import { Runtime } from '../../../shared/ui/Runtime'

import art from './carbon.webp?inline'

const Team = lazy(() => import('./team/Team'))
const Simulator = lazy(() =>
  import('./Simulator').then((module) => ({ default: module.Simulator })),
)
const load = () => import('./runtime')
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
      year={2023}
      settings={
        <>
          <label>
            Traffic
            <select name="traffic">
              <option value="1">Championship</option>
              <option value="0">Empty field</option>
            </select>
          </label>
          <label>
            Route
            <select name="route">
              <option value="auto">Auto</option>
              <option value="clear">Clear side</option>
              <option value="bump">Bump side</option>
              <option value="station">Over station</option>
            </select>
          </label>
          <label>
            Arm timing
            <select name="arm">
              <option value="moving">Overlap</option>
              <option value="stopped">Stopped</option>
            </select>
          </label>
          <label>
            Seed
            <input name="seed" type="number" min="0" max="4294967295" placeholder="Random" />
          </label>
        </>
      }
    />
  )
}
createRoot(document.getElementById('root')!).render(<App />)
