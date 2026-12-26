#!/usr/bin/env node
/**
 * Validate browser-extension/src/ structure, manifest, syntax, CSS conventions,
 * and synchronization with browser-extension/dist/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'browser-extension', 'src');
const DIST_DIR = path.join(ROOT_DIR, 'browser-extension', 'dist');

const errors = [];

function assert(condition, message) {
  if (!condition) {
    errors.push(message);
  }
}

function collectFiles(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.gitkeep') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, fullPath).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

// 1. Validate manifest.json
const manifestPath = path.join(SRC_DIR, 'manifest.json');
assert(fs.existsSync(manifestPath), 'Missing browser-extension/src/manifest.json');

let manifest = null;
if (fs.existsSync(manifestPath)) {
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    errors.push(`Invalid manifest.json: ${err.message}`);
  }
}

if (manifest) {
  assert(manifest.manifest_version === 3, 'manifest_version must be 3');
  assert(
    manifest.action && manifest.action.default_popup === 'popup/popup.html',
    'action.default_popup must be popup/popup.html'
  );

  // Check logo.svg and referenced PNG icons (existence + PNG signature + exact dimensions)
  const logoSvgPath = path.join(SRC_DIR, 'assets', 'icons', 'logo.svg');
  assert(fs.existsSync(logoSvgPath), 'Missing logo source: assets/icons/logo.svg');

  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const verifyIconPng = (label, size, relPath) => {
    const absPath = path.join(SRC_DIR, relPath);
    if (!fs.existsSync(absPath)) {
      errors.push(`Missing ${label} (${size}px): ${relPath}`);
      return;
    }
    const buf = fs.readFileSync(absPath);
    const expected = Number(size);
    if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
      errors.push(`Invalid PNG signature for ${label} (${size}px): ${relPath}`);
      return;
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width !== expected || height !== expected) {
      errors.push(`Icon ${relPath} is ${width}x${height}, expected ${expected}x${expected}`);
    }
  };

  for (const [size, relPath] of Object.entries(manifest.icons || {})) {
    verifyIconPng('icon', size, relPath);
  }
  for (const [size, relPath] of Object.entries(manifest.action?.default_icon || {})) {
    verifyIconPng('action default_icon', size, relPath);
  }

  // Check popup file
  if (manifest.action?.default_popup) {
    assert(
      fs.existsSync(path.join(SRC_DIR, manifest.action.default_popup)),
      `Missing popup file: ${manifest.action.default_popup}`
    );
  }

  // Check content scripts
  const csList = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  assert(csList.length > 0, 'content_scripts must not be empty');
  for (const cs of csList) {
    assert(cs.all_frames !== true, 'content_scripts must not enable all_frames: true by default');
    assert(
      Array.isArray(cs.matches) && cs.matches.includes('https://gimytv.biz/video/*'),
      'content_scripts matches must include https://gimytv.biz/video/*'
    );
    for (const relPath of [...(cs.css || []), ...(cs.js || [])]) {
      assert(fs.existsSync(path.join(SRC_DIR, relPath)), `Missing content script asset: ${relPath}`);
    }
  }
}

// 2. Check JS syntax
for (const relJs of ['scripts/content.js', 'popup/popup.js']) {
  const fullJs = path.join(SRC_DIR, relJs);
  if (fs.existsSync(fullJs)) {
    try {
      execFileSync(process.execPath, ['--check', fullJs], { stdio: 'pipe' });
    } catch (err) {
      errors.push(`Syntax error in ${relJs}: ${err.stderr?.toString() || err.message}`);
    }
  }
}

// 3. Check content.css naming convention (all custom classes/IDs must use gimy-theater- or gimy-hud-, plus .is-hidden on #gimy-theater-hud)
const contentCssPath = path.join(SRC_DIR, 'styles', 'content.css');
if (fs.existsSync(contentCssPath)) {
  const css = fs.readFileSync(contentCssPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectorBlocks = css.match(/[^{}]+\{/g) || [];
  for (const rawBlock of selectorBlocks) {
    const selectorText = rawBlock.slice(0, -1).trim();
    if (!selectorText || selectorText.startsWith('@')) continue;
    const ids = selectorText.match(/#[A-Za-z0-9_-]+/g) || [];
    for (const id of ids) {
      if (id !== '#zanpiancms_player' && !id.startsWith('#gimy-theater-') && !id.startsWith('#gimy-hud-')) {
        errors.push(`content.css uses non-prefixed ID selector: ${id}`);
      }
    }
    const classes = selectorText.match(/\.[A-Za-z0-9_-]+/g) || [];
    for (const cls of classes) {
      if (cls === '.is-hidden' && selectorText.includes('#gimy-theater-hud')) continue;
      if (!cls.startsWith('.gimy-theater-') && !cls.startsWith('.gimy-hud-')) {
        errors.push(`content.css uses non-prefixed class selector: ${cls}`);
      }
    }
  }
}

// 4. Verify dist/ matches src/
const srcFiles = collectFiles(SRC_DIR);
const distFiles = collectFiles(DIST_DIR);
assert(
  JSON.stringify(srcFiles) === JSON.stringify(distFiles),
  'browser-extension/dist/ file list does not match browser-extension/src/ (run node scripts/build.mjs)'
);

if (JSON.stringify(srcFiles) === JSON.stringify(distFiles)) {
  for (const rel of srcFiles) {
    const srcBuf = fs.readFileSync(path.join(SRC_DIR, rel));
    const distBuf = fs.readFileSync(path.join(DIST_DIR, rel));
    if (!srcBuf.equals(distBuf)) {
      errors.push(`Out-of-sync file in dist/: ${rel} (run node scripts/build.mjs)`);
    }
  }
}

if (errors.length > 0) {
  console.error('Checks failed:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`All checks passed (${srcFiles.length} files verified in src/ and dist/).`);
