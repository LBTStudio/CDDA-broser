#!/usr/bin/env node
// Boot-phase FS read census (memory plan item 0, measurement only).
//
// The standard harness installs its FS.readFile wrapper only after the
// fixture newgame marker, so boot/worldgen reads are invisible. This
// probe loads the same fixture page (fixture-move_z0.html shipped in
// the bundle) but installs the census wrapper from document start via
// addInitScript (polling for FS, which appears during Module init) and
// drives the identical boot -> newgame path. It reports, per path, the
// bytes actually read up to the newgame marker plus a short settle,
// against the full MEMFS residency walk - the go/no-go evidence for
// lazy/WASMFS-fetch/OPFS data delivery.
//
// Usage mirrors playwright_game_measurement.mjs:
//   node bench/playwright_fs_reads_probe.mjs <bundle> move game <baseUrl> 0 0 ""
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const bundle = path.resolve(process.argv[2]);
const scenario = process.argv[3] || 'move';
const baseUrl = process.argv[4] || 'https://lbtstudio.github.io/CDDA-broser/';
if (!fs.existsSync(path.join(bundle, 'index.html'))) throw new Error('Missing bundle index.html');
const fixture = 'fixture-' + scenario + '_z0.html';
if (!fs.existsSync(path.join(bundle, fixture))) throw new Error('Missing fixture ' + fixture + ' in bundle');

const out = path.resolve('bench/out/browser-measurement');
fs.mkdirSync(out, { recursive: true });
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.data': 'application/octet-stream', '.json': 'application/json; charset=utf-8', '.ttf': 'font/ttf', '.ico': 'image/x-icon', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); }
  catch { res.writeHead(400).end('bad path'); return; }
  const file = path.resolve(bundle, '.' + pathname);
  if (!file.startsWith(bundle + path.sep) || pathname.includes('..')) { res.writeHead(403).end('forbidden'); return; }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size, 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
