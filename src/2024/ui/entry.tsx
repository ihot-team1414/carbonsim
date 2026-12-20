import { Label, Input, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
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
          <Label>
            Alliance
            <NativeSelect name="side">
              <NativeSelectOption value="blue">Blue</NativeSelectOption>
              <NativeSelectOption value="red">Red</NativeSelectOption>
            </NativeSelect>
          </Label>
          <Label>
            Strategy
            <NativeSelect name="homeDefense">
              <NativeSelectOption value="adaptive">Adaptive</NativeSelectOption>
              {strategies.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {strategyNames[k]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Label>
          <Label>
            Rivals
            <NativeSelect name="difficulty">
              <NativeSelectOption value="standard">Standard</NativeSelectOption>
              <NativeSelectOption value="overpowered">Overpowered</NativeSelectOption>
            </NativeSelect>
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
