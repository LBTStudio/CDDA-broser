#!/usr/bin/env node
// Run a real deployed CDDA WebAssembly bundle in an isolated Playwright profile.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
import { ACTIVE_MOVEMENT_STALL_LIMIT_MS, assertMovementResponsive, createBrowserHealth } from './browser_health.mjs';

const bundle = path.resolve(process.argv[2] || '.');
const scenario = process.argv[3] || 'read4';
const renderer = process.argv[4] || 'game';
const baseUrl = process.argv[5] || 'https://lbtstudio.github.io/CDDA-broser/';
const population = Number(process.argv[6] ?? '0');
const profile = scenario + '_z' + population;
if (!fs.existsSync(path.join(bundle, 'index.html'))) throw new Error('Missing bundle index.html');
if (!['read4', 'read', 'sleep', 'move'].includes(scenario)) throw new Error('Unsupported scenario: ' + scenario);
if (!['game', 'software', 'opengles2'].includes(renderer)) throw new Error('Unsupported renderer: ' + renderer);
if (!Number.isInteger(population) || population < 0 || population > 200) throw new Error('Population must be an integer between 0 and 200');
// change #68: allow populated movement stress (many creatures + continuous
// movement) as well as multi-turn sleep observation, preserving the same
// fixture/profile path for both.
if (population !== 0 && scenario !== 'sleep' && scenario !== 'move') throw new Error('Monster population stress is only valid for the sleep and move scenarios');

const outputRoot = path.resolve('bench/out/browser-measurement');
const cpuThrottleArg = Number(process.argv[7] ?? '0');
// change #51: ?lazymods=1 (argv[5] baseUrl carries it in the A/B
// runners) arms the boot.js lazy-mod fetch via a session flag,
// because the local fixture URL has no query string.
const lazyModsRequested = String(baseUrl).includes('lazymods');
// argv[8] selects the optional instrumented window: 'profile' (movement CDP
// profile), 'profile-save' (quicksave CDP profile), 'save-files' (save-tree
// write audit).
const profileArg = String(process.argv[8] || '');
const profileMovement = profileArg === 'profile';
const profileSaveWindow = profileArg === 'profile-save';
const saveFilesAudit = profileArg === 'save-files';
const out = path.join(outputRoot, scenario + '-' + renderer + (Number.isFinite(cpuThrottleArg) && cpuThrottleArg > 1 ? '-cpu' + cpuThrottleArg : ''));
fs.mkdirSync(out, { recursive: true });
const captured = { screens: [], result: null, other: [] };
const consoleLog = [], pageErrors = [], requestFailures = [];
const browserHealth = createBrowserHealth();
let lastRuntimeStats = null;
const mime = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.wasm':'application/wasm', '.data':'application/octet-stream', '.json':'application/json; charset=utf-8', '.ttf':'font/ttf', '.ico':'image/x-icon', '.png':'image/png' };
const now = () => Number(process.hrtime.bigint()) / 1e6;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let browser, context, page, tracing = false, browserClosing = false, newGameResolve, newGameReject, newGameTimer;
const newGameSeen = new Promise((resolve, reject) => { newGameResolve = resolve; newGameReject = reject; });

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (req.method === 'POST' && url.pathname.startsWith('/capture-')) {
    const chunks = []; let length = 0;
    req.on('data', chunk => {
      length += chunk.length;
      if (length > 16 * 1024 * 1024) { res.writeHead(413).end(); req.destroy(); }
      else chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (url.pathname === '/capture-screen') {
        const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(body.toString('utf8'));
        if (!match) captured.other.push({ endpoint: url.pathname, error: 'invalid PNG data URL' });
        else {
          const file = path.join(out, 'game-canvas-' + (captured.screens.length + 1) + '.png');
          fs.writeFileSync(file, Buffer.from(match[1], 'base64'));
          captured.screens.push({ file: path.basename(file), bytes: fs.statSync(file).size });
        }
      } else if (url.pathname === '/capture-result') {
        fs.writeFileSync(path.join(out, 'fixture-result-full.json'), body);
        try { captured.result = JSON.parse(body.toString('utf8')); }
        catch (error) { captured.other.push({ endpoint: url.pathname, error: String(error) }); }
      } else captured.other.push({ endpoint: url.pathname, bytes: body.length });
      res.writeHead(204, { 'cache-control': 'no-store' }).end();
    });
    return;
  }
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

async function snapshotSave() {
  return page.evaluate(variant => {
    try {
      const fs = window.Module?.FS || window.FS;
      const base = '/home/perf_' + variant + '/.cataclysm-dda/save';
      if (!fs || !fs.analyzePath(base).exists) return { available: false, reason: 'save directory unavailable' };
      const candidates = [];
      for (const world of fs.readdir(base).filter(name => name !== '.' && name !== '..')) {
        const dir = base + '/' + world;
        for (const name of fs.readdir(dir).filter(name => name.endsWith('.sav'))) {
          const raw = fs.readFile(dir + '/' + name, { encoding: 'utf8' });
          const start = raw.indexOf('{');
          if (start < 0) continue;
          const data = JSON.parse(raw.slice(start));
          const player = data.player || {};
          const position = Object.fromEntries(Object.entries(player).filter(([key]) => /pos|location|moves/i.test(key)).slice(0, 40));
          const fullPath = dir + '/' + name;
          const stat = fs.stat(fullPath);
          candidates.push({ world, file: name, turn: data.turn ?? null, activity: player.activity?.type ?? null,
            position, bytes: stat.size, mtimeMs: stat.mtime?.getTime?.() ?? null });
        }
      }
      candidates.sort((a, b) => (b.turn ?? -1) - (a.turn ?? -1));
      return candidates.length ? { available: true, ...candidates[0] } : { available: false, reason: 'no parseable character save' };
    } catch (error) { return { available: false, reason: String(error) }; }
  }, profile);
}

