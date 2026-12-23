import { build } from 'esbuild'

// The server sends changes, not whole updates. Give a page the client's own
// decoder as `carbonWire`, for a check that has to look inside.
export async function wireReader() {
  const { outputFiles } = await build({
    entryPoints: ['src/2023/team/wire.ts'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'carbonWire',
  })
  return { content: outputFiles[0].text + ';window.carbonWire = carbonWire' }
}
