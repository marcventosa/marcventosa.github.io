// Generate the 1200x630 Open Graph / social card.
// Usage: npm run og:image

import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const background = path.join(ROOT, 'images', 'peces2-bp3@1800w.webp');
const output = path.join(ROOT, 'images', 'og-image.jpg');

const WIDTH = 1200;
const HEIGHT = 630;

const overlay = `
<svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="rgba(255,255,255,0.62)"/>
  <g font-family="Arial, Helvetica, sans-serif" fill="#111111">
    <text x="72" y="300" font-size="78" font-weight="700" letter-spacing="-2">MARC VENTOSA</text>
    <text x="72" y="382" font-size="78" font-weight="700" letter-spacing="-2">SAN MARTINO</text>
    <text x="76" y="468" font-size="34" font-weight="400">arquitectura i enginyeria</text>
    <text x="76" y="540" font-size="22" font-weight="400" fill="#555555">architecture &amp; engineering</text>
    <text x="${WIDTH - 76}" y="${HEIGHT - 48}" font-size="20" font-weight="400" text-anchor="end" fill="#555555">marcventosa.github.io</text>
  </g>
</svg>`;

await sharp(background)
  .resize(WIDTH, HEIGHT, { fit: 'cover', position: 'centre' })
  .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
  .jpeg({ quality: 86, mozjpeg: true })
  .toFile(output);

console.log('Generated images/og-image.jpg (1200x630)');
