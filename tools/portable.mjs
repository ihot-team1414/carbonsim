import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
import { basename } from 'node:path'
const asset = (path) => read('dist/assets/' + basename(path), 'utf8')
let html = read('dist/index.html', 'utf8')
html = html.replace(
  /<script[^>]+src="([^"]+)"[^>]*><\/script>/,
  (_, path) =>
    '<script type="module">' + asset(path).replaceAll('</script', '<\\/script') + '</script>',
)
html = html.replace(
  /<link rel="stylesheet"[^>]+href="([^"]+)"[^>]*>/,
  (_, path) =>
    '<style>' +
    asset(path).replace(
      /url\(([^)]+\.woff2)\)/g,
      (_, font) =>
        'url(data:font/woff2;base64,' +
        read('dist/assets/' + basename(font)).toString('base64') +
        ')',
    ) +
    '</style>',
)
html = html.replace(
  '<head>',
  () =>
    '<head><script>window.assembly="' + read('dist/assembly.bin').toString('base64') + '"</script>',
)
mkdirSync('output', { recursive: true })
const notices = read('dist/NOTICES.txt', 'utf8')
html = html.replace(
  '</body>',
  () => '<script type="text/plain" id="third-party-notices">' + notices + '</script></body>',
)
write('output/Arm Lab.html', html)
