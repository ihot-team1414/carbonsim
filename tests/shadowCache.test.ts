import { expect, spyOn, test } from 'bun:test'
import * as T from 'three'
import { createShadowCache, SHADOW_ONLY, staticShadows } from '../shared/view/shadows'
import * as stages from '../shared/view/renderer'
import * as kits from '../src/bench/renderer/kits'
import * as models from '../src/bench/renderer/robotView'
import { createScene } from '../src/bench/renderer/scene'
import type { FieldView } from '../src/bench/renderer/view'
import { robots } from '../src/bench/robots'

function caster(name: string) {
  const mesh = new T.Mesh()
  mesh.name = name
  mesh.castShadow = true
  mesh.layers.enable(1)
  return mesh
}

// Trace the meshes Three would submit to the shadow camera at each bake.
function stage() {
  const scene = new T.Scene()
  const key = new T.DirectionalLight()
  key.castShadow = true
  scene.add(key)
  const canvas = new EventTarget()
  const screen = new T.WebGLRenderTarget()
  const live = (key.shadow.map = new T.WebGLRenderTarget())
  const depths = new Set<T.RenderTarget>()
  const blanks = new Set<T.WebGLRenderTarget>()
  const bakes: string[][] = []
  let target = screen
  const renderer = {
    domElement: canvas,
    getRenderTarget: () => target,
    setRenderTarget: (next: T.WebGLRenderTarget) => (target = next),
    render() {
      depths.add(key.shadow.map!)
      blanks.add(target)
      const names: string[] = []
      scene.traverseVisible((o) => {
        if (o instanceof T.Mesh && o.castShadow && o.layers.test(key.shadow.camera.layers))
          names.push(o.name)
      })
      bakes.push(names)
    },
  } as unknown as T.WebGLRenderer
  const update = createShadowCache(scene, renderer, key)
  function frame() {
    scene.updateMatrixWorld()
    update()
    expect(target).toBe(screen)
    expect(key.shadow.map).toBe(live)
  }
  const sheets = () => scene.getObjectsByProperty('name', 'Baked field shadows') as T.Mesh[]
  return { scene, key, renderer, frame, sheets, bakes, depths, blanks, canvas }
}

test('only the current field is baked, using one sheet and depth map across visits', () => {
  const { scene, key, frame, bakes, sheets, depths, blanks, canvas } = stage()
  const first = caster('grid')
  const second = caster('hub')
  const lift = caster('lift')
  const glass = new T.Mesh()
  const fence = new T.Group().add(first, glass)
  const standIn = caster('robot')
  standIn.layers.set(SHADOW_ONLY)
  scene.add(fence, second, lift, standIn)
  const mask = first.layers.mask
  staticShadows(scene)
  frame()
  expect(sheets()).toHaveLength(0)
  expect(standIn.layers.test(key.shadow.camera.layers)).toBe(true)
  staticShadows(scene, fence)
  frame()
  const [sheet] = sheets()
  expect(first.castShadow).toBe(false)
  expect(first.layers.mask).toBe(mask)
  expect(second.castShadow).toBe(true)
  fence.visible = false
  staticShadows(scene, second)
  frame()
  expect(first.castShadow).toBe(true)
  expect(first.layers.mask).toBe(mask)
  expect(fence.visible).toBe(false)
  expect(glass.castShadow).toBe(false)
  expect(second.castShadow).toBe(false)
  expect(lift.castShadow).toBe(true)
  lift.position.x++
  first.position.y++
  frame()
  expect(bakes).toEqual([['grid'], ['hub']])

  // The lamp pass keeps sampling the sheet's texture even while the sheet is hidden.
  second.removeFromParent()
  staticShadows(scene)
  frame()
  frame()
  expect(second.castShadow).toBe(true)
  expect(sheet.visible).toBe(false)
  expect(bakes).toEqual([['grid'], ['hub'], []])
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  frame()
  expect(bakes).toEqual([['grid'], ['hub'], [], []])
  fence.visible = true
  staticShadows(scene, fence)
  frame()
  frame()
  expect(bakes).toEqual([['grid'], ['hub'], [], [], ['grid']])
  expect(first.castShadow).toBe(false)
  expect(sheet.visible).toBe(true)
  expect(sheets()).toEqual([sheet])
  expect(depths.size).toBe(1)
  expect(blanks.size).toBe(1)
  const material = sheet.customDepthMaterial as T.ShaderMaterial
  expect(material.uniforms.baked.value).toBe([...depths][0].depthTexture)
})

test('detaching and reattaching a field invalidates its depth even at the same pose', () => {
  const { scene, frame, bakes } = stage()
  const grid = caster('grid')
  const shelf = caster('shelf')
  const field = new T.Group().add(grid, shelf)
  scene.add(field)
  staticShadows(scene, grid, shelf)
  frame()
  field.removeFromParent()
  frame()
  frame()
  scene.add(field)
  frame()
  staticShadows(scene, shelf)
  frame()
  expect(bakes).toEqual([['grid', 'shelf'], [], ['grid', 'shelf'], ['shelf']])
  expect(grid.castShadow).toBe(true)
  expect(shelf.castShadow).toBe(false)
})

