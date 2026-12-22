// Build the licensed site's fonts from private storage. The repository,
// static downloads and portable HTML files use installed faces only.
import { get } from '@vercel/blob'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

if (process.env.VERCEL_ENV === 'production' && process.env.BLOB_READ_WRITE_TOKEN) {
  const source = await readFile(new URL('../shared/ui/waldenburg.css', import.meta.url), 'utf8')
  const names = new Set()
  const web = source.replace(
    /(src:\s*local\('(KMRWaldenburg-[A-Za-z]+)'\)[^;]*);/g,
    (_, src, name) => {
      names.add(name)
      return `${src}, url('./${name}.woff2') format('woff2');`
    },
  )
  if (!names.size) throw new Error('Missing Waldenburg font definitions')
  await mkdir('dist/fonts', { recursive: true })
  await Promise.all(
    [...names].map(async (name) => {
      const file = name + '.woff2'
      const asset = await get('fonts/waldenburg/' + file, { access: 'private' })
      if (!asset?.stream) throw new Error('Missing website font ' + file)
      const bytes = Buffer.from(await new Response(asset.stream).arrayBuffer())
      if (bytes.toString('ascii', 0, 4) !== 'wOF2') throw new Error('Invalid website font ' + file)
      await writeFile('dist/fonts/' + file, bytes)
    }),
  )
  await writeFile('dist/fonts/waldenburg.css', web)
  console.log('Bundled ' + names.size + ' Waldenburg webfonts for Carbon')
}
