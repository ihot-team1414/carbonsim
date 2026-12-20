import { setRange } from '../../../../shared/ui/RangeControl'
import { endgame } from '../../team/balance'
import { duration, type Frame } from '../../team/game'
import { robotAudio } from './robotAudio'
import { Commentary, type Controls } from './commentary'
import type { Call } from '../../team/coach'
import offsets from './audio/coach.json'
import coach from './audio/coach.mp3?inline'
import stands from './audio/stands.mp3?inline'
import bells from './audio/resume.wav?inline'
import whistle from './audio/warning.wav?inline'
import buzzer from './audio/end.wav?inline'

const sources = { bells, whistle, buzzer, stands, coach }
type Sound = keyof typeof sources
const clips: Record<string, number[]> = offsets
export function matchSound(before: number, time: number, running: boolean) {
  if (time >= duration && before < duration && before >= duration - 1) return 'buzzer'
  if (!running) return
  if (before < duration - endgame && time >= duration - endgame && time < duration - endgame + 1)
    return 'whistle'
  if (before < 0 && time < 1) return 'bells'
}

export function matchAudio() {
  const channels = ['coach', 'field', 'crowd', 'robots'] as const
  const volume = { coach: 0.89, field: 0.7, crowd: 0.25, robots: 0.72 }
  type Channel = keyof typeof volume
  let ctx: AudioContext | undefined
  const buffers: Partial<Record<Sound, AudioBuffer>> = {}
  const gains: Partial<Record<Channel, GainNode>> = {}
  const active: Partial<Record<Channel, AudioBufferSourceNode>> = {}
  let last = -1,
    followed = -1,
    next = 0
  let machines: ReturnType<typeof robotAudio> | undefined
  let director = new Commentary()
  let spoken = ''
  let followUp = ''
  const status = document.getElementById('audioState')!
  const unlock = () => {
    if (!window.AudioContext) {
      status.textContent = 'Audio is unavailable in this browser.'
      return
    }
    if (!ctx) {
      const audio = (ctx = new AudioContext())
      for (const channel of channels) {
        const gain = (gains[channel] = audio.createGain())
        gain.gain.value = volume[channel]
        gain.connect(audio.destination)
      }
      for (const key of Object.keys(sources) as Sound[]) {
        void fetch(sources[key])
          .then((r) => r.arrayBuffer())
          .then((data) => audio.decodeAudioData(data))
          .then((buffer) => {
            buffers[key] = buffer
          })
          .catch(() => {
            status.textContent = 'Some sounds could not load. Refresh to retry.'
          })
      }
    }
    if (ctx.state === 'suspended')
      void ctx.resume().catch(() => {
        status.textContent = 'Click the field to enable sound.'
      })
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  function stop(channel: Channel) {
    if (channel === 'robots') {
      machines?.stop()
      machines = undefined
    }
    if (channel === 'coach') followUp = ''
    active[channel]?.stop()
    delete active[channel]
  }
  function play(key: Sound, channel: Channel, clip?: number[]) {
    const buffer = buffers[key]
    if (!ctx || !buffer || !volume[channel]) return
    stop(channel)
    const node = (active[channel] = ctx.createBufferSource())
    node.buffer = buffer
    node.connect(gains[channel]!)
    node.loop = channel === 'crowd'
    node.onended = () => {
      if (active[channel] !== node) return
      delete active[channel]
      // A full breath after the *actual* end, measured on the audio clock.
      // Network and simulation timestamps can jump while the audio plays.
      if (channel === 'coach') {
        next = node.context.currentTime + 0.16
        if (spoken.startsWith('node')) followUp = spoken
      }
    }
    if (clip) node.start(0, clip[0], clip[1])
    else if (node.loop) node.start(0, last % buffer.duration)
    else node.start()
  }
  for (const channel of channels) {
    const slider = document.getElementById(channel + 'Volume') as HTMLInputElement
    const key = 'carbon.team.audio.' + channel
    try {
      const saved = localStorage.getItem(key)
      if (saved !== null && +saved >= 0 && +saved <= 1) volume[channel] = +saved
    } catch {
      /* Local file storage can be unavailable. */
    }
    setRange(slider, volume[channel] * 100)
    slider.oninput = () => {
      volume[channel] = Number(slider.value) / 100
      if (gains[channel]) gains[channel]!.gain.value = volume[channel]
      if (!volume[channel]) stop(channel)
      try {
        localStorage.setItem(key, String(volume[channel]))
      } catch {
        /* session only */
      }
    }
  }
  function silence() {
    for (const channel of channels) stop(channel)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) silence()
  })
  return (
    frame: Frame | undefined,
    running: boolean,
    i: number,
    call: Call | null | undefined,
    operator: boolean,
    device: Controls,
  ) => {
    if (!frame || frame.time < last || (!running && frame.time === 0)) {
      silence()
      last = -1
      followed = -1
      if (!frame || !running) return
    }
    if (!ctx || ctx.state !== 'running' || document.hidden) return
    const { time } = frame
    // The very first gesture may be Start. Keep the opening edge until
    // the bells have decoded instead of consuming it on a silent frame.
    if (running && last < 0 && time < 0.9 && !buffers.bells && volume.field) return
    const sound = matchSound(last, time, running)
    if (i !== followed) {
      stop('coach')
      director = new Commentary()
      next = ctx.currentTime + 0.15
      followed = i
    }
    last = time
    if (!running) {
      stop('robots')
      stop('crowd')
      stop('coach')
      if (time < duration) stop('field')
    }
    if (sound) {
      play(sound, 'field')
      next = Math.max(next, ctx.currentTime + (sound === 'bells' ? 0.48 : 0.25))
    }
    if (!running) return
    if (!active.crowd) play('stands', 'crowd')
    if (volume.robots) {
      machines ??= robotAudio(ctx, gains.robots!)
      machines.update(frame, i)
    }
    if (!volume.coach || !buffers.coach || duration - time < 0.65) return
    const busy = !!active.coach || ctx.currentTime < next
    const first = director.choose(frame, i, call, operator, device, busy)
    if (active.coach && !director.current(spoken, frame, i, call)) {
      stop('coach')
      next = ctx.currentTime + 0.16
    }
    if (busy) return
    const id = first ?? (followUp ? director.followUp(followUp, frame, i, call) : undefined)
    followUp = ''
    if (id && clips[id] && clips[id][1] <= duration - time + 0.05) {
      spoken = id
      play('coach', 'coach', clips[id])
    }
  }
}
