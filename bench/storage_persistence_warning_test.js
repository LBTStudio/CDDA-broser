// Verify storage-protection denial remains visible without masking actual sync errors.
const assert = require('node:assert/strict');
const fsNode = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const persistenceJs = fsNode.readFileSync(path.join(__dirname, '../shell/persistence.js'), 'utf8');
const start = persistenceJs.indexOf('function migrateJapaneseDefault(');
assert(start >= 0, 'find the actual shell persistence warning logic');
const source = persistenceJs.slice(start, persistenceJs.indexOf('\n  return {', start));

function environment(persist = () => Promise.resolve(true), rendererValue = 'game', usageRatio = 0.1) {
  const warning = { hidden: true, textContent: '' };
  const notices = [];
  const files = new Map();
  const fakeFs = {
    analyzePath(target) { return { exists: files.has(target) }; },
    readFile(target) { return files.get(target); },
    writeFile(target, data) { files.set(target, String(data)); },
    mkdirTree() {},
  };
  const window = { Module: { FS: fakeFs } };
  const context = vm.createContext({
    window, Module: window.Module, FS: fakeFs,
    navigator: { storage: { persist, estimate: () => Promise.resolve({ usage: usageRatio * 1000, quota: 1000 }) } },
    document: { getElementById(id) {
      assert.equal(id, 'save-warning');
      return warning;
    } },
    CDDA_PROFILES: { rendererMode: { value: rendererValue } },
    CDDA_BOOT: { noticeMessage(message) { notices.push(message); } },
    console: { warn() {}, error() {} },
  });
  vm.runInContext(source, context);
  return { context, window, warning, notices, files };
}

(async () => {
  {
    const e = environment(() => Promise.resolve(false), 'game', 0.9);
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, false, 'denial under storage pressure needs a persistent warning');
    assert(e.warning.textContent.includes('Persistent-storage protection was not granted'));
    assert(e.warning.textContent.includes('Export Saves'));

    e.window.CDDA_ON_IDBFS_SYNC_STATE(false, '');
    assert.equal(e.warning.hidden, false,
      'a successful sync must not hide the independent eviction-risk warning');
    assert(e.warning.textContent.includes('Persistent-storage protection was not granted'));

    e.window.CDDA_ON_IDBFS_SYNC_STATE(true, 'quota');
    assert(e.warning.textContent.includes('Save sync failed'));
    assert(e.warning.textContent.includes('Persistent-storage protection was not granted'),
      'both independent durability problems must remain visible');

    e.window.CDDA_ON_STORAGE_PERSIST(true);
    assert.equal(e.warning.hidden, false, 'a sync failure remains visible after protection is granted');
    assert(e.warning.textContent.includes('Save sync failed'));
    assert(!e.warning.textContent.includes('Persistent-storage protection was not granted'));

    e.window.CDDA_ON_IDBFS_SYNC_STATE(false, '');
    assert.equal(e.warning.hidden, true, 'clear the warning after protection is granted and sync recovers');
    console.log('PASS storage warning: denial, sync failure/recovery, and independent warning lifetimes');
  }

  {
    const e = environment(() => Promise.reject(new Error('permission request rejected')), 'game', 0.9);
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, false);
    assert(e.warning.textContent.includes('Persistent-storage protection was not granted'));
    console.log('PASS storage warning: rejected persistence request is handled and visible');
  }

  {
    const e = environment(() => { throw new Error('permission request threw'); }, 'game', 0.9);
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, false);
    assert(e.warning.textContent.includes('Persistent-storage protection was not granted'));
    console.log('PASS storage warning: synchronous persistence-request exception is handled');
  }

  {
    const e = environment();
    e.window.CDDA_ON_IDBFS_ERROR('indexeddb unavailable');
    assert.equal(e.warning.hidden, false);
    assert(e.warning.textContent.includes('Browser persistence unavailable'));
    assert(e.notices.some(message => /cannot be persisted|セーブ/.test(message)));
    e.window.CDDA_ON_STORAGE_PERSIST(true);
    e.window.CDDA_ON_IDBFS_SYNC_STATE(false, '');
    assert.equal(e.warning.hidden, false,
      'a successful protection request must not mask a failed IndexedDB restore');
    assert(e.warning.textContent.includes('Browser persistence unavailable'));
    console.log('PASS storage warning: volatile fallback warning cannot be hidden by later success callbacks');
  }

  {
    const e = environment(() => Promise.resolve(true));
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, true, 'granted protection with healthy storage shows no warning');
    console.log('PASS storage warning: no false positive when browser grants protection');
  }

  {
    // Denial is the normal state for most origins (persist() is only
    // granted silently with engagement/install); without quota pressure
    // it must not raise the eviction banner.
    const e = environment(() => Promise.resolve(false));
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, true, 'denial without storage pressure shows no warning');
    assert(!e.warning.textContent.includes('Persistent-storage protection was not granted'));
    console.log('PASS storage warning: denial without pressure is not warned');
  }

  {
    const e = environment(undefined);
    await e.context.requestStorageProtection();
    assert.equal(e.warning.hidden, true, 'missing persist API shows no warning');
    console.log('PASS storage warning: unavailable persist API is not warned');
  }

  {
    const e = environment(() => Promise.resolve(true));
    const mounted = '/home/audit/.cataclysm-dda';
    assert.equal(e.window.CDDA_ON_IDBFS_MOUNTED(mounted), true, 'first mount migrates the language default');
    const options = JSON.parse(e.files.get(mounted + '/config/options.json'));
    assert(options.some(o => o.name === 'USE_LANG' && o.value === 'ja'));
    assert(e.files.has(mounted + '/config/.web-ja-default-v3'), 'migration marker written');
    assert.equal(e.window.CDDA_ON_IDBFS_MOUNTED(mounted), false, 'migration marker prevents re-running');
    console.log('PASS storage warning: real MOUNTED hook migrates Japanese default exactly once');
  }

  {
    const e = environment(() => Promise.resolve(true), 'software');
    const mounted = '/home/audit/.cataclysm-dda';
    e.window.CDDA_ON_IDBFS_MOUNTED(mounted);
    const options = JSON.parse(e.files.get(mounted + '/config/options.json'));
    assert(options.some(o => o.name === 'RENDERER' && o.value === 'software'), 'real applyWebRenderer writes the renderer choice');
    console.log('PASS storage warning: real MOUNTED hook applies renderer choice');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
