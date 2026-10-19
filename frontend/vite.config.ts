import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 開発時: 画面は 5180、バックエンドは 8100（/api と /ws を転送）
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    proxy: {
      '/api': { target: 'http://127.0.0.1:8100', changeOrigin: true },
      '/ws': { target: 'ws://127.0.0.1:8100', ws: true },
    },
  },
})
