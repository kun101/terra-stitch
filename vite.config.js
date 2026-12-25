import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inlineCssPlugin() {
  return {
    name: 'inline-css',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx?.bundle;
        if (!bundle) return html;

        let output = html;
        for (const [fileName, asset] of Object.entries(bundle)) {
          if (asset.type !== 'asset' || !fileName.endsWith('.css')) continue;
          const css = (typeof asset.source === 'string' ? asset.source : Buffer.from(asset.source).toString('utf8')).trim();
          const escapedName = escapeRegExp(fileName);
          const linkPattern = new RegExp(
            `<link\\b[^>]*\\b(?:rel=["']stylesheet["'][^>]*\\bhref=["']\\/?${escapedName}["']|href=["']\\/?${escapedName}["'][^>]*\\brel=["']stylesheet["'])[^>]*\\/?>`,
            'i',
          );
          if (linkPattern.test(output)) {
            const safeCss = css.replace(/<\/style/gi, '<\\/style');
            output = output.replace(linkPattern, () => `<style>${safeCss}</style>`);
            delete bundle[fileName];
          }
        }
        return output;
      },
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [react()] : [react(), inlineCssPlugin()],
  build: {
    outDir: isSsrBuild ? 'dist-server' : 'dist',
    copyPublicDir: !isSsrBuild,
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
