// Record the built app one simulated frame at a time.
//
//   bun run build
//   node tools/2025/clip.mjs --seed=1 --from=0 --to=15 --camera=follow --out=output/2025/auto.mp4
//
// Options: --traffic=0|1  --side=blue|red  --follow=1414|P1|P2|R1|R2|R3
//          --station=<id>  --zoom=0.8 (below 1 is closer)  --fps=60
//          --size=1920x1080  --speed=1 (0.25 plays at quarter speed)
//          --plain=1 hides decisions, zones, paths and forecasts
//          --hud=0 hides the scoreboard
//          --trail=0|1 hides or forces the Coral trail
//          --still=path.png saves only the first frame
// Cameras: follow field overhead chase orbit tool intake reef barge
//
// The page never runs its own clock here. The same build and options give the
// same frames, however slowly they render.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { openCapture } from './capture.mjs'

const flags = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([a-z]+)(?:=(.*))?$/)
    if (!m) throw new Error('Unexpected argument ' + a)
    return [m[1], m[2] ?? '1']
  }),
)
const seed = flags.seed ?? '1'
const from = Number(flags.from ?? 0),
  to = Number(flags.to ?? from + 10)
const fps = Number(flags.fps ?? 60),
  speed = Number(flags.speed ?? 1)
const [width, height] = (flags.size ?? '1920x1080').split('x').map(Number)
const still = flags.still
const out = resolve(flags.out ?? 'output/2025/clip.mp4')
if (!(to > from) || !(fps > 0) || !(speed > 0))
  throw new Error('Check --from, --to, --fps, --speed')

const app = await openCapture(
  {
    seed,
    side: flags.side ?? 'blue',
    traffic: flags.traffic ?? '1',
    view: (flags.camera ?? 'follow').toLowerCase(),
    ...(flags.follow && { follow: flags.follow }),
    ...(flags.station && { station: flags.station }),
    ...(flags.trail && { trail: flags.trail }),
    ...(flags.plain === '1' && { decisions: '0', zones: '0', drive: '0', predictions: '0' }),
  },
  { width, height },
)
const { page, errors } = app
try {
  if (flags.hud === '0') await page.addStyleTag({ content: 'header{display:none!important}' })
  if (flags.zoom) await page.evaluate((z) => window.atoll.zoom(z), Number(flags.zoom))
  await page.evaluate((t) => window.atoll.skip(t), from)
  const shot = (options) => page.screenshot({ animations: 'allow', ...options })
  if (still) {
    mkdirSync(dirname(resolve(still)), { recursive: true })
    await page.evaluate(() => window.atoll.frame(1))
    await shot({ path: still })
    console.log('Saved', still)
  } else {
    mkdirSync(dirname(out), { recursive: true })
    const encoder = spawn(
      'ffmpeg',
      // prettier-ignore
      ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg',
        '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart', out],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    )
    const finished = new Promise((done, fail) => {
      encoder.on('error', fail)
      encoder.on('close', (code) => (code ? fail(new Error('ffmpeg exited ' + code)) : done()))
    })
    const count = Math.round(((to - from) * fps) / speed)
    for (let i = 0; i < count; i++) {
      await page.evaluate((n) => window.atoll.frame(n), (60 * speed) / fps)
      const frame = await shot({ type: 'jpeg', quality: 96 })
      if (!encoder.stdin.write(frame)) await new Promise((r) => encoder.stdin.once('drain', r))
      if ((i + 1) % 120 === 0) console.log(`${i + 1} of ${count} frames`)
    }
    encoder.stdin.end()
    await finished
    console.log('Saved', out, count, 'frames')
  }
  if (errors.length) throw new Error('Page errors: ' + errors.join(' / '))
} finally {
  await app.close()
}
