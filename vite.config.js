import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/business-command-center/',
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/supabase/**',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      reportsDirectory: './coverage',
      include: ['src/components/BotTeam.jsx', 'src/components/DocumentCenter.jsx', 'src/lib/documentFolders.js', 'src/components/TaskImportModal.jsx'],
      exclude: ['src/test/**'],
    },
  },
})
