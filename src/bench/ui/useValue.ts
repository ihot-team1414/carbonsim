import { useSyncExternalStore } from 'react'
import type { store } from '../../../shared/ui/store'

export function useValue<T>(channel: ReturnType<typeof store<T>>) {
  return useSyncExternalStore(channel.subscribe, channel.read)
}
