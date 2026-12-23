import { resolve } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  build: {
    outDir: mode !== 'production' ? '.cache/dev' : process.env.YUANPICK_CHANNEL === 'store' || process.env.YUANPICK_CHANNEL === 'first' ? '.cache/' + process.env.YUANPICK_CHANNEL : 'dist',
    emptyOutDir: false,
    sourcemap: mode !== 'production',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content.ts'),
      name: 'YuanPickContent',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
}))
