import * as T from 'three'

// Every photograph and bake on the page. A scene waits for these with its
// models, so the first frame never shows a surface without its texture.
const pending: Promise<void>[] = []
export const photosReady = () => Promise.all(pending)

export function photo(
  url: string,
  { repeat = false, srgb = false, mipmaps = true, anisotropy = 1 } = {},
) {
  const map = new T.Texture()
  map.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace
  map.wrapS = map.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping
  map.minFilter = mipmaps ? T.LinearMipmapLinearFilter : T.LinearFilter
  map.generateMipmaps = mipmaps
  map.anisotropy = anisotropy
  if (typeof document === 'undefined') return map
  const image = new Image()
  image.src = url
  pending.push(
    image.decode().then(
      () => {
        map.image = image
        map.needsUpdate = true
      },
      (error) => console.warn('Texture unavailable', url.slice(0, 80), error),
    ),
  )
  return map
}
