// import react from '@vitejs/plugin-react'
// import { defineConfig } from 'vite'

// // https://vite.dev/config/
// export default defineConfig({
//   plugins: [react()],
// })
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8081',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})

//testing


// import { defineConfig } from 'vite'
// import react from '@vitejs/plugin-react'

// export default defineConfig({
//   plugins: [react()],

//   server: {
//     host: '0.0.0.0',
//     port: 5173,
//     strictPort: true,

//     // Cloudflare Tunnel allowed domains
//     allowedHosts: [
//       '.trycloudflare.com',
//       '.jvgh-pharma.com',
//     ],

//     // Backend API Proxy
//     proxy: {
//       '/api': {
//         target: 'http://127.0.0.1:8081',
//         changeOrigin: true,

//         // Remove /api prefix
//         rewrite: (path) => path.replace(/^\/api/, ''),
//       },
//     },
//   },
// })
