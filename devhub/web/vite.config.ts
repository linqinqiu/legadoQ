import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 独立工具：产物直接落 web/dist，由 devhub 服务端 staticFiles 提供。
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 1236,
    proxy: { '/api': 'http://127.0.0.1:1235' },
  },
})
