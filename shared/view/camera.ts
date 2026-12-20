import * as T from 'three'
export function fitViewport(
  host: HTMLElement,
  renderer: T.WebGLRenderer,
  camera: T.PerspectiveCamera,
  fit: (aspect: number) => void,
  margin = 30,
) {
  const aside = document.querySelector('aside')
  const toolbar = document.querySelector('header')
  let reveal = 0,
    shiftFrame = 0
  // Keep the focus on the robot as the inspector slides in. Moving the
  // projection window leaves the field coordinates and user orbit intact.
  function frameView() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    if (!toolbar || !aside) {
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      fit(camera.aspect)
      return
    }
    const phone = w <= 800
    const right = phone ? 0 : (aside.offsetWidth + 22) * reveal
    const top = toolbar.offsetTop + toolbar.offsetHeight + 5
    const sheet = phone && h >= 640
    const bottom = margin + (sheet ? aside.offsetHeight * reveal : 0)
    const visibleWidth = w - right,
      visibleHeight = Math.max(230, h - top - bottom)
    camera.setViewOffset(visibleWidth, visibleHeight, 0, -top, w, h)
    fit(visibleWidth / visibleHeight)
  }
  function panel(open: boolean, immediate: boolean) {
    cancelAnimationFrame(shiftFrame)
    const from = reveal,
      to = Number(open)
    if (immediate || from === to) {
      reveal = to
      frameView()
      return
    }
    let start: number | undefined
    function ease(now: number) {
      start ??= now
      const u = Math.min(1, (now - start) / 340)
      reveal = from + (to - from) * (1 - (1 - u) ** 3)
      frameView()
      if (u < 1) shiftFrame = requestAnimationFrame(ease)
    }
    shiftFrame = requestAnimationFrame(ease)
  }
  const resize = () => {
    if (!host.clientWidth || !host.clientHeight) return
    renderer.setSize(host.clientWidth, host.clientHeight)
    panel(!document.body.classList.contains('quiet'), true)
  }
  new ResizeObserver(resize).observe(host)
  let toolbarHeight = 0
  if (toolbar)
    new ResizeObserver(() => {
      if (toolbarHeight === toolbar.offsetHeight) return
      toolbarHeight = toolbar.offsetHeight
      frameView()
    }).observe(toolbar)
  resize()
  return { panel, resize }
}
export function orientAxes(gizmo: SVGSVGElement, camera: T.Camera) {
  const axis = new T.Vector3()
  for (let i = 0; i < 3; i++) {
    axis
      .set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0)
      .transformDirection(camera.matrixWorldInverse)
    const g = gizmo.children[i],
      line = g.children[0]
    line.setAttribute('x2', String(axis.x * 21))
    line.setAttribute('y2', String(-axis.y * 21))
    g.children[1].setAttribute('transform', 'translate(' + axis.x * 26 + ',' + -axis.y * 26 + ')')
  }
}

// Glide between randomly selected camera shots. Use a uniform cubic spline
// for the centre, bearing and radius so the camera never stalls at a knot.
export class FieldTour {
  private u = 0
  private side = 1
  private knot = 0
  private controls: number[][] = []
  constructor(
    private centerX: number,
    private centerZ: number,
    private random = Math.random,
  ) {
    this.side = random() < 0.5 ? 1 : -1
    for (let i = 0; i < 4; i++) this.controls.push(this.next())
  }
  private next() {
    if (this.knot++ % 2 === 0) this.side *= -1
    return [
      this.centerX + this.side * (4.5 + this.random() * 2.4),
      this.centerZ + (this.random() - 0.5) * 3,
      Math.PI + (this.random() - 0.5) * 1.8,
      0.5 + this.random() * 0.46,
      7 + this.random() * 5,
    ]
  }
  sample(dt: number, aspect: number) {
    this.u += dt / 6
    while (this.u >= 1) {
      this.u--
      this.controls.shift()
      this.controls.push(this.next())
    }
    const t = this.u,
      u = 1 - t
    const [a, b, c, d] = this.controls
    const [x, z, yaw, elevation, distance] = a.map(
      (v, i) =>
        (v * u ** 3 +
          b[i] * (4 - 6 * t * t + 3 * t ** 3) +
          c[i] * (4 - 6 * u * u + 3 * u ** 3) +
          d[i] * t ** 3) /
        6,
    )
    const radius = distance * Math.max(1, 0.93 / Math.max(0.42, aspect))
    return {
      x,
      z,
      dx: Math.sin(yaw) * Math.cos(elevation) * radius,
      dy: Math.sin(elevation) * radius,
      dz: Math.cos(yaw) * Math.cos(elevation) * radius,
    }
  }
}

// Count completed scene draws. Paused scenes skip rendering, so an idle
// browser's animation callback rate is not a meaningful frame rate.
export class FrameRate {
  private start?: number
  private count = 0
  sample(now: number, drew: boolean) {
    if (this.start === undefined || now - this.start > 2000) {
      this.start = now
      this.count = 0
      return
    }
    if (drew) this.count++
    const elapsed = now - this.start
    if (elapsed < 750) return
    const rate = (this.count * 1000) / elapsed
    this.start = now
    this.count = 0
    return rate ? Math.max(1, Math.round(rate)) + ' FPS' : 'Idle'
  }
}
