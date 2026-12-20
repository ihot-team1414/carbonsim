// The Vercel function sends this single Node entry to a regional game server.
// The server does not install dependencies or need repository access.
import { build } from 'esbuild'
await build({
  entryPoints: ['server/arena.ts'],
  outfile: 'server/build/arena.cjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  minify: true,
  define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
})