async function quickSave(tag, previous = null, updateTimeoutMs = 7000) {
  const beforeCommand = previous || await snapshotSave();
  const syncStartCount = await page.evaluate(() => window.__cddaMeasure?.persistenceSyncs?.length || 0);
  const marks = await page.evaluate(() => {
    const state = window.__cddaMeasure;
    state.startFrameMonitor();
    return { at: performance.now(), task: state.tasks.length,
      syncCount: state.persistenceSyncs?.length || 0,
      syncPendingAtStart: state.persistenceSyncPending || 0,
      gameUnsavedAtStart: !!window.game_unsaved,
      persistencePendingAtStart: !!window.cdda_persistence_pending };
  });
  const started = now();
  const f5StartedAtMs = await page.evaluate(() => performance.now());
  await page.keyboard.press('F5').catch(error => consoleLog.push({ type: 'save-key-error', text: String(error) }));
  let value = await snapshotSave();
  const changed = snapshot => {
    if (!snapshot?.available) return false;
    if (!beforeCommand?.available) return true;
    return snapshot.world !== beforeCommand.world || snapshot.file !== beforeCommand.file ||
      snapshot.turn !== beforeCommand.turn || snapshot.activity !== beforeCommand.activity ||
      snapshot.bytes !== beforeCommand.bytes || snapshot.mtimeMs !== beforeCommand.mtimeMs ||
      JSON.stringify(snapshot.position) !== JSON.stringify(beforeCommand.position);
  };
  while (!changed(value) && now() - started < updateTimeoutMs) { await pause(250); value = await snapshotSave(); }
  const elapsedMs = Number((now() - started).toFixed(2));
  const fileUpdated = changed(value);
  const syncWaitStarted = now();
  let syncWaitTimedOut = false;
  if (fileUpdated && persistenceInstrumentation.installed) {
    try {
      await page.waitForFunction(f5At =>
        (window.__cddaMeasure?.persistenceSyncs || []).some(entry =>
          !entry.populate && entry.startedAtMs >= f5At),
        f5StartedAtMs, { timeout: 7000 });
    } catch (_) { syncWaitTimedOut = true; }
  }
  const syncObservation = await page.evaluate(f5At => {
    const state = window.__cddaMeasure;
    const all = (state.persistenceSyncs || []).filter(entry => !entry.populate);
    const afterF5 = all.filter(entry => entry.startedAtMs >= f5At);
    const overlapping = all.filter(entry => entry.startedAtMs < f5At &&
      entry.startedAtMs + entry.durationMs >= f5At);
    const first = afterF5.sort((a,b) => a.startedAtMs - b.startedAtMs)[0] || null;
    return {
      afterF5,
      overlappingBeforeF5: overlapping,
      firstAfterF5: first,
      f5ToSyncStartMs: first ? Number((first.startedAtMs - f5At).toFixed(2)) : null,
      f5ToSyncCompleteMs: first ? Number((first.startedAtMs + first.durationMs - f5At).toFixed(2)) : null,
      observedAtMs: Number(performance.now().toFixed(2)),
      pendingSyncsAtObservation: state.persistenceSyncPending || 0,
      gameUnsavedAtObservation: !!window.game_unsaved,
      persistencePendingAtObservation: !!window.cdda_persistence_pending
    };
  }, f5StartedAtMs);
  const persistentSyncs = syncObservation.afterF5;
  const syncWaitElapsedMs = Number((now() - syncWaitStarted).toFixed(2));
  const frameEffects = await page.evaluate(m => {
    const state = window.__cddaMeasure;
    state.stopFrameMonitor();
    const tasks = state.tasks.filter(task => task.start >= m.at && task.start <= performance.now()), intervals = [];
    for (let i = 1; i < state.frameTimes.length; i++) {
      const from = state.frameTimes[i - 1], to = state.frameTimes[i];
      if (from >= m.at && to <= performance.now()) intervals.push(to - from);
    }
    const percentile = (values, q) => {
      const sorted = [...values].sort((a,b) => a-b);
      return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)].toFixed(2)) : null;
    };
    return {
      rafIntervalsMeasured: intervals.length, rafIntervalP95Ms: percentile(intervals, .95),
      rafIntervalMaxMs: intervals.length ? Number(Math.max(...intervals).toFixed(2)) : null,
      rafIntervalsOver50Ms: intervals.filter(v => v > 50).length,
      rafIntervalsOver100Ms: intervals.filter(v => v > 100).length,
      longTaskCount: tasks.length,
      longTaskTotalMs: Number(tasks.reduce((sum, entry) => sum + entry.duration, 0).toFixed(2)),
      longTaskMaxMs: tasks.length ? Number(Math.max(...tasks.map(entry => entry.duration)).toFixed(2)) : null
    };
  }, marks);
  if (!value || typeof value !== 'object') value = { available: false, reason: 'no save snapshot' };
  value.saveTiming = {
    f5ToFileUpdateMs: fileUpdated ? elapsedMs : null,
    f5NoFileUpdateObservedWithinMs: fileUpdated ? null : elapsedMs,
    noFileUpdateReason: fileUpdated ? null : (
      !marks.gameUnsavedAtStart && !marks.persistencePendingAtStart && marks.syncPendingAtStart === 0
        ? 'no pending changes at F5; likely a no-op save'
        : 'no virtual-file update observed within timeout'
    ),
    fileUpdated,
    updateObservationTimeoutMs: updateTimeoutMs,
    f5StartedAtMs,
    persistenceInstrumentationInstalled: persistenceInstrumentation.installed,
    idbfsSyncsAfterCommand: persistentSyncs,
    f5ToIdbfsSyncStartMs: fileUpdated ? syncObservation.f5ToSyncStartMs : null,
    f5ToIdbfsSyncCompleteMs: fileUpdated ? syncObservation.f5ToSyncCompleteMs : null,
    idbfsWaitAfterFileUpdateMs: fileUpdated ? syncWaitElapsedMs : null,
    idbfsWaitTimedOut: fileUpdated && persistenceInstrumentation.installed ? syncWaitTimedOut : null,
    persistenceAtCommandStart: {
      syncPending: marks.syncPendingAtStart,
      gameUnsaved: marks.gameUnsavedAtStart,
      persistencePending: marks.persistencePendingAtStart
    },
    persistenceAfterSyncWait: syncObservation,
    frameEffects
  };
  fs.writeFileSync(path.join(out, tag + '-save-snapshot.json'), JSON.stringify(value, null, 2));
  return value;
}

async function waitForStableSave(timeoutMs = 20000) {
  const started = now();
  let lastSignature = null, stable = 0, value = null, lastFlags = {};
  while (now() - started < timeoutMs) {
    value = await snapshotSave();
    lastFlags = await page.evaluate(() => ({
      pendingSyncs: window.__cddaMeasure?.persistenceSyncPending || 0,
      gameUnsaved: !!window.game_unsaved,
      persistencePending: !!window.cdda_persistence_pending
    }));
    const signature = JSON.stringify(value.available ? {
      world: value.world, file: value.file, turn: value.turn, activity: value.activity,
      bytes: value.bytes, mtimeMs: value.mtimeMs, position: value.position
    } : value);
    if (value.available && signature === lastSignature && lastFlags.pendingSyncs === 0 &&
        !lastFlags.gameUnsaved && !lastFlags.persistencePending) {
      stable++;
      if (stable >= 2) return { settled: true, elapsedMs: Number((now() - started).toFixed(2)), snapshot: value, flags: lastFlags };
    } else stable = 0;
    lastSignature = signature;
    await pause(500);
  }
  return { settled: false, elapsedMs: Number((now() - started).toFixed(2)), snapshot: value, flags: lastFlags };
}

let persistenceInstrumentation = { installed: false, reason: 'not attempted' };

async function installPersistenceInstrumentation() {
  persistenceInstrumentation = await page.evaluate(() => {
    const fs = window.Module?.FS || window.FS;
    const state = window.__cddaMeasure;
    if (!fs || typeof fs.syncfs !== 'function' || !state) {
      return { installed: false, reason: 'Emscripten FS.syncfs or measurement state unavailable' };
    }
    if (state.persistenceHookInstalled) return { installed: true, reason: 'already installed' };
    state.persistenceSyncs = state.persistenceSyncs || [];
    state.persistenceSyncPending = state.persistenceSyncPending || 0;
    const originalSyncfs = fs.syncfs;
    fs.syncfs = function(populate, callback) {
      const startedAt = performance.now();
      let settled = false;
      state.persistenceSyncPending++;
      const finish = error => {
        if (settled) return;
        settled = true;
        state.persistenceSyncPending = Math.max(0, state.persistenceSyncPending - 1);
        const finishedAt = performance.now();
        state.persistenceSyncs.push({
          populate: !!populate,
          startedAtMs: Number(startedAt.toFixed(2)),
          finishedAtMs: Number(finishedAt.toFixed(2)),
          durationMs: Number((finishedAt - startedAt).toFixed(2)),
          success: !error,
          error: error ? String(error) : null
        });
      };
      const wrapped = typeof callback === 'function' ? function(error) {
        finish(error);
        return callback(error);
      } : callback;
      try {
        return originalSyncfs.call(this, populate, wrapped);
      } catch (error) {
        finish(error);
        throw error;
      }
    };
    state.persistenceHookInstalled = true;
    return { installed: true, reason: 'wrapped real Emscripten FS.syncfs' };
  }).catch(error => ({ installed: false, reason: String(error) }));
}

