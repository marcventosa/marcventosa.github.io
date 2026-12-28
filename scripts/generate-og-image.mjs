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
  <rect width="${WIDTH}" height="${HEIGHT}" fill="rgba(255,255,255,0.72)"/>
  <g font-family="Arial, Helvetica, sans-serif" fill="#111111">
    <text x="64" y="${HEIGHT - 86}" font-size="26" font-weight="400" letter-spacing="0.2">marc ventosa san martino</text>
    <text x="64" y="${HEIGHT - 54}" font-size="18" font-weight="400" fill="#555555">arquitectura i enginyeria</text>
    <text x="${WIDTH - 64}" y="${HEIGHT - 54}" font-size="16" font-weight="400" text-anchor="end" fill="#555555">marcventosa.github.io</text>
  </g>
</svg>`;

await sharp(background)
  .resize(WIDTH, HEIGHT, { fit: 'cover', position: 'centre' })
  .composite([{ input: Buffer.from(overlay), top: 0, left: 0 }])
  .jpeg({ quality: 86, mozjpeg: true })
  .toFile(output);

console.log('Generated images/og-image.jpg (1200x630)');
