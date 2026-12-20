// Share the room name. The creation secret and per-tab seat token stay private.
export const validRoom = (room: unknown): room is string =>
  typeof room === 'string' && /^carbon23-[0-9a-f]{32}$/.test(room)

function name(bytes: Uint8Array) {
  return 'carbon23-' + Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
}
export function roomName() {
  return name(crypto.getRandomValues(new Uint8Array(16)))
}
export async function inviteFor(secret: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return name(new Uint8Array(hash, 0, 16))
}
