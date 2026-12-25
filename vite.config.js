import { defineConfig, minifySync } from 'vite';
import react from '@vitejs/plugin-react';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function prepareSsrHtmlPlugin() {
  return {
    name: 'prepare-ssr-html',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        let output = html;
        const bundle = ctx?.bundle;
        if (bundle) {
          for (const [fileName, asset] of Object.entries(bundle)) {
            if (asset.type !== 'asset' || !fileName.endsWith('.css')) continue;
            const escapedName = escapeRegExp(fileName);
            const linkPattern = new RegExp(
              `\\s*<link\\b[^>]*\\b(?:rel=["']stylesheet["'][^>]*\\bhref=["']\\/?${escapedName}["']|href=["']\\/?${escapedName}["'][^>]*\\brel=["']stylesheet["'])[^>]*\\/?>`,
              'gi',
            );
            output = output.replace(linkPattern, '');
          }
        }

        output = output.replace(/<script>([\s\S]*?)<\/script>/gi, (match, code) => {
          const trimmed = code.trim();
          if (!trimmed) return match;
          const result = minifySync('inline-script.js', trimmed, {
            compress: true,
            mangle: true,
          });
          if (result?.code) {
            return `<script>${result.code.trim()}</script>`;
          }
          return match;
        });

        return output;
      },
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [react()] : [react(), prepareSsrHtmlPlugin()],
  build: {
    outDir: isSsrBuild ? 'dist-server' : 'dist',
    copyPublicDir: !isSsrBuild,
    manifest: !isSsrBuild,
    minify: true,
    cssMinify: true,
    sourcemap: false,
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
