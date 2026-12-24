import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { existsSync, readdirSync } from 'node:fs'
// Every season folder with a page joins the build: 2024/index.html, 2025/index.html and so on.
const seasons = readdirSync(new URL('.', import.meta.url).pathname)
  .filter(
    (name) => /^20\d\d$/.test(name) && existsSync(new URL(`./${name}/index.html`, import.meta.url)),
  )
  .map((name) => `${name}/index.html`)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  resolve: { alias: { '@': new URL('./shared', import.meta.url).pathname } },
  define: {
    'import.meta.env.WEBSITE_FONTS': JSON.stringify(process.env.VERCEL_ENV === 'production'),
    'import.meta.env.GAME_ROOMS': JSON.stringify(process.env.VERCEL === '1'),
    'import.meta.env.PUBLIC_ARCHIVE': JSON.stringify(process.env.VERCEL_ENV === 'production'),
  },
  build: { rollupOptions: { input: ['index.html', ...seasons] } },
  // Generating a standalone build or a benchmark report shouldn't
  // restart the match someone is watching on the development server.
  server: { watch: { ignored: ['**/output/**', '**/cad/**', '**/.venv/**'] } },
})
