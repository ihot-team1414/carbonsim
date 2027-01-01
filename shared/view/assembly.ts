import { BufferAttribute, BufferGeometry } from 'three'

type Batch = [body: string, surface: string, vertices: number, indices: number]

// Matches shared/cad/assembly.py. Geometry stays in each rigid body's frame.
// Decoding never assumes which parts articulate or which finishes to assign.
export function* decodeAssembly(bytes: ArrayBuffer) {
  const headerSize = new DataView(bytes).getUint32(0, true)
  const table: Batch[] = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, headerSize)))
  let offset = 4 + headerSize
  for (const [body, surface, count, indices] of table) {
    const src = new Int16Array(bytes, offset, count * 6)
    offset += src.byteLength
    const index = new Uint32Array(bytes, offset, indices)
    offset += index.byteLength
    const shades = new Uint8Array(bytes, offset, count)
    offset = (offset + count + 3) & ~3
    const position = new Float32Array(3 * count)
    const normal = new Float32Array(3 * count)
    const uv = new Float32Array(2 * count)
    const rgb = new Uint8Array(3 * count)
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 3; j++) {
        position[i * 3 + j] = src[i * 6 + j] / 10000
        normal[i * 3 + j] = src[i * 6 + j + 3] / 1000
        rgb[i * 3 + j] = shades[i]
      }
      uv[2 * i] = position[i * 3] + position[i * 3 + 2]
      uv[2 * i + 1] = position[i * 3 + 1]
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(position, 3))
    geometry.setAttribute('normal', new BufferAttribute(normal, 3))
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.setIndex(new BufferAttribute(index, 1))
    geometry.setAttribute('color', new BufferAttribute(rgb, 3, true))
    yield { body, surface, geometry }
  }
}

// A standalone HTML build supplies the same gzip stream inline.
export async function loadAssembly(url: string, inline?: string) {
  if (!inline && typeof document !== 'undefined') {
    const embedded = document.getElementById(url)
    if (embedded instanceof HTMLScriptElement && embedded.type === 'application/octet-stream')
      inline = embedded.textContent ?? undefined
  }
  const response = inline
    ? new Response(Uint8Array.from(atob(inline), (c) => c.charCodeAt(0)))
    : await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Unable to load ${url} (${response.status})`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return decodeAssembly(await new Response(stream).arrayBuffer())
}
