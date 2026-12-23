import { fork } from 'node:child_process'
import { once } from 'node:events'
import { WebSocket } from 'ws'

// Exercise the actual release bundle without a public URL, TLS certificate
// or Vercel credentials. Playwright supplies only the WebSocket bridge.
export async function loopbackServer() {
  const child = fork('server/build/arena.cjs', [], {
    // The stress test decides how many rooms to open, past the hosted limit.
    env: { PORT: '0', MAX_ROOMS: process.env.MAX_ROOMS ?? '10' },
  })
  const local = 'ws://127.0.0.1:' + (await once(child, 'message'))[0].port
  return {
    local,
    pid: child.pid,
    directory: {
      region: 'sfo1',
      url: 'wss://sb-test.vercel.run',
      node: 'carbon-sfo1-1000000-a1234567',
      expires: Date.now() + 1800000,
    },
    kill: () => child.kill(),
    async route(page) {
      await page.routeWebSocket('wss://sb-test.vercel.run/**', (route) => {
        const ws = new WebSocket(local, { origin: 'https://carbon.ihot1414.com' })
        route.onMessage((m) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(m)
          else ws.once('open', () => ws.send(m))
        })
        route.onClose(() => ws.close())
        ws.on('message', (m, binary) => route.send(binary ? m : m.toString()))
        ws.on('close', (code) => route.close({ code: code >= 4000 ? code : 1000 }).catch(() => {}))
        ws.on('error', () => ws.terminate())
      })
    },
  }
}
