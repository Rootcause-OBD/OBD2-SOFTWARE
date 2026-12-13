#!/usr/bin/env node
// Deterministic asset packer for JARVIS Cloudflare Worker (`assets.mjs`).
// Reads readable source files from `ui/` and shared ESM modules so `assets.mjs`
// never drifts from source and deploys cleanly with zero build dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = rel => readFileSync(join(root, rel), 'utf8');

const MANIFEST = [
  ['/app.js', 'text/javascript; charset=utf-8', 'ui/app.js'],
  ['/icon.svg', 'image/svg+xml', 'ui/icon.svg'],
  ['/index.html', 'text/html; charset=utf-8', 'ui/index.html'],
  ['/manifest.webmanifest', 'application/manifest+json', 'ui/manifest.webmanifest'],
  ['/preview.html', 'text/html; charset=utf-8', 'ui/preview.html'],
  ['/preview.js', 'text/javascript; charset=utf-8', 'ui/preview.js'],
  ['/style.css', 'text/css; charset=utf-8', 'ui/style.css'],
  ['/voice.js', 'text/javascript; charset=utf-8', 'ui/voice.js'],
  ['/slash-menu.mjs', 'text/javascript; charset=utf-8', 'slash-menu.mjs'],
  ['/gstack-catalog.mjs', 'text/javascript; charset=utf-8', 'gstack-catalog.mjs'],
  ['/hub-ui.mjs', 'text/javascript; charset=utf-8', 'hub-ui.mjs'],
  ['/attention.mjs', 'text/javascript; charset=utf-8', 'attention.mjs'],
  ['/capability-status.mjs', 'text/javascript; charset=utf-8', 'capability-status.mjs'],
];

const assets = {};
for (const [route, type, file] of MANIFEST) {
  assets[route] = { type, body: read(file) };
}

const outPath = join(root, 'assets.mjs');
writeFileSync(outPath, 'export const ASSETS=' + JSON.stringify(assets) + ';\n', 'utf8');
console.log(`Built ${outPath} (${Object.keys(assets).length} assets)`);
