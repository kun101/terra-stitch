import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.resolve(__dirname, '..', 'public', 'fonts');

// Printable ASCII (U+0020-007E), all storefront non-ASCII glyphs, and safe punctuation
// for dynamic cart and form text. Keep in sync with `unicode-range` in src/styles.css.
export const UNICODE_RANGE =
  'U+0020-007E,U+00A0,U+00A9,U+00B7,U+00D7,U+00E1,U+2013-2014,U+2018-2019,U+201C-201D,U+2026,U+2212,U+2733';

const LAYOUT_FEATURES = 'kern,liga,calt';

const FONTS = [
  { input: 'Inter-Regular.ttf', output: 'Inter-Regular.woff2' },
  { input: 'Lora-Bold.ttf', output: 'Lora-Bold.woff2' },
];

async function getSizeOrZero(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size;
  } catch {
    return 0;
  }
}

async function main() {
  const pyftsubset = process.env.PYFTSUBSET || 'pyftsubset';

  let totalBefore = 0;
  let totalAfter = 0;

  for (const font of FONTS) {
    const inputPath = path.join(FONTS_DIR, font.input);
    const outputPath = path.join(FONTS_DIR, font.output);
    const beforeBytes = await getSizeOrZero(outputPath);
    totalBefore += beforeBytes;

    const args = [
      inputPath,
      `--output-file=${outputPath}`,
      '--flavor=woff2',
      `--unicodes=${UNICODE_RANGE}`,
      `--layout-features=${LAYOUT_FEATURES}`,
    ];

    try {
      execFileSync(pyftsubset, args, { stdio: 'inherit' });
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.error(
          `[subset-fonts] Could not find "${pyftsubset}". Install fonttools[woff] (pip install "fonttools[woff]") or set PYFTSUBSET=/path/to/pyftsubset.`,
        );
      } else {
        console.error(`[subset-fonts] Failed to subset ${font.input}:`, error.message);
      }
      process.exit(1);
    }

    const afterBytes = await getSizeOrZero(outputPath);
    totalAfter += afterBytes;
    const saved = beforeBytes > 0 ? beforeBytes - afterBytes : 0;
    console.log(
      `[subset-fonts] ${font.output}: ${beforeBytes} B -> ${afterBytes} B (saved ${saved} B)`,
    );
  }

  console.log(
    `[subset-fonts] Total WOFF2: ${totalBefore} B -> ${totalAfter} B (saved ${totalBefore - totalAfter} B / ${((totalBefore - totalAfter) / 1024).toFixed(2)} KB)`,
  );
}

main().catch((error) => {
  console.error('[subset-fonts] Failed:', error);
  process.exit(1);
});