const context = await browser.newContext({ viewport: { width: 1365, height: 768 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const consoleLog = [];
let newGameResolve, newGameReject;
const newGameSeen = new Promise((resolve, reject) => { newGameResolve = resolve; newGameReject = reject; });
const newGameTimer = setTimeout(() => newGameReject(new Error('No fixture:newgame marker in 260000 ms')), 260000);
page.on('console', m => {
  consoleLog.push({ type: m.type(), text: m.text() });
  if (m.text().startsWith('fixture:newgame')) { clearTimeout(newGameTimer); newGameResolve(m.text()); }
});
page.on('pageerror', e => consoleLog.push({ type: 'pageerror', text: String(e?.stack || e) }));

await page.addInitScript(() => {
  // Emscripten's own open() hook: Module.logReadFiles=true makes
  // FS.open record every opened path into FS.readFiles (glue checks
  // `flags & 1` so write-only opens are excluded). Poll until Module
  // exists, set the flag, and also wrap readFile for byte counts on
  // JS-side reads (keybindings/scenarios go through readFile, the bulk
  // of C++ reads go through fopen -> FS.open).
  window.__fsReads = [];
  window.__fsReadInstalled = false;
  const tryInstall = () => {
    const mod = window.Module;
    if (!mod) return false;
    mod.logReadFiles = true;
    const FS = window.FS || mod.FS;
    if (!FS || typeof FS.readFile !== 'function') return false;
    if (!window.__fsReadInstalled) {
      const orig = FS.readFile.bind(FS);
      FS.readFile = (p, opts) => {
        try {
          const st = FS.stat(p);
          if (window.__fsReads.length < 200000) window.__fsReads.push({ path: String(p), bytes: st?.size || 0, atMs: performance.now() });
        } catch (_) { /* probe must not break reads */ }
        return orig(p, opts);
      };
      window.__fsReadInstalled = true;
    }
    return true;
  };
  if (!tryInstall()) {
    const timer = setInterval(() => { if (tryInstall()) clearInterval(timer); }, 5);
  }
});

await page.goto('http://127.0.0.1:' + port + '/' + fixture, { waitUntil: 'domcontentloaded', timeout: 180000 });
const newGameMessage = await newGameSeen;
await page.waitForTimeout(5000);
const census = await page.evaluate(() => {
  const reads = window.__fsReads || [];
  const byPath = new Map();
  for (const r of reads) {
    const cur = byPath.get(r.path) || { path: r.path, bytes: 0, calls: 0, firstAtMs: r.atMs };
    cur.bytes += r.bytes;
    cur.calls += 1;
    byPath.set(r.path, cur);
  }
  const FS = window.FS || window.Module?.FS;
  // C++ fopen census via Emscripten's logReadFiles hook (paths only;
  // byte sizes join against the residency walk below).
  const openedPaths = FS && FS.readFiles ? Object.keys(FS.readFiles) : [];
  for (const p of openedPaths) {
    if (!byPath.has(p)) byPath.set(p, { path: p, bytes: 0, calls: 0, firstAtMs: 0, via: 'open' });
  }
  let residentBytes = 0, residentFiles = 0, readPathBytes = 0;
  const readPaths = new Set([...byPath.keys()]);
  const norm = (p) => p.startsWith('/') ? p : '/' + p;
  const readAbs = new Set([...readPaths].map(p => norm(p)));
  const walk = (dirpath) => {
    for (const entry of FS.readdir(dirpath)) {
      if (entry === '.' || entry === '..') continue;
      const full = (dirpath === '/' ? '' : dirpath) + '/' + entry;
      let st; try { st = FS.stat(full); } catch (_) { continue; }
      if (FS.isDir(st.mode)) walk(full);
      else if (FS.isFile(st.mode)) {
        residentBytes += st.size; residentFiles++;
        if (readAbs.has(full)) readPathBytes += st.size;
      }
    }
  };
  try { walk('/'); } catch (_) {}
  const residentByDir = {};
  const walkDirs = (dirpath) => {
    for (const entry of FS.readdir(dirpath)) {
      if (entry === '.' || entry === '..') continue;
      const full = (dirpath === '/' ? '' : dirpath) + '/' + entry;
      let st; try { st = FS.stat(full); } catch (_) { continue; }
      if (FS.isDir(st.mode)) walkDirs(full);
      else if (FS.isFile(st.mode)) {
        const parts = full.split('/').filter(Boolean);
        const key = parts.length > 1 ? '/' + parts[0] + '/' + parts[1] : full;
        residentByDir[key] = (residentByDir[key] || 0) + st.size;
      }
    }
  };
  try { walkDirs('/'); } catch (_) {}
  const unreadByDir = {};
  const walkUnread = (dirpath) => {
    for (const entry of FS.readdir(dirpath)) {
      if (entry === '.' || entry === '..') continue;
      const full = (dirpath === '/' ? '' : dirpath) + '/' + entry;
      let st; try { st = FS.stat(full); } catch (_) { continue; }
      if (FS.isDir(st.mode)) walkUnread(full);
      else if (FS.isFile(st.mode) && !readAbs.has(full)) {
        const parts = full.split('/').filter(Boolean);
        const key = parts.length > 1 ? '/' + parts[0] + '/' + parts[1] : full;
        unreadByDir[key] = (unreadByDir[key] || 0) + st.size;
      }
    }
  };
  try { walkUnread('/'); } catch (_) {}
  const dirTotals = {};
  for (const r of byPath.values()) {
    const parts = r.path.split('/');
    const key = parts.length > 2 ? parts.slice(0, 3).join('/') : r.path;
    dirTotals[key] = (dirTotals[key] || 0) + r.bytes;
  }
  return {
    installed: window.__fsReadInstalled,
    calls: reads.length,
    distinctPaths: byPath.size,
    totalReadBytes: reads.reduce((a, r) => a + r.bytes, 0),
    residentBytes, residentFiles, readPathBytes,
    unreadResidentBytes: residentBytes - readPathBytes,
    readAbsPaths: readAbs.size,
    openedPaths: openedPaths.length,
    residentByDir, unreadByDir,
    dirTotals,
    top: [...byPath.values()].sort((a, b) => b.bytes - a.bytes).slice(0, 30),
  };
});
const result = { bundle: path.basename(bundle), fixture, newGameMessage, census, consoleTail: consoleLog.slice(-10) };
fs.writeFileSync(path.join(out, 'fs-reads-census.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  installed: census.installed, calls: census.calls, distinctPaths: census.distinctPaths,
  totalReadBytes: census.totalReadBytes, readPathBytes: census.readPathBytes,
  residentBytes: census.residentBytes, residentFiles: census.residentFiles,
  unreadResidentBytes: census.unreadResidentBytes,
  residentByDir: census.residentByDir, unreadByDir: census.unreadByDir,
  dirTotals: census.dirTotals,
}, null, 2));
await browser.close().catch(() => {});
server.close();
process.exit(census.installed ? 0 : 1);
