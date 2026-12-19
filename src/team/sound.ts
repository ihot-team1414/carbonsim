import { duration, type Frame } from './game'
import { endgame, returnTime } from './balance'
import { Commentary, type Controls } from './commentary'
import type { Call } from './coach'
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
  const channels = ['coach', 'field', 'crowd'] as const
  const volume = { coach: 0.85, field: 0.7, crowd: 0.32 }
  type Channel = keyof typeof volume
  let ctx: AudioContext | undefined
  const buffers: Partial<Record<Sound, AudioBuffer>> = {}
  const gains: Partial<Record<Channel, GainNode>> = {}
  const active: Partial<Record<Channel, AudioBufferSourceNode>> = {}
  let last = -1,
    followed = -1,
    next = 0
  let previousDocking = false
  let director = new Commentary()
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
      if (active[channel] === node) delete active[channel]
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
    slider.value = String(volume[channel] * 100)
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
    const change = (boundary: number) => last < boundary && time >= boundary
    const docking = !!frame.robots[i].docking
    if (
      i !== followed ||
      docking !== previousDocking ||
      change(duration - endgame) ||
      (change(duration - returnTime) && !docking)
    ) {
      stop('coach')
      director = new Commentary()
      next = time
      followed = i
      previousDocking = docking
    }
    last = time
    if (!running) {
      stop('crowd')
      stop('coach')
      if (time < duration) stop('field')
    }
    if (sound) {
      play(sound, 'field')
      next = time + (sound === 'bells' ? 0.65 : 0.45)
    }
    if (!running) return
    if (!active.crowd) play('stands', 'crowd')
    if (!volume.coach || !buffers.coach || duration - time < 0.9) return
    const id = director.choose(frame, i, call, operator, device, !!active.coach || time < next)
    if (id === '') {
      stop('coach')
      next = time + 0.06
    }
    if (id && clips[id]) {
      play('coach', 'coach', clips[id])
      next = time + clips[id][1] + 0.16
    }
  }
}
