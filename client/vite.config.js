import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Dev server: HTTPS (so the Secure session cookie is accepted, Review Focus 1) and a proxy
// that sends /api and /uploads to Express. The browser only ever talks to this one origin,
// so cookies stay first-party and SameSite=Strict works.
const API_TARGET = process.env.KV_API_TARGET || 'https://localhost:8443';
const proxy = { target: API_TARGET, changeOrigin: true, secure: false };

export default defineConfig({
  plugins: [react(), basicSsl()],
  server: {
    port: Number(process.env.KV_CLIENT_PORT || 5173),
    strictPort: true,
    proxy: { '/api': proxy, '/uploads': proxy },
  },
  build: {
    // Never inline assets as data: URIs - the CSP allows fonts and scripts only from 'self'.
    assetsInlineLimit: 0,
    sourcemap: false,
  },
});
