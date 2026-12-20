import { Sandbox } from '@vercel/sandbox'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { nearestRegion, regions, type Region } from '../shared/multiplayer/regions.js'

const port = 3000
const slot = 30 * 60_000
const lifetime = 45 * 60_000
const fail = (message: string, status = 503) =>
  Response.json({ message }, { status, headers: { 'cache-control': 'no-store' } })
const starting = new Map<string, Promise<Sandbox>>()

// One shared VM per active region per half hour, never one per visitor.
// A new room always has at least 15 minutes left. Old invitations name the
// original VM through rollover and web deployments. Joins cannot create VMs.
async function provision(name: string, region: Region, bundle: Buffer) {
  const open = starting.get(name)
  if (open) return open
  const job = Sandbox.getOrCreate({
    name,
    region,
    image: 'vercel/sandbox/node:24',
    ports: [port],
    timeout: lifetime,
    resources: { vcpus: 1 },
    persistent: false,
    networkPolicy: 'deny-all',
    onCreate: async (vm) => {
      try {
        await vm.writeFiles([{ path: 'arena.cjs', content: bundle }])
        await vm.runCommand({
          cmd: 'node',
          args: ['arena.cjs'],
          detached: true,
          env: { EXPIRES: String(vm.createdAt.getTime() + lifetime), REGION: region },
        })
      } catch (error) {
        await vm.stop().catch(() => {})
        throw error
      }
    },
  }).catch(async (error) => {
    // Two function instances may both miss the same new name. The loser
    // joins the winner instead of reporting a failed invite.
    if (error.response?.status === 409) return Sandbox.get({ name })
    throw error
  })
  starting.set(name, job)
  try {
    return await job
  } finally {
    starting.delete(name)
  }
}

export default {
  async fetch(req: Request) {
    const url = new URL(req.url)
    if (
      req.method !== 'POST' ||
      req.headers.get('origin') !== url.origin ||
      req.headers.get('x-carbon') !== 'arena-v1'
    )
      return fail('Invalid request', 403)
    let name = url.searchParams.get('node')
    const joining = name !== null
    try {
      let vm: Sandbox
      if (name !== null) {
        if (!/^carbon-(sfo1|iad1|fra1|hnd1)-\d{6,8}-[a-f0-9]{8}$/.test(name))
          return fail('Invalid server', 400)
        vm = await Sandbox.get({ name })
      } else {
        const choice = url.searchParams.get('region') || 'auto'
        if (choice !== 'auto' && !Object.hasOwn(regions, choice)) return fail('Invalid region', 400)
        const region =
          choice === 'auto'
            ? nearestRegion(
                req.headers.get('x-vercel-ip-latitude'),
                req.headers.get('x-vercel-ip-longitude'),
              )
            : (choice as Region)
        const bundle = readFileSync(process.cwd() + '/server/build/arena.cjs')
        const version = createHash('sha256').update(bundle).digest('hex').slice(0, 8)
        name = 'carbon-' + region + '-' + Math.floor(Date.now() / slot) + '-' + version
        vm = await provision(name, region, bundle)
      }
      if (vm.status !== 'running' || vm.createdAt.getTime() + lifetime <= Date.now()) {
        if (joining) return fail('This practice server has expired. Ask for a fresh invite.', 404)
        return fail('Server is starting. Please retry.', 503)
      }
      return Response.json(
        {
          node: name,
          region: vm.region,
          url: vm.domain(port).replace(/^https:/, 'wss:'),
          expires: vm.createdAt.getTime() + lifetime,
        },
        { headers: { 'cache-control': 'no-store' } },
      )
    } catch (error) {
      const code = (error as { response?: { status?: number } }).response?.status
      console.warn('Arena allocation', joining ? 'find' : 'create', code ?? (error as Error).name)
      if (joining && code === 404)
        return fail('This practice server has expired. Ask for a fresh invite.', 404)
      return fail('Game server unavailable. Retry or choose another region.')
    }
  },
}
