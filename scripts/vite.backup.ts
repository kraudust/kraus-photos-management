import { defineConfig } from 'vite'
export default defineConfig({ publicDir: false, build: { ssr: 'scripts/backup.ts', emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'backup.mjs' } } } })
