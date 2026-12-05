import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: [
        'src/engine/**/*.js',
        'src/utils/**/*.js',
        'src/data/worldData.js',
        'src/firebase/**/*.js',
      ],
    },
  },
})
