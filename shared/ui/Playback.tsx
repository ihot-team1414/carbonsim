import { useSyncExternalStore } from 'react'
import { Play, Pause } from 'lucide-react'
import { store } from './store'

export const playback = store(false)
export function PlaybackIcon({ cue = false }: { cue?: boolean }) {
  const playing = useSyncExternalStore(playback.subscribe, playback.read)
  const Icon = playing === cue ? Play : Pause
  return <Icon className="icon" aria-hidden="true" fill="currentColor" />
}
