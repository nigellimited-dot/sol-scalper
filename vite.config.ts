import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The cloud preview hostname is passed per process, so it is not stored in the repo.
const previewHost = process.env.VITE_PREVIEW_HOST;

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: previewHost
      ? previewHost.split(',').map((h) => h.trim()).filter(Boolean)
      : [],
  },
});
