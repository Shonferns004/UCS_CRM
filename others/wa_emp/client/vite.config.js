import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// WaEmp runs in two places:
//   - Inside the main UCS CRM backend at /wa-emp (the default, base "/wa-emp/").
//   - Standalone on Vercel at the site root (VERCEL=1, base "/"), where it talks
//     to the shared CRM backend over absolute API/Socket.IO URLs.
// VITE_BASE can force either base explicitly. In dev, Vite runs on 5178 and
// proxies the WaEmp API + its dedicated Socket.IO endpoint to localhost:5000.
const isVercel = Boolean(process.env.VERCEL);
const base = process.env.VITE_BASE ?? (isVercel ? '/' : '/wa-emp/');

export default defineConfig({
  base,
  plugins: [react()],
  server: {
    port: 5178,
    host: true,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: true },
      '/wa-emp-socket': { target: 'http://localhost:5000', ws: true, changeOrigin: true },
    },
  },
  build: { outDir: 'dist' },
});
