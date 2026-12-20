import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { rollupOptions: { input: ['index.html', '2024/index.html'] } },
  // Generating a standalone build or a benchmark report shouldn't
  // restart the match someone is watching on the development server.
  server: { watch: { ignored: ['**/output/**', '**/cad/**', '**/.venv/**'] } },
})
