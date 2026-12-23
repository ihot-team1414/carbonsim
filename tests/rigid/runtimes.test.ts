// The game server is a CommonJS bundle on Node. The portable build is one HTML
// file with no server behind it. Both have to play the match Bun plays.
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import './setup'
import { match, notesMatch } from './match'

const folder = mkdtempSync(join(tmpdir(), 'rigid-'))
afterAll(() => rmSync(folder, { recursive: true }))

test('Bun and the bundled Node server play the same match', async () => {
  const here = match()
  expect(here.seen.gripped).toBe(1)
  expect(new Set(here.hashes).size).toBe(here.hashes.length)
  expect(match()).toEqual(here)
  const notes = notesMatch()
  expect(notes.seen.picked).toBe(1)
  expect(notes.seen.scored).toBeTrue()
  // The options of tools/build-arena.mjs.
  const outfile = join(folder, 'match.cjs')
  await build({
    entryPoints: [join(import.meta.dir, 'match.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node24',
    minify: true,
    define: { PRINT_RESULT: 'true' },
  })
  const node = Bun.spawnSync(['node', outfile])
  expect(node.stderr.toString()).toBe('')
  expect(JSON.parse(node.stdout.toString())).toEqual({ match: here, notes })
}, 120_000)
