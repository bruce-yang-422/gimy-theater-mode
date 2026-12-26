#!/usr/bin/env node
/**
 * Build browser-extension/dist/ and package it into browser-extension/release/.
 * Refuses formal release packaging while dev-only diagnostics export (Section 5.4)
 * is still present unless --allow-dev is passed.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildDist } from './build.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'browser-extension', 'src');
const DIST_DIR = path.join(ROOT_DIR, 'browser-extension', 'dist');
const RELEASE_DIR = path.join(ROOT_DIR, 'browser-extension', 'release');

const allowDev = process.argv.includes('--allow-dev');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function collectFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.gitkeep') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push({
        fullPath,
        zipName: path.relative(baseDir, fullPath).replace(/\\/g, '/')
      });
    }
  }
  return results.sort((a, b) => a.zipName.localeCompare(b.zipName));
}

function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const rawData = fs.readFileSync(file.fullPath);
    const compressed = zlib.deflateRawSync(rawData, { level: 9 });
    const nameBuf = Buffer.from(file.zipName, 'utf8');
    const crc = crc32(rawData);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

function hasDevDiagnostics() {
  const filesToScan = [
    path.join(SRC_DIR, 'scripts', 'content.js'),
    path.join(SRC_DIR, 'popup', 'popup.js'),
    path.join(SRC_DIR, 'popup', 'popup.html')
  ];
  return filesToScan.some((filePath) => {
    if (!fs.existsSync(filePath)) return false;
    const text = fs.readFileSync(filePath, 'utf8');
    return (
      text.includes('GIMY_THEATER_EXPORT_DIAGNOSTICS') ||
      text.includes('export-diagnostics-btn')
    );
  });
}

if (!allowDev && hasDevDiagnostics()) {
  console.error(
    'Refusing to build a formal release package while dev diagnostics export (Section 5.4) is still present.\n' +
      'Remove the diagnostics export UI/handlers first, or pass --allow-dev to create a dev preview archive.'
  );
  process.exit(1);
}

buildDist();

const manifest = JSON.parse(fs.readFileSync(path.join(DIST_DIR, 'manifest.json'), 'utf8'));
const version = manifest.version || '0.0.0';
const suffix = allowDev ? '-dev' : '';
const zipFilename = `gimy-theater-mode-v${version}${suffix}.zip`;

fs.mkdirSync(RELEASE_DIR, { recursive: true });
const outPath = path.join(RELEASE_DIR, zipFilename);
const files = collectFiles(DIST_DIR);
fs.writeFileSync(outPath, createZipBuffer(files));
console.log(`Packed ${files.length} files -> ${path.relative(ROOT_DIR, outPath)}`);
