import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { fieldMaterial } from './fieldMaterials'
import { layerShader } from '../../../shared/view/cloth'
import { photo } from '../../../shared/view/photo'
import stationPhoto from './photo/station.webp'
import { cable, deckHalf, halfWidth, levelLimit, stationProfile, stations } from '../terrain'

// Every robot that climbs the station leaves rubber on it. By the elimination
// matches the clear top is half black. `from` and `size` place the marks in the
// part's own X and Z, in metres.
function driven<M extends T.Material>(material: M, map: T.Texture, from: number[], size: number[]) {
  return layerShader(material, 'driven-' + from + size, (shader) => {
    shader.uniforms.driven = { value: map }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDriven; varying float vTop;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vDriven=(position.xz-vec2(${from.map((n) => n.toFixed(3))}))/vec2(${size.map((n) => n.toFixed(3))});
        vTop=normal.y;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D driven; varying vec2 vDriven; varying float vTop;',
      )
      .replace(
        '#include <opaque_fragment>',
        `
        if(vTop>.6) {
          vec3 marks=texture2D(driven,vDriven).rgb;
          vec3 room=totalDiffuse/max(diffuse,vec3(.05));
          float cover=1.-(1.-.22-.28*marks.b)*(1.-.94*marks.r);
          vec3 film=room*mix(vec3(.30,.305,.31)+.5*marks.g,vec3(.012),smoothstep(.03,.7,marks.r));
          #ifdef OPAQUE
            float below=1.;
          #else
            float below=diffuseColor.a;
          #endif
          float a=1.-(1.-below)*(1.-cover);
          outgoingLight=(outgoingLight*below*(1.-cover)+(film+.55*totalSpecular)*cover)/max(a,.001);
          diffuseColor.a=a;
        }
        #include <opaque_fragment>`,
      )
  })
}

const sides = [-1, 1]
const bays = [-0.9144, -0.3048, 0.3048, 0.9144]
const halfTurn = Math.PI

// Batch hardware by material within each independently moving assembly.
function assembly(name: string) {
  const batches = new Map<T.Material, T.BufferGeometry[]>()
  function add(m: T.Material, g: T.BufferGeometry) {
    if (!batches.has(m)) batches.set(m, [])
    batches.get(m)!.push(g.index ? g.toNonIndexed() : g)
  }
  function box(
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) {
    add(m, new T.BoxGeometry(w, h, d).rotateZ(angle).translate(x, y, z))
  }
  function pin(
    m: T.Material,
    x: number,
    y: number,
    z: number,
    r: number,
    len: number,
    axis: 'y' | 'z' = 'y',
  ) {
    add(
      m,
      new T.CylinderGeometry(r, r, len, 12)
        .rotateX(axis === 'z' ? halfTurn / 2 : 0)
        .translate(x, y, z),
    )
  }
  function section(m: T.Material, points: number[][], z: number, depth: number) {
    const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)))
    add(
      m,
      new T.ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, z - depth / 2),
    )
  }
  function build() {
    const group = new T.Group()
    group.name = name
    for (const [material, parts] of batches) {
      const mesh = new T.Mesh(mergeGeometries(parts), material)
      mesh.receiveShadow = true
      mesh.castShadow = !material.transparent
      group.add(mesh)
    }
    return group
  }
  return { add, box, pin, section, build }
}

function placard() {
  const m = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62 })
  if (typeof document === 'undefined') return m
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f9fafb'
  ctx.fillRect(0, 0, 1024, 512)
  ctx.fillStyle = '#ffbf12'
  ctx.beginPath()
  ctx.roundRect(20, 86, 984, 302, 34)
  ctx.fill()
  ctx.fillStyle = '#191c26'
  ctx.textAlign = 'center'
  ctx.font = 'italic 1000 184px Impact, Arial Black, sans-serif'
  ctx.fillText('CHARGED UP', 512, 292, 944)
  ctx.fillRect(58, 328, 908, 7)
  ctx.font = 'bold 24px Arial'
  ctx.fillText('PRESENTED BY', 693, 445)
  ctx.fillStyle = '#b51729'
  ctx.font = 'italic 1000 54px Arial'
  ctx.fillText('HAAS', 886, 450)
  m.map = new T.CanvasTexture(canvas)
  m.map.colorSpace = T.SRGBColorSpace
  m.map.anisotropy = 4
  return m
}

