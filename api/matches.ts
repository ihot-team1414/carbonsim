/// <reference types="node" />
import { get, list, put } from '@vercel/blob'
import { validate } from '../server/validate.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const prefix = 'carbon/v1/'
const path = (id: string) => prefix + 'replay/' + id + '.gz'
const fail = (status: number) => new Response(null, { status })
const indexPath = (started: number, id: string) =>
  prefix + 'scores/' + String(9999999999999 - started).padStart(13, '0') + '-' + id + '.json'

// Replay bytes are private to storage. Only this read-only projection is
// public. Reverse timestamps give stable newest-first cursor pagination.
async function read(url: URL) {
  const id = url.searchParams.get('id')
  if (id !== null) {
    if (!uuid.test(id)) return fail(400)
    const blob = await get(path(id), { access: 'private' })
    if (!blob?.stream) return fail(404)
    return new Response(blob.stream, {
      headers: {
        'content-type': 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'cache-control': 'public, max-age=86400',
      },
    })
  }
  const cursor = url.searchParams.get('cursor') || undefined
  if (cursor && cursor.length > 1024) return fail(400)
  const page = await list({ prefix: prefix + 'scores/', cursor, limit: 12 })
  const games = await Promise.all(
    page.blobs.map(async (row) => {
      const data = await get(row.pathname, { access: 'private' })
      if (!data?.stream) throw Error('Index entry unavailable')
      return new Response(data.stream).json()
    }),
  )
  return Response.json(
    { games, cursor: page.hasMore ? page.cursor : null },
    { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=2' } },
  )
}

async function save(req: Request, url: URL) {
  if (
    req.headers.get('origin') !== url.origin ||
    req.headers.get('content-type') !== 'application/octet-stream'
  )
    return fail(403)
  const size = Number(req.headers.get('content-length'))
  if (!size || size > 3500000) return fail(413)
  let checked
  try {
    checked = validate(new Uint8Array(await req.arrayBuffer()))
  } catch {
    return fail(422)
  }
  const { bytes, result } = checked
  if (
    !uuid.test(result.id) ||
    result.started > Date.now() + 300000 ||
    result.started < 1700000000000
  )
    return fail(422)
  const options = { access: 'private', addRandomSuffix: false, allowOverwrite: false } as const
  // No overwrites. Retrying the same recording also repairs an interrupted index write.
  await put(path(result.id), bytes, { ...options, contentType: 'application/octet-stream' }).catch(
    async (e) => {
      const existing = await get(path(result.id), { access: 'private' })
      if (
        !existing?.stream ||
        !bytes.equals(Buffer.from(await new Response(existing.stream).arrayBuffer()))
      )
        throw e
    },
  )
  const key = indexPath(result.started, result.id)
  await put(key, JSON.stringify(result), { ...options, contentType: 'application/json' }).catch(
    async (e) => {
      if (!(await list({ prefix: key, limit: 1 })).blobs.length) throw e
    },
  )
  return Response.json({ id: result.id }, { status: 201 })
}

export default {
  async fetch(req: Request) {
    try {
      const url = new URL(req.url)
      if (req.method === 'GET') return await read(url)
      if (req.method === 'POST') return await save(req, url)
      return fail(405)
    } catch {
      return fail(503)
    }
  },
}
