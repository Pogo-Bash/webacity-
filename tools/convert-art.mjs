#!/usr/bin/env node
// Turn the Blender masters (art/webacity/out/*.png) into the web files listed in
// art/webacity/SPEC.md: public/art/{cassette,icon}-<w>.{avif,webp}, public/favicon.png (64 px)
// and public/apple-touch-icon.png (180 px, opaque on base). AVIF starts at quality 60 and WebP at 82; each steps
// down by 3 until the file meets its budget (or hits the floor, which is reported). Prints sizes.
//
//   node tools/convert-art.mjs            # from the finals (cassette.png, icon.png)
//   node tools/convert-art.mjs --preview  # from the -preview masters (for a quick check)

import sharp from 'sharp';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MASTERS = join(ROOT, 'art', 'webacity', 'out');
const PUBLIC = join(ROOT, 'public');
const ART = join(PUBLIC, 'art');
const PREVIEW = process.argv.includes('--preview');

const KB = 1024;
const AVIF_Q0 = 60;
const WEBP_Q0 = 82;
const STEP = 3;
const FLOOR = 30;

// budgets in bytes; SPEC.md fixes the AVIF ones (cassette-960, icon-128). The others are ours:
// cassette-480 and icon-64 scale with pixel count, WebP (the fallback) may be about 1.6x AVIF.
const JOBS = [
  {
    id: 'cassette',
    widths: [480, 960],
    budget: {
      'cassette-480.avif': 18 * KB, 'cassette-960.avif': 50 * KB,
      'cassette-480.webp': 30 * KB, 'cassette-960.webp': 80 * KB,
    },
  },
  {
    id: 'icon',
    widths: [64, 128],
    budget: {
      'icon-64.avif': 4 * KB, 'icon-128.avif': 8 * KB,
      'icon-64.webp': 6 * KB, 'icon-128.webp': 13 * KB,
    },
    png: [
      { file: join(PUBLIC, 'favicon.png'), size: 64 },
      // iOS fills transparency with black and rounds the corners itself: sit it on base (#1e1e2e)
      { file: join(PUBLIC, 'apple-touch-icon.png'), size: 180, background: '#1e1e2e' },
    ],
  },
];

const fmtKB = (n) => `${(n / KB).toFixed(1)} KB`;

// 16-bit RGBA master -> 8-bit sRGB RGBA at width w (sharp premultiplies alpha for the resample)
function resized(src, w) {
  return sharp(src).resize({ width: w, kernel: 'lanczos3' }).toColourspace('srgb');
}

async function encode(src, w, fmt, budget) {
  let q = fmt === 'avif' ? AVIF_Q0 : WEBP_Q0;
  for (;;) {
    const img = resized(src, w);
    const buf = fmt === 'avif'
      ? await img.avif({ quality: q, effort: 9, chromaSubsampling: '4:4:4' }).toBuffer()
      : await img.webp({ quality: q, alphaQuality: 90, effort: 6, smartSubsample: true }).toBuffer();
    if (!budget || buf.length <= budget || q - STEP < FLOOR) {
      return { buf, q, over: budget && buf.length > budget };
    }
    q -= STEP;
  }
}

async function main() {
  await mkdir(ART, { recursive: true });
  const rows = [];
  let failed = false;
  for (const job of JOBS) {
    const src = join(MASTERS, `${job.id}${PREVIEW ? '-preview' : ''}.png`);
    try {
      await stat(src);
    } catch {
      console.error(`missing master ${relative(ROOT, src)}: run art/webacity/build_art.py first`);
      process.exit(1);
    }
    const meta = await sharp(src).metadata();
    console.log(`${relative(ROOT, src)}: ${meta.width}x${meta.height}, ${meta.channels} ch, ${meta.depth}`);
    for (const w of job.widths) {
      for (const fmt of ['avif', 'webp']) {
        const name = `${job.id}-${w}.${fmt}`;
        const budget = job.budget[name];
        const { buf, q, over } = await encode(src, w, fmt, budget);
        const out = join(ART, name);
        await writeFile(out, buf);
        const { height } = await sharp(buf).metadata();
        rows.push([relative(ROOT, out), `${w}x${height}`, `q${q}`, fmtKB(buf.length),
          budget ? `${over ? 'OVER' : 'ok'} (<= ${fmtKB(budget)})` : '']);
        if (over) failed = true;
      }
    }
    for (const { file, size, background } of job.png ?? []) {
      let img = resized(src, size);
      if (background) img = img.flatten({ background });
      const buf = await img.png({ compressionLevel: 9, effort: 10, adaptiveFiltering: true }).toBuffer();
      await writeFile(file, buf);
      rows.push([relative(ROOT, file), `${size}x${size}`, 'png', fmtKB(buf.length), '']);
    }
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(widths[i])).join('  ').trimEnd());
  if (failed) {
    console.error('some files are over budget at the quality floor');
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
