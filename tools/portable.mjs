import tailwindcss from '@tailwindcss/vite'
import { mkdirSync, readFileSync as read, readdirSync, writeFileSync as write } from 'node:fs'
import { basename } from 'node:path'
import { build } from 'vite'

mkdirSync('output', { recursive: true })
const notices = read('dist/NOTICES.txt', 'utf8')
// Every robot that a match could cast. Script tags of an unknown type are left
// as text, so a robot costs nothing until shared/view/robot.ts asks for it.
const robots = readdirSync('dist/robots')
  .filter((file) => file.endsWith('.bin'))
  .map((file) => {
    const data = read('dist/robots/' + file).toString('base64')
    return `<script type="application/octet-stream" id="robots/${file}">${data}</script>`
  })
  .join('\n')
for (const [entry, assembly, name, extra] of [
  ['index.html', 'assembly.bin', 'Arm Lab', robots],
  ['2024/index.html', '2024/robot.bin', 'Arm Lab 2024', ''],
]) {
  // Web builds share chunks. A file:// document needs its own module graph
  // without any modulepreload links or sibling requests. Let Vite resolve
  // all imports, including inline workers, from the same entry in memory.
  const { output } = await build({
    configFile: false,
    plugins: [tailwindcss()],
    publicDir: false,
    base: './',
    logLevel: 'error',
    build: {
      write: false,
      // Photographs have no file to sit beside a single page. Embed them all.
      assetsInlineLimit: 100_000_000,
      rollupOptions: { input: entry, output: { codeSplitting: false } },
    },
  })
  const asset = (path) => {
    const item = output.find((f) => basename(f.fileName) === basename(path))
    if (!item) throw new Error('Unresolved portable asset ' + path)
    return item.type === 'chunk' ? item.code : item.source
  }
  const html = asset(entry)
    .replace(
      /<script[^>]+src="([^"]+)"[^>]*><\/script>/g,
      (_, path) =>
        '<script type="module">' + asset(path).replaceAll('</script', '<\\/script') + '</script>',
    )
    .replace(
      /<link rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/g,
      (_, path) =>
        '<style>' +
        asset(path).replace(
          /url\(["']?([^"')]+\.woff2)["']?\)/g,
          (_, font) =>
            'url(data:font/woff2;base64,' + Buffer.from(asset(font)).toString('base64') + ')',
        ) +
        '</style>',
    )
    .replace(
      '<head>',
      () =>
        '<head><script>window.assembly="' +
        read('dist/' + assembly).toString('base64') +
        '"</script>',
    )
    .replace(
      '</body>',
      () =>
        extra +
        '<script type="text/plain" id="third-party-notices">' +
        notices +
        '</script></body>',
    )
  if (/<link rel="modulepreload"|<script[^>]+src="/.test(html))
    throw new Error('Unexpected external module in ' + entry)
  write('output/' + name + '.html', html)
}
