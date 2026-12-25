import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.resolve(__dirname, '..', 'public', 'fonts');

// Printable ASCII + all 11 non-ASCII glyphs used across the storefront + safe punctuation
// for dynamic cart, search, and form text.
export const UNICODE_RANGES = [
  'U+0020-007E',
  'U+00A0',
  'U+00A9',
  'U+00B7',
  'U+00D7',
  'U+00E1',
  'U+2013-2014',
  'U+2018-2019',
  'U+201C-201D',
  'U+2026',
  'U+2212',
  'U+2733',
];

const UNICODES_ARG = UNICODE_RANGES.join(',');
const LAYOUT_FEATURES = 'kern,liga,calt';

const FONT_TARGETS = [
  { input: 'Inter-Regular.ttf', output: 'Inter-Regular.woff2' },
  { input: 'Lora-Bold.ttf', output: 'Lora-Bold.woff2' },
];

const pyftsubsetBin = process.env.PYFTSUBSET_BIN || 'pyftsubset';

async function getFileSize(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return null;
  }
}

async function subsetFont({ input, output }) {
  const inputPath = path.join(FONTS_DIR, input);
  const outputPath = path.join(FONTS_DIR, output);

  const beforeBytes = await getFileSize(outputPath);

  const args = [
    inputPath,
    `--output-file=${outputPath}`,
    '--flavor=woff2',
    `--unicodes=${UNICODES_ARG}`,
    `--layout-features=${LAYOUT_FEATURES}`,
  ];

  const result = spawnSync(pyftsubsetBin, args, { stdio: 'inherit' });

  if (result.error) {
    if (result.error.code === 'ENOENT') {
      console.error(
        `[subset-fonts] "${pyftsubsetBin}" was not found. Install fonttools with WOFF2 support:\n` +
          '  pip install "fonttools[woff]"\n' +
          'or set PYFTSUBSET_BIN to the path of your pyftsubset executable.',
      );
      process.exit(1);
    }
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }

  const afterBytes = await getFileSize(outputPath);
  return { input, output, beforeBytes, afterBytes };
}

async function main() {
  let totalBefore = 0;
  let totalAfter = 0;
  let allHadBefore = true;

  for (const target of FONT_TARGETS) {
    const { output, beforeBytes, afterBytes } = await subsetFont(target);
    totalAfter += afterBytes ?? 0;
    if (beforeBytes !== null) {
      totalBefore += beforeBytes;
      const saved = beforeBytes - (afterBytes ?? 0);
      console.log(
        `[subset-fonts] ${output}: ${beforeBytes.toLocaleString()} B -> ${(afterBytes ?? 0).toLocaleString()} B (saved ${saved.toLocaleString()} B)`,
      );
    } else {
      allHadBefore = false;
      console.log(`[subset-fonts] ${output}: ${(afterBytes ?? 0).toLocaleString()} B`);
    }
  }

  if (allHadBefore) {
    const totalSaved = totalBefore - totalAfter;
    console.log(
      `[subset-fonts] Total: ${totalBefore.toLocaleString()} B -> ${totalAfter.toLocaleString()} B (saved ${totalSaved.toLocaleString()} B / ${(totalSaved / 1024).toFixed(1)} KB)`,
    );
  }
}

main().catch((error) => {
  console.error('[subset-fonts] Failed:', error);
  process.exit(1);
});
