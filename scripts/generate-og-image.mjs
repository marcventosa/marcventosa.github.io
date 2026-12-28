// Generate the 1200x630 Open Graph / social card.
// Usage: npm run og:image
//
// Rendered with headless Chromium/Edge so the card uses the real site
// typeface (BDO Grotesk, one weight, lowercase, varied sizes).

import sharp from 'sharp';
import { promises as fs, existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const background = path.join(ROOT, 'images', 'peces2-bp3@1800w.webp');
const font = path.join(ROOT, 'fonts', 'bdo-grotesk-medium.woff2');
const output = path.join(ROOT, 'images', 'og-image.jpg');

const WIDTH = 1200;
const HEIGHT = 630;

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate));
}

const browser = findBrowser();
if (!browser) {
  throw new Error('No Chromium/Chrome/Edge found; set CHROME_PATH to render the OG image.');
}

const backgroundData = (await fs.readFile(background)).toString('base64');
const fontData = (await fs.readFile(font)).toString('base64');

const html = `<!DOCTYPE html>
<html lang="ca">
<head>
<meta charset="utf-8">
<style>
  @font-face {
    font-family: "BDO Grotesk";
    src: url("data:font/woff2;base64,${fontData}") format("woff2");
    font-weight: 500;
    font-style: normal;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    width: ${WIDTH}px;
    height: ${HEIGHT}px;
    overflow: hidden;
    background: #fff;
  }
  .card {
    position: relative;
    width: ${WIDTH}px;
    height: ${HEIGHT}px;
    background: url("data:image/webp;base64,${backgroundData}") center / cover no-repeat;
  }
  .veil {
    position: absolute;
    inset: 0;
    background: rgba(255, 255, 255, 0.72);
  }
  .copy, .site {
    position: absolute;
    font-family: "BDO Grotesk", "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-weight: 500;
    letter-spacing: -0.0075em;
    line-height: 1.2;
  }
  .copy {
    left: 64px;
    bottom: 50px;
    color: #111;
  }
  .name { font-size: 38px; }
  .role { margin-top: 8px; font-size: 22px; color: #444; }
  .site {
    right: 64px;
    bottom: 52px;
    font-size: 15px;
    color: #444;
  }
</style>
</head>
<body>
  <div class="card">
    <div class="veil"></div>
    <div class="copy">
      <div class="name">marc ventosa san martino</div>
      <div class="role">arquitectura i enginyeria</div>
    </div>
    <div class="site">marcventosa.github.io</div>
  </div>
</body>
</html>`;

const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'og-image-'));
const htmlPath = path.join(workDir, 'card.html');
const pngPath = path.join(workDir, 'card.png');
try {
  await fs.writeFile(htmlPath, html, 'utf8');
  await execFileAsync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${WIDTH},${HEIGHT}`,
      '--virtual-time-budget=1500',
      `--screenshot=${pngPath}`,
      pathToFileURL(htmlPath).href
    ],
    { timeout: 30000 }
  );
  await sharp(pngPath)
    .resize(WIDTH, HEIGHT, { fit: 'cover' })
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(output);
} finally {
  await fs.rm(workDir, { recursive: true, force: true });
}

console.log('Generated images/og-image.jpg (1200x630)');
