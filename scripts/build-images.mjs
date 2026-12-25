import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { getResponsiveWidths } from '../src/lib/responsiveImage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_IMAGES_DIR = path.join(ROOT, 'public', 'images');
const DIST_IMAGES_DIR = path.join(ROOT, 'dist', 'images');

const WEBP_OPTIONS = { quality: 86, effort: 4 };
const AVIF_OPTIONS = { quality: 58, effort: 6 };

async function collectPngFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectPngFiles(fullPath)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) {
      files.push(fullPath);
    }
  }
  return files;
}

async function processImage(sourcePath) {
  const relativePath = path.relative(PUBLIC_IMAGES_DIR, sourcePath);
  const parsed = path.parse(relativePath);
  const outDir = path.join(DIST_IMAGES_DIR, parsed.dir);
  await fs.mkdir(outDir, { recursive: true });

  const inputBuffer = await fs.readFile(sourcePath);
  const metadata = await sharp(inputBuffer).metadata();
  const widths = getResponsiveWidths(metadata.width);

  let generated = 0;
  for (const width of widths) {
    const resized = sharp(inputBuffer).resize({
      width,
      withoutEnlargement: true,
    });

    const webpPath = path.join(outDir, `${parsed.name}-${width}w.webp`);
    const avifPath = path.join(outDir, `${parsed.name}-${width}w.avif`);

    await Promise.all([
      resized.clone().webp(WEBP_OPTIONS).toFile(webpPath),
      resized.clone().avif(AVIF_OPTIONS).toFile(avifPath),
    ]);
    generated += 2;
  }

  return generated;
}

async function main() {
  const startedAt = Date.now();
  const pngFiles = await collectPngFiles(PUBLIC_IMAGES_DIR);
  if (pngFiles.length === 0) {
    throw new Error(`No PNG files found in ${PUBLIC_IMAGES_DIR}`);
  }

  const concurrency = Math.min(Math.max(2, os.cpus().length), 8);
  let cursor = 0;
  let totalGenerated = 0;

  async function worker() {
    while (cursor < pngFiles.length) {
      const index = cursor;
      cursor += 1;
      const count = await processImage(pngFiles[index]);
      totalGenerated += count;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
  console.log(
    `[images] Generated ${totalGenerated} WebP/AVIF variants from ${pngFiles.length} PNGs in ${elapsedSec}s`,
  );
}

main().catch((error) => {
  console.error('[images] Build image pipeline failed:', error);
  process.exitCode = 1;
});
