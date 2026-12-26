#!/usr/bin/env node
/**
 * Rasterize browser-extension/src/assets/icons/logo.svg into
 * icon-16.png, icon-32.png, icon-48.png, and icon-128.png.
 *
 * Uses an installed SVG rasterizer (rsvg-convert, inkscape, ImageMagick,
 * or headless Chrome/Edge) without requiring npm dependencies.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ICONS_DIR = path.join(ROOT_DIR, 'browser-extension', 'src', 'assets', 'icons');
const LOGO_SVG_PATH = path.join(ICONS_DIR, 'logo.svg');
const SIZES = [16, 32, 48, 128];

function commandExists(cmd) {
  try {
    const whichCmd = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(whichCmd, [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function findChromiumBinary() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
          ]
        : ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'];

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate)) {
      if (fs.existsSync(candidate)) return candidate;
    } else if (commandExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

function renderWithChromium(browserBin, svgText, size, outPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gimy-icon-'));
  const htmlPath = path.join(tmpDir, 'render.html');
  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  html, body { margin: 0; padding: 0; width: ${size}px; height: ${size}px; overflow: hidden; background: transparent; }
  svg { display: block; width: ${size}px; height: ${size}px; }
</style>
</head>
<body>${svgText}</body>
</html>`;
  fs.writeFileSync(htmlPath, html, 'utf8');

  try {
    execFileSync(
      browserBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--default-background-color=00000000',
        `--window-size=${size},${size}`,
        `--screenshot=${outPath}`,
        pathToFileURL(htmlPath).href
      ],
      { stdio: 'pipe' }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function renderAllIcons() {
  if (!fs.existsSync(LOGO_SVG_PATH)) {
    throw new Error(`Logo source not found: ${path.relative(ROOT_DIR, LOGO_SVG_PATH)}`);
  }

  const svgText = fs.readFileSync(LOGO_SVG_PATH, 'utf8');
  const hasRsvg = commandExists('rsvg-convert');
  const hasInkscape = commandExists('inkscape');
  const hasMagick = commandExists('magick');
  const chromiumBin = findChromiumBinary();

  for (const size of SIZES) {
    const outPath = path.join(ICONS_DIR, `icon-${size}.png`);
    if (hasRsvg) {
      execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), LOGO_SVG_PATH, '-o', outPath], {
        stdio: 'pipe'
      });
    } else if (hasInkscape) {
      execFileSync(
        'inkscape',
        [LOGO_SVG_PATH, '--export-type=png', `--export-width=${size}`, `--export-height=${size}`, `--export-filename=${outPath}`],
        { stdio: 'pipe' }
      );
    } else if (hasMagick) {
      execFileSync(
        'magick',
        ['-background', 'none', LOGO_SVG_PATH, '-resize', `${size}x${size}`, outPath],
        { stdio: 'pipe' }
      );
    } else if (chromiumBin) {
      renderWithChromium(chromiumBin, svgText, size, outPath);
    } else {
      throw new Error(
        'No SVG rasterizer found (tried rsvg-convert, inkscape, magick, Chrome/Edge headless).'
      );
    }
    console.log(`Generated ${path.relative(ROOT_DIR, outPath)} from logo.svg`);
  }
}

renderAllIcons();
