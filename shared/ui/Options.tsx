import { NativeSelectOption } from './components'
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { store } from './store'

export type Choice = { value: number | string; label: string }

// Replay changes and device hot-plugs rebuild the choices in a native select.
// The controller restores the selected value immediately after replace().
export function optionList() {
  const choices = store<Choice[]>([])
  return {
    ...choices,
    replace(next: Choice[]) {
      flushSync(() => choices.publish(next))
    },
  }
}
export function Options({ list }: { list: ReturnType<typeof optionList> }) {
  const choices = useSyncExternalStore(list.subscribe, list.read)
  return choices.map(({ value, label }) => (
    <NativeSelectOption key={value} value={value}>
      {label}
    </NativeSelectOption>
  ))
}