function percentile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)].toFixed(2)) : null;
}
function frameStats(values) {
  return { count: values.length, p50: percentile(values, .50), p95: percentile(values, .95), p99: percentile(values, .99),
    max: values.length ? Number(Math.max(...values).toFixed(2)) : null,
    over50: values.filter(v => v > 50).length, over100: values.filter(v => v > 100).length, over250: values.filter(v => v > 250).length };
}

async function main() {
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'] });
  browser.on('disconnected', () => {
    if (browserClosing) return;
    const error = new Error('Chromium browser disconnected unexpectedly');
    browserHealth.noteBrowserDisconnect(now(), error.message);
    newGameReject(error);
  });
  context = await browser.newContext({ viewport: { width: 1365, height: 768 }, deviceScaleFactor: 1 });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false }); tracing = true;
  page = await context.newPage();
  // Optional CPU throttle (Chromium emulation of a slower device, e.g. the
  // 4GB-Chromebook target). argv[7] = multiplier, 0 (default) = off; the
  // unthrottled protocol is unchanged when omitted.
  const cpuThrottle = Number(process.argv[7] ?? '0');
  if (Number.isFinite(cpuThrottle) && cpuThrottle > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottle });
    console.log('[measure] CPU throttling rate set to', cpuThrottle);
  }
  // The fixture's own setup (worldgen, menus, quicksaves) slows down with the
  // throttle, so every wall-clock timeout that guards it scales too.
  const throttleFactor = (Number.isFinite(cpuThrottle) && cpuThrottle > 1) ? cpuThrottle : 1;
  let fixtureScreenshotSequence = 0;
  const fixtureScreens = [];
  await page.exposeBinding('__cddaCaptureFixtureScreenshot', async (source, label) => {
    const normalized = String(label || 'fixture').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'fixture';
    const filename = normalized === 'before-interruption'
      ? 'before-interruption.png'
      : 'fixture-' + normalized + '-' + (++fixtureScreenshotSequence) + '.png';
    const destination = path.join(out, filename);
    await source.page.screenshot({ path: destination, fullPage: true, animations: 'disabled', timeout: 30000 });
    fixtureScreens.push({ file: filename, bytes: fs.statSync(destination).size, source: 'Playwright page screenshot' });
    return filename;
  });
  await page.exposeBinding('__cddaCaptureFixtureResult', async (_source, payload) => {
    captured.result = payload;
    fs.writeFileSync(path.join(out, 'fixture-result-full.json'), JSON.stringify(payload));
    return true;
  });
  await page.addInitScript((lazyMods) => {
    // change #51: the fixture URL carries no query string, so the
    // ?lazymods=1 opt-in is delivered as a session flag (the boot.js
    // gate accepts either the query param or this flag).
    window.__CDDA_LAZYMODS = lazyMods === true;
    // change #52: capture the mi-stats slot base before any do_turn
    // can run (the C++ dump reads window.__cddaMiSlotBase; capturing
    // it late left miStats null - measured in the first #52 runs).
    // Poll Module until the accessor appears, then cache the index.
    const captureSlotBase = () => {
      try {
        const mod = window.Module;
        if (mod && typeof mod._cata_mi_stats_slot_base === 'function') {
          const base = mod._cata_mi_stats_slot_base() | 0;
          if (base > 0) { window.__cddaMiSlotBase = base; return true; }
        }
      } catch (_) {}
      return false;
    };
    if (!captureSlotBase()) {
      const slotTimer = setInterval(() => { if (captureSlotBase()) clearInterval(slotTimer); }, 50);
    }
    const state = window.__cddaMeasure = { frameTimes: [], frameMonitorTickCount: 0, frameMonitorStartAt: null, tasks: [], keys: [], persistenceSyncs: [], persistenceSyncPending: 0 };
    const nativeRaf = window.requestAnimationFrame.bind(window);
    let frameMonitorActive = false;
    state.startMemorySampler = () => {
      // change #40: sample wasm memory size + JS heap during the measured
      // window so memory.grow events and peak usage are measured, not
      // guessed. Samples land on state.memSamples. Change #53: the sampler
      // auto-starts at init (below) at 100ms so boot/worldgen phases carry
      // samples too - the movement-window aggregate still filters by marks.
      if (state.memSampler) { return; }
      state.memSamples = [];
      state.phaseMarks = { samplerStartAt: performance.now() };
      state.memSampler = setInterval(() => {
        try {
          const mem = performance.memory;
          state.memSamples.push({
            at: performance.now(),
            wasmBytes: window.HEAPU8 ? window.HEAPU8.length : (window.Module?.HEAPU8?.length ?? null),
            jsUsed: mem ? mem.usedJSHeapSize : null,
            // change #52: mimalloc counters land on __cddaMeasure.miStats
            // from C++ (do_turn); copy the latest snapshot per sample so
            // phases (boot/move/save) can be attributed, not just totals.
            // The C++ dump writes the slot through HEAPF64 with an index
            // captured once from Module (no $-arguments in that TU).
            miStats: (() => {
              try {
                const mod = window.Module;
                if (mod && typeof mod._cata_mi_stats_slot_base === 'function' && !window.__cddaMiSlotBase) {
                  window.__cddaMiSlotBase = mod._cata_mi_stats_slot_base() | 0;
                }
              } catch (_) {}
              return state.miStats ? { ...state.miStats } : null;
            })(),
          });
        } catch (error) { /* sampler must never break the window */ }
      }, 100);
    };
    state.stopMemorySampler = () => {
      if (state.memSampler) { clearInterval(state.memSampler); state.memSampler = null; }
    };
    // change #53: auto-start at init so boot/worldgen samples exist for
    // phase attribution (previously the sampler only ran in the movement
    // window, ~22 samples - boot reserved growth was invisible).
    state.startMemorySampler();
    state.startFrameMonitor = () => {
      if (frameMonitorActive) return state.frameMonitorStartAt;
      state.frameTimes.length = 0;
      state.frameMonitorTickCount = 0;
      frameMonitorActive = true;
      // Anchor the first interval so a stall immediately after start is visible.
      state.frameMonitorStartAt = performance.now();
      state.frameTimes.push(state.frameMonitorStartAt);
      const tick = time => {
        if (!frameMonitorActive) return;
        state.frameMonitorTickCount += 1;
        if (state.frameTimes.length < 30000) state.frameTimes.push(time);
        nativeRaf(tick);
      };
      nativeRaf(tick);
      return state.frameMonitorStartAt;
    };
    state.stopFrameMonitor = () => { frameMonitorActive = false; };
    // Preserve browser/game RAF behavior; the independent monitor records once
    // per RAF opportunity instead of counting each callback registered by CDDA.
    window.requestAnimationFrame = callback => nativeRaf(time => callback(time));
    window.addEventListener('keydown', event => {
      const item = { key: event.key, repeat: !!event.repeat, at: performance.now(), frameMs: null };
      if (state.keys.length < 5000) state.keys.push(item);
      requestAnimationFrame(() => { item.frameMs = Math.max(0, Number((performance.now() - item.at).toFixed(2))); });
    }, true);
    window.addEventListener('keyup', event => { if (state.keys.length < 5000) state.keys.push({ key: event.key, type: 'keyup', at: performance.now() }); }, true);
    try {
      new PerformanceObserver(list => list.getEntries().forEach(entry => {
        if (state.tasks.length < 2000) state.tasks.push({ start: entry.startTime, duration: entry.duration });
      })).observe({ type: 'longtask', buffered: true });
    } catch (_) { state.longTaskObserverUnavailable = true; }
  }, lazyModsRequested);
  page.on('console', message => {
    consoleLog.push({ type: message.type(), text: message.text(), atMs: Number(now().toFixed(2)) });
    if (message.text().startsWith('fixture:newgame')) newGameResolve(message.text());
  });
  page.on('pageerror', error => pageErrors.push(String(error?.stack || error)));
  page.on('requestfailed', request => requestFailures.push({ url: request.url(), failure: request.failure()?.errorText || 'unknown' }));
  page.on('crash', () => {
    const error = new Error('Chromium page crashed');
    browserHealth.notePageCrash(now(), error.message);
    // Reject the startup wait if initialization has not completed. The persistent
    // health guard below also catches crashes after that promise has settled.
    newGameReject(error);
  });
  newGameTimer = setTimeout(() => newGameReject(new Error('No fixture:newgame marker in ' + Math.round(180000 * throttleFactor) + ' ms')), 180000 * throttleFactor);

  const port = server.address().port, fixture = 'fixture-' + profile + '.html', bootStarted = now();
  await page.goto('http://127.0.0.1:' + port + '/' + fixture, { waitUntil: 'domcontentloaded', timeout: 180000 });
  const newGameMessage = await newGameSeen;
  // change #53: page-clock stamp of the newgame moment so sampler samples
  // (same clock) split cleanly into boot/worldgen vs movement phases.
  await page.evaluate(() => {
    const s = window.__cddaMeasure;
    if (s?.phaseMarks) s.phaseMarks.newgameAt = performance.now();
  }).catch(() => {});
  const bootMs = Number((now() - bootStarted).toFixed(2));
  clearTimeout(newGameTimer);
  // change #41 probe: measure MEMFS residency (total bytes under the game
  // data tree) and wrap FS.readFile so the CORE FLOW's re-reads of game
  // data after boot are counted - the go/no-go evidence for freeing the
  // 61MB resident copy. Measurement-only, wrapped in try/catch.
  const memfsProbe = await page.evaluate(() => {
    try {
      const FS = window.FS || window.Module?.FS;
      if (!FS) return { installed: false };
      const totals = {};
      let totalBytes = 0, totalFiles = 0;
      const walk = (dirpath) => {
        for (const entry of FS.readdir(dirpath)) {
          if (entry === '.' || entry === '..') continue;
          const full = (dirpath === '/' ? '' : dirpath) + '/' + entry;
          let stat;
          try { stat = FS.stat(full); } catch (error) { continue; }
          if (FS.isDir(stat.mode)) walk(full);
          else if (FS.isFile(stat.mode)) { totalBytes += stat.size; totalFiles++; }
        }
      };
      walk('/');
      for (const base of ['/usr/share/data', '/data']) {
        try { totals[base] = FS.stat(base).size; } catch (error) { /* absent */ }
      }
      const readCounts = { dataBytes: 0, saveBytes: 0, otherBytes: 0, calls: 0 };
      const OrigReadFile = FS.readFile.bind(FS);
      FS.readFile = (path, opts) => {
        try {
          const stat = FS.stat(path);
          const bytes = stat?.size || 0;
          readCounts.calls++;
          if (path.includes('/data/') || path.includes('cataclysm-tiles.data')) readCounts.dataBytes += bytes;
          else if (path.includes('/save/')) readCounts.saveBytes += bytes;
          else readCounts.otherBytes += bytes;
        } catch (error) { /* probe must not break reads */ }
        return OrigReadFile(path, opts);
      };
      window.__cddaMemProbe = { totalBytes, totalFiles, totals, readCounts };
      return { installed: true, totalBytes, totalFiles };
    } catch (error) { return { installed: false, error: String(error) }; }
  });
  await installPersistenceInstrumentation();
  const display = await page.evaluate(() => {
    const canvas = document.querySelector('canvas'), rect = canvas?.getBoundingClientRect(), style = canvas ? getComputedStyle(canvas) : null;
    return { language: document.documentElement.lang, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      canvas: canvas ? { width: canvas.width, height: canvas.height, rect: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,
        scaleX: rect && canvas.width ? rect.width / canvas.width : null, scaleY: rect && canvas.height ? rect.height / canvas.height : null,
        imageRendering: style?.imageRendering } : null,
      fonts: { status: document.fonts?.status || null, terminusCheck: document.fonts?.check ? document.fonts.check('16px Terminus') : null },
      wasmRuntimePresent: !!(window.Module || window.FS) };
  });
  await page.screenshot({ path: path.join(out, 'game-start-page.png'), fullPage: true, animations: 'disabled' }).catch(error => consoleLog.push({ type: 'screenshot-error', text: String(error) }));

  // Save-tree write audit (argv[8]='save-files'): snapshot every file's
  // (mtimeMs, size) under the IDBFS save tree before the movement and after
  // the post-movement save. The diff counts exactly which files one F5
  // quicksave rewrote - the direct evidence for whether the save-hash-gate
  // skips unchanged quads (measurement infrastructure, no game change).
  const listSaveTree = () => page.evaluate(variant => {
    const fs = window.Module?.FS || window.FS;
    const base = '/home/perf_' + variant + '/.cataclysm-dda/save';
    const out = {};
    if (!fs || !fs.analyzePath(base).exists) return { available: false };
    const walk = dir => {
      for (const name of fs.readdir(dir).filter(n => n !== '.' && n !== '..')) {
        const p = dir + '/' + name;
        let st; try { st = fs.stat(p); } catch (e) { continue; }
        if (fs.isDir(st.mode)) walk(p);
        else out[p] = [st.mtime?.getTime?.() ?? null, st.size];
      }
    };
    walk(base);
    return { available: true, files: out };
  }, profile);

  // Wait until the fixture's save/persistence work is stable; don't inject
  // movement keys while an earlier F5 operation still owns the game loop.
  await page.waitForSelector('#fixture-finished', { state: 'attached', timeout: 260000 * throttleFactor });
  // change #54: attribute the post-newgame +549MiB linear-memory step
  // (change #53) to fixture-finish vs before-save snapshot vs movement.
  await page.evaluate(() => { const s = window.__cddaMeasure; if (s?.phaseMarks) s.phaseMarks.fixtureFinishedAt = performance.now(); }).catch(() => {});
  await page.waitForTimeout(300);
  const stableBefore = await waitForStableSave(30000);
  const before = await snapshotSave();
  await page.evaluate(() => { const s = window.__cddaMeasure; if (s?.phaseMarks) s.phaseMarks.beforeSnapshotAt = performance.now(); }).catch(() => {});
  before.saveTiming = { preMovementSaveSettled: stableBefore.settled, preMovementSaveWaitMs: stableBefore.elapsedMs,
    persistenceFlags: stableBefore.flags };
  fs.writeFileSync(path.join(out, 'before-movement-save-snapshot.json'), JSON.stringify(before, null, 2));
  const saveTreeBefore = saveFilesAudit ? await listSaveTree() : null;
  await page.locator('#canvas').focus().catch(() => {});

  // Capture the actual compositor output through Playwright; WebGL
  // canvas.toDataURL() can be black when preserveDrawingBuffer is disabled.
  // Both A/B screenshots use this same static capture, scaled to 75%.
  const canvasSource = path.join(out, 'canvas-scale-source.png');
  await page.locator('#canvas').screenshot({ path: canvasSource, animations: 'disabled', timeout: 30000 });
  const sourceData = fs.readFileSync(canvasSource).toString('base64');
  const comparisonPage = await context.newPage();
  await comparisonPage.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#111;display:grid;place-items:center;width:100%;height:100%;overflow:hidden}img{width:1024px;height:576px;object-fit:fill}</style><img id="comparison" alt="static game canvas snapshot" src="data:image/png;base64,' + sourceData + '">');
  await comparisonPage.locator('#comparison').evaluate(el => el.style.setProperty('image-rendering', 'pixelated', 'important'));
  await comparisonPage.screenshot({ path: path.join(out, 'text-scale-pixelated.png'), animations: 'disabled' });
  await comparisonPage.locator('#comparison').evaluate(el => el.style.setProperty('image-rendering', 'auto', 'important'));
  await comparisonPage.screenshot({ path: path.join(out, 'text-scale-auto.png'), animations: 'disabled' });
  const visualScaleComparison = {
    source: path.basename(canvasSource), captured: ['text-scale-pixelated.png', 'text-scale-auto.png'],
    viewportScale: 1024 / 1365,
    note: 'Both screenshots display the same static canvas screenshot at 75% scale; only CSS interpolation differs.'
  };
  await comparisonPage.close();
  const start = await page.evaluate(() => {
    const state = window.__cddaMeasure;
    const frameStartAt = state.startFrameMonitor();
    state.startMemorySampler();
    // change #41 probe: count game-data re-reads during the measured window
    // (the profile flow reloads the page after boot, so the wrapper must be
    // installed here, not at boot).
    try {
      const FS = window.FS || window.Module?.FS;
      if (FS && !window.__cddaReadCounts) {
        const readCounts = { dataBytes: 0, saveBytes: 0, otherBytes: 0, calls: 0 };
        const OrigReadFile = FS.readFile.bind(FS);
        FS.readFile = (path, opts) => {
          try {
            const stat = FS.stat(path);
            const bytes = stat?.size || 0;
            readCounts.calls++;
            if (path.includes('/data/') || path.includes('cataclysm-tiles.data')) readCounts.dataBytes += bytes;
            else if (path.includes('/save/')) readCounts.saveBytes += bytes;
            else readCounts.otherBytes += bytes;
          } catch (error) { /* probe must not break reads */ }
          return OrigReadFile(path, opts);
        };
        window.__cddaReadCounts = readCounts;
      }
    } catch (error) { /* probe must not break the window */ }
    return { at: performance.now(), frameStartAt, task: state.tasks.length, key: state.keys.length };
  });
  // Optional CDP CPU profile over exactly the movement window (argv[8]='profile')
  // or over the post-movement quicksave window (argv[8]='profile-save'): the
  // per-turn block attribution and the save-stall attribution must come from
  // samples, not guesses. The profile is written to the output dir and
  // aggregated in the summary when present.
  const cdpProfiler = (profileMovement || profileSaveWindow) ? await context.newCDPSession(page) : null;
  let movementProfile = null;
  if (profileMovement) {
    await cdpProfiler.send('Profiler.enable');
    await cdpProfiler.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdpProfiler.send('Profiler.start');
  }
  const movementStarted = now();
  await page.keyboard.down('l');
  for (let i = 0; i < 18; i++) { await pause(80); await page.keyboard.down('l'); }
  // Hold phase: simulate OS key-repeat the way a physical hold delivers it -
  // keydown events with repeat:true at ~30/s for 2 s (Playwright's
  // keyboard.down does not auto-repeat). The game's SDL layer sees
  // ev.key.repeat and coalesces them into its repeat slot, so this measures
  // the held-key path (repeat slot + burst deferral) separately from the
  // mash path (queued FIFO keydowns).
  const holdPhase = await (async () => {
    // Physical-hold simulation through the trusted CDP input pipeline with
    // the OS-repeat flag: synthetic DOM KeyboardEvents are untrusted and the
    // game's SDL key handler never sees them, so the hold must go through
    // Input.dispatchKeyEvent (which accepts repeat) at the OS repeat rate.
    const cdp = await context.newCDPSession(page);
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const start = performance.now();
    const end = start + 2000;
    let sent = 0;
    while (performance.now() < end) {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'l',
        code: 'KeyL', windowsVirtualKeyCode: 76, nativeVirtualKeyCode: 76,
        repeat: true }).catch(() => {});
      ++sent;
      await sleep(33);
    }
    await cdp.detach().catch(() => {});
    return { start, end, sent };
  })();
  await page.keyboard.up('l');
  const keyUpAt = now();
  if (profileMovement) {
    const prof = await cdpProfiler.send('Profiler.stop').catch(error => {
      consoleLog.push({ type: 'profile-error', text: String(error) });
      return null;
    });
    await cdpProfiler.detach().catch(() => {});
    if (prof?.profile) {
      const nodes = new Map(prof.profile.nodes.map(n => [n.id, n]));
      const selfTime = new Map();
      const deltas = prof.profile.timeDeltas || [];
      let total = 0;
      prof.profile.samples.forEach((id, i) => {
        // CDP Profiler.timeDeltas is in microseconds; report milliseconds.
        const dt = ( deltas[i] ?? 0 ) / 1000;
        total += dt;
        const node = nodes.get(id);
        const key = (node?.callFrame.functionName || '(unknown)') + ' @ ' +
          String(node?.callFrame.url || '').split('/').pop() + ':' + (node?.callFrame.lineNumber ?? -1);
        selfTime.set(key, (selfTime.get(key) || 0) + dt);
      });
      const top = [...selfTime.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
        .map(([key, ms]) => ({ key, ms: Number(ms.toFixed(1)), pct: Number((ms / total * 100).toFixed(1)) }));
      movementProfile = { samplingIntervalUs: 500, totalMs: Number(total.toFixed(1)), top, sampleCount: prof.profile.samples.length };
      fs.writeFileSync(path.join(out, 'movement-profile.json'), JSON.stringify(prof.profile));
    }
  }
  const keyHoldElapsedMs = Number((keyUpAt - movementStarted).toFixed(2));
  // Let the event loop drain briefly, save immediately after key release, then
  // save again after a quiet 500ms interval to detect residual queued movement.
  await pause(100);
  const end = await page.evaluate(() => {
    const state = window.__cddaMeasure;
    const at = performance.now();
    state.stopFrameMonitor();
    state.stopMemorySampler();
    // Close the measurement interval so a stall immediately before this sample
    // is counted even if the next RAF callback never ran.
    return { at, task: state.tasks.length, key: state.keys.length,
      frameMonitorTickCount: state.frameMonitorTickCount, frameTimes: [...state.frameTimes, at],
      memSamples: state.memSamples || [],
      phaseMarks: state.phaseMarks || null,
      freedDataBytes: state.freedDataBytes ?? window.CDDA_BOOT?.freedDataBytes ?? null,
      freedDataFiles: state.freedDataFiles ?? window.CDDA_BOOT?.freedDataFiles ?? null,
      fsReadsAfterBoot: window.__cddaMemProbe ? { ...window.__cddaMemProbe.readCounts } : null };
  });
  // Optional CDP CPU profile over the quicksave window itself (the autosave
  // path is the same game::quicksave code): attributes the measured 435-1042ms
  // save stall to serialization components instead of guessing.
  let saveProfile = null;
  if (profileSaveWindow) {
    await cdpProfiler.send('Profiler.enable');
    await cdpProfiler.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdpProfiler.send('Profiler.start');
  }
  const after = await quickSave('after-keyup', before);
  if (profileSaveWindow) {
    const prof = await cdpProfiler.send('Profiler.stop').catch(error => {
      consoleLog.push({ type: 'save-profile-error', text: String(error) });
      return null;
    });
    await cdpProfiler.detach().catch(() => {});
    if (prof?.profile) {
      const nodes = new Map(prof.profile.nodes.map(n => [n.id, n]));
      const selfTime = new Map();
      const deltas = prof.profile.timeDeltas || [];
      let total = 0;
      prof.profile.samples.forEach((id, i) => {
        // CDP Profiler.timeDeltas is in microseconds; report milliseconds.
        const dt = ( deltas[i] ?? 0 ) / 1000;
        total += dt;
        const node = nodes.get(id);
        const key = (node?.callFrame.functionName || '(unknown)') + ' @ ' +
          String(node?.callFrame.url || '').split('/').pop() + ':' + (node?.callFrame.lineNumber ?? -1);
        selfTime.set(key, (selfTime.get(key) || 0) + dt);
      });
      const top = [...selfTime.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
        .map(([key, ms]) => ({ key, ms: Number(ms.toFixed(1)), pct: Number((ms / total * 100).toFixed(1)) }));
      saveProfile = { samplingIntervalUs: 500, totalMs: Number(total.toFixed(1)), top, sampleCount: prof.profile.samples.length };
      fs.writeFileSync(path.join(out, 'save-profile.json'), JSON.stringify(prof.profile));
    }
  }
  await pause(500);
  const saveTreeAfter = saveFilesAudit ? await listSaveTree() : null;
  let saveFileAudit = null;
  if (saveFilesAudit && saveTreeBefore?.available && saveTreeAfter?.available) {
    const before = saveTreeBefore.files, after = saveTreeAfter.files;
    const changed = Object.keys(after).filter(p =>
      !before[p] || before[p][0] !== after[p][0] || before[p][1] !== after[p][1]);
    const removed = Object.keys(before).filter(p => !after[p]);
    saveFileAudit = { filesTotal: Object.keys(after).length, written: changed.length,
      removed: removed.length, changed, removed };
  } else if (saveFilesAudit) {
    saveFileAudit = { available: false, before: saveTreeBefore, after: saveTreeAfter };
  }
  const afterSettle = await quickSave('after-keyup-settle', after, 1800);
  const postReleaseTurnDelta = after.available && afterSettle.available &&
    Number.isFinite(after.turn) && Number.isFinite(afterSettle.turn) ? afterSettle.turn - after.turn : null;
  const postReleasePositionFields = after.available && afterSettle.available
    ? Object.keys(afterSettle.position || {}).filter(key => JSON.stringify(after.position?.[key]) !== JSON.stringify(afterSettle.position?.[key]))
    : [];
  await page.screenshot({ path: path.join(out, 'after-long-press-page.png'), fullPage: true, animations: 'disabled' }).catch(error => consoleLog.push({ type: 'screenshot-error', text: String(error) }));

  const runtime = await page.evaluate(marks => {
    const state = window.__cddaMeasure, tasks = state.tasks, keys = state.keys;
    const movementTimes = marks.end.frameTimes || [];
    const movementFrames = [];
    for (let i = 1; i < movementTimes.length; i++) {
      const from = movementTimes[i - 1], to = movementTimes[i];
      if (from >= (marks.start.frameStartAt ?? marks.start.at) && to <= marks.end.at) movementFrames.push(to - from);
    }
    // Hold-phase frame cadence: the frames within the synthetic repeat
    // keydown window (the physical-hold path - repeat slot + deferral).
    let holdFrames = [];
    if (marks.holdPhase) {
      for (let i = 1; i < movementTimes.length; i++) {
        const from = movementTimes[i - 1], to = movementTimes[i];
        if (from >= marks.holdPhase.start && to <= marks.holdPhase.end) holdFrames.push(to - from);
      }
    }
    const movementTasks = tasks.filter(task => task.start >= marks.start.at && task.start <= marks.end.at);
    const movementKeys = keys.filter(item => item.at >= marks.start.at && item.at <= marks.end.at && (item.key === 'l' || item.key === 'L'));
    const latency = movementKeys.filter(item => Number.isFinite(item.frameMs)).map(item => item.frameMs);
    // change #40: measured (not guessed) memory trajectory over the window.
    const memSamples = (marks.end.memSamples || []).filter(sample => sample.at >= marks.start.at && sample.at <= marks.end.at);
    const wasmSizes = memSamples.map(sample => sample.wasmBytes).filter(Number.isFinite);
    const jsUsedSizes = memSamples.map(sample => sample.jsUsed).filter(Number.isFinite);
    let wasmGrowEvents = 0;
    for (let i = 1; i < wasmSizes.length; i++) { if (wasmSizes[i] > wasmSizes[i - 1]) wasmGrowEvents++; }
    return { movementFrameMonitorIntervals: movementFrames.length, movementFrameMonitorIntervalMs: { ...frameStatsInPage(movementFrames), tickCount: marks.end.frameMonitorTickCount },
      longTaskCount: tasks.length, longTaskMs: { total: Number(tasks.reduce((a, b) => a + b.duration, 0).toFixed(2)),
        max: tasks.length ? Number(Math.max(...tasks.map(t => t.duration)).toFixed(2)) : null, over100: tasks.filter(t => t.duration > 100).length },
      largestTasks: [...tasks].sort((a, b) => (b.duration || 0) - (a.duration || 0)).slice(0, 10)
        .map(t => ({ start: Number((t.start ?? 0).toFixed(1)), duration: Number((t.duration ?? 0).toFixed(1)) })),
      holdFrameIntervalMs: marks.holdPhase ? { ...frameStatsInPage(holdFrames), sent: marks.holdPhase.sent } : null,
      movement: { frameMonitorIntervals: movementFrames.length, frameMonitorIntervalMs: { ...frameStatsInPage(movementFrames), tickCount: marks.end.frameMonitorTickCount }, longTaskCount: movementTasks.length,
        longTaskTotalMs: Number(movementTasks.reduce((a, b) => a + b.duration, 0).toFixed(2)),
        keyEvents: movementKeys.length, keydowns: movementKeys.filter(item => item.type !== 'keyup').length,
        keydownToNextFrameMs: { p50: percentileInPage(latency, .50), p95: percentileInPage(latency, .95), max: latency.length ? Number(Math.max(...latency).toFixed(2)) : null } },
      jsHeap: performance.memory ? { usedBytes: performance.memory.usedJSHeapSize, totalBytes: performance.memory.totalJSHeapSize, limitBytes: performance.memory.jsHeapSizeLimit } : null,
      memoryTrajectory: { samples: memSamples.length,
        wasmMinBytes: wasmSizes.length ? Math.min(...wasmSizes) : null,
        wasmMaxBytes: wasmSizes.length ? Math.max(...wasmSizes) : null,
        wasmGrowEvents,
        jsHeapMaxBytes: jsUsedSizes.length ? Math.max(...jsUsedSizes) : null,
        // change #52: last mimalloc snapshot in the window (null on the
        // dlmalloc pair, where dump_mi_stats is a no-op by design).
        miStats: memSamples.length ? (memSamples[memSamples.length - 1].miStats || null) : null,
        // change #53: full init-started trajectory + phase boundaries
        // (page clock) for boot/worldgen/movement attribution post-hoc.
        phaseMarks: marks.end.phaseMarks || null,
        windowStartAt: marks.start.at, windowEndAt: marks.end.at,
        memSamplesFull: marks.end.memSamples || [] },
      fsReadsAfterBoot: marks.end.fsReadsAfterBoot || null,
      freedDataBytes: marks.end.freedDataBytes ?? null,
      freedDataFiles: marks.end.freedDataFiles ?? null };
    function percentileInPage(values, q) { const sorted = [...values].sort((a, b) => a - b); return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)].toFixed(2)) : null; }
    function frameStatsInPage(values) { return { count: values.length, p50: percentileInPage(values, .50), p95: percentileInPage(values, .95), p99: percentileInPage(values, .99),
      max: values.length ? Number(Math.max(...values).toFixed(2)) : null, over50: values.filter(v => v > 50).length, over100: values.filter(v => v > 100).length, over250: values.filter(v => v > 250).length }; }
  }, { start, end, holdPhase });
  lastRuntimeStats = runtime;
  assertMovementResponsive(runtime.movement.frameMonitorIntervalMs);
  browserHealth.assertNoBrowserFailure();

  const fixtureResult = captured.result;
  let savedFiles = [];
  let savedGameState = null;
  if (fixtureResult?.saves) {
    savedFiles = Object.entries(fixtureResult.saves).map(([name, values]) => {
      const bytes = Buffer.from(values);
      return { name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
    });
    const saveEntry = Object.entries(fixtureResult.saves).find(([name]) => name.endsWith('.sav'));
    if (saveEntry) {
      try {
        const raw = Buffer.from(saveEntry[1]).toString('utf8');
        const startAt = raw.indexOf('{');
        const save = JSON.parse(startAt >= 0 ? raw.slice(startAt) : raw);
        const player = save.player || {};
        const messages = save.player_messages?.messages || [];
        const effects = player.effects || {};
        savedGameState = {
          turn: save.turn ?? null,
          activity: player.activity?.type ?? null,
          location: player.location ?? null,
          moves: player.moves ?? null,
          sleepEffects: Object.keys(effects).filter(id => /sleep|tired|lack_sleep/i.test(id)),
          perfMessages: messages.filter(entry => String(entry.message || '').startsWith('[perf]')).map(entry => ({
            turn: entry.turn, message: entry.message
          })),
          activityMessages: messages.filter(entry => /眠りに落ちました|目が覚めました|読み終えました|レベル5に上昇しました/.test(String(entry.message || '')))
            .slice(-20).map(entry => ({turn: entry.turn, message: entry.message}))
        };
      } catch (error) {
        savedGameState = { available: false, parseError: String(error) };
      }
    }
  }
  let preInterruptScreenshot = null;
  if (typeof fixtureResult?.beforeInterrupt === 'string' && /^[a-z0-9_-]+\.png$/i.test(fixtureResult.beforeInterrupt)) {
    preInterruptScreenshot = fixtureResult.beforeInterrupt;
  } else if (fixtureResult?.beforeInterrupt?.startsWith('data:image/png;base64,')) {
    preInterruptScreenshot = 'before-interruption.png';
    fs.writeFileSync(path.join(out, preInterruptScreenshot), Buffer.from(fixtureResult.beforeInterrupt.slice(22), 'base64'));
  }
  // The shell selects one game pair per browser capability (JSPI when
  // WebAssembly.promising exists, else Asyncify); a dispatch-built artifact
  // ships only the pair it was built with, so accept either pair.
  const gamePair = fs.existsSync(path.join(bundle, 'cataclysm-tiles.js')) ?
    ['cataclysm-tiles.js', 'cataclysm-tiles.wasm'] :
    ['cataclysm-tiles-jspi.js', 'cataclysm-tiles-jspi.wasm'];
  const assets = ['index.html', 'shell.css', 'profile.js', 'asset-cache.js', 'ime-bridge.js', 'shell.js', 'boot.js',
    'persistence.js', 'mod-installer.js', 'error-reporting.js', ...gamePair, 'cataclysm-tiles.data', 'cataclysm-tiles.data.js',
    'Terminus.ttf', 'favicon.ico'];
  const bundleFiles = assets.map(name => {
    const file = path.join(bundle, name);
    return fs.existsSync(file) ? { name, bytes: fs.statSync(file).size } : { name, missing: true };
  });
  const result = { schemaVersion: 1, measuredAt: new Date().toISOString(), targetUrl: baseUrl, browserVersion: browser.version(),
    memfsProbe,
    nodeVersion: process.version, scenario, renderer, population, bundleFiles, bootToNewGameMs: bootMs, newGameMessage, display,
    persistenceInstrumentation,
    movement: { elapsedMs: keyHoldElapsedMs, keyUpAtMs: Number(keyUpAt.toFixed(2)), beforeSave: before, afterSave: after,
      movementProfile, saveProfile, saveFileAudit,
      afterSettleSave: afterSettle, postReleaseTurnDelta, postReleasePositionFields,
      turnDelta: before.available && after.available && Number.isFinite(before.turn) && Number.isFinite(after.turn) ? after.turn - before.turn : null,
      changedPositionFields: before.available && after.available ? Object.keys(after.position || {}).filter(key => JSON.stringify(before.position?.[key]) !== JSON.stringify(after.position?.[key])) : [],
      note: 'Movement delta is based on save snapshots. postReleaseTurnDelta compares saves immediately after keyup and after a 500ms quiet interval.' },
    runtime, browserHealth: browserHealth.snapshot(), activeMovementStallLimitMs: ACTIVE_MOVEMENT_STALL_LIMIT_MS,
    visualScaleComparison, fixture: fixtureResult ? { mode: fixtureResult.mode, variant: fixtureResult.variant, renderer: fixtureResult.renderer,
      heapBytes: fixtureResult.heap, error: fixtureResult.error || '', reading: fixtureResult.reading || null,
      savedFiles, savedGameState,
      beforeInterruptScreenshot: preInterruptScreenshot ? path.basename(preInterruptScreenshot) : null } : null,
    capturedScreens: captured.screens, fixtureScreens, captureResultReceived: !!fixtureResult, captureOther: captured.other, pageErrors, requestFailures, console: consoleLog };
  fs.writeFileSync(path.join(out, 'measurement.json'), JSON.stringify(result, null, 2));
  const movementText = result.movement.turnDelta === null ? 'unavailable (no parseable save delta)' :
    'turn delta ' + result.movement.turnDelta + '; position fields changed: ' + (result.movement.changedPositionFields.join(', ') || 'none observed');
  const reading = result.fixture?.reading ? 'turns ' + result.fixture.reading.gameSecondsBetweenSaves + '; observation ' +
    Math.round(result.fixture.reading.observationMs) + ' ms; reached level 5: ' + result.fixture.reading.reachedLevel5 : 'not applicable';
  const m = runtime.movement, f = m.frameMonitorIntervalMs;
  const summary = ['# CDDA Playwright browser measurement', '', '- Target: ' + baseUrl, '- Captured: ' + result.measuredAt,
    '- Scenario/renderer: ' + scenario + ' / ' + renderer, '- Browser version: ' + result.browserVersion,
    '- Boot to new-game log: ' + bootMs + ' ms', '- Canvas: ' + JSON.stringify(display.canvas),
    '- HTML Terminus font check: ' + display.fonts.terminusCheck, '- Movement: ' + movementText,
    '- Key hold wall time ms: ' + result.movement.elapsedMs + '; post-release turn delta after quiet interval: ' +
      (result.movement.postReleaseTurnDelta ?? 'unavailable') + '; position fields changed after quiet interval: ' +
      (result.movement.postReleasePositionFields.join(', ') || 'none observed'),
    '- Pre-movement save stability: ' + JSON.stringify(result.movement.beforeSave?.saveTiming || {}),
    '- F5 to observed save-file update ms: ' + result.movement.afterSave?.saveTiming?.f5ToFileUpdateMs + (result.movement.afterSave?.saveTiming?.fileUpdated ? '' : ' (' + result.movement.afterSave?.saveTiming?.noFileUpdateReason + '; timeout ' + result.movement.afterSave?.saveTiming?.updateObservationTimeoutMs + ' ms)'),
    '- Post-release follow-up save: ' + JSON.stringify(result.movement.afterSettleSave?.saveTiming || {}),
    '- F5→IDBFS start/end ms: ' + JSON.stringify({start:result.movement.afterSave?.saveTiming?.f5ToIdbfsSyncStartMs,complete:result.movement.afterSave?.saveTiming?.f5ToIdbfsSyncCompleteMs,settled:result.movement.afterSave?.saveTiming?.persistenceAfterSyncWait}),
    '- IDBFS sync hook: ' + JSON.stringify(persistenceInstrumentation) + '; post-movement syncs: ' + JSON.stringify(result.movement.afterSave?.saveTiming?.idbfsSyncsAfterCommand || []),
    '- Save RAF intervals/Long Tasks: ' + JSON.stringify(result.movement.afterSave?.saveTiming?.frameEffects || {}),
    '- Activity performance messages: ' + JSON.stringify(result.fixture?.savedGameState?.perfMessages || []),
    '- Activity messages: ' + JSON.stringify(result.fixture?.savedGameState?.activityMessages || []),
    '- Reading result: ' + reading,
    '- Movement RAF monitor intervals p50/p95/p99/max ms: ' + [f.p50, f.p95, f.p99, f.max].join(' / '),
    '- Movement RAF monitor intervals >50/>100/>250 ms: ' + [f.over50, f.over100, f.over250].join(' / '),
    '- Input-to-next-frame p50/p95/max ms: ' + [m.keydownToNextFrameMs.p50, m.keydownToNextFrameMs.p95, m.keydownToNextFrameMs.max].join(' / '),
    '- Whole-run Long Tasks: ' + runtime.longTaskCount + ', total ' + runtime.longTaskMs.total + ' ms, max ' + runtime.longTaskMs.max + ' ms',
    '- Canvas captures: ' + captured.screens.length + '; page errors: ' + pageErrors.length,
    '- Browser crash history: ' + JSON.stringify(browserHealth.snapshot()),
    '- Active movement stall threshold ms: ' + ACTIVE_MOVEMENT_STALL_LIMIT_MS,
    '- Text scaling A/B: same static canvas image at 75% CSS size, pixelated vs auto interpolation',
    '- Playwright fixture screenshots: ' + fixtureScreens.length,
    '', '## Interpretation limits', '', '- GitHub Actions values are not a physical 4GB Chromebook benchmark.',
    '- RAF monitor intervals are the independent monitor loop’s callback cadence, not confirmed physical display FPS; idle waits and activity modals can create long gaps.',
    '- Long Task time includes browser runtime, game processing, drawing, and measurement overhead; it is not pure turn CPU time.',
    '- JS heap is not Wasm heap or total browser RAM; RSS/PSS is sampled separately.',
    '- Movement is confirmed only if before/after save data is available.', '- Canvas images require visual review; UTF-8/font resource success does not prove glyph correctness.',
    '', 'Full JSON: measurement.json', ''].join('\n');
  fs.writeFileSync(path.join(out, 'summary.md'), summary);
  console.log(summary);
  if (bundleFiles.some(file => file.missing)) throw new Error('Missing one or more deployed bundle assets');
  if (!fixtureResult) throw new Error('No game fixture result payload');
  if (pageErrors.length) throw new Error('Browser page errors: ' + pageErrors.length);
  browserHealth.assertNoBrowserFailure();
}

