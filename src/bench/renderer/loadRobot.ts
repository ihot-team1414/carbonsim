// Reads a robot from files on this computer. Nothing leaves the page.
import type { RobotSpec } from '../../../shared/robot'
import { decodeAssembly } from '../../../shared/view/assembly'
import { isRobotSurface } from '../../../shared/view/robot'
import type { Robot } from '../robots'
import { readSpec } from '../spec'

export type Loaded = { robot?: Robot; problems: string[]; notes: string[] }
const largest = 12_000_000 // bytes
const localFiles = new WeakMap<RobotSpec, string>()

/** Forget an upload once it leaves the list. Saved setups keep its description. */
export function releaseRobotFile(spec: RobotSpec) {
  const url = localFiles.get(spec)
  if (!url) return
  localFiles.delete(spec)
  URL.revokeObjectURL(url)
}

async function unzip(bytes: ArrayBuffer) {
  const head = new Uint8Array(bytes, 0, 2)
  if (head[0] !== 0x1f || head[1] !== 0x8b) throw new Error('not packed')
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}
/** Problems with a mesh for this robot. */
export async function checkMesh(bytes: ArrayBuffer, spec: RobotSpec): Promise<string[]> {
  if (bytes.byteLength > largest)
    return [
      `The mesh is ${(bytes.byteLength / 1e6).toFixed(1)} MB. The packer makes them under 1 MB`,
    ]
  const links = new Set(['base', ...spec.joints.map((j) => j.id)])
  const problems = new Set<string>()
  let pads = 0
  let parts = 0
  try {
    for (const { body, surface, geometry } of decodeAssembly(await unzip(bytes))) {
      parts++
      if (!links.has(body))
        problems.add(
          `The mesh has a part called ${body}, but the robot has no such joint. It has ${[...links].join(', ')}`,
        )
      if (!isRobotSurface(surface))
        problems.add(`The finish ${surface} is not from tools/robots/pack.py`)
      if (surface.startsWith('bumper')) pads++
      const count = geometry.attributes.position.count
      const indices = geometry.index!.array
      if (!indices.length || indices.length % 3 || indices.some((i) => i >= count))
        problems.add(`The mesh has invalid triangles on ${body}`)
      geometry.dispose()
    }
  } catch {
    return ['The mesh is not a .bin from tools/robots/pack.py']
  }
  if (!parts) problems.add('The mesh has no parts')
  if (pads > 1) problems.add('The mesh has more than one bumper part')
  return [...problems].slice(0, 6)
}

/** Read whichever of the two files were chosen. The mesh is optional. */
export async function loadFiles(files: readonly File[]): Promise<Loaded> {
  const notes: string[] = []
  const source = files.find((f) => /\.tsx?$/i.test(f.name))
  if (source)
    return {
      problems: [
        `${source.name} is the source file. Print its description first: bun tools/robots/config.ts ${source.name} > robot.json`,
      ],
      notes,
    }
  if (files.some((f) => /\.(step|stp|sldasm|f3d)$/i.test(f.name)))
    return {
      problems: ['CAD has to be packed first. See docs/architecture/new-robot.md'],
      notes,
    }
  const config = files.find((f) => /\.json$/i.test(f.name) || f.type === 'application/json')
  const mesh = files.find((f) => /\.bin$/i.test(f.name))
  if (!config)
    return {
      problems: [
        mesh
          ? `Choose the robot’s .json together with ${mesh.name}`
          : 'Choose the robot’s .json, and its .bin if it has one',
      ],
      notes,
    }
  let value: unknown
  try {
    value = JSON.parse(await config.text())
  } catch (error) {
    return { problems: [`${config.name} is not valid JSON. ${(error as Error).message}`], notes }
  }
  const { spec, problems } = readSpec(value)
  if (!spec) return { problems, notes }
  const id = `local-${spec.id}`
  if (!mesh) {
    const look = spec.appearance ?? 'shapes'
    if (look === 'shapes')
      notes.push('No mesh was chosen, so the robot is drawn as its collision shapes.')
    return { robot: { id, spec, from: 'Loaded', look, loaded: true }, problems, notes }
  }
  const bytes = await mesh.arrayBuffer()
  const wrong = await checkMesh(bytes, spec)
  if (wrong.length) return { problems: wrong, notes }
  const url = URL.createObjectURL(mesh)
  const loaded = { ...spec, mesh: url }
  localFiles.set(loaded, url)
  return {
    robot: { id, spec: loaded, from: 'Loaded', look: 'mesh', loaded: true },
    problems,
    notes,
  }
}
