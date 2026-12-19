import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import mdx from '@mdx-js/rollup'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [
    mdx({
      remarkPlugins: [],
      rehypePlugins: [],
    }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      // The release-data functions live in `api/` and run locally under
      // `vercel dev` (default port 3000). When they are not running the proxy
      // fails, the client sees a non-2xx response and falls back to the public
      // GitHub API, so plain `npm run dev` still works.
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
})
