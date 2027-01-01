import seasons from './shared/ui/seasons.json' with { type: 'json' }
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  resolve: { alias: { '@': new URL('./shared', import.meta.url).pathname } },
  define: {
    'import.meta.env.WEBSITE_FONTS': JSON.stringify(process.env.VERCEL_ENV === 'production'),
    'import.meta.env.GAME_ROOMS': JSON.stringify(process.env.VERCEL === '1'),
    'import.meta.env.PUBLIC_ARCHIVE': JSON.stringify(process.env.VERCEL_ENV === 'production'),
  },
  build: {
    rollupOptions: {
      input: [
        ...seasons.map(({ year }) => (year === 2023 ? 'index.html' : year + '/index.html')),
        'bench/index.html',
      ],
    },
  },
  // Generating a standalone build or a benchmark report shouldn't
  // restart the match someone is watching on the development server.
  server: { watch: { ignored: ['**/output/**', '**/cad/**', '**/.venv/**'] } },
})
