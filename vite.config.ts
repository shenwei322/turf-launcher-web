import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    watch: {
      // WebView2 数据目录在项目根下，被浏览器进程锁定；target/gen 体积大，都不参与热更新。
      ignored: [
        '**/.tmp-webview*',
        '**/.tmp-webview*/**',
        '**/src-tauri/target/**',
        '**/src-tauri/gen/**',
      ],
    },
  },
})
