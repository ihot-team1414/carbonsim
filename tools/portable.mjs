import tailwindcss from '@tailwindcss/vite'
import { mkdirSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import { basename } from 'node:path'
import { build } from 'vite'

mkdirSync('output', { recursive: true })
const notices = read('dist/NOTICES.txt', 'utf8')
for (const [entry, assets, name] of [
  ['index.html', { assembly: 'assembly.bin' }, 'Arm Lab'],
  ['2024/index.html', { assembly: '2024/robot.bin' }, 'Arm Lab 2024'],
  [
    '2025/index.html',
    { assembly: '2025/robot.bin', fieldAssembly: '2025/field.bin' },
    'Arm Lab 2025',
  ],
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
    build: { write: false, rollupOptions: { input: entry, output: { codeSplitting: false } } },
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
        '<head><script>' +
        Object.entries(assets)
          .map(([key, path]) => `window.${key}="${read('dist/' + path).toString('base64')}"`)
          .join(';') +
        '</script>',
    )
    .replace(
      '</body>',
      () => '<script type="text/plain" id="third-party-notices">' + notices + '</script></body>',
    )
  if (/<link rel="modulepreload"|<script[^>]+src="/.test(html))
    throw new Error('Unexpected external module in ' + entry)
  write('output/' + name + '.html', html)
}
