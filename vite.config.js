import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  build: {
    outDir: isSsrBuild ? 'dist-server' : 'dist',
    copyPublicDir: !isSsrBuild,
    minify: false,
    cssMinify: false,
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: isSsrBuild
        ? {
            entryFileNames: 'entry-server.js',
            chunkFileNames: '[name]-[hash].js',
          }
        : {
            entryFileNames: 'assets/[name]-[hash].js',
            chunkFileNames: 'assets/[name]-[hash].js',
            assetFileNames: 'assets/[name]-[hash][extname]',
          },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
}));
