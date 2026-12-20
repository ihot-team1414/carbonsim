import type { Frame, Robot } from '../../team/game'
import { side } from '../../team/alignment'
import { teamDrive } from '../../team/drivetrain'

const { hypot, min, max, abs } = Math
const motorHz = teamDrive.driveRatio / (2 * Math.PI * teamDrive.wheelRadius)
export function driveSound(b: Robot) {
  // RMS module speed includes a turn in place, even with zero translation.
  const speed = hypot(b.vx, b.vz, b.omega * teamDrive.wheelbase * Math.SQRT2)
  return { speed, pitch: 55 + speed * motorHz * 6, power: min(1, speed / 4.8) ** 0.65 }
}

// A continuous motor/gear tone and filtered road noise per chassis. Impacts
// excite a short low thump and a brighter, shorter rattle in the same pan.
export function robotAudio(ctx: AudioContext, destination: AudioNode) {
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  const motorWave = ctx.createPeriodicWave(
    new Float32Array(7),
    Float32Array.of(0, 1, 0.42, 0.14, 0.06, 0.09, 0.025),
  )
  function setup(i: number) {
    const pan = ctx.createStereoPanner()
    const bus = ctx.createGain()
    bus.connect(pan).connect(destination)
    const tone = ctx.createOscillator()
    tone.setPeriodicWave(motorWave)
    const motor = ctx.createGain()
    motor.gain.value = 0
    tone.connect(motor).connect(bus)
    const bed = ctx.createBufferSource()
    bed.buffer = noise
    bed.loop = true
    function band(frequency: number, q: number) {
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = frequency
      filter.Q.value = q
      const level = ctx.createGain()
      level.gain.value = 0
      bed.connect(filter).connect(level).connect(bus)
      return level.gain
    }
    const tire = band(365, 0.65),
      scrape = band(2100, 0.85),
      rattle = band(1150, 0.45)
    // The sheet metal rings at several resonances. The high partials
    // decay first so hitting a hinge has a different tail from a bumper.
    const steel = band(590, 8),
      clank = band(1740, 4),
      deck = band(188, 1.3)
    const drum = ctx.createOscillator()
    const thud = ctx.createGain()
    thud.gain.value = 0
    drum.connect(thud).connect(bus)
    drum.start()
    tone.start()
    bed.start(0, i * 0.29)
    function strike(now: number, amp: number, kind: 'cube' | 'wall' | 'robot' | 'station') {
      const station = kind === 'station'
      const heavy = kind === 'robot' || kind === 'wall' ? amp ** 3 : 0
      const pitch = station ? 148 : kind === 'cube' ? 205 : kind === 'wall' ? 124 : 84
      drum.frequency.setValueAtTime(pitch * 1.5, now)
      drum.frequency.setTargetAtTime(pitch * 0.62, now, 0.032)
      function burst(gain: AudioParam, level: number, decay: number) {
        gain.cancelScheduledValues(now)
        gain.setValueAtTime(0, now)
        gain.linearRampToValueAtTime(level, now + 0.005)
        gain.setTargetAtTime(0, now + 0.006, decay)
      }
      burst(
        thud.gain,
        amp * (kind === 'cube' ? 0.115 : station ? 0.46 : 0.32) + 0.29 * heavy,
        kind === 'cube' ? 0.035 : 0.055 + 0.046 * heavy,
      )
      if (station || heavy > 0.06) {
        burst(steel, station ? 2.1 * amp : heavy * 0.84, station ? 0.16 : 0.068)
        burst(clank, station ? 1.6 * amp : heavy * 1.18, station ? 0.062 : 0.034)
      }
      burst(
        rattle,
        amp * (kind === 'wall' ? 0.86 : 0.48) + heavy * 0.43,
        kind === 'robot' ? 0.036 : 0.023,
      )
    }
    let previous = -1,
      priorSpeed = 0
    return {
      update(frame: Frame, focus: number) {
        const b = frame.robots[i],
          listener = frame.robots[focus],
          now = ctx.currentTime
        const dx = b.x - listener.x,
          dz = b.z - listener.z
        const { speed, power, pitch } = driveSound(b)
        const dt = frame.time - previous
        const load = dt > 0 && dt < 0.25 ? min(1, abs(speed - priorSpeed) / dt / 8) : 0
        pan.pan.setTargetAtTime(max(-0.9, min(0.9, (-dz * side(focus)) / 4)), now, 0.05)
        bus.gain.setTargetAtTime(i === focus ? 1 : 0.46 / (1 + 0.32 * hypot(dx, dz)), now, 0.04)
        tone.frequency.setTargetAtTime(pitch * (1 + 0.004 * i), now, 0.042)
        motor.gain.setTargetAtTime(power * (0.048 + load * 0.045), now, 0.038)
        tire.setTargetAtTime(power * (0.32 + load * 0.15), now, 0.04)
        const grinding = b.scrape && frame.time - b.scrape.time < 0.08 ? b.scrape.strength : 0
        scrape.setTargetAtTime(grinding * (0.42 + 0.12 * Math.sin(83 * frame.time)), now, 0.019)
        // The panel chatter follows distance travelled over the deck.
        const chatter = 0.65 + 0.35 * Math.cos(35 * b.x)
        deck.setTargetAtTime(
          b.onStation ? Math.min(1, speed / 1.6) * 0.68 * chatter : 0,
          now,
          0.025,
        )
        const fresh = (t: number) => previous >= 0 && t > previous && frame.time - t < 0.16
        if (b.hit && fresh(b.hit.time)) strike(now, b.hit.strength, b.hit.wall ? 'wall' : 'robot')
        else if (b.stationHit && fresh(b.stationHit.time))
          strike(now, b.stationHit.strength, 'station')
        else if (b.cubeHit && fresh(b.cubeHit.time)) strike(now, b.cubeHit.strength, 'cube')
        priorSpeed = speed
        previous = frame.time
      },
      stop() {
        tone.stop()
        drum.stop()
        bed.stop()
        pan.disconnect()
      },
    }
  }
  const voices = Array.from({ length: 6 }, (_, i) => setup(i))
  return {
    update(frame: Frame, focus: number) {
      for (const v of voices) v.update(frame, focus)
    },
    stop() {
      for (const v of voices) v.stop()
    },
  }
}
