import * as T from 'three'
import { mesh, texture } from '../../../shared/view'

// 36h11 IDs 1–16, in image row order, omitting the two border rings.
const codes = [
  'd97f18b49',
  'dd280910e',
  'e479e9c98',
  'ebcbca822',
  'f31dab3ac',
  '056a5d085',
  '10652e1d4',
  '22b1dfead',
  '265ad0472',
  '34fe91b86',
  '3ff962cd5',
  '43a25329a',
  '474b4385f',
  '4e9d243e9',
  '5246149ae',
  '5997f5538',
]

// One atlas for the entire field. Keep the printed area inset so adjacent
// signs don't bleed onto the white margins as the mip level changes.
export function fieldGraphics() {
  const map = texture(1024, 1024, (ctx) => {
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 1024, 1024)
    codes.forEach((code, i) => {
      // Same 6.5 inch black square on two different sizes of white backing.
      const cell = i < 10 ? 9.6 : 12
      const x = (i % 8) * 128 + 64 - 4 * cell,
        y = Math.floor(i / 8) * 128 + 64 - 4 * cell
      ctx.fillStyle = 'black'
      ctx.fillRect(x, y, 8 * cell, 8 * cell)
      ctx.textAlign = 'center'
      ctx.font = '8px sans-serif'
      ctx.fillText('ID ' + (i + 1), x + 4 * cell, y + 8 * cell + 10)
      ctx.fillStyle = 'white'
      const bits = parseInt(code, 16).toString(2).padStart(36, '0')
      for (let j = 0; j < 36; j++)
        if (bits[j] === '1')
          ctx.fillRect(
            x + (1 + (j % 6)) * cell,
            y + (1 + Math.floor(j / 6)) * cell,
            cell + 0.2,
            cell + 0.2,
          )
    })
    function word(text: string, x: number, y: number, w: number, h: number, color: string) {
      ctx.save()
      ctx.translate(x, y)
      ctx.font = '900 100px sans-serif'
      ctx.scale(w / ctx.measureText(text).width, h / 74)
      ctx.fillStyle = color
      ctx.fillText(text, 0, 0)
      ctx.restore()
    }
    ctx.fillStyle = '#131e1b'
    ctx.fillRect(0, 256, 512, 256)
    ctx.strokeStyle = '#48ef95'
    ctx.lineWidth = 6
    ctx.strokeRect(6, 262, 500, 244)
    for (let i = 0; i < 65; i++) {
      const h = 18 + 72 * Math.sin(i * 1.38) ** 2
      ctx.fillStyle = '#21382e'
      ctx.fillRect(30 + i * 7, 384 - h, 4, h * 2)
    }
    word('CRESCENDO', 256, 412, 435, 68, '#50f690')
    word('2024', 256, 463, 68, 20, '#efffff')
    ctx.clearRect(512, 256, 512, 256)
    word('CRESCENDO', 768, 383, 435, 76, '#20262b')
    word('VOLUME', 768, 475, 143, 26, '#222831')
    ctx.clearRect(0, 704, 512, 320)
    word('FIRST', 256, 815, 248, 78, '#fff')
    word('ROBOTICS', 256, 907, 360, 67, '#fff')
    word('COMPETITION', 256, 987, 468, 64, '#fff')
    for (const i of [0, 1]) {
      ctx.fillStyle = '#080a0e'
      ctx.fillRect(512 * i, 512, 512, 192)
      word('2024', 256 + i * 512, 660, 430, 110, i ? '#ff3737' : '#5e9dff')
    }
  })
  const ink = new T.MeshBasicMaterial({ map, alphaTest: 0.35 })
  function decal(
    parent: T.Group,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    u: number,
    v: number,
    sw: number,
    sh: number,
  ) {
    const plane = new T.PlaneGeometry(w, h)
    const uv = plane.attributes.uv
    for (let i = 0; i < 4; i++)
      uv.setXY(
        i,
        (u + 2 + uv.getX(i) * (sw - 4)) / 1024,
        1 - (v + 2 + (1 - uv.getY(i)) * (sh - 4)) / 1024,
      )
    return mesh(parent, plane, ink, x, y, z)
  }
  return {
    tag(parent: T.Group, id: number, x: number, y: number, z: number) {
      const size = id <= 10 ? 0.2667 : 0.213
      decal(
        parent,
        x,
        y,
        z,
        size,
        size,
        ((id - 1) % 8) * 128,
        Math.floor((id - 1) / 8) * 128,
        128,
        128,
      )
    },
    banner: (parent: T.Group, x: number, y: number, z: number) =>
      decal(parent, x, y, z, 0.9144, 0.4572, 0, 256, 512, 256),
    wing: (parent: T.Group, k: number) =>
      decal(parent, k * 0.812, 2.124, 0.016, 0.37, 0.232, 0, 704, 512, 320),
    volume: (parent: T.Group) => decal(parent, 0, 0.19, 0.003, 0.344, 0.172, 512, 256, 512, 256),
    display: (parent: T.Group, x: number, red: boolean) =>
      decal(parent, x, 1.863, -0.037, 0.39, 0.145, red ? 512 : 0, 512, 512, 192),
  }
}

// Small periodic relief tile for the driver station diamond plate.
export function treadRelief() {
  const map = texture(128, 128, (ctx) => {
    ctx.fillStyle = '#80808080'
    ctx.fillRect(0, 0, 128, 128)
    for (const x of [32, 96])
      for (const y of [32, 96]) {
        const slope = x === y ? 1 : -1
        for (const k of [-1, 1]) {
          ctx.fillStyle = (k === 1 ? '#46' : '#ba') + (k * slope === 1 ? 'ba' : '46') + '80'
          ctx.beginPath()
          ctx.ellipse(x + k * 2, y - k * slope * 2, 30, 4, (slope * Math.PI) / 4, 0, Math.PI * 2)
          ctx.fill()
        }
      }
  })
  map.colorSpace = T.NoColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(16, 16)
  return map
}
