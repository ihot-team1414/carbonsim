// The room the match is played in. Everything here is synthesised, so it adds
// nothing to the download and needs no licence.

/** A tall steel hall: a few early slaps off the walls, then a long dark tail. */
function impulse(ctx: BaseAudioContext, seconds: number) {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(2, Math.ceil(seconds * rate), rate)
  const slaps = [0.031, 0.047, 0.063, 0.082, 0.109, 0.137]
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let low = 0
    for (let i = 0; i < data.length; i++) {
      const t = i / rate
      // Air and drape soak up the high end first, so the tail grows duller.
      const open = 0.62 * Math.exp(-2.6 * t) + 0.05
      low += open * (Math.random() * 2 - 1 - low)
      const build = Math.min(1, t / 0.09)
      data[i] = low * build * Math.exp((-6.9 * t) / seconds)
    }
    slaps.forEach((at, k) => {
      const start = Math.floor((at + 0.0035 * channel * ((k % 3) - 1)) * rate)
      for (let i = 0; i < 90; i++)
        data[start + i] += (Math.random() * 2 - 1) * 0.5 * Math.exp(-i / 26) * (1 - 0.1 * k)
    })
  }
  return buffer
}

/** Route a channel through this instead of straight to the speakers. */
export function hallSend(ctx: AudioContext, amount: number) {
  const input = ctx.createGain()
  input.connect(ctx.destination)
  const room = ctx.createConvolver()
  room.buffer = impulse(ctx, 2.1)
  const rumble = ctx.createBiquadFilter()
  rumble.type = 'highpass'
  rumble.frequency.value = 160
  const wet = ctx.createGain()
  wet.gain.value = amount
  input.connect(rumble).connect(room).connect(wet).connect(ctx.destination)
  return input
}
