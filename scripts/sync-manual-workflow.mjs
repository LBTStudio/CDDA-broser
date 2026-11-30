#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const root = process.cwd();
const src = path.join(root, '.github/workflows/build-and-release.yml');
const dst = path.join(root, 'manual/build-and-release.yml');
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log(`synced ${path.relative(root, dst)} from ${path.relative(root, src)}`);
