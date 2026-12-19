import { lazy, Suspense } from 'react'
import './style.css'
import './details.css'
import { createRoot } from 'react-dom/client'
import { Launch } from '../../../shared/ui/Launch'
import { Runtime } from '../../../shared/ui/Runtime'

import art from './encore.webp?inline'
import { strategies, strategyNames } from '../strategy'
const Simulator = lazy(() =>
  import('./Simulator').then((module) => ({ default: module.Simulator })),
)
const load = () => import('./runtime')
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
      year={2024}
      settings={
        <>
          <label>
            Alliance
            <select name="side">
              <option value="blue">Blue</option>
              <option value="red">Red</option>
            </select>
          </label>
          <label>
            Strategy
            <select name="homeDefense">
              <option value="adaptive">Adaptive</option>
              {strategies.map((k) => (
                <option key={k} value={k}>
                  {strategyNames[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Rivals
            <select name="difficulty">
              <option value="standard">Standard</option>
              <option value="overpowered">Overpowered</option>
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
