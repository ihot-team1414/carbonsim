import { Controller } from './icons'
import { useSyncExternalStore, type ReactNode } from 'react'
import { Label, Select, Input } from './components'
import { configure, preferences, soloDevice } from './gamepad'
import './soloController.css'

export function SoloController({ children }: { children: ReactNode }) {
  const pad = useSyncExternalStore(soloDevice.subscribe, soloDevice.read)
  const setup = useSyncExternalStore(preferences.subscribe, preferences.read)
  return (
    <details id="soloController">
      <summary>
        <Controller />
        {pad
          ? pad + ' · ' + (setup.translation === 'left' ? 'Left' : 'Right') + ' stick drive'
          : 'Connect a controller'}
      </summary>
      {!pad && <p>Connect by USB or Bluetooth, then press a button here.</p>}
      <div>
        <Label>
          Drive stick
          <Select
            label="Drive stick"
            value={setup.translation}
            choices={[
              ['right', 'Right stick'],
              ['left', 'Left stick'],
            ]}
            onValueChange={(value) =>
              configure({ translation: value === 'left' ? 'left' : 'right' })
            }
          />
        </Label>
        <Label>
          Response
          <Select
            label="Drive response"
            value={setup.curve}
            choices={[
              ['cubic', 'Cubic'],
              ['linear', 'Linear'],
            ]}
            onValueChange={(value) => configure({ curve: value === 'linear' ? 'linear' : 'cubic' })}
          />
        </Label>
      </div>
      <Label>
        <Input
          type="checkbox"
          checked={!!setup.invertRotation}
          onChange={(e) => configure({ invertRotation: e.target.checked })}
        />{' '}
        Invert rotation stick
      </Label>
      <p>{children}</p>
    </details>
  )
}
