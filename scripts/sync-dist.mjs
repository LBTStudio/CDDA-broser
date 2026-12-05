#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const srcDir = path.join(root, 'shell');
const dstDir = path.join(root, 'dist');
const files = ['index.html', 'favicon.ico', 'Terminus.ttf', 'shell.css', 'shell.js', 'asset-cache.js', 'ime-bridge.js', 'mod-installer.js', 'error-reporting.js', 'boot.js', 'profile.js', 'persistence.js'];

fs.mkdirSync(dstDir, { recursive: true });
for (const f of files) {
  const src = path.join(srcDir, f);
  const dst = path.join(dstDir, f);
  if (!fs.existsSync(src)) throw new Error(`missing source: ${src}`);
  fs.copyFileSync(src, dst);
  console.log(`synced dist/${f} <- shell/${f}`);
}
