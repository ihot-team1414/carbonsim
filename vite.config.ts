import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  // Generating a standalone build or a benchmark report shouldn't
  // restart the match someone is watching on the development server.
  server: { watch: { ignored: ['**/output/**', '**/cad/**', '**/.venv/**'] } },
})
