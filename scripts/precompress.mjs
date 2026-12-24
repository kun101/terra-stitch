import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const brotliCompress = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const COMPRESSIBLE_EXTENSIONS = new Set(['.html', '.js', '.css', '.ttf', '.svg', '.json']);
const TEXT_EXTENSIONS = new Set(['.html', '.js', '.css', '.svg', '.json']);

async function collectFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (COMPRESSIBLE_EXTENSIONS.has(ext)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

async function precompressFile(filePath) {
  const raw = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const brotliMode = TEXT_EXTENSIONS.has(ext)
    ? zlib.constants.BROTLI_MODE_TEXT
    : ext === '.ttf'
      ? zlib.constants.BROTLI_MODE_FONT
      : zlib.constants.BROTLI_MODE_GENERIC;

  const [brBuffer, gzBuffer] = await Promise.all([
    brotliCompress(raw, {
      params: {
        [zlib.constants.BROTLI_PARAM_MODE]: brotliMode,
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
      },
    }),
    gzip(raw, { level: 9 }),
  ]);

  await Promise.all([
    fs.writeFile(`${filePath}.br`, brBuffer),
    fs.writeFile(`${filePath}.gz`, gzBuffer),
  ]);

  return {
    file: path.relative(DIST_DIR, filePath),
    rawBytes: raw.length,
    brBytes: brBuffer.length,
    gzBytes: gzBuffer.length,
  };
}

async function main() {
  try {
    await fs.access(DIST_DIR);
  } catch {
    console.error(`[precompress] dist directory not found at ${DIST_DIR}`);
    process.exit(1);
  }

  const files = await collectFiles(DIST_DIR);
  const results = await Promise.all(files.map(precompressFile));

  let totalRaw = 0;
  let totalBr = 0;
  let totalGz = 0;
  for (const item of results) {
    totalRaw += item.rawBytes;
    totalBr += item.brBytes;
    totalGz += item.gzBytes;
  }

  console.log(
    `[precompress] Compressed ${results.length} file(s): ${(totalRaw / 1024).toFixed(1)} KB raw -> ${(totalBr / 1024).toFixed(1)} KB br, ${(totalGz / 1024).toFixed(1)} KB gz`,
  );
}

main().catch((error) => {
  console.error('[precompress] Failed:', error);
  process.exit(1);
});
