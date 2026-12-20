import { Label, Input, NativeSelect, NativeSelectOption } from '../../../shared/ui/components'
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
          <Label>
            Traffic
            <NativeSelect name="traffic">
              <NativeSelectOption value="1">Championship</NativeSelectOption>
              <NativeSelectOption value="0">Empty field</NativeSelectOption>
            </NativeSelect>
          </Label>
          <Label>
            Route
            <NativeSelect name="route">
              <NativeSelectOption value="auto">Auto</NativeSelectOption>
              <NativeSelectOption value="clear">Clear side</NativeSelectOption>
              <NativeSelectOption value="bump">Bump side</NativeSelectOption>
              <NativeSelectOption value="station">Over station</NativeSelectOption>
            </NativeSelect>
          </Label>
          <Label>
            Arm timing
            <NativeSelect name="arm">
              <NativeSelectOption value="moving">Overlap</NativeSelectOption>
              <NativeSelectOption value="stopped">Stopped</NativeSelectOption>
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
