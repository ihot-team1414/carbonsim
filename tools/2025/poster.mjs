// Render Atoll alone on a transparent background for the launch poster.
//   node tools/2025/poster.mjs [seed] [time] [out.webp]
// Needs Pillow in .venv.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { openCapture } from './capture.mjs'

const [seed = '1', time = '75.52', out = 'src/2025/ui/atoll.webp'] = process.argv.slice(2)
const app = await openCapture({ seed, traffic: '0' }, { width: 1000, height: 1000 })
try {
  await app.page.evaluate((t) => window.atoll.skip(t), Number(time))
  const url = await app.page.evaluate(() => {
    const { scene, camera, renderer } = window.atoll
    const robot = scene.getObjectByName('1414 · Atoll')
    const stage = new scene.constructor()
    stage.environment = scene.environment
    stage.environmentIntensity = (scene.environmentIntensity ?? 1) * 1.3
    let sun
    scene.traverse((o) => {
      if (o.isDirectionalLight && !sun) sun = o
    })
    const light = sun.clone()
    light.castShadow = false
    light.intensity = sun.intensity
    const coral = scene.getObjectByName('Coral')
    stage.attach(robot)
    stage.add(coral)
    // Only the tube in the tool.
    const m = robot.matrixWorld.elements
    const x = m[12],
      z = m[14]
    const e = coral.instanceMatrix.array
    let near = 0
    for (let i = 0; i < coral.count; i++)
      if (Math.hypot(e[16 * i + 12] - x, e[16 * i + 14] - z) < 0.75) near = i
    for (let k = 0; k < 16; k++) e[k] = e[16 * near + k]
    coral.count = 1
    coral.instanceMatrix.needsUpdate = true
    const lens = camera.clone()
    lens.clearViewOffset()
    lens.fov = 27
    lens.aspect = 1400 / 1500
    const yaw = -robot.rotation.y
    const angle = yaw - 0.62
    lens.position.set(x + 4.3 * Math.cos(angle), 1.35, z + 4.3 * Math.sin(angle))
    lens.lookAt(x + 0.1 * Math.sin(yaw), 0.72, z - 0.1 * Math.cos(yaw))
    lens.updateProjectionMatrix()
    // Key light from over the camera's shoulder.
    light.position.set(lens.position.x + 1.5, 4.5, lens.position.z)
    light.target.position.set(x, 0.6, z)
    stage.add(light, light.target)
    // Draw with the page's own renderer, so the arena reflections survive, into
    // a float target that keeps alpha. Then tone-map into a plain canvas.
    const w = 1400,
      h = 1500
    const target = new sun.shadow.map.constructor(w, h, { type: 1015, samples: 8 })
    const background = renderer.getClearAlpha()
    renderer.setClearColor(0, 0)
    renderer.setRenderTarget(target)
    renderer.clear()
    renderer.render(stage, lens)
    const data = new Float32Array(w * h * 4)
    renderer.readRenderTargetPixels(target, 0, 0, w, h, data)
    renderer.setRenderTarget(null)
    renderer.setClearAlpha(background)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const context = canvas.getContext('2d')
    const image = context.createImageData(w, h)
    const curve = (v) => {
      const x = Math.max(0, v) * 0.8
      const y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)
      return 255 * Math.min(1, y) ** (1 / 2.2)
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = 4 * ((h - 1 - y) * w + x),
          o = 4 * (y * w + x)
        const alpha = Math.min(1, data[i + 3])
        for (let k = 0; k < 3; k++) image.data[o + k] = curve(data[i + k] / Math.max(1e-3, alpha))
        image.data[o + 3] = 255 * alpha
      }
    context.putImageData(image, 0, 0)
    return canvas.toDataURL('image/png')
  })
  const file = resolve(tmpdir(), 'atoll-poster.png')
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
  // Trim to the robot and compress.
  execFileSync('.venv/bin/python', [
    '-c',
    'import sys; from PIL import Image; i=Image.open(sys.argv[1]); i=i.crop(i.getbbox()); ' +
      'i.thumbnail((1100,1100)); i.save(sys.argv[2],quality=84,method=6)',
    file,
    out,
  ])
  console.log('Saved', out)
} finally {
  await app.close()
}
