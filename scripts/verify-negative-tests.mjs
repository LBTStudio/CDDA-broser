#!/usr/bin/env node
/**
 * Negative-test harness for scripts/verify-static.mjs.
 *
 * Every guard claims to fail closed; historically each was proven once by a manual
 * injected violation recorded in docs/progress/STATUS.md. This harness makes that
 * proof re-runnable: for each guard it backs up the touched files, injects one
 * trapped violation, asserts verify-static fails AND names the expected evidence,
 * then restores everything and finally asserts the restored tree is green again.
 *
 * Coverage is self-enforcing: the guard list is parsed out of verify-static.mjs and
 * the harness refuses to pass if any defined guard has no case here.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- backup / restore machinery ----------
const backups = new Map();
const created = new Set();
function backup(rel) {
  if (!backups.has(rel)) backups.set(rel, fs.readFileSync(path.join(root, rel), 'utf8'));
}
function restoreAll() {
  for (const [rel, text] of backups) fs.writeFileSync(path.join(root, rel), text);
  backups.clear();
  for (const rel of created) { try { fs.unlinkSync(path.join(root, rel)); } catch {} }
  created.clear();
}
function mutate(rel, fn) {
  backup(rel);
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) throw new Error(`mutation did not apply to ${rel}`);
  fs.writeFileSync(p, after);
}
function create(rel, text) {
  created.add(rel);
  fs.writeFileSync(path.join(root, rel), text);
}
function syncDist(shellRel) {
  backup(shellRel);
  const base = path.basename(shellRel);
  backup('dist/' + base);
  fs.copyFileSync(path.join(root, shellRel), path.join(root, 'dist', base));
}
function replaceOnce(text, from, to) {
  if (!text.includes(from)) throw new Error(`anchor not found: ${from.slice(0, 60)}`);
  return text.replace(from, to);
}
function dropLines(text, pred) {
  const lines = text.split(/\r?\n/);
  const kept = lines.filter(l => !pred(l));
  if (kept.length === lines.length) throw new Error('dropLines removed nothing');
  return kept.join('\n');
}
function pointerFile() {
  const f = fs.readdirSync(root).find(x => x.startsWith('README-') && x.endsWith('.md'));
  if (!f) throw new Error('beginner guide pointer file not found');
  return f;
}

function runVerify() {
  const r = spawnSync(process.execPath, ['scripts/verify-static.mjs'], {
    cwd: root, encoding: 'utf8', timeout: 240000,
  });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

// Probe key names are assembled from parts: written literally they would trip
// checkConfigOwnership's own scan of scripts/ before any case runs.
const PROBE_KEY = 'CDDA_' + 'PROBE_NEWKEY';
const REFF_KEY = 'CDDA_' + 'UPSTREAM_REFF';

// ---------- cases: one trapped violation per guard ----------
const CASES = [
  { guard: 'checkBash', label: 'syntax error in a ci script',
    setup() { mutate('ci/free-disk.sh', t => t + '\nif then broken\n'); },
    needle: 'bash -n ci/free-disk.sh' },
  { guard: 'checkPython', label: 'syntax error in a bench python test',
    setup() { mutate('bench/jspi_build_test.py', t => t + '\ndef broken(:\n'); },
    needle: 'py_compile bench/jspi_build_test.py' },
  { guard: 'checkNode', label: 'syntax error in a shell script',
    setup() { mutate('shell/boot.js', t => t + '\nconst broken = ;\n'); syncDist('shell/boot.js'); },
    needle: 'node --check shell/boot.js' },
  { guard: 'checkWorkflowManualSync', label: 'manual workflow drifts from workflow',
    setup() { mutate('manual/build-and-release.yml', t => t + '\n# probe drift\n'); },
    needle: 'workflow/manual drift' },
  { guard: 'checkDistSync', label: 'dist copy edited alone',
    setup() { mutate('dist/shell.js', t => t + '\n// probe\n'); },
    needle: 'dist drift: dist/shell.js' },
  { guard: 'checkBeginnerGuidePointer', label: 'pointer file retargeted',
    setup() { mutate(pointerFile(), t => t.split('docs/BEGINNER_GUIDE.md').join('docs/GONE.md')); },
    needle: 'must point to' },
  { guard: 'checkShellContract', label: 'shell.js/boot.js script tags swapped',
    setup() {
      const shellTag = '    <script type="text/javascript" src="shell.js" defer></script>';
      const bootTag = '    <script type="text/javascript" src="boot.js" defer></script>';
      mutate('shell/index.html', t => {
        if (!t.includes(shellTag) || !t.includes(bootTag)) throw new Error('script tags not found');
        return t.replace(shellTag, '@@BOOT@@').replace(bootTag, shellTag).replace('@@BOOT@@', bootTag);
      });
      syncDist('shell/index.html');
    },
    needle: 'script order is wrong' },
  { guard: 'checkShellStorageKeys', label: 'cache-name literal in mod-installer.js',
    setup() { mutate('shell/mod-installer.js', t => replaceOnce(t, 'function modRoot() {', 'const probeCache = "cdda-assets-v9";\nfunction modRoot() {')); syncDist('shell/mod-installer.js'); },
    needle: 'hardcode cache-name literals' },
  { guard: 'checkCompositeActions', label: 'composite action loses its using: line',
    setup() { mutate('.github/actions/ccache-setup/action.yml', t => replaceOnce(t, 'using: composite', 'using: node20')); },
    needle: "missing 'using: composite'" },
  { guard: 'checkLocalActionRefs', label: 'workflow references a missing local action',
    setup() { mutate('.github/workflows/build-and-release.yml', t => replaceOnce(t, 'uses: ./.github/actions/setup-toolchain', 'uses: ./.github/actions/nope-toolchain')); },
    needle: 'local action ref not found: ./.github/actions/nope-toolchain' },
  { guard: 'checkWorkflowReferences', label: 'undeclared env reference in workflow',
    setup() { mutate('.github/workflows/build-and-release.yml', t => replaceOnce(t, '${{ env.CDDA_UPSTREAM_REF }}', '${{ env.' + REFF_KEY + ' }}')); },
    needle: 'env.' + REFF_KEY + ' is referenced but not declared' },
  { guard: 'checkConfigOwnership', label: 'undeclared config key in ci/',
    setup() { mutate('ci/free-disk.sh', t => t + '\nexport ' + PROBE_KEY + '=1\n'); },
    needle: 'config key not declared in CONFIG_OWNERSHIP.md: ' + PROBE_KEY },
  { guard: 'checkUpstreamRevisionSSOT', label: 'build-local CDDA_TAG drifts from workflow ref',
    setup() { mutate('scripts/build-local.sh', t => replaceOnce(t, '${CDDA_TAG:-0.I}', '${CDDA_TAG:-0.H}')); },
    needle: 'upstream ref drifted' },
  { guard: 'checkCddaSourcePrecondition', label: 'a ci script stops using the shared precondition',
    setup() { mutate('ci/link.sh', t => dropLines(t, l => l.includes('cdda_require_source'))); },
    needle: 'only 6 ci scripts use require-cdda-source.sh' },
  { guard: 'checkBenchRunnerSingle', label: 'second bench runner appears',
    setup() { create('bench/run-bench-all.js', fs.readFileSync(path.join(root, 'bench/run-bench.js'), 'utf8')); },
    needle: "bench runners must be exactly ['run-bench.js']" },
  { guard: 'checkArchitectureMapPaths', label: 'ownership table cites a nonexistent guard',
    setup() { mutate('docs/architecture/CURRENT_STATE.md', t => replaceOnce(t, '`checkDistSync`', '`checkDistSynk`')); },
    needle: 'checkDistSynk' },
  { guard: 'checkAdrIndex', label: 'ADR file without an index row',
    setup() { create('docs/adr/0009-probe.md', '# ADR-0009 probe\n'); },
    needle: 'index is missing: 0009-probe.md' },
  { guard: 'checkLayering', label: 'shell script references a ci/ path',
    setup() { mutate('shell/boot.js', t => t + '\nconst probePath = "ci/progress.sh";\n'); syncDist('shell/boot.js'); },
    needle: 'references a ci/ or scripts/ path' },
  { guard: 'checkWorkflowScriptPaths', label: 'workflow names a nonexistent ci script',
    setup() { mutate('.github/actions/prepare-cdda-source/action.yml', t => replaceOnce(t, '../ci/apply-patches.sh', '../ci/apply-patchess.sh')); },
    needle: 'apply-patchess' },
  { guard: 'checkBridgeContract', label: 'a bridge name loses its post-patch grep',
    setup() { mutate('ci/apply-patches.sh', t => dropLines(t, l => l.includes('grep -q "CDDA_ON_IDBFS_ERROR"'))); },
    needle: 'CDDA_ON_IDBFS_ERROR' },
  { guard: 'checkSelfDirResolution', label: 'SCRIPT_DIR derived from $0',
    setup() { mutate('ci/free-disk.sh', t => t + '\nSCRIPT_DIR="$(dirname "$0")"\n'); },
    needle: 'derives its directory from $0' },
  { guard: 'checkProfilePathSSOT', label: 'hand-built save path in boot.js export',
    setup() {
      mutate('shell/boot.js', t => replaceOnce(t,
        'const saveRoot = CDDA_PROFILES.profileSaveRoot(window.CDDA_PROFILE);',
        'const saveRoot = "/home/" + (window.CDDA_PROFILE || "web_user") + "/.cataclysm-dda";'));
      syncDist('shell/boot.js');
    },
    needle: 'builds a home path by hand' },
  { guard: 'checkAssetNameSSOT', label: 'asset base name literal in boot.js fetch',
    setup() {
      mutate('shell/boot.js', t => replaceOnce(t,
        'fetch(CDDA_ASSETS.ASSET_WASM, { cache: "reload" })',
        'fetch("cataclysm-tiles.wasm", { cache: "reload" })'));
      syncDist('shell/boot.js');
    },
    needle: 'hardcodes the asset base name' },
  { guard: 'checkBenchTierAccounting', label: 'unlisted bench test file',
    setup() { create('bench/zzz_new_test.js', '// probe\n'); },
    needle: 'zzz_new_test.js' },
  { guard: 'checkPatchOverlapMap', label: 'shared-file row deleted from overlap table',
    setup() { mutate('docs/architecture/PATCH_OWNERSHIP.md', t => dropLines(t, l => l.includes('src/ui_manager.cpp'))); },
    needle: 'ui_manager.cpp' },
  { guard: 'checkVerifyStaticInCi', label: 'verify-static step removed from workflow',
    setup() { mutate('.github/workflows/build-and-release.yml', t => dropLines(t, l => l.includes('node scripts/verify-static.mjs'))); },
    needle: 'does not run scripts/verify-static.mjs' },
  { guard: 'checkPatchManifest', label: 'patch dropped from the manifest',
    setup() { mutate('ci/apply-patches.sh', t => dropLines(t, l => l.trim() === 'mo-reader')); },
    needle: 'exists but is not applied by ci/apply-patches.sh' },
  { guard: 'checkShellInterfaces', label: 'undeclared top-level global + bare cross-file private reference in boot.js',
    setup() { mutate('shell/boot.js', t => t + '\nconst probeNewGlobal = 1;\nconst probeBare = profileHome("probe");\nconst probeBareTpl = `${profileHome("probe")}`;\nconst probeBareNested = `${`x${profileHome("probe")}`}`;\n'); syncDist('shell/boot.js'); },
    needles: ['undeclared top-level probeNewGlobal', 'bare-references profileHome'] },
];

// ---------- coverage self-check ----------
const vsText = fs.readFileSync(path.join(root, 'scripts/verify-static.mjs'), 'utf8');
const defined = [...vsText.matchAll(/^function (check\w+)/gm)].map(m => m[1]);
const covered = new Set(CASES.map(c => c.guard));
const missing = defined.filter(g => !covered.has(g));
const duplicated = CASES.filter((c, i) => CASES.findIndex(x => x.guard === c.guard) !== i).map(c => c.guard);
if (missing.length || duplicated.length) {
  console.error(`harness coverage broken: missing=[${missing.join(', ')}] duplicated=[${duplicated.join(', ')}]`);
  process.exit(1);
}
console.log(`negative harness: ${defined.length} guards defined, ${CASES.length} cases`);

// ---------- run cases ----------
let passed = 0;
const failed = [];
try {
  for (const c of CASES) {
    try {
      c.setup();
      const r = runVerify();
      const needles = c.needles || [c.needle];
      const hit = r.status === 1 && needles.every(n => r.out.includes(n));
      if (hit) { passed++; console.log(`PASS ${c.guard} — ${c.label}`); }
      else {
        failed.push(c.guard);
        console.log(`FAIL ${c.guard} — ${c.label}: exit=${r.status}, needle not seen: ${needles.join(' | ')}`);
        const sample = r.out.split(/\r?\n/).filter(l => l.includes('violated') || l.includes('drift') || l.includes('missing') || l.includes('not declared') || l.includes('error')).slice(0, 3);
        for (const l of sample) console.log(`    ${l.trim().slice(0, 160)}`);
      }
    } catch (e) {
      failed.push(c.guard);
      console.log(`FAIL ${c.guard} — ${c.label}: harness error: ${e.message}`);
    } finally {
      restoreAll();
    }
  }
} finally {
  restoreAll();
}

// ---------- restored tree must be green again ----------
const final = runVerify();
if (final.status !== 0) {
  console.log('FAIL restored tree is not green; first error lines:');
  for (const l of final.out.split(/\r?\n/).slice(0, 5)) console.log(`    ${l.trim().slice(0, 160)}`);
  failed.push('(restore)');
}
console.log(`\nnegative harness: ${passed}/${CASES.length} guards proven fail-closed; ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