test('registering the same root picks up late meshes without rebaking unchanged casters', () => {
  const { scene, frame, bakes } = stage()
  const field = new T.Group()
  const grid = caster('grid')
  const fence = caster('fence')
  scene.add(field)
  for (const child of [grid, undefined, fence]) {
    if (child) field.add(child)
    staticShadows(scene, field, grid)
    frame()
  }
  scene.add(fence)
  staticShadows(scene, field)
  frame()
  expect(bakes).toEqual([['grid'], ['grid', 'fence'], ['grid']])
  expect(fence.castShadow).toBe(true)
})

test('a failed bake restores the scene, camera and mesh layers and retries next frame', () => {
  const { scene, key, renderer, frame, bakes } = stage()
  const fixture = caster('grid')
  const mask = fixture.layers.mask
  const lens = key.shadow.camera.layers.mask
  const target = renderer.getRenderTarget()
  const background = (scene.background = new T.Color(0x393939))
  scene.add(fixture)
  staticShadows(scene, fixture)
  const render = spyOn(renderer, 'render').mockImplementationOnce(() => {
    throw new Error('render failed')
  })
  expect(frame).toThrow('render failed')
  render.mockRestore()
  expect(scene.background).toBe(background)
  expect(renderer.getRenderTarget()).toBe(target)
  expect(key.shadow.camera.layers.mask).toBe(lens)
  expect(fixture.layers.mask).toBe(mask)
  frame()
  expect(bakes).toEqual([['grid']])
})

test('the bench commits only complete, current field and robot selections', async () => {
  const { scene, renderer, frame, bakes } = stage()
  const create = spyOn(stages, 'createStage').mockReturnValue({
    scene,
    renderer,
    camera: new T.PerspectiveCamera(),
    controls: new T.EventDispatcher(),
    ready: Promise.resolve(),
  } as unknown as ReturnType<typeof stages.createStage>)
  const observer = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
    },
  })
  const load = spyOn(kits, 'loadField')
  const carpet = spyOn(kits, 'layCarpet').mockImplementation(() => {})
  const model = spyOn(models, 'loadRobotView')
  try {
    const bench = await createScene({} as HTMLElement)
    const old = Promise.withResolvers<FieldView>()
    const first = caster('switch')
    const second = caster('hub')
    const moving = caster('bridge')
    const a = { root: new T.Group().add(first, moving), fixed: first }
    const b = { root: new T.Group().add(second), fixed: second }
    load.mockReturnValueOnce(old.promise).mockResolvedValueOnce(a)
    const late = bench.setPlace('2023')
    expect(await bench.setPlace('2018')).toBe(true)
    old.resolve({ root: new T.Group() })
    expect(await late).toBe(false)
    frame()
    expect(carpet.mock.calls).toEqual([['2018']])
    expect(moving.castShadow).toBe(true)

    const robot = robots.get('carbon')!
    const pending = Promise.withResolvers<models.RobotView>()
    let disposed = 0
    const view = () => ({
      root: new T.Group(),
      pose() {},
      dispose() {
        disposed++
      },
    })
    model.mockReturnValueOnce(pending.promise)
    load.mockResolvedValueOnce(b)
    const setup = bench.setSetup('2022', robot)
    await bench.setPlace('2018') // Reselecting the current field cancels both loads.
    pending.resolve(view())
    expect(await setup).toBe(false)
    expect(disposed).toBe(1)
    expect(b.root.parent).toBeNull()
    expect(a.root.parent).not.toBeNull()
    frame()

    load.mockRejectedValueOnce(new Error('field unavailable'))
    model.mockResolvedValueOnce(view())
    await expect(bench.setSetup('2022', robot)).rejects.toThrow('field unavailable')
    expect(disposed).toBe(2)
    load.mockResolvedValueOnce(b)
    model.mockRejectedValueOnce(new Error('model unavailable'))
    await expect(bench.setSetup('2022', robot)).rejects.toThrow('model unavailable')
    expect(a.root.parent).not.toBeNull()
    expect(carpet).toHaveBeenCalledTimes(1)

    const active = view()
    load.mockResolvedValueOnce(b)
    model.mockResolvedValueOnce(active)
    expect(await bench.setSetup('2022', robot)).toBe(true)
    expect(b.root.parent).toBe(active.root.parent)
    expect(a.root.parent).toBeNull()
    frame()
    const dynamic = caster('stage')
    load.mockResolvedValueOnce({ root: new T.Group().add(dynamic) })
    await bench.setPlace('2024')
    frame()
    expect(dynamic.castShadow).toBe(true)
    load.mockResolvedValueOnce({ root: new T.Group() })
    await bench.setPlace('empty')
    frame()
    load.mockResolvedValueOnce(a)
    await bench.setPlace('2018')
    frame()
    expect(bakes).toEqual([['switch'], ['hub'], [], ['switch']])
  } finally {
    create.mockRestore()
    load.mockRestore()
    model.mockRestore()
    carpet.mockRestore()
    if (observer) Object.defineProperty(globalThis, 'ResizeObserver', observer)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  }
})