try { await main(); }
catch (error) {
  let browserDiagnostics = null;
  if (page) {
    browserDiagnostics = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const loading = document.querySelector('#loading-message');
      const fatal = document.querySelector('#error-overlay');
      const detail = document.querySelector('#error-detail');
      const module = window.Module || null;
      return {
        href: location.href,
        title: document.title,
        readyState: document.readyState,
        bodyText: (document.body?.innerText || '').slice(0, 5000),
        loadingText: loading?.textContent || null,
        loadingDisplay: loading ? getComputedStyle(loading).display : null,
        errorOverlayDisplay: fatal ? getComputedStyle(fatal).display : null,
        fatalDetail: detail?.textContent || null,
        canvas: canvas ? { width: canvas.width, height: canvas.height,
          rect: (() => { const r = canvas.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })(),
          imageRendering: getComputedStyle(canvas).imageRendering } : null,
        modulePresent: !!module,
        moduleRuntimeInitialized: module?.calledRun ?? null,
        moduleDependencies: module?.totalDependencies ?? null,
        wasmMemoryBytes: module?.HEAPU8?.length ?? window.HEAPU8?.length ?? null,
        fsPresent: !!(module?.FS || window.FS),
        fixtureFinished: !!document.querySelector('#fixture-finished')
      };
    }).catch(diagError => ({ evaluateError: String(diagError) }));
    await page.screenshot({ path: path.join(out, 'failure-page.png'), fullPage: true, timeout: 10000 }).catch(() => {});
    await page.content().then(html => fs.writeFileSync(path.join(out, 'failure-page.html'), html)).catch(() => {});
  }
  const payload = { at: new Date().toISOString(), scenario, renderer, baseUrl,
    error: String(error?.stack || error), browserDiagnostics, browserHealth: browserHealth.snapshot(),
    lastRuntimeStats, console: consoleLog, pageErrors, requestFailures,
    capturedScreens: captured.screens, captureResultReceived: !!captured.result };
  fs.writeFileSync(path.join(out, 'failure.json'), JSON.stringify(payload, null, 2));
  console.error('BROWSER FAILURE DIAGNOSTICS ' + JSON.stringify(payload, null, 2));
  process.exitCode = 1;
} finally {
  if (newGameTimer) clearTimeout(newGameTimer);
  if (context && tracing) await context.tracing.stop({ path: path.join(out, 'playwright-trace.zip') }).catch(() => {});
  if (browser) {
    browserClosing = true;
    await browser.close().catch(() => {});
  }
  await new Promise(resolve => server.close(() => resolve())).catch(() => {});
}
