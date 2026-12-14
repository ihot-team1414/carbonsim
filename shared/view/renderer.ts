import * as T from 'three'

export function createRenderer(host: HTMLElement) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  host.prepend(renderer.domElement)
  renderer.domElement.className = 'world'
  renderer.setPixelRatio(
    Math.min(
      window.devicePixelRatio,
      2,
      Math.sqrt(2850000 / (window.innerWidth * window.innerHeight)),
    ),
  )
  return renderer
}
