import { useSyncExternalStore } from 'react'
import { Play, Pause } from './icons'
import { store } from './store'

export const playback = store(false)
export function PlaybackIcon({ cue = false }: { cue?: boolean }) {
  const playing = useSyncExternalStore(playback.subscribe, playback.read)
  const Icon = playing === cue ? Play : Pause
  return <Icon />
}
