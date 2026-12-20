#!/usr/bin/env node
/**
 * Smaller webp copies of the photos on tour detail pages and /region pages.
 * Originals are only read. No network, no deletes, NOT a build/deploy hook:
 * the output is committed. Run it again after adding a photo to either file:
 *   node scripts/build-gallery-images.mjs --sharp-module=<local sharp module>
 * File name = hash(original + recipe). The encoder version is left out on
 * purpose, and an existing file is kept, so another sharp version rewrites nothing.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outputRoot = resolve(root, 'public/gallery-images');
const sharpPath = process.argv.find((arg) => arg.startsWith('--sharp-module='))?.slice('--sharp-module='.length);
const sharp = createRequire(import.meta.url)(sharpPath || 'sharp');

const QUALITY = 72;
const SMALL = [480, 960];
const LARGE = [480, 960, 1280];
const hash = (value) => createHash('sha256').update(value).digest('hex');
// Comment lines name photos that were removed on purpose; never make copies of those.
const read = (path) => readFileSync(resolve(root, path), 'utf8').replace(/^\s*\/\/.*$/gm, '');
const paths = (text) => [...text.matchAll(/'(\/[^']+)'/g)].map((match) => match[1]);

const recipes = new Map();
const add = (source, widths) => {
  if (/\.gif$/i.test(source)) return;
  if (widths === LARGE || !recipes.has(source)) recipes.set(source, widths);
};
const tours = read('src/data/tours.ts');
for (const [, source] of tours.matchAll(/\bthumbnail: '(\/[^']+)'/g)) add(source, LARGE);
for (const [, list] of tours.matchAll(/\bimages: \[([^\]]*)\]/g)) for (const source of paths(list)) add(source, LARGE);
const regionBlock = read('src/pages/RegionDetail.tsx').match(/const regionImages[^=]*= \{([\s\S]*?)\n\};/)[1];
for (const [, list] of regionBlock.matchAll(/\w+: \[([^\]]*)\]/g)) {
  // Shown wide on /region: the head photo (0) and the two double-width gallery photos (1, 6).
  paths(list).forEach((source, index) => add(source, [0, 1, 6].includes(index) ? LARGE : SMALL));
}

mkdirSync(outputRoot, { recursive: true });
const manifest = {};
const files = new Set();
let originalBytes = 0;
for (const [source, recipeWidths] of recipes) {
  const path = resolve(root, 'public', `.${source}`);
  const bytes = readFileSync(path);
  const sourceHash = hash(bytes);
  const { width: rawWidth, height: rawHeight, orientation = 1 } = await sharp(bytes).metadata();
  const sourceWidth = orientation >= 5 ? rawHeight : rawWidth;
  const widths = [...new Set(recipeWidths.map((width) => Math.min(width, sourceWidth)))];
  const token = hash(JSON.stringify({ sourceHash, quality: QUALITY, widths })).slice(0, 12);
  for (const width of widths) {
    const target = resolve(outputRoot, `${token}-${width}.webp`);
    if (!existsSync(target)) {
      const { data, info } = await sharp(bytes).rotate().resize({ width }).webp({ quality: QUALITY, effort: 6 }).toBuffer({ resolveWithObject: true });
      if (info.width !== width) throw new Error(`IMAGE_WIDTH_MISMATCH: ${source}`);
      writeFileSync(target, data);
    }
    files.add(target);
  }
  if (hash(readFileSync(path)) !== sourceHash) throw new Error(`ORIGINAL_IMAGE_CHANGED: ${source}`);
  originalBytes += bytes.length;
  manifest[source] = [token, ...widths];
}
// One photo per line keeps diffs readable; Vite minifies it in the bundle.
const lines = Object.entries(manifest).map(([source, entry]) => `${JSON.stringify(source)}:${JSON.stringify(entry)}`);
writeFileSync(resolve(root, 'src/data/galleryImages.json'), `{\n${lines.join(',\n')}\n}\n`);
const mb = (value) => (value / 1048576).toFixed(1);
const copyBytes = [...files].reduce((sum, file) => sum + statSync(file).size, 0);
console.log(`photos ${recipes.size}, originals ${mb(originalBytes)} MB (unchanged), copies ${files.size} files ${mb(copyBytes)} MB`);