export function createTerrain(scene: T.Scene) {
  const group = new T.Group()
  group.name = 'CHARGED UP terrain'
  scene.add(group)
  const metal = fieldMaterial('rail', 0xb0bac4)
  const bright = fieldMaterial('steel', 0xe3e7ed)
  const steel = fieldMaterial('plate', 0x4e5967)
  const hdpe = fieldMaterial('plastic')
  const clear = fieldMaterial('deck')
  const edge = fieldMaterial('edge')
  const marks = photo(stationPhoto, { repeat: true, anisotropy: 8 })
  const top = driven(fieldMaterial('deck'), marks, [-deckHalf, -1.22], [1.93, 2.44])
  const incline = driven(fieldMaterial('edge'), marks, [-1.3, -1.22], [1.93, 2.44])
  const grit = driven(fieldMaterial('tread'), marks, [-0.7, -1.1], [1.93, 2.44])
  const label = placard()

  const base = assembly('Base frame, side guards and cable run')
  for (const z of bays) {
    base.box(metal, 0, 0.0238, z, 1.1938, 0.0445, 0.0762)
    base.box(metal, 0, 0.1317, z, 0.4064, 0.0445, 0.0762)
    for (const sign of sides) {
      base.box(metal, sign * 0.375, 0.082, z, 0.442, 0.038, 0.0762, -sign * 0.25)
      base.box(steel, sign * 0.06731, 0.155, z, 0.054, 0.044, 0.04)
      base.pin(bright, sign * 0.06731, 0.1655, z, 0.009, 0.085, 'z')
      base.box(steel, sign * 0.79, 0.004, z, 0.351, 0.008, 0.5588)
    }
  }
  for (const sign of sides) {
    base.box(metal, 0, 0.021, sign * 1.2097, 0.877, 0.0381, 0.0381)
    base.section(
      clear,
      [
        [-0.6604, 0.002],
        [-0.6604, 0.067],
        [-0.089, 0.22066],
        [0.089, 0.22066],
        [0.6604, 0.067],
        [0.6604, 0.002],
      ],
      sign * 1.2319,
      0.00635,
    )
    for (const x of [-0.336, -0.21, -0.12, 0.12, 0.21, 0.336])
      base.pin(steel, x, 0.021, sign * 1.233, 0.0063, 0.012, 'z')
  }
  const w = cable.halfWidth,
    h = cable.height
  const cableProfile = [
    [-w, 0],
    [-cable.crown, h],
    [cable.crown, h],
    [w, 0],
  ]
  for (const [start, end, count] of [
    [cable.minZ, cable.seamZ, 5],
    [cable.seamZ, cable.maxZ, 2],
  ]) {
    const center = (start + end) / 2 - stations[0].z
    base.section(hdpe, cableProfile, center, end - start - 0.001)
    for (let i = 0; i < count; i++)
      for (const side of sides) {
        const z = center + ((i + 0.5) / count - 0.5) * (end - start)
        base.pin(steel, side * 0.0619, h, z, 0.00675, 0.0006)
        base.pin(hdpe, side * 0.0619, h + 0.0003, z, 0.0025, 0.0004)
      }
  }
  // Cable exit at the scoring-table guardrail.
  base.box(hdpe, 0, 0.2635, cable.minZ - stations[0].z - 0.0278, 0.15, 0.527, 0.1445)
  const frame = base.build()

  const deck = assembly('Double-hinged platform')
  for (const sign of sides) {
    deck.box(metal, sign * 0.5874, -0.0318, 0, 0.04445, 0.04445, 2 * halfWidth)
    deck.box(metal, sign * 0.17145, -0.0286, 0, 0.0381, 0.0381, 2 * halfWidth)
    deck.box(metal, 0, -0.0318, sign * 1.1684, 1.1303, 0.04445, 0.04445)
    deck.box(steel, 0, -0.043, sign * 1.2049, 1.0985, 0.0631, 0.0286)
    deck.box(edge, 0, -0.039, sign * 1.2224, 2 * deckHalf, 0.0705, 0.00635)
    deck.box(top, 0, -0.003175, sign * deckHalf, 2 * deckHalf, 0.00635, 1.2192)
    deck.box(bright, 0, -0.0318, sign * 0.0223, 1.1303, 0.04445, 0.04445)
    for (const z of bays) {
      deck.box(metal, sign * 0.378, -0.0286, z, 0.3746, 0.0381, 0.0381)
      deck.box(steel, sign * 0.078, -0.056, z, 0.15, 0.026, 0.039)
    }
    for (let i = -6; i <= 6; i++) {
      deck.pin(steel, sign * 0.5874, -0.006, i * 0.1778, 0.006, 0.002)
      if (Math.abs(i) > 3 || i === 0)
        deck.pin(steel, i * 0.0762, -0.006, sign * 1.1684, 0.006, 0.002)
    }
  }
  deck.add(
    label,
    new T.PlaneGeometry(1.2192, 0.6096)
      .rotateX(-halfTurn / 2)
      .rotateY(-halfTurn / 2)
      .translate(0, -0.0066, 0),
  )
  const panel = deck.build()

  // Each pair of ramp leaves shares an axis. Their toes stay on the carpet.
  const ramp = assembly('Lead-in ramp')
  const length = 0.4
  for (const sign of sides) {
    const z = sign * deckHalf
    ramp.box(incline, length / 2, -0.003175, z, length, 0.00635, 1.2192)
    ramp.box(grit, 0.319, -0.007, z, 0.158, 0.003, 1.2128)
    ramp.box(bright, 0.029, -0.009, z, 0.055, 0.007, 0.9144)
    ramp.pin(steel, 0.008, -0.009, z, 0.008, 0.9144, 'z')
    for (let i = -4; i <= 4; i++) ramp.pin(steel, 0.033, -0.005, z + i * 0.1016, 0.005, 0.003)
  }
  for (const z of bays) {
    ramp.box(bright, 0.144, -0.009, z, 0.184, 0.005, 0.603)
    for (const sign of sides) {
      ramp.box(metal, 0.15, -0.017, z + sign * 0.286, 0.184, 0.015, 0.013)
      for (const x of [0.072, 0.203]) ramp.pin(steel, x, -0.005, z + sign * 0.264, 0.0055, 0.003)
    }
  }
  const leaf = ramp.build()

  const mechanisms = stations.map((station) => {
    const root = new T.Group()
    root.name = station.alliance + ' charge station'
    root.position.set(station.x, 0, station.z)
    group.add(root)
    const platform = panel.clone(),
      left = leaf.clone(),
      right = leaf.clone()
    root.add(frame.clone(), platform, left, right)
    // Diffuser strips are milky until the station is level and they light.
    const lit = new T.Color(station.alliance === 'blue' ? 0x0f62ff : 0xff1f2c)
    const lamp = new T.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.42, emissive: lit })
    const lights = assembly('Level indicators')
    for (const sign of sides) {
      lights.box(lamp, 0, -0.021, sign * 1.216, 0.959, 0.018, 0.014)
      for (const side of sides) {
        const path = new T.CurvePath<T.Vector3>()
        const point = (x: number, z: number) => new T.Vector3(side * x, -0.0155, sign * z)
        const line = (a: T.Vector3, b: T.Vector3) => path.add(new T.LineCurve3(a, b))
        line(point(0.209, 1.139), point(0.52, 1.139))
        path.add(
          new T.QuadraticBezierCurve3(point(0.52, 1.139), point(0.555, 1.139), point(0.555, 1.104)),
        )
        line(point(0.555, 1.104), point(0.555, 0.843))
        path.add(
          new T.QuadraticBezierCurve3(point(0.555, 0.843), point(0.555, 0.808), point(0.52, 0.808)),
        )
        line(point(0.52, 0.808), point(0.233, 0.808))
        lights.add(lamp, new T.TubeGeometry(path, 48, 0.008, 8, false))
      }
    }
    platform.add(lights.build())
    return (angle: number) => {
      const p = stationProfile(angle)
      platform.position.set(p.x, p.y, 0)
      platform.rotation.z = p.tilt
      lamp.emissiveIntensity = Math.abs(p.tilt) <= levelLimit ? 3.4 : 0
      for (const r of [p.left, p.right]) {
        const mesh = r.side === 1 ? right : left
        mesh.position.set(r.edgeX, r.edgeY, 0)
        mesh.rotation.set(0, r.side === 1 ? 0 : halfTurn, -Math.atan2(r.edgeY, r.run), 'YZX')
        mesh.scale.x = Math.hypot(r.run, r.edgeY) / length
      }
    }
  })
  function update(tilts: number[]) {
    mechanisms.forEach((move, i) => move(tilts[i] ?? 0))
  }
  update([])
  return { group, update }
}
