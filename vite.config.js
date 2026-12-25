import { defineConfig, minifySync } from 'vite';
import react from '@vitejs/plugin-react';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function htmlOptimizePlugin() {
  return {
    name: 'html-optimize',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type !== 'chunk' || !asset.code.includes('__vite__mapDeps')) continue;
          asset.code = asset.code.replace(
            /=>\s*i\.map\(\s*i\s*=>\s*d\[i\]\s*\)/,
            '=>i.map(i=>d[i]).filter(f=>!(window.__INITIAL_DATA__&&window.__INITIAL_DATA__.inlinedCss===f))',
          );
        }
      },
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        let output = html;

        // Replace entry stylesheet <link> tag with <!--ssr-style-->; server/index.js inlines shared base + active route CSS per SSR request.
        const bundle = ctx?.bundle;
        if (bundle) {
          let replacedStyle = false;
          for (const [fileName, asset] of Object.entries(bundle)) {
            if (asset.type !== 'asset' || !fileName.endsWith('.css')) continue;
            const escapedName = escapeRegExp(fileName);
            const linkPattern = new RegExp(
              `<link\\b[^>]*\\b(?:rel=["']stylesheet["'][^>]*\\bhref=["']\\/?${escapedName}["']|href=["']\\/?${escapedName}["'][^>]*\\brel=["']stylesheet["'])[^>]*\\/?>`,
              'gi',
            );
            if (linkPattern.test(output)) {
              output = output.replace(linkPattern, () => {
                if (replacedStyle) return '';
                replacedStyle = true;
                return '<!--ssr-style-->';
              });
            }
          }
        }

        // Minify inline classic <script> blocks (such as the vendor loader in index.html).
        output = output.replace(/<script>([\s\S]*?)<\/script>/gi, (match, code) => {
          const trimmed = code.trim();
          if (!trimmed) return match;
          const result = minifySync('inline-vendor-loader.js', trimmed);
          if (result.errors?.length || !result.code) {
            return match;
          }
          const safeCode = result.code.trim().replace(/<\/script/gi, '<\\/script');
          return `<script>${safeCode}</script>`;
        });

        return output;
      },
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: isSsrBuild ? [react()] : [react(), htmlOptimizePlugin()],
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
