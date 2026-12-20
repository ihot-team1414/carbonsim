import * as T from 'three'
import { box, mesh, texture, black, physical, cylinder } from '../../../shared/view'
import buckhead from './buckhead.png?inline'
import sponsors from './sponsors.png?inline'

// The two wings share a CAD batch. Give each one half of an atlas, with
// the lettering facing the spectator on that side. The sponsor marks on
// the right were perspective-corrected from the supplied rear photograph.
export async function finishes() {
  const [ink, mark] = await Promise.all(
    [sponsors, buckhead].map((url) => new T.TextureLoader().loadAsync(url)),
  )
  const deck = texture(2048, 1260, (c) => {
    c.fillStyle = '#141925'
    c.fillRect(0, 0, 2048, 1260)
    c.globalCompositeOperation = 'screen'
    c.drawImage(mark.image, 305, 108, 1420, 403)
    c.drawImage(ink.image, 164, 674, 1660, 570)
  })
  ink.dispose()
  mark.dispose()
  const rear = texture(1024, 292, (c) => {
    c.fillStyle = '#0a0b10'
    c.fillRect(0, 0, 1024, 292)
    c.fillStyle = '#bcc0cb'
    c.textAlign = 'center'
    c.font = 'italic 800 127px Arial'
    c.fillText('E N C O R E', 512, 187)
    c.fillStyle = '#0a0b10'
    c.fillRect(516, 86, 9, 108)
  })
  return (geometry: T.BufferGeometry, side: boolean) => {
    const { position: p, uv } = geometry.attributes
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      if (side)
        uv.setXY(
          i,
          0.5 - (x + 0.0254) / 0.4953,
          (z > 0 ? 0.25 : 0.75) + (z - Math.sign(z) * 0.28575) / 0.3048,
        )
      else uv.setXY(i, 0.5 + z / 0.3556, 0.5 + (y - 0.0698) / 0.1016)
    }
    return new T.MeshPhysicalMaterial({
      map: side ? deck : rear,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.055,
    })
  }
}

export function electronics(root: T.Group) {
  const led = new T.MeshBasicMaterial({ color: 0x80edff })
  const glow = texture(96, 96, (c) => {
    const v = c.createRadialGradient(48, 48, 0, 48, 48, 48)
    v.addColorStop(0, '#60dfff')
    v.addColorStop(0.35, '#074aff66')
    v.addColorStop(1, '#0000')
    c.fillStyle = v
    c.fillRect(0, 0, 96, 96)
  })
  const bloom = new T.SpriteMaterial({
    map: glow,
    blending: T.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    opacity: 0.66,
  })
  for (const k of [-1, 1]) {
    box(root, led, -0.03, 0.192, k * 0.211, 0.46, 0.004, 0.005)
    for (let j = 0; j < 14; j++) {
      const dot = new T.Sprite(bloom)
      dot.position.set(-0.25 + j * 0.034, 0.195, k * 0.211)
      dot.scale.setScalar(0.109)
      root.add(dot)
    }
    const light = new T.PointLight(0x1768ff, 0.052, 0.45)
    light.position.set(-0.09, 0.223, k * 0.212)
    root.add(light)
    const wire = new T.CatmullRomCurve3(
      [
        [-0.25, 0.08, 0.11],
        [-0.24, 0.134, 0.13],
        [-0.267, 0.13, -0.14],
        [-0.196, 0.091, -0.16],
      ].map(([x, y, z]) => new T.Vector3(x, y + k * 0.009, z)),
    )
    mesh(root, new T.TubeGeometry(wire, 32, 0.007, 10), k > 0 ? physical(0xbd1423) : black)
  }
  box(root, black, -0.21, 0.082, 0, 0.124, 0.092, 0.2, 0.01)
  box(root, black, -0.208, 0.183, 0, 0.095, 0.025, 0.103, 0.006)
  for (let i = 0; i < 3; i++)
    box(
      root,
      new T.MeshBasicMaterial({ color: [0x84ff52, 0xffe331, 0xff6c13][i] }),
      -0.23 + i * 0.016,
      0.197,
      0.012,
      0.009,
      0.003,
      0.009,
    )
  cylinder(
    root,
    physical(0xf0680b, 0.12, 0.3, { emissive: 0x892e00 }),
    -0.216,
    0.196,
    0.138,
    0.021,
    0.028,
    'y',
    0.017,
  )
}
