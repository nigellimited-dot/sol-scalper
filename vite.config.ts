import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The cloud preview hostname is passed per process, so it is not stored in the repo.
const previewHost = process.env.VITE_PREVIEW_HOST;

// GitHub Pages serves a project site under /<repo>/. The Pages workflow sets this.
const pagesBase = process.env.GITHUB_PAGES ? '/sol-scalper/' : '/';

export default defineConfig({
  base: pagesBase,
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: previewHost
      ? previewHost.split(',').map((h) => h.trim()).filter(Boolean)
      : [],
  },
});
