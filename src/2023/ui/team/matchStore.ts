import { openTape, storedTape, summarize, type Result, type Tape } from '../../team/recording'

// The portable build and local development never publish to production.
export const online =
  location.protocol === 'https:' &&
  (location.hostname === 'carbon.ihot1414.com' || import.meta.env.PUBLIC_ARCHIVE === true)
const api = '/api/matches'
type Entry = { result: Result; bytes: Blob }
type Page = { games: Result[]; pending?: string[]; cursor?: string }
export type SaveState =
  'Saving' | 'Published' | 'Saved on this device' | 'Upload pending' | 'Save failed'

// Offline practice uses the same format as the hosted upload queue. Keep a
// durable copy until publication succeeds, even if the user starts a rematch.
let connection: Promise<IDBDatabase> | undefined
async function local<T>(op: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('carbon-matches', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('games', { keyPath: 'result.id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('games', 'readwrite')
    const req = op(tx.objectStore('games'))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = () => reject(tx.error)
  })
}

async function upload(entry: Entry) {
  const response = await fetch(api, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: entry.bytes,
  })
  if (!response.ok || (await response.json()).id !== entry.result.id) throw Error('Upload failed')
  await local((s) => s.delete(entry.result.id)).catch(() => {})
}

export async function retryPending() {
  if (!online) return
  const queue: Entry[] = await local((s) => s.getAll()).catch(() => [])
  for (const entry of queue) {
    try {
      await upload(entry)
    } catch {
      if (!navigator.onLine) break
    }
  }
}

export async function saveMatch(tape: Tape): Promise<SaveState> {
  try {
    const data = new Blob([JSON.stringify(storedTape(tape))])
    const bytes = await new Response(
      data.stream().pipeThrough(new CompressionStream('gzip')),
    ).blob()
    const entry = { result: summarize(tape), bytes }
    const stored = await local((s) => s.put(entry)).then(
      () => true,
      () => false,
    )
    if (!online) return stored ? 'Saved on this device' : 'Save failed'
    try {
      await upload(entry)
      return 'Published'
    } catch {
      return stored ? 'Upload pending' : 'Save failed'
    }
  } catch {
    return 'Save failed'
  }
}

export async function listMatches(cursor?: string): Promise<Page> {
  const entries: Entry[] = cursor
    ? []
    : await local((s) => s.getAll()).catch((error) => {
        if (!online) throw error
        return []
      })
  const localGames = entries.map((e) => e.result).sort((a, b) => b.started - a.started)
  if (!online) return { games: localGames }
  let page: Page
  try {
    const res = await fetch(api + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), {
      cache: 'no-store',
    })
    if (!res.ok) throw Error('Archive unavailable')
    page = await res.json()
  } catch (error) {
    if (!localGames.length) throw error
    page = { games: [] }
  }
  const pending = localGames.filter((g) => !page.games.some((r) => r.id === g.id))
  return { ...page, games: [...pending, ...page.games], pending: pending.map((g) => g.id) }
}

export async function loadMatch(id: string): Promise<Tape> {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid match link')
  const entry: Entry | undefined = await local((s) => s.get(id)).catch(() => undefined)
  let bytes = entry?.bytes
  if (!bytes && online) {
    const res = await fetch(api + '?id=' + id)
    if (res.ok) bytes = await res.blob()
  }
  if (!bytes) throw Error('Replay unavailable')
  const tape = openTape(
    await new Response(bytes.stream().pipeThrough(new DecompressionStream('gzip'))).json(),
  )
  if (tape.id !== id) throw Error('Unsupported replay')
  return tape
}

export function replayLink(id: string) {
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('mode', 'team')
  url.searchParams.set('replay', id)
  return url.href
}
