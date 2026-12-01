#!/usr/bin/env node
/**
 * Repo-local static verification baseline for CDDA-broser.
 * Checks: bash syntax (ci/scripts), Python syntax (bench/*.py), Node syntax (bench/*.js).
 * Designed for fast, dependency-light regression guarding; does not replace browser/CDDA-source integration tests.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const errors = [];
const ok = [];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  return r;
}

function collectBashFiles() {
  const files = [];
  for (const dir of ['ci', 'scripts']) {
    if (!fs.existsSync(path.join(root, dir))) continue;
    for (const e of fs.readdirSync(path.join(root, dir))) {
      if (e.endsWith('.sh')) files.push(path.join(dir, e).replace(/\\/g, '/'));
    }
  }
  if (fs.existsSync(path.join(root, 'bench/run-all.sh'))) files.push('bench/run-all.sh');
  return files.sort();
}

function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [
    'C:/Program Files/Git/bin/bash.exe',
    'C:/Program Files/Git/usr/bin/bash.exe',
    process.env.PROGRAMFILES ? path.join(process.env.PROGRAMFILES, 'Git/bin/bash.exe') : null,
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return 'bash';
}

function checkBash() {
  const bash = findBash();
  const files = collectBashFiles();
  const probe = run(bash, ['--version']);
  if (probe.error || probe.status !== 0) {
    errors.push(`bash not available (${bash}): ${probe.error?.message || probe.stderr || probe.stdout}`);
    return;
  }
  for (const f of files) {
    const r = run(bash, ['-n', f]);
    if (r.status !== 0) errors.push(`bash -n ${f}\n${(r.stderr || r.stdout || '').trim()}`);
    else ok.push(`bash -n ${f}`);
  }
}

function checkPython() {
  const py = run('python', ['--version']);
  if (py.error || py.status !== 0) {
    errors.push(`python not available: ${py.error?.message || py.stderr || py.stdout}`);
    return;
  }
  const files = fs.readdirSync(path.join(root, 'bench')).filter(f => f.endsWith('.py')).sort().map(f => `bench/${f}`);
  for (const f of files) {
    const r = run('python', ['-m', 'py_compile', f]);
    if (r.status !== 0) errors.push(`python -m py_compile ${f}\n${(r.stderr || r.stdout || '').trim()}`);
    else ok.push(`py_compile ${f}`);
  }
}

function checkNode() {
  const files = fs.readdirSync(path.join(root, 'bench')).filter(f => f.endsWith('.js') || f.endsWith('.mjs')).sort().map(f => `bench/${f}`);
  for (const f of files) {
    const r = run(process.execPath, ['--check', f]);
    if (r.status !== 0) errors.push(`node --check ${f}\n${(r.stderr || r.stdout || '').trim()}`);
    else ok.push(`node --check ${f}`);
  }
}

function checkWorkflowManualSync() {
  const wf = '.github/workflows/build-and-release.yml';
  const manual = 'manual/build-and-release.yml';
  const wfPath = path.join(root, wf);
  const manualPath = path.join(root, manual);
  if (!fs.existsSync(wfPath) || !fs.existsSync(manualPath)) {
    errors.push(`workflow/manual sync: missing ${wf} or ${manual}`);
    return;
  }
  const a = fs.readFileSync(wfPath, 'utf8');
  const b = fs.readFileSync(manualPath, 'utf8');
  if (a !== b) errors.push(`workflow/manual drift: ${wf} differs from ${manual}. Run: node scripts/sync-manual-workflow.mjs`);
  else ok.push(`workflow/manual in sync (${wf})`);
}

function checkDistSync() {
  const files = ['index.html', 'favicon.ico', 'Terminus.ttf', 'shell.css', 'shell.js'];
  for (const f of files) {
    const src = path.join(root, 'shell', f);
    const dst = path.join(root, 'dist', f);
    if (!fs.existsSync(src) || !fs.existsSync(dst)) {
      errors.push(`dist sync: missing shell/${f} or dist/${f}`);
      continue;
    }
    const a = fs.readFileSync(src);
    const b = fs.readFileSync(dst);
    if (!a.equals(b)) errors.push(`dist drift: dist/${f} differs from shell/${f}. Run: node scripts/sync-dist.mjs`);
    else ok.push(`dist/shell in sync (${f})`);
  }
}

function checkBeginnerGuidePointer() {
  const canonical = 'docs/BEGINNER_GUIDE.md';
  const pointer = 'README-はじめにお読みください.md';
  const p = path.join(root, pointer);
  if (!fs.existsSync(path.join(root, canonical))) { errors.push(`missing canonical ${canonical}`); return; }
  if (!fs.existsSync(p)) { errors.push(`missing pointer ${pointer}`); return; }
  const s = fs.readFileSync(p, 'utf8');
  if (!s.includes('docs/BEGINNER_GUIDE.md')) errors.push(`${pointer} must point to ${canonical}`);
  else ok.push(`beginner guide pointer -> ${canonical}`);
}

function checkShellContract() {
  const idx = path.join(root, 'shell/index.html');
  const css = path.join(root, 'shell/shell.css');
  const js = path.join(root, 'shell/shell.js');
  for (const f of [idx, css, js]) if (!fs.existsSync(f)) { errors.push(`missing shell asset: ${path.relative(root, f)}`); return; }
  const html = fs.readFileSync(idx, 'utf8');
  for (const ref of ['href="shell.css"', 'src="shell.js"']) {
    if (!html.includes(ref)) errors.push(`shell/index.html missing ${ref}`);
    else ok.push(`shell index references ${ref}`);
  }
}

function checkCompositeActions() {
  const dir = path.join(root, '.github/actions');
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name, 'action.yml');
    if (!fs.existsSync(p)) { errors.push(`missing composite action: .github/actions/${name}/action.yml`); continue; }
    const s = fs.readFileSync(p, 'utf8');
    for (const key of ['name:', 'description:', 'runs:', 'using: composite']) {
      if (!s.includes(key)) errors.push(`action ${name} missing '${key}'`);
    }
    ok.push(`composite action present: ${name}`);
  }
}

checkBash();
checkPython();
checkNode();
checkWorkflowManualSync();
checkDistSync();
checkBeginnerGuidePointer();
checkShellContract();
checkCompositeActions();

if (errors.length) {
  console.error(`verify-static: FAIL (${errors.length} errors, ${ok.length} passed)`);
  for (const e of errors) console.error('\n---\n' + e);
  process.exit(1);
}
console.log(`verify-static: PASS (${ok.length} checks)`);
for (const o of ok) console.log('  ' + o);
