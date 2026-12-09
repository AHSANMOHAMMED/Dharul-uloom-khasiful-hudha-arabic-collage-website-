import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  server: {
    host: '0.0.0.0',
    port: 3000,
    proxy: {
      '/r2': {
        target: 'https://pub-7946fda45ae14ac18d38dfc869669959.r2.dev',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/r2/, ''),
      },
    },
  },
})
