#!/usr/bin/env node
/**
 * Repo-local static verification baseline for CDDA-broser.
 * Checks: bash syntax (ci/scripts/bench), Python syntax (bench/*.py), Node syntax (bench/*.js|mjs, shell/*.js, scripts/*.mjs).
 * Designed for fast, dependency-light regression guarding; does not replace browser/CDDA-source integration tests.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import vm from 'node:vm';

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
  for (const e of fs.readdirSync(path.join(root, 'bench'))) {
    if (e.endsWith('.sh')) files.push('bench/' + e);
  }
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
  const files = [
    ...fs.readdirSync(path.join(root, 'bench')).filter(f => f.endsWith('.js') || f.endsWith('.mjs')).sort().map(f => `bench/${f}`),
    ...fs.readdirSync(path.join(root, 'shell')).filter(f => f.endsWith('.js')).sort().map(f => `shell/${f}`),
    ...fs.readdirSync(path.join(root, 'scripts')).filter(f => f.endsWith('.mjs')).sort().map(f => `scripts/${f}`),
  ];
  for (const f of files) {
    const r = run(process.execPath, ['--check', f]);
    if (r.status !== 0) errors.push(`node --check ${f}\n${(r.stderr || r.stdout || '').trim()}`);
    else ok.push(`node --check ${f}`);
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
  const assetCache = path.join(root, 'shell/asset-cache.js');
  const imeBridge = path.join(root, 'shell/ime-bridge.js');
  const modInstaller = path.join(root, 'shell/mod-installer.js');
  const errorReporting = path.join(root, 'shell/error-reporting.js');
  const boot = path.join(root, 'shell/boot.js');
  const profile = path.join(root, 'shell/profile.js');
  const persistence = path.join(root, 'shell/persistence.js');
  for (const f of [idx, css, js, assetCache, imeBridge, modInstaller, errorReporting, boot, profile, persistence]) if (!fs.existsSync(f)) { errors.push(`missing shell asset: ${path.relative(root, f)}`); return; }
  const html = fs.readFileSync(idx, 'utf8');
  for (const ref of ['href="shell.css"', 'src="shell.js"', 'src="asset-cache.js"', 'src="ime-bridge.js"', 'src="mod-installer.js"', 'src="error-reporting.js"', 'src="boot.js"', 'src="profile.js"', 'src="persistence.js"']) {
    if (!html.includes(ref)) errors.push(`shell/index.html missing ${ref}`);
    else ok.push(`shell index references ${ref}`);
  }

  // String containment is not a structural claim: an unclosed <style> or <script> leaves every
  // reference above intact while the whole body parses as text and the page is dead. That exact
  // regression shipped once and this check passed. Count the tags.
  const tagProblems = [];
  for (const tag of ['style', 'script']) {
    const open = (html.match(new RegExp('<' + tag + '\\b', 'g')) || []).length;
    const close = (html.match(new RegExp('</' + tag + '>', 'g')) || []).length;
    if (open !== close) tagProblems.push(`<${tag}>: ${open} open vs ${close} close`);
  }
  // An opening tag immediately followed by another opening tag of the same name is the shape the
  // bad split left behind: `<script type="...">` then `<script src="...">`.
  if (/<script\b[^>]*>\s*<script\b/.test(html)) tagProblems.push('a <script> open tag is immediately followed by another');
  if (/<style\b[^>]*>\s*<(?:link|script|div|body)\b/.test(html)) tagProblems.push('a <style> open tag is immediately followed by markup');
  if (tagProblems.length) {
    errors.push(`shell/index.html is structurally broken: ${tagProblems.join('; ')} (the body parses as text, so nothing runs)`);
    return;
  }

  // Script order is load-bearing since the split: profile.js must run before shell.js
  // (its Module ENV initializer calls profileHome() at load time) and error-reporting.js
  // last (it assigns Module.onAbort at load time). Presence alone does not prove order,
  // so assert the exact relative sequence of the shell scripts in index.html.
  const expectedOrder = ['profile.js', 'asset-cache.js', 'ime-bridge.js', 'shell.js', 'boot.js', 'persistence.js', 'mod-installer.js', 'error-reporting.js'];
  const foundOrder = [...html.matchAll(/src="([a-z-]+\.js)"/g)].map(m => m[1]).filter(s => expectedOrder.includes(s));
  if (JSON.stringify(foundOrder) !== JSON.stringify(expectedOrder)) {
    errors.push(`shell/index.html script order is wrong: found [${foundOrder.join(', ')}], expected [${expectedOrder.join(', ')}] (load-time references between the scripts make this sequence load-bearing)`);
  } else {
    ok.push('shell script load order is the enforced sequence');
  }

  // The shell has no bundler, no types and no module system: a renamed element id is a
  // silent null deref, and a class renamed on one side is a silent style loss. The
  // identifiers in the three files are one contract, so assert it here.
  const jsText = fs.readFileSync(js, 'utf8') + '\n' + fs.readFileSync(assetCache, 'utf8') + '\n' + fs.readFileSync(imeBridge, 'utf8') + '\n' + fs.readFileSync(modInstaller, 'utf8') + '\n' + fs.readFileSync(errorReporting, 'utf8') + '\n' + fs.readFileSync(boot, 'utf8') + '\n' + fs.readFileSync(profile, 'utf8') + '\n' + fs.readFileSync(persistence, 'utf8');
  const cssText = fs.readFileSync(css, 'utf8');
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  const wanted = [...new Set([...jsText.matchAll(/getElementById\(\s*"([^"]+)"\s*\)/g)].map(m => m[1]))];
  const missing = wanted.filter(id => !ids.has(id));
  if (missing.length) {
    errors.push(`shell scripts dereference ids absent from shell/index.html: ${missing.join(', ')} (null deref at boot)`);
  }

  // A CSS id selector that matches nothing is a dead rule; colour literals are not ids.
  const cssIds = new Set([...cssText.matchAll(/(?:^|[\s,{}>])#([A-Za-z][A-Za-z0-9_-]{2,})/g)].map(m => m[1]));
  const cssHex = new Set([...cssText.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(m => m[0].slice(1).toLowerCase()));
  const deadCss = [...cssIds].filter(i => !ids.has(i) && !cssHex.has(i.toLowerCase()));
  if (deadCss.length) {
    errors.push(`shell.css styles ids absent from shell/index.html: ${deadCss.map(i => '#' + i).join(', ')}`);
  }

  const jsClasses = new Set([...jsText.matchAll(/className\s*=\s*"([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean));
  const cssClasses = new Set([...cssText.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)].map(m => m[1]));
  const orphanClasses = [...jsClasses].filter(c => !cssClasses.has(c));
  if (orphanClasses.length) {
    errors.push(`shell scripts apply classes shell.css does not style: ${orphanClasses.map(c => '.' + c).join(', ')}`);
  }

  // Classes written directly in index.html are part of the same contract (Font Awesome
  // fa-* classes belong to the CDN stylesheet, not shell.css, so they are exempt).
  const htmlClasses = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean));
  const unstyledHtml = [...htmlClasses].filter(c => !/^fa($|-)/.test(c) && !cssClasses.has(c));
  if (unstyledHtml.length) {
    errors.push(`shell/index.html applies classes shell.css does not style: ${unstyledHtml.map(c => '.' + c).join(', ')}`);
  }

  // The shell scripts share one global lexical scope in the browser, so a duplicate
  // top-level const/let across files is a parse-time SyntaxError that silently kills
  // the later file. Parsing the concatenation reproduces exactly that semantics.
  try {
    new vm.Script(jsText, { filename: 'shell-scripts-concatenated.js' });
    ok.push('shell scripts parse as one shared scope (no duplicate lexical declarations)');
  } catch (e) {
    errors.push(`shell scripts do not parse as one shared scope: ${String(e.message).split('\n')[0]}`);
  }

  // Every consumer that copies shell assets into a deployable directory must copy every
  // script index.html loads. build-local.sh was missed in rounds 31-36 and produced a
  // dead site (seven 404s); stage-site.sh is the CI twin of the same list.
  const coversAllScripts = (text) => text.includes('shell/*.js') || expectedOrder.every(f => text.includes(f));
  const localBuild = fs.existsSync(path.join(root, 'scripts/build-local.sh')) ? fs.readFileSync(path.join(root, 'scripts/build-local.sh'), 'utf8') : '';
  if (!coversAllScripts(localBuild)) {
    errors.push('scripts/build-local.sh does not copy every shell script index.html loads (local builds ship a dead page)');
  }
  const stageSite = fs.existsSync(path.join(root, 'ci/stage-site.sh')) ? fs.readFileSync(path.join(root, 'ci/stage-site.sh'), 'utf8') : '';
  if (!coversAllScripts(stageSite)) {
    errors.push('ci/stage-site.sh does not copy every shell script index.html loads');
  }

  if (!errors.length) {
    ok.push(`shell id/class contract holds (${wanted.length} ids, ${jsClasses.size} classes)`);
  }
}

function checkShellStorageKeys() {
  // The cache-name constants live in asset-cache.js since the split; the literal ban
  // scans every shell script so none can reintroduce a hand-copied cache name.
  const cachePath = path.join(root, 'shell/asset-cache.js');
  if (!fs.existsSync(cachePath)) return;
  const cacheJs = fs.readFileSync(cachePath, 'utf8');

  // Cache Storage names are versioned user-visible state: bump one and the cleanup/
  // rollback paths must still find the old buckets. That only holds if every cache
  // name family is declared once as a constant in asset-cache.js (bundle-v3 scheme
  // since the round-43 merge), not hand-copied as literals.
  const declaredValues = new Set();
  const declaredNames = new Set();
  for (const m of cacheJs.matchAll(/const ([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"([^"]+)"/g)) {
    if (m[2].startsWith('cdda-')) { declaredValues.add(m[2]); declaredNames.add(m[1]); }
  }
  if (declaredValues.size < 4) {
    errors.push(`shell/asset-cache.js: only ${declaredValues.size} declared cdda-* cache constants parsed (floor 4; guard would be vacuous)`);
    return;
  }
  for (const required of ['ASSET_BUNDLE_PREFIX', 'ASSET_META_CACHE']) {
    if (!declaredNames.has(required)) {
      errors.push(`shell/asset-cache.js: ${required} is not declared (bundle cache scheme anchor missing)`);
      return;
    }
  }

  // Any cdda-* cache-name literal that is not a declared constant's own declaration
  // line is a hand-copied literal: that is the precise bug class (an inline
  // "cdda-assets-v1" that silently stops matching when the constant is renamed).
  const offenders = new Set();
  const scanForCacheLiterals = (text, isDeclFile) => {
    let inBlockComment = false;
    for (const line of text.split(/\r?\n/)) {
      if (inBlockComment) {
        if (line.includes('*/')) inBlockComment = false;
        continue;
      }
      if (line.includes('/*') && !line.includes('*/')) { inBlockComment = true; continue; }
      const isConstDecl = isDeclFile && /^\s*const\s+[A-Za-z_][A-Za-z0-9_]*\s*=\s*"/.test(line);
      for (const m of line.matchAll(/"([a-z][a-z0-9_-]{3,})"/g)) {
        const lit = m[1];
        if (!lit.startsWith('cdda-')) continue;
        if (isConstDecl && declaredValues.has(lit)) continue;
        offenders.add(lit);
      }
    }
  };
  for (const f of fs.readdirSync(path.join(root, 'shell')).filter(x => x.endsWith('.js')).sort()) {
    scanForCacheLiterals(fs.readFileSync(path.join(root, 'shell', f), 'utf8'), f === 'asset-cache.js');
  }
  if (offenders.size) {
    errors.push(`shell scripts hardcode cache-name literals instead of using the declared cache constants: ${[...offenders].join(', ')}`);
    return;
  }
  ok.push(`shell cache names are declared once (${[...declaredValues].sort().join(', ')})`);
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

function checkLocalActionRefs() {
  const wfPath = path.join(root, '.github/workflows/build-and-release.yml');
  if (!fs.existsSync(wfPath)) return;
  const s = fs.readFileSync(wfPath, 'utf8');
  const refs = new Set([...s.matchAll(/uses:\s*\.\/(\S+)/g)].map(m => m[1]));
  for (const ref of refs) {
    const p = path.join(root, ref, 'action.yml');
    if (!fs.existsSync(p)) errors.push(`local action ref not found: ./${ref}`);
    else ok.push(`local action ref resolves: ${ref}`);
  }
  // A typo in a `with:` key silently takes the input default, so presence of
  // the action file is not enough: every passed key must be a declared input.
  const inputsOf = (dir) => {
    const p = path.join(root, dir, 'action.yml');
    if (!fs.existsSync(p)) return null;
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    const keys = new Set();
    let inInputs = false;
    let inputIndent = 0;
    for (const l of lines) {
      const im = l.match(/^(\s*)inputs:\s*$/);
      if (im) { inInputs = true; inputIndent = im[1].length; continue; }
      if (!inInputs || /^\s*$/.test(l) || /^\s*#/.test(l)) continue;
      const ind = l.match(/^\s*/)[0].length;
      if (ind <= inputIndent) break;
      const km = l.match(/^\s+([A-Za-z0-9_-]+):\s*$/);
      if (km && ind === inputIndent + 2) keys.add(km[1]);
    }
    return keys;
  };
  const wfLines = s.split(/\r?\n/);
  let checkedWith = 0;
  for (let i = 0; i < wfLines.length; i++) {
    const um = wfLines[i].match(/^(\s*)uses:\s*\.\/(\S+)\s*$/);
    if (!um) continue;
    const usesIndent = um[1].length;
    const declared = inputsOf(um[2]);
    if (!declared) continue;
    for (let j = i + 1; j < wfLines.length; j++) {
      const l = wfLines[j];
      if (/^\s*$/.test(l) || /^\s*#/.test(l)) continue;
      const ind = l.match(/^\s*/)[0].length;
      // `with:` is a sibling key of `uses:` in the step mapping (same indent);
      // only a line dedented past the step-key level ends this step.
      if (ind < usesIndent) break;
      const wm = l.match(/^(\s*)with:\s*$/);
      if (!wm) continue;
      const withIndent = wm[1].length;
      checkedWith++;
      for (let k = j + 1; k < wfLines.length; k++) {
        const l2 = wfLines[k];
        if (/^\s*$/.test(l2) || /^\s*#/.test(l2)) continue;
        const ind2 = l2.match(/^\s*/)[0].length;
        if (ind2 <= withIndent) break;
        const km = l2.match(/^\s+([A-Za-z0-9_-]+):/);
        if (km && ind2 === withIndent + 2 && !declared.has(km[1])) errors.push(`workflow passes undeclared input '${km[1]}' to ./${um[2]} (declared: ${[...declared].join(', ') || 'none'})`);
      }
      break;
    }
  }
  if (!errors.length && checkedWith === 0) errors.push('local action with: inputs: none parsed (guard would be vacuous)');
  else if (!errors.length) ok.push(`workflow with: inputs all declared (${checkedWith} call sites)`);
}

function declaredList(text, key) {
  // Collect keys directly under a top-level block (env:/ or on.workflow_dispatch.inputs:/).
  const lines = text.split(/\r?\n/);
  const out = new Set();
  let start = -1;
  let indent = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(new RegExp(`^(\\s*)${key}:\\s*$`));
    if (m) { start = i; indent = m[1].length; break; }
  }
  if (start < 0) return out;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const ind = line.match(/^(\s*)/)[1].length;
    if (ind <= indent) break;
    const km = line.match(/^(\s*)([A-Za-z0-9_-]+):/);
    if (km && km[1].length === indent + 2) out.add(km[2]);
  }
  return out;
}

function checkWorkflowReferences() {
  const wf = '.github/workflows/build-and-release.yml';
  const wfPath = path.join(root, wf);
  if (!fs.existsSync(wfPath)) return;
  const s = fs.readFileSync(wfPath, 'utf8');

  const envKeys = declaredList(s, 'env');
  const inputsKeys = declaredList(s, 'inputs');

  const used = { env: new Set(), inputs: new Set() };
  for (const m of s.matchAll(/\$\{\{\s*(env|inputs)\.([A-Za-z0-9_]+)/g)) used[m[1]].add(m[2]);

  for (const k of used.env) {
    if (!envKeys.has(k)) errors.push(`${wf}: env.${k} is referenced but not declared under env:`);
  }
  for (const k of used.inputs) {
    if (!inputsKeys.has(k)) errors.push(`${wf}: inputs.${k} is referenced but not declared under workflow_dispatch.inputs:`);
  }
  ok.push(`workflow env refs declared (${used.env.size})`);
  ok.push(`workflow input refs declared (${used.inputs.size})`);
}

function listSourceFiles(relDirs, exts) {
  const out = [];
  const walk = (rel) => {
    const p = path.join(root, rel);
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) {
      for (const e of fs.readdirSync(p)) walk(rel + '/' + e);
      return;
    }
    if (exts.some(x => rel.endsWith(x))) out.push(rel);
  };
  relDirs.forEach(walk);
  return out.sort();
}

function checkConfigOwnership() {
  const docPath = path.join(root, 'docs/architecture/CONFIG_OWNERSHIP.md');
  if (!fs.existsSync(docPath)) {
    errors.push('missing docs/architecture/CONFIG_OWNERSHIP.md (declares config owners)');
    return;
  }
  const doc = fs.readFileSync(docPath, 'utf8');
  const declared = new Map();
  for (const line of doc.split(/\r?\n/)) {
    if (!line.startsWith('| `')) continue;
    const cells = line.split('|').map(c => c.trim());
    const key = (cells[1] || '').replace(/`/g, '').trim();
    const owner = (cells[2] || '').replace(/`/g, '').trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
    if (!owner || owner.includes(' ') || owner.includes('(')) continue;
    if (!declared.has(key)) declared.set(key, new Set());
    declared.get(key).add(owner);
  }
  if (!declared.size) { errors.push('CONFIG_OWNERSHIP.md: no config rows parsed (guard would be vacuous)'); return; }

  const scanFiles = listSourceFiles(['ci', 'scripts', 'shell', '.github'], ['.sh', '.mjs', '.js', '.yml', '.html']);
  const found = new Map();
  for (const f of scanFiles) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of s.matchAll(/\bCDDA_[A-Z0-9_]+\b/g)) {
      if (!found.has(m[0])) found.set(m[0], new Set());
      found.get(m[0]).add(f);
    }
  }

  for (const [key, owners] of declared) {
    for (const owner of owners) {
      const p = path.join(root, owner);
      if (!fs.existsSync(p)) { errors.push(`CONFIG_OWNERSHIP.md: owner path missing: ${owner} (${key})`); continue; }
      if (fs.statSync(p).isFile() && !fs.readFileSync(p, 'utf8').includes(key)) {
        errors.push(`CONFIG_OWNERSHIP.md: ${owner} no longer declares ${key}`);
      }
    }
  }
  for (const key of found.keys()) {
    if (!declared.has(key)) errors.push(`config key not declared in CONFIG_OWNERSHIP.md: ${key}`);
  }
  // Mirrored env defaults: standalone entrypoints cannot read workflow YAML,
  // so they keep fallback defaults. Equality with the workflow/composite
  // declaration is asserted (same pattern as checkUpstreamRevisionSSOT)
  // so a bump in one place fails until the rest match. The workflow always
  // passes explicit values to the composites, so behaviour is unaffected.
  const readRel = (r) => { const p = path.join(root, r); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null; };
  const grab = (text, re) => { const m = text ? text.match(re) : null; return m ? m[1] : null; };
  const defaultsChecked = [];
  const eqDefault = (label, a, b) => {
    if (a === null || b === null) { errors.push(`env default drift: could not parse ${label} (workflow=${a}, mirror=${b})`); return; }
    defaultsChecked.push(label);
    if (a !== b) errors.push(`env default drifted: ${label}: ${a} vs ${b}`);
  };
  const wfText = readRel('.github/workflows/build-and-release.yml');
  eqDefault('emsdk version (workflow vs build-local)',
    grab(wfText, /CDDA_EMSDK_VERSION:[^\n]*\|\|\s*'([^']+)'/),
    grab(readRel('scripts/build-local.sh'), /EMSDK_VERSION="\$\{EMSDK_VERSION:-([^}]+)\}"/));
  const wfBackend = grab(wfText, /runtime_backend:[\s\S]*?default:\s*"?([\w-]+)"?/);
  eqDefault('runtime backend (workflow vs setup-toolchain)', wfBackend,
    grab(readRel('.github/actions/setup-toolchain/action.yml'), /runtime-backend:[\s\S]*?default:\s*"?([\w-]+)"?/));
  eqDefault('runtime backend (workflow vs tune-makefile)', wfBackend,
    grab(readRel('ci/tune-makefile.sh'), /CDDA_RUNTIME_BACKEND="\$\{CDDA_RUNTIME_BACKEND:-([^}]+)\}"/));
  const wfLinkOpt = grab(wfText, /link_opt:[\s\S]*?default:\s*"?(\S+?)"?\s*$/m);
  eqDefault('link opt (workflow vs prepare-cdda-source)', wfLinkOpt,
    grab(readRel('.github/actions/prepare-cdda-source/action.yml'), /link-opt:[\s\S]*?default:\s*"?(\S+?)"?\s*$/m));
  eqDefault('link opt (workflow vs tune-makefile)', wfLinkOpt,
    grab(readRel('ci/tune-makefile.sh'), /CDDA_LINK_OPT="\$\{CDDA_LINK_OPT:-([^}]+)\}"/));
  eqDefault('link opt (workflow vs build-local)', wfLinkOpt,
    grab(readRel('scripts/build-local.sh'), /CDDA_LINK_OPT="\$\{CDDA_LINK_OPT:-([^}]+)\}"/));
  eqDefault('link opt (workflow vs link.sh)', wfLinkOpt,
    grab(readRel('ci/link.sh'), /CDDA_LINK_OPT:-(\w+)/));
  eqDefault('link opt (workflow vs link-fingerprint.sh)', wfLinkOpt,
    grab(readRel('ci/link-fingerprint.sh'), /CDDA_LINK_OPT:-(\w+)/));
  eqDefault('ccache max size (ccache-setup vs configure-ccache)',
    grab(readRel('.github/actions/ccache-setup/action.yml'), /max-size:[\s\S]*?default:\s*"?(\S+?)"?\s*$/m),
    grab(readRel('ci/configure-ccache.sh'), /CCACHE_MAX_SIZE:-([^}]+)/));
  if (defaultsChecked.length < 8) errors.push(`only ${defaultsChecked.length} env defaults equality-checked (floor 8; guard would be vacuous)`);
  if (!errors.length) ok.push(`config ownership declared (${declared.size} keys, ${found.size} in source)`);
}

function checkUpstreamRevisionSSOT() {
  const wf = '.github/workflows/build-and-release.yml';
  const wfPath = path.join(root, wf);
  if (!fs.existsSync(wfPath)) return;
  const wfText = fs.readFileSync(wfPath, 'utf8');
  if (!/^\s*CDDA_UPSTREAM_REF:"?\s*$/m.test(wfText) && !/CDDA_UPSTREAM_REF:/.test(wfText)) {
    errors.push(`${wf}: CDDA_UPSTREAM_REF is not declared (upstream revision SSOT missing)`);
  }
  if (!/CDDA_UPSTREAM_REPO:/.test(wfText)) {
    errors.push(`${wf}: CDDA_UPSTREAM_REPO is not declared (upstream repository SSOT missing)`);
  }

  // A standalone entrypoint cannot read workflow YAML, so build-local.sh keeps a
  // fallback default. Requiring it to equal the workflow env makes the two a single
  // fact in practice: a bump in one place fails until the other matches.
  const localPath = path.join(root, 'scripts/build-local.sh');
  if (fs.existsSync(localPath)) {
    const local = fs.readFileSync(localPath, 'utf8');
    const m = local.match(/CDDA_TAG="\$\{CDDA_TAG:-([^}]+)\}"/);
    const wfRef = wfText.match(/^\s*CDDA_UPSTREAM_REF:\s*(\S+)\s*$/m);
    if (m && wfRef && m[1].replace(/["']/g, '') !== wfRef[1].replace(/["']/g, '')) {
      errors.push(`upstream ref drifted: workflow CDDA_UPSTREAM_REF=${wfRef[1]} vs scripts/build-local.sh CDDA_TAG default=${m[1]}`);
    }
  }

  // No file may hardcode the upstream owner/repo or a literal CDDA ref again.
  // A default-value assignment (`CDDA_UPSTREAM_REPO=...`) is the sanctioned way for a
  // standalone entrypoint to fall back where workflow env is unavailable.
  const scan = listSourceFiles(['.github', 'ci', 'scripts'], ['.yml', '.sh', '.mjs']);
  for (const f of scan) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    for (const line of s.split(/\r?\n/)) {
      const t = line.trim();
      if (t.startsWith('#')) continue;
      if (/^CDDA_UPSTREAM_REPO=/.test(t)) continue;
      if (/CleverRaven\/Cataclysm-DDA/.test(line) && !f.endsWith(wf) && !/^\s*CDDA_UPSTREAM_REPO\s*:/.test(line)) {
        errors.push(`upstream repo hardcoded in ${f} — use CDDA_UPSTREAM_REPO: ${t}`);
      }
      if (/^\s*(ref|--branch)\s*:?\s*["']?0\.I["']?\s*$/.test(line) || /--branch\s+["']?0\.I["']?/.test(line)) {
        errors.push(`upstream ref hardcoded in ${f} — use CDDA_UPSTREAM_REF: ${t}`);
      }
    }
  }
  // A second workflow may declare the same upstream identity in its own env block
  // (runtime-regression.yml); that is a second declaration site, so equality with
  // build-and-release.yml is enforced instead of banning the literal outright.
  const rrPath = path.join(root, '.github/workflows/runtime-regression.yml');
  if (fs.existsSync(rrPath)) {
    const rrText = fs.readFileSync(rrPath, 'utf8');
    const rrRepo = rrText.match(/^\s*CDDA_UPSTREAM_REPO:\s*(\S+)\s*$/m);
    const rrRef = rrText.match(/^\s*CDDA_UPSTREAM_REF:\s*(\S+)\s*$/m);
    const wfRepo = wfText.match(/^\s*CDDA_UPSTREAM_REPO:\s*(\S+)\s*$/m);
    const wfRefNow = wfText.match(/^\s*CDDA_UPSTREAM_REF:\s*(\S+)\s*$/m);
    if (rrRepo && wfRepo && rrRepo[1] !== wfRepo[1]) errors.push(`upstream repo drifted: runtime-regression.yml CDDA_UPSTREAM_REPO=${rrRepo[1]} vs build-and-release.yml=${wfRepo[1]}`);
    if (rrRef && wfRefNow && rrRef[1] !== wfRefNow[1]) errors.push(`upstream ref drifted: runtime-regression.yml CDDA_UPSTREAM_REF=${rrRef[1]} vs build-and-release.yml=${wfRefNow[1]}`);
  }
  if (!errors.length) ok.push('upstream revision declared once (CDDA_UPSTREAM_REPO/REF)');
}

function checkCddaSourcePrecondition() {
  const helper = path.join(root, 'ci/require-cdda-source.sh');
  if (!fs.existsSync(helper)) {
    errors.push('missing ci/require-cdda-source.sh (shared CDDA source-tree precondition)');
    return;
  }
  const helperText = fs.readFileSync(helper, 'utf8');
  if (!/cdda_require_source\s*\(\)/.test(helperText)) {
    errors.push('ci/require-cdda-source.sh: cdda_require_source() not defined');
    return;
  }

  const scripts = listSourceFiles(['ci'], ['.sh']).filter(f => !f.endsWith('require-cdda-source.sh'));
  let users = 0;
  for (const f of scripts) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    if (/if \[ ! -f Makefile \]/.test(s)) {
      errors.push(`${f}: re-inlined the CDDA source-tree check — use ci/require-cdda-source.sh`);
    }
    if (s.includes('cdda_require_source')) users++;
  }
  if (users < 7) errors.push(`only ${users} ci scripts use require-cdda-source.sh (expected >= 7)`);
  if (!errors.length) ok.push(`CDDA source precondition shared (${users} scripts, no copies)`);
}

function checkBenchRunnerSingle() {
  const dir = path.join(root, 'bench');
  if (!fs.existsSync(dir)) return;
  const runners = fs.readdirSync(dir).filter(f => /^run-bench.*\.js$/.test(f));
  if (runners.length !== 1 || runners[0] !== 'run-bench.js') {
    errors.push(`bench runners must be exactly ['run-bench.js'], found [${runners.join(', ')}] — one implementation, --all for full log`);
    return;
  }
  const sh = path.join(dir, 'run-all.sh');
  if (fs.existsSync(sh)) {
    const s = fs.readFileSync(sh, 'utf8');
    const bad = s.split(/\r?\n/).filter(l => /node\s+run-bench(?!\.js)/.test(l));
    if (bad.length) errors.push(`bench/run-all.sh calls a deleted runner: ${bad[0].trim()}`);
  }
  ok.push('bench runner is single (run-bench.js, --all for full log)');
}

function checkArchitectureMapPaths() {
  const doc = path.join(root, 'docs/architecture/CURRENT_STATE.md');
  if (!fs.existsSync(doc)) {
    errors.push('missing docs/architecture/CURRENT_STATE.md (live ownership map)');
    return;
  }
  const text = fs.readFileSync(doc, 'utf8');
  // Ownership table and dependency diagram both name repo paths; a rename must update them.
  const checked = new Set();
  for (const m of text.matchAll(/`((?:\.github|ci|scripts|shell|bench|patches|docs|dist|manual|mods)\/[^`\s]+)`/g)) {
    const ref = m[1].replace(/[.,;:)]+$/, '');
    if (checked.has(ref)) continue;
    checked.add(ref);
    if (ref.includes('<') || ref.includes('{') || ref.includes('*') || ref.endsWith('/')) continue;
    if (!fs.existsSync(path.join(root, ref))) {
      errors.push(`CURRENT_STATE.md names a path that does not exist: ${ref}`);
    }
  }
  if (!checked.size) errors.push('CURRENT_STATE.md: no repo paths parsed (map guard would be vacuous)');

  // The "Enforced by" column names a guard function per row. A renamed guard would leave the
  // table pointing at a function that no longer exists -- the table would still read as enforced.
  const self = fs.readFileSync(path.join(root, 'scripts/verify-static.mjs'), 'utf8');
  const defined = new Set([...self.matchAll(/^function (check\w+)/gm)].map(m => m[1]));
  const wired = new Set([...self.matchAll(/^(check\w+)\(\);/gm)].map(m => m[1]));
  const namedGuards = new Set();
  for (const m of text.matchAll(/`(check\w+)`/g)) namedGuards.add(m[1]);
  const ghost = [...namedGuards].filter(g => !defined.has(g));
  if (ghost.length) errors.push(`CURRENT_STATE.md cites guards that do not exist: ${ghost.join(', ')}`);
  const unwired = [...namedGuards].filter(g => defined.has(g) && !wired.has(g));
  if (unwired.length) errors.push(`CURRENT_STATE.md cites guards that are defined but never called: ${unwired.join(', ')}`);
  if (namedGuards.size < 5) {
    errors.push(`CURRENT_STATE.md: only ${namedGuards.size} guards cited (ownership table guard check would be vacuous)`);
  }
  // The other direction: a guard the table does not mention is an enforced concern with no owner row,
  // i.e. a rule that exists only in code. Naming it here is what makes the table a map of the system.
  const uncited = [...defined].filter(g => !namedGuards.has(g));
  if (uncited.length) {
    errors.push(`CURRENT_STATE.md ownership table has no row for: ${uncited.join(', ')}`);
  }

  if (!errors.length) ok.push(`architecture map paths and guard names all resolve (${checked.size} paths, ${namedGuards.size} guards)`);
}

function checkAdrIndex() {
  const dir = path.join(root, 'docs/adr');
  const readme = path.join(dir, 'README.md');
  if (!fs.existsSync(dir) || !fs.existsSync(readme)) return;
  const files = fs.readdirSync(dir).filter(f => /^\d{4}-.*\.md$/.test(f)).sort();
  const index = fs.readFileSync(readme, 'utf8');

  const missing = [];
  for (const f of files) {
    const id = 'ADR-' + f.slice(0, 4);
    if (!index.includes(id)) missing.push(f);
  }
  if (missing.length) {
    errors.push(`docs/adr/README.md index is missing: ${missing.join(', ')} (an unindexed ADR is invisible to the next agent)`);
    return;
  }

  // The reverse direction: an index row pointing at a file that was renamed or deleted.
  const rows = [...index.matchAll(/^\|\s*(ADR-\d{4})\s*\|/gm)].map(m => m[1]);
  const known = new Set(files.map(f => 'ADR-' + f.slice(0, 4)));
  const stale = rows.filter(r => !known.has(r));
  if (stale.length) {
    errors.push(`docs/adr/README.md indexes ADRs with no file: ${stale.join(', ')}`);
    return;
  }
  ok.push(`ADR index matches files (${files.length} decisions)`);
}

function checkLayering() {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const list = (dir) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)) : []);

  // A source line is a dependency; a comment mentioning a path is not.
  const isComment = (line) => /^\s*#/.test(line);

  // --- 1. ci/ must not depend on scripts/ (scripts are entrypoints, ci is the library) ---
  const ciSh = list('ci').filter(f => f.endsWith('.sh'));
  for (const f of ciSh) {
    read('ci/' + f).split(/\r?\n/).forEach((line, i) => {
      if (isComment(line)) return;
      if (/(?:^|\s)(?:\.|source)\s+[^\n]*\bscripts\//.test(line)) {
        errors.push(`layering: ci/${f}:${i + 1} sources from scripts/ — ci/ must not depend on entrypoints`);
      }
    });
  }

  // --- 2. shell/ is standalone: it may not reference ci/ or scripts/ at all ---
  // Comments mention paths legitimately ("see ci/progress.sh"), so strip comment syntax
  // first — otherwise the check fires on documentation and gets suppressed by the next agent.
  const stripComments = (text, kind) => {
    let t = text;
    if (kind === 'html') t = t.replace(/<!--[\s\S]*?-->/g, '');
    else t = t.replace(/\/\*[\s\S]*?\*\//g, '');
    if (kind === 'js') t = t.split(/\r?\n/).map(l => (/^\s*\/\//.test(l) ? '' : l)).join('\n');
    return t;
  };
  for (const f of list('shell')) {
    if (!/\.(html|js|css)$/.test(f)) continue;
    const kind = f.endsWith('.html') ? 'html' : f.endsWith('.js') ? 'js' : 'css';
    const lines = stripComments(read('shell/' + f), kind).split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/(?:^|["'(\s=])(?:ci|scripts)\/[A-Za-z0-9_.-]+\.(?:sh|mjs|js)\b/.test(line)) {
        errors.push(`layering: shell/${f}:${i + 1} references a ci/ or scripts/ path — the browser runtime is standalone`);
      }
    });
  }

  // --- 3. bench/ may read shell/ (the code under test) but never ci/ build scripts ---
  for (const f of list('bench')) {
    if (!/\.(js|mjs)$/.test(f)) continue;
    read('bench/' + f).split(/\r?\n/).forEach((line, i) => {
      if (isComment(line)) return;
      if (/(?:require\s*\(|from\s+)['"][^'"]*\bci\//.test(line)) {
        errors.push(`layering: bench/${f}:${i + 1} requires from ci/ — bench must not depend on build scripts`);
      }
    });
  }

  // --- 4. the sourced-helper graph inside ci/ must be acyclic ---
  const edges = [];
  for (const f of ciSh) {
    const lines = read('ci/' + f).split(/\r?\n/);
    for (const g of ciSh) {
      if (g === f) continue;
      const re = new RegExp('^(?!\\s*#).*?(?:^|\\s)(?:\\.|source)\\s+[^\\n]*' + g.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (lines.some(l => re.test(l))) edges.push([f, g]);
    }
  }
  const adj = new Map();
  for (const [a, b] of edges) {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a).push(b);
  }
  const mark = new Map();
  const cycles = [];
  const walk = (n, stack) => {
    mark.set(n, 1);
    stack.push(n);
    for (const m of adj.get(n) || []) {
      if (mark.get(m) === 1) {
        const at = stack.indexOf(m);
        cycles.push([...stack.slice(at), m].join(' -> '));
      } else if (!mark.get(m)) {
        walk(m, [...stack]);
      }
    }
    mark.set(n, 2);
  };
  for (const n of adj.keys()) if (!mark.get(n)) walk(n, []);
  for (const c of cycles) errors.push(`layering: ci/ sourced-helper cycle: ${c}`);

  // Guard against the check silently passing because it parsed nothing.
  if (edges.length < 10) {
    errors.push(`layering: expected >= 10 ci/ source edges, found ${edges.length} (check would be vacuous)`);
    return;
  }
  if (!errors.length) ok.push(`layering holds (${ciSh.length} ci scripts, ${edges.length} source edges, 0 cycles)`);
}

function checkWorkflowScriptPaths() {
  const wfRel = '.github/workflows/build-and-release.yml';
  if (!fs.existsSync(path.join(root, wfRel))) return;

  // Job steps run with a working-directory that is often inside the CDDA checkout, so a script is
  // referenced as "./ci/x.sh" or "../ci/x.sh" -- not repo-relative. Resolve by basename in the
  // owning directory. Nothing else in the repo exercises these paths; only CI does.
  const re = /(?:^|[\s"'=(])(?:\.\.?\/)*(ci|scripts|shell)\/([A-Za-z0-9_.-]+\.(?:sh|mjs|js|css|html|py))/g;
  const sources = [['workflow', fs.readFileSync(path.join(root, wfRel), 'utf8')]];
  const actDir = path.join(root, '.github/actions');
  if (fs.existsSync(actDir)) {
    for (const d of fs.readdirSync(actDir)) {
      const p = path.join(actDir, d, 'action.yml');
      if (fs.existsSync(p)) sources.push([`action:${d}`, fs.readFileSync(p, 'utf8')]);
    }
  }

  const refs = new Map();
  for (const [where, text] of sources) {
    for (const m of text.matchAll(re)) {
      const rel = `${m[1]}/${m[2]}`;
      if (!refs.has(rel)) refs.set(rel, new Set());
      refs.get(rel).add(where);
    }
  }

  const missing = [];
  for (const rel of refs.keys()) {
    if (!fs.existsSync(path.join(root, rel))) missing.push(rel);
  }
  if (missing.length) {
    errors.push(`workflow/actions reference script paths that do not exist: ${missing.join(', ')}`);
    return;
  }
  if (refs.size < 10) {
    errors.push(`workflow script refs: parsed only ${refs.size} (expected >= 10; guard would be vacuous)`);
    return;
  }
  ok.push(`workflow + action script paths all resolve (${refs.size} referenced)`);
}

function checkBridgeContract() {
  const docPath = path.join(root, 'docs/architecture/CONFIG_OWNERSHIP.md');
  const shPath = path.join(root, 'ci/apply-patches.sh');
  if (!fs.existsSync(docPath) || !fs.existsSync(shPath)) return;

  const doc = fs.readFileSync(docPath, 'utf8');
  const section = doc.split('## Shell ↔ C++ bridge contract')[1];
  if (!section) {
    errors.push('CONFIG_OWNERSHIP.md: shell/C++ bridge contract section not found (guard would be vacuous)');
    return;
  }
  const bridge = section.split(/\n## /)[0];
  const keys = [...bridge.matchAll(/^\|\s*`([A-Za-z_][A-Za-z0-9_]*)`/gm)].map(m => m[1]);
  if (keys.length < 5) {
    errors.push(`CONFIG_OWNERSHIP.md: only ${keys.length} bridge keys parsed (expected >= 5)`);
    return;
  }

  const sh = fs.readFileSync(shPath, 'utf8');
  const greps = [...sh.matchAll(/^grep -q "([^"]+)"/gm)].map(m => m[1]);

  // The doc states that apply-patches.sh greps both sides, so every declared name must be
  // asserted after patching. This is the only place these names are checked: the shell side is
  // untyped JS and the patched upstream source is not present in this repo.
  const unverified = keys.filter(k => !greps.some(g => g.includes(k)));
  if (unverified.length) {
    errors.push(`CONFIG_OWNERSHIP.md declares bridge names that ci/apply-patches.sh never greps: ${unverified.join(', ')}`);
    return;
  }
  ok.push(`bridge contract verified after patching (${keys.length} names)`);
}

function checkSelfDirResolution() {
  const scripts = collectBashFiles();
  // Anti-vacuity floor: if the walk stops finding scripts, the rule above silently stops applying.
  const FLOOR = 10;
  if (scripts.length < FLOOR) {
    errors.push(`self-directory resolution: only ${scripts.length} shell scripts found (floor ${FLOOR})`);
    return;
  }

  const offenders = [];
  const declarations = new Map();
  for (const f of scripts) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      // "$0" is the caller's path once a script is sourced, so a directory derived from it
      // silently points at the wrong tree. BASH_SOURCE[0] is always the file's own path.
      if (/dirname\s+"?\$0"?/.test(line) || /dirname\s+"?\{?\$0\}?"?/.test(line)) {
        offenders.push(`${f}:${i + 1} derives its directory from $0 (use ${'${BASH_SOURCE[0]}'})`);
      }
      if (/^\s*SCRIPT_DIR=/.test(line)) {
        if (!/BASH_SOURCE\[0\]/.test(line)) {
          offenders.push(`${f}:${i + 1} declares SCRIPT_DIR without BASH_SOURCE[0]`);
        }
        declarations.set(f, i);
      }
      // One spelling of the concept, not one per author.
      if (/^\s*script_dir=/.test(line)) {
        offenders.push(`${f}:${i + 1} declares lowercase script_dir (use SCRIPT_DIR)`);
      }
    });
  }

  if (offenders.length) {
    errors.push(`self-directory resolution: ${offenders.join('; ')}`);
    return;
  }
  ok.push(`self-directory resolution is BASH_SOURCE-based (${scripts.length} scripts, ${declarations.size} declare SCRIPT_DIR)`);
}

function checkProfilePathSSOT() {
  // The per-player save root is "/home/<profile>/.cataclysm-dda". It was hand-built in five
  // places with three different defaults ("web_user", none, and a hardcoded "/home/web_user"),
  // so changing the default name or the directory layout meant finding all five. Both are now
  // declared once; this keeps a sixth copy from appearing.
  // The declarations live in profile.js since round 36, but consumers are split across
  // shell scripts (modRoot in mod-installer.js, export in boot.js, Module ENV in
  // shell.js), so the ban scans them all and the use-count pools them. Only profile.js
  // may hold the declaration literals.
  const scanFiles = [
    { p: path.join(root, 'shell/profile.js'), label: 'shell/profile.js', allowDecls: true },
    { p: path.join(root, 'shell/shell.js'), label: 'shell.js', allowDecls: false },
    { p: path.join(root, 'shell/mod-installer.js'), label: 'shell/mod-installer.js', allowDecls: false },
    { p: path.join(root, 'shell/boot.js'), label: 'shell/boot.js', allowDecls: false },
    { p: path.join(root, 'shell/persistence.js'), label: 'shell/persistence.js', allowDecls: false },
  ].filter(f => fs.existsSync(f.p));
  if (!scanFiles.length) return;
  const texts = scanFiles.map(f => ({ ...f, text: fs.readFileSync(f.p, 'utf8') }));

  const FLOOR = 4;
  const combined = texts.map(t => t.text).join('\n');
  const helperUses = (combined.match(/profile(?:Home|SaveRoot)\(/g) || []).length;
  if (helperUses < FLOOR) {
    errors.push(`profile path SSOT: only ${helperUses} uses of profileHome/profileSaveRoot (floor ${FLOOR})`);
    return;
  }

  const offenders = [];
  for (const { text, label, allowDecls } of texts) {
    let inBlockComment = false;
    text.split(/\r?\n/).forEach((line, i) => {
      // Track block comments across lines: a doc comment mentioning the path is not a re-derivation.
      if (inBlockComment) { if (line.includes('*/')) inBlockComment = false; return; }
      if (/^\s*\/\*/.test(line) && !line.includes('*/')) { inBlockComment = true; return; }
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      // Only two places may hold these literals: the constant declarations, and profileHome's own
      // definition, which owns the "/home/" prefix. profileSaveRoot is deliberately NOT exempt, so
      // a literal reappearing there is still caught.
      const isConstDecl = allowDecls && /const (?:PROFILE_DEFAULT|SAVE_DIR)\s*=/.test(line);
      const isHomeDef = allowDecls && /function profileHome\s*\(/.test(line);
      if (isConstDecl || isHomeDef) return;
      // Any literal "/home/" outside the helper definition is a re-derived save root.
      if (/["'`]\/home\//.test(line)) {
        offenders.push(`${label}:${i + 1} builds a home path by hand (use profileHome/profileSaveRoot)`);
      }
      // The default profile name must live in exactly one constant.
      if (/"web_user"/.test(line)) {
        offenders.push(`${label}:${i + 1} hardcodes the default profile name (use PROFILE_DEFAULT)`);
      }
      // The save directory name must live in exactly one constant.
      if (/["'`][^"'`]*\/\.cataclysm-dda/.test(line)) {
        offenders.push(`${label}:${i + 1} hardcodes the save directory name (use SAVE_DIR)`);
      }
    });
  }

  if (offenders.length) {
    errors.push(`profile path SSOT violated: ${offenders.join('; ')}`);
    return;
  }
  ok.push(`profile save path declared once (${helperUses} helper uses, no hand-built paths)`);
}

function checkAssetNameSSOT() {
  // The Emscripten output base name is declared by the build in ci/make-args.sh
  // (CDDA_TARGET_JS/_WASM/_DATA/_DATA_JS) and mirrored by the runtime in
  // shell/asset-cache.js.
  // Both sides were bare literals at many call sites, so renaming the target meant
  // hunting them all — and a rename on only one side ships a page that fetches files
  // the build never produced. Declared once per side, equality enforced; the staging
  // consumers (prepare-data/prepare-bundle/stage-site) must use the declarations, and
  // every asset token in the workflow must be one of the four derived names.
  const cachePath = path.join(root, 'shell/asset-cache.js');
  const jsPath = path.join(root, 'shell/shell.js');
  const bootPath = path.join(root, 'shell/boot.js');
  const mkPath = path.join(root, 'ci/make-args.sh');
  if (!fs.existsSync(cachePath) || !fs.existsSync(mkPath)) return;
  const cacheJs = fs.readFileSync(cachePath, 'utf8');
  const js = fs.existsSync(jsPath) ? fs.readFileSync(jsPath, 'utf8') : '';
  const bootJs = fs.existsSync(bootPath) ? fs.readFileSync(bootPath, 'utf8') : '';
  const combined = cacheJs + '\n' + js + '\n' + bootJs;
  const mk = fs.readFileSync(mkPath, 'utf8');

  const baseDecl = cacheJs.match(/const ASSET_BASE\s*=\s*"([^"]+)"/);
  const wasmDecl = /const ASSET_WASM\s*=\s*ASSET_BASE\s*\+\s*"\.wasm"/.test(cacheJs);
  const wasmJspiDecl = /const ASSET_WASM_JSPI\s*=\s*ASSET_BASE\s*\+\s*"-jspi\.wasm"/.test(cacheJs);
  const dataDecl = /const ASSET_DATA\s*=\s*ASSET_BASE\s*\+\s*"\.data"/.test(cacheJs);
  if (!baseDecl || !wasmDecl || !wasmJspiDecl || !dataDecl) {
    errors.push('asset base name: shell/asset-cache.js must declare ASSET_BASE and derive ASSET_WASM/ASSET_WASM_JSPI/ASSET_DATA from it');
    return;
  }
  const base = baseDecl[1];

  for (const [name, floor] of [['ASSET_BASE', 3], ['ASSET_WASM', 3], ['ASSET_DATA', 3]]) {
    const uses = (combined.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length;
    if (uses < floor) {
      errors.push(`asset base name: ${name} appears ${uses}x (floor ${floor}); the declaration exists but is not used`);
      return;
    }
  }

  const offenders = [];
  for (const [text, label, allowDecl] of [[cacheJs, 'shell/asset-cache.js', true], [js, 'shell/shell.js', false], [bootJs, 'shell/boot.js', false]]) {
    let inBlockComment = false;
    text.split(/\r?\n/).forEach((line, i) => {
      if (inBlockComment) { if (line.includes('*/')) inBlockComment = false; return; }
      if (/^\s*\/\*/.test(line) && !line.includes('*/')) { inBlockComment = true; return; }
      if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
      if (allowDecl && /const ASSET_BASE\s*=/.test(line)) return;
      if (line.includes(base)) {
        offenders.push(`${label}:${i + 1} hardcodes the asset base name (use ASSET_BASE/ASSET_WASM/ASSET_DATA)`);
      }
    });
  }
  if (offenders.length) {
    errors.push(`asset base name violated: ${offenders.join('; ')}`);
    return;
  }

  const expected = {
    CDDA_TARGET_JS: base + '.js',
    CDDA_TARGET_WASM: base + '.wasm',
    CDDA_TARGET_DATA: base + '.data',
    CDDA_TARGET_DATA_JS: base + '.data.js',
    CDDA_TARGET_JS_JSPI: base + '-jspi.js',
    CDDA_TARGET_WASM_JSPI: base + '-jspi.wasm',
  };
  for (const name of Object.keys(expected)) {
    const m = mk.match(new RegExp(name + '="([^"]+)"'));
    if (!m) {
      errors.push(`asset base name: ci/make-args.sh must declare ${name}`);
      return;
    }
    if (m[1] !== expected[name]) {
      errors.push(`asset base name: ci/make-args.sh ${name} "${m[1]}" disagrees with asset-cache.js ASSET_BASE "${base}" (expected "${expected[name]}")`);
      return;
    }
  }

  // The staging consumers must consume the declarations, not re-literal the names.
  const consumerOffenders = [];
  for (const rel of ['ci/prepare-data.sh', 'ci/prepare-bundle.sh', 'ci/stage-site.sh']) {
    const cp = path.join(root, rel);
    if (!fs.existsSync(cp)) continue;
    fs.readFileSync(cp, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      if (line.includes(base)) {
        consumerOffenders.push(`${rel}:${i + 1} hardcodes the asset base name (use the make-args declarations)`);
      }
    });
  }
  if (consumerOffenders.length) {
    errors.push(`asset base name violated: ${consumerOffenders.join('; ')}`);
    return;
  }

  // The workflow names build outputs in artifact paths; every such token must be one
  // of the four derived names, so a typo or rename there cannot silently drift.
  const wfPath = path.join(root, '.github/workflows/build-and-release.yml');
  if (fs.existsSync(wfPath)) {
    const wf = fs.readFileSync(wfPath, 'utf8');
    const baseRe = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokens = wf.match(new RegExp(baseRe + '[^\\s"\']*', 'g')) || [];
    if (tokens.length < 4) {
      errors.push(`asset base name: only ${tokens.length} asset tokens in the workflow (floor 4)`);
      return;
    }
    const derived = new Set(Object.values(expected));
    const stray = [...new Set(tokens.filter(t => !derived.has(t)))];
    if (stray.length) {
      errors.push(`asset base name: workflow names unknown assets: ${stray.join(', ')}`);
      return;
    }
  }
  ok.push(`asset base name declared once per side and in agreement ("${base}")`);
}

function checkBenchTierAccounting() {
  // The bench tree has three tiers (runnable tier, CDDA-source tier, manual emcc tier)
  // split across two runner scripts written by hand. A test file added to bench/ but
  // never listed in run-tests.sh silently stops being reported at all, and a bench
  // source dropped from run-all.sh's case list becomes an orphan nobody can run
  // (yield_input_latency.c already did exactly that — see D-029). Account for every
  // file in both directions so a tier can only change by editing the lists.
  const benchDir = path.join(root, 'bench');
  if (!fs.existsSync(benchDir)) return;
  const benchFiles = fs.readdirSync(benchDir);
  const runTestsPath = path.join(benchDir, 'run-tests.sh');
  const runAllPath = path.join(benchDir, 'run-all.sh');
  if (!fs.existsSync(runTestsPath) || !fs.existsSync(runAllPath)) return;
  const runTests = fs.readFileSync(runTestsPath, 'utf8');
  const runAll = fs.readFileSync(runAllPath, 'utf8');
  const problems = [];

  // Part A: every *_test file is run or skipped by name in run-tests.sh, and vice versa.
  const testFiles = benchFiles.filter(f => /_test\.(js|py)$/.test(f));
  if (testFiles.length < 8) {
    problems.push(`only ${testFiles.length} bench *_test files found (floor 8)`);
  }
  for (const f of testFiles) {
    if (!runTests.includes('"' + f + '"')) {
      problems.push(`${f} exists in bench/ but is not run or skipped in run-tests.sh`);
    }
  }
  for (const m of runTests.matchAll(/(?:run_case|skip_case) "([^"]+)"/g)) {
    if (/_test\.(js|py)$/.test(m[1]) && !benchFiles.includes(m[1])) {
      problems.push(`run-tests.sh names ${m[1]} but bench/${m[1]} does not exist`);
    }
  }

  // Part B: every bench source is accounted for by run-all.sh or by the measurement
  // record. Two legitimate classes exist: sources the runner builds, and one-off
  // measurement sources that FACTS.md names as the code behind a recorded result
  // (activity_profiler_logic.cpp, input_queue_*.c, progress_refresh_rate.c).
  // There is no exception set: the former sole exception, yield_input_latency.c,
  // was deleted in round 40 (never wired into any runner or FACTS entry; its raw
  // log is retained and the source remains in git history — see D-029).
  const EXCEPTIONS = new Set([]);
  const factsPath = path.join(root, 'docs/measurements/FACTS.md');
  const facts = fs.existsSync(factsPath) ? fs.readFileSync(factsPath, 'utf8') : '';
  const srcFiles = benchFiles.filter(f => /\.(c|cpp)$/.test(f));
  for (const f of srcFiles) {
    if (!EXCEPTIONS.has(f) && !runAll.includes(f) && !facts.includes(f)) {
      problems.push(`${f} exists in bench/ but neither run-all.sh builds it nor FACTS.md records it`);
    }
  }
  const listBlock = runAll.match(/BROWSER_BENCHES="([\s\S]*?)"/);
  const entries = listBlock ? [...listBlock[1].matchAll(/^\s*(\S+\.(?:c|cpp)):\d+\s*$/gm)].map(m => m[1]) : [];
  if (entries.length < 10) {
    problems.push(`only ${entries.length} BROWSER_BENCHES entries parsed (floor 10)`);
  }
  for (const e of entries) {
    if (!benchFiles.includes(e)) {
      problems.push(`BROWSER_BENCHES lists ${e} but bench/${e} does not exist`);
    }
  }

  // Part C: ci/apply-patches.sh carries a third hand-enumerated bench test
  // registry (the python suites it runs against the patched tree). Every
  // name it invokes must exist, and none may be invoked twice.
  const applyPath = path.join(root, 'ci/apply-patches.sh');
  if (fs.existsSync(applyPath)) {
    const applyText = fs.readFileSync(applyPath, 'utf8');
    const mentioned = [...applyText.matchAll(/bench\/([\w.-]+_test\.py)/g)].map(x => x[1]);
    if (mentioned.length < 10) {
      problems.push(`only ${mentioned.length} bench *_test.py names parsed from ci/apply-patches.sh (floor 10)`);
    }
    const seenApply = new Set();
    for (const f of mentioned) {
      if (seenApply.has(f)) problems.push(`ci/apply-patches.sh invokes bench/${f} more than once`);
      seenApply.add(f);
      if (!benchFiles.includes(f)) problems.push(`ci/apply-patches.sh names bench/${f} but it does not exist`);
    }
  }

  if (problems.length) {
    errors.push(`bench tier accounting violated: ${problems.join('; ')}`);
    return;
  }
  ok.push(`bench tiers fully accounted (${testFiles.length} tests, ${entries.length} browser benches, ${srcFiles.length} sources)`);
}

function checkShellInterfaces() {
  // The eight shell scripts are encapsulated behind window.CDDA_* registries
  // (Rounds 47-54): the registry members, the window.* bridges and the
  // (now empty) top-level declaration sets below ARE the module interfaces.
  // This guard pins them so interfaces change deliberately, in code and in
  // docs/architecture/SHELL_INTERFACES.md (cross-checked below), never by
  // drift; it also flags bare cross-file references to IIFE-internal names.
  // Cross-file duplicates are already impossible (checkShellContract parses
  // the concatenation as one scope); this guard covers the classification
  // dimension that parse cannot see.
  const FILES = ['profile.js', 'asset-cache.js', 'ime-bridge.js', 'shell.js', 'boot.js', 'persistence.js', 'mod-installer.js', 'error-reporting.js'];
  const EXPECTED = {
    'profile.js': {
      // Encapsulated in an IIFE since round 53: contract is the CDDA_PROFILES registry.
      defined: [],
      public: [],
      window: ['CDDA_ACTIVITY_FAST', 'CDDA_PROFILE', 'CDDA_PROFILES'],
      registry: ['PROFILE_DEFAULT', 'profileHome', 'profileSaveRoot', 'rendererMode'],
    },
    'asset-cache.js': {
      // Encapsulated in an IIFE since round 47: no top-level lexical declarations
      // remain; the public surface is the CDDA_ASSETS registry object.
      defined: [],
      public: [],
      window: ['CDDA_ASSETS'],
      registry: ['ACTIVE_GLUE_JS', 'ACTIVE_WASM', 'ASSET_BASE', 'ASSET_CACHE_V1', 'ASSET_DATA', 'ASSET_DATA_JS', 'ASSET_GLUE_JS', 'ASSET_GLUE_JS_JSPI', 'ASSET_WASM', 'ASSET_WASM_JSPI', 'BOOT_ASSET_URLS', 'USE_JSPI_BACKEND', 'activeAssetCacheName', 'assetCacheBatchActive', 'assetCacheFallbackUsed', 'assetTags', 'cachedAssetResponse', 'commitAssetCacheBatch', 'ensureUtilityLibrary', 'instantiateCachedWasm', 'pendingAssetCacheWrites', 'precacheUtilityScripts', 'readCompleteCachedBundle'],
    },
    'ime-bridge.js': {
      // Encapsulated in a bare IIFE since round 50: no lexical exports at all;
      // the window bridge below is the entire surface.
      defined: [],
      public: [],
      window: ['CDDA_SET_TEXT_INPUT', 'cddaImeState'],
    },
    'shell.js': {
      // Encapsulated in an IIFE since round 54: contract is the CDDA_SHELL
      // registry plus window.Module (the global the Emscripten glue reads).
      defined: [],
      public: [],
      window: ['CDDA_SHELL', 'Module'],
      registry: ['Module', 'canvas', 'loadingMessage', 'settingsMenu'],
    },
    'boot.js': {
      // Encapsulated in an IIFE since round 48: contract is the CDDA_BOOT registry.
      defined: [],
      public: [],
      window: ['CDDA_BOOT'],
      registry: ['boot', 'booted', 'noticeMessage'],
    },
    'persistence.js': {
      // Encapsulated in an IIFE since round 49: contract is the CDDA_PERSISTENCE
      // registry plus the IDBFS window hooks (the bridge to the runtime).
      // cdda_idbfs_failed is the save-hash-gate's fallback flag: the runtime's
      // sync-state hook publishes the last sync outcome and the patched
      // mapbuffer/overmap gates bypass their skips while a flush has failed.
      defined: [],
      public: [],
      window: ['CDDA_ON_IDBFS_ERROR', 'CDDA_ON_IDBFS_MOUNTED', 'CDDA_ON_IDBFS_SYNC_STATE', 'CDDA_ON_STORAGE_PERSIST', 'CDDA_PERSISTENCE', 'cdda_idbfs_failed'],
      registry: ['cddaFilesystemReady', 'migrateJapaneseDefault', 'requestStorageProtection'],
    },
    'mod-installer.js': {
      // Encapsulated in an IIFE since round 51: contract is the CDDA_MODS registry.
      defined: [],
      public: [],
      window: ['CDDA_MODS'],
      registry: ['fsReady'],
    },
    'error-reporting.js': {
      // Encapsulated in an IIFE since round 52: contract is the CDDA_ERRORS registry.
      defined: [],
      public: [],
      window: ['CDDA_ERRORS', 'onbeforeunload', 'onerror'],
      registry: ['errorShown', 'lastError', 'showFatalError'],
    },
  };

  const texts = new Map();
  for (const f of FILES) {
    const p = path.join(root, 'shell', f);
    if (!fs.existsSync(p)) { errors.push(`shell interface: missing shell/${f}`); return; }
    texts.set(f, fs.readFileSync(p, 'utf8'));
  }
  const definedOf = (f) => {
    // shell.js kept the historical 6-space indent until its round-54
    // encapsulation; like every other encapsulated file it now declares
    // nothing at column 0.
    const indent = 0;
    const re = new RegExp('^' + ' '.repeat(indent) + '(?:const|let|var|function|async function)\\s+([A-Za-z_$][\\w$]*)', 'gm');
    return [...new Set([...texts.get(f).matchAll(re)].map(m => m[1]))].sort();
  };
  const windowOf = (f) => [...new Set([...texts.get(f).matchAll(/window\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)].map(m => m[1]))].sort();

  let total = 0;
  const problems = [];
  for (const f of FILES) {
    const defined = definedOf(f);
    const exp = EXPECTED[f];
    for (const n of defined.filter(n => !exp.defined.includes(n))) problems.push(`${f} declares undeclared top-level ${n} (classify it in SHELL_INTERFACES.md + this guard)`);
    for (const n of exp.defined.filter(n => !defined.includes(n))) problems.push(`${f} no longer declares ${n} (interface shrank without a record)`);
    const win = windowOf(f);
    for (const n of win.filter(n => !exp.window.includes(n))) problems.push(`${f} assigns undeclared window.${n}`);
    for (const n of exp.window.filter(n => !win.includes(n))) problems.push(`${f} no longer assigns window.${n}`);
    let regCount = 0;
    if (exp.registry) {
      const block = texts.get(f).match(/\n {2}return \{([\s\S]*?)\n {2}\};/)?.[1] ?? '';
      const keys = [...new Set(block.split(',').map(s => s.trim().replace(/^(?:get|set)\s+/, '').match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1]).filter(Boolean))].sort();
      regCount = keys.length;
      for (const n of keys.filter(n => !exp.registry.includes(n))) problems.push(`${f} registry exports undeclared ${n} (classify it in SHELL_INTERFACES.md + this guard)`);
      for (const n of exp.registry.filter(n => !keys.includes(n))) problems.push(`${f} registry no longer exports ${n} (interface shrank without a record)`);
    }
    const others = FILES.filter(o => o !== f).map(o => texts.get(o));
    const pub = defined.filter(n => others.some(t => new RegExp('\\b' + n.replace(/\$/g, '\\$') + '\\b').test(t))).sort();
    for (const n of pub.filter(n => !exp.public.includes(n))) problems.push(`${f}: ${n} is now referenced from another script but is not public interface (promote it in SHELL_INTERFACES.md + this guard)`);
    for (const n of exp.public.filter(n => !pub.includes(n))) problems.push(`${f}: ${n} was public interface but is no longer referenced externally (stale declaration of contract)`);
    total += defined.length + regCount;
  }
  // Encapsulation (rounds 47-54) made every former top-level name
  // file-private inside its IIFE, so the defined/public classification
  // above (now all empty) can no longer catch the regression it existed
  // for: a bare reference from one script to another file's IIFE-internal
  // name. That is a browser ReferenceError the shared-scope parse cannot
  // see (a bare identifier is legal syntax) and bench vm stubs may mask.
  // Re-derive each file's IIFE-internal names (declarations at the
  // IIFE body's 2-space indent) and flag any bare cross-file use in
  // comment/string-stripped code. Window bridges are exempt (readable
  // as globals, e.g. Module); registry members are not - other files
  // must go through the registry object (dotted access never matches).
  // Template interpolations are preserved as bare code. Extraction is
  // brace-depth-aware and recursive: a nested template inside an interpolation
  // has its literal text stripped while its own interpolations survive, at any
  // depth (the scan recurses per nesting level). Braces/backticks inside regex
  // literals remain a known residual.
  // Single-pass: at each position the first opener wins, so a // or /*
  // inside a string is consumed as string text and cannot truncate the
  // rest of the line (the old strip-comments-first order hid bare
  // references after such a fake comment). Comments are dropped, strings
  // become ''/"" and template text is dropped while ${...} interpolations
  // are kept as code, scanned recursively by the same routine (so nested
  // templates, and strings/comments inside interpolations, are handled).
  // Regex literals are not recognised: a / that might open one is scanned
  // as code (telling division from regex needs parser context), so quotes,
  // comment markers or a backtick inside a regex can be misread — a
  // backtick there still starts a whole-template scan, as before.
  const stripCode = (t) => {
    const scanString = (i) => {
      const quote = t[i];
      i++;
      while (i < t.length) {
        if (t[i] === '\\') { i += 2; continue; }
        if (t[i] === quote) return i + 1;
        if (t[i] === '\n') return i;
        i++;
      }
      return i;
    };
    const scanTemplate = (i) => {
      i++;
      const exprs = [];
      while (i < t.length) {
        if (t[i] === '\\') { i += 2; continue; }
        if (t[i] === '`') { i++; break; }
        if (t[i] === '$' && t[i + 1] === '{') {
          const scanned = scanCode(i + 2, true);
          exprs.push(scanned.text);
          i = scanned.end;
          continue;
        }
        i++;
      }
      let text = '``';
      for (const e of exprs) text += ';' + e;
      return { text: text + ';``', end: i };
    };
    const scanCode = (i, inInterpolation) => {
      let out = '';
      let depth = inInterpolation ? 1 : 0;
      while (i < t.length) {
        const ch = t[i];
        const next = t[i + 1];
        if (ch === '/' && next === '*') {
          const end = t.indexOf('*/', i + 2);
          i = end < 0 ? t.length : end + 2;
          continue;
        }
        if (ch === '/' && next === '/') {
          const end = t.indexOf('\n', i + 2);
          i = end < 0 ? t.length : end;
          continue;
        }
        if (ch === '"' || ch === "'") {
          out += ch + ch;
          i = scanString(i);
          continue;
        }
        if (ch === '`') {
          const scanned = scanTemplate(i);
          out += scanned.text;
          i = scanned.end;
          continue;
        }
        if (inInterpolation && ch === '{') { depth++; out += ch; i++; continue; }
        if (inInterpolation && ch === '}') {
          depth--;
          i++;
          if (depth === 0) return { text: out, end: i };
          out += ch;
          continue;
        }
        out += ch;
        i++;
      }
      return { text: out, end: i };
    };
    return scanCode(0, false).text;
  };
  const internalOf = (f) => {
    const names = new Set();
    for (const m of texts.get(f).matchAll(/^ {2}(?:const|let|var|function|async function)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
    for (const n of EXPECTED[f].window) names.delete(n);
    return names;
  };
  const declaredAnywhere = (f) => new Set([...texts.get(f).matchAll(/(?:const|let|var|function|async function)\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
  const stripped = new Map(FILES.map(f => [f, stripCode(texts.get(f))]));
  const internals = new Map(FILES.map(f => [f, internalOf(f)]));
  const internalTotal = [...internals.values()].reduce((n, s) => n + s.size, 0);
  if (internalTotal < 30) problems.push(`only ${internalTotal} IIFE-internal shell names parsed (floor 30; bare-reference scan would be vacuous)`);
  for (const g of FILES) {
    const ownDeclared = declaredAnywhere(g);
    for (const f of FILES) {
      if (f === g) continue;
      for (const n of internals.get(f)) {
        if (ownDeclared.has(n)) continue;
        const re = new RegExp('(?<![\\w$.])' + n.replace(/\$/g, '\\$') + '(?![\\w$])(?!\\s*:)');
        if (re.test(stripped.get(g))) problems.push(`${g} bare-references ${n} (declared inside ${f}'s IIFE; cross-file access must use its registry/window bridge)`);
      }
    }
  }
  // Doc cross-check: SHELL_INTERFACES.md is the human-readable half of this
  // contract and drifted silently once (Round 57). Every registry/window
  // name the guard enforces must be named in the doc, backticked either bare
  // (`fsReady`) or as a window assignment (`window.CDDA_PROFILE`), and every
  // file must have its own level-2 section heading there.
  const docPath = path.join(root, 'docs/architecture/SHELL_INTERFACES.md');
  const docText = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
  let docChecked = 0;
  for (const f of FILES) {
    const exp = EXPECTED[f];
    for (const n of [...(exp.registry || []), ...exp.window]) {
      docChecked++;
      if (!docText.includes('`' + n + '`') && !docText.includes('window.' + n + '`')) {
        problems.push(`${f}: ${n} is enforced here but not named in SHELL_INTERFACES.md (document the interface or remove it from the expected set)`);
      }
    }
  }
  if (docChecked < 30) problems.push(`only ${docChecked} interface names cross-checked against SHELL_INTERFACES.md (floor 30; guard would be vacuous)`);
  // A deleted/renamed per-file section left every name above intact if it is
  // named elsewhere, so require a level-2 heading per file on its own line
  // (`## <file>`, optionally followed by ' — ...' as all eight sections are).
  const docLines = docText.split(/\r?\n/);
  let headingMatched = 0;
  for (const f of FILES) {
    if (docLines.some(line => line === '## ' + f || line.startsWith('## ' + f + ' '))) headingMatched++;
    else problems.push(`${f}: no SHELL_INTERFACES.md section heading (## ${f} ...)`);
  }
  if (!docText) problems.push('SHELL_INTERFACES.md is empty or missing (section heading check would be vacuous)');
  if (headingMatched < FILES.length) problems.push(`only ${headingMatched} of ${FILES.length} shell scripts have a SHELL_INTERFACES.md section heading (floor ${FILES.length}; missing section(s) above)`);
  // Floor counts declarations + registry keys; encapsulation legitimately
  // shrinks the former (7 of 8 files now export via registries), so the
  // floor tracks the classified surface, not raw declarations.
  if (total < 30) problems.push(`only ${total} top-level shell declarations parsed (floor 30; guard would be vacuous)`);
  if (problems.length) { errors.push(`shell interface drift: ${problems.join('; ')}`); return; }
  ok.push(`shell script interfaces match SHELL_INTERFACES.md (${total} top-level names classified)`);
}

function checkPatchOverlapMap() {
  // PATCH_OWNERSHIP.md's shared-file table is what tells a maintainer whether a patch can be
  // reordered or merged. It is derivable from the patches, so it should not be trusted by hand:
  // a patch gaining or losing a file silently invalidates every row.
  const apply = path.join(root, 'ci/apply-patches.sh');
  const doc = path.join(root, 'docs/architecture/PATCH_OWNERSHIP.md');
  if (!fs.existsSync(apply) || !fs.existsSync(doc)) return;
  const m = fs.readFileSync(apply, 'utf8').match(/PATCHES="([\s\S]*?)"/);
  if (!m) { errors.push('ci/apply-patches.sh: PATCHES manifest not found'); return; }
  const manifest = m[1].split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  // Real overlap, in apply order.
  const touches = new Map();
  for (const name of manifest) {
    const p = path.join(root, 'patches', `cdda-0I-emscripten-${name}.patch`);
    if (!fs.existsSync(p)) continue;
    const files = new Set([...fs.readFileSync(p, 'utf8').matchAll(/^\+\+\+ b\/(.+)$/gm)].map(x => x[1].trim()));
    for (const f of files) {
      if (!touches.has(f)) touches.set(f, []);
      touches.get(f).push(name);
    }
  }
  const shared = new Map([...touches].filter(([, v]) => v.length > 1));

  // Anti-vacuity: the table is only meaningful if there is real overlap to describe.
  if (shared.size < 5) {
    errors.push(`patch overlap map: only ${shared.size} shared files found across ${manifest.length} patches (floor 5)`);
    return;
  }

  const text = fs.readFileSync(doc, 'utf8');
  const start = text.indexOf('## Shared-file overlap');
  const end = text.indexOf('## Deletion Test');
  if (start < 0 || end < 0) { errors.push('PATCH_OWNERSHIP.md: shared-file overlap section not found'); return; }
  const rows = new Map();
  for (const line of text.slice(start, end).split(/\r?\n/)) {
    const r = line.match(/^\|\s*`([^`]+)`\s*\|\s*(.+?)\s*\|$/);
    if (r) rows.set(r[1], r[2].split('→').map(s => s.trim().replace(/`/g, '')));
  }

  const problems = [];
  for (const [f, v] of shared) {
    if (!rows.has(f)) { problems.push(`${f} is shared but has no row (${v.join(' → ')})`); continue; }
    if (rows.get(f).join('>') !== v.join('>')) {
      problems.push(`${f} order differs: doc ${rows.get(f).join(' → ')} vs actual ${v.join(' → ')}`);
    }
  }
  for (const f of rows.keys()) if (!shared.has(f)) problems.push(`${f} has a row but is no longer shared`);
  if (problems.length) { errors.push(`patch overlap map is stale: ${problems.join('; ')}`); return; }
  ok.push(`patch overlap map matches the patches (${shared.size} shared files, order included)`);
}

function checkVerifyStaticInCi() {
  // Every guard in this file is worthless in CI unless CI runs this file. That was false for 22
  // guards across many rounds, and two rounds shipped a dead page because of it.
  const wf = path.join(root, '.github/workflows/build-and-release.yml');
  if (!fs.existsSync(wf)) { errors.push('workflow file missing; cannot verify CI wiring'); return; }
  const raw = fs.readFileSync(wf, 'utf8');
  // Strip whole-line comments first: a commented-out invocation is not an invocation, and
  // `# TODO: node scripts/verify-static.mjs` must not satisfy this check.
  const lines = raw.split(/\r?\n/).map(l => (/^\s*#/.test(l) ? '' : l));
  const yml = lines.join('\n');
  const runIdx = yml.indexOf('scripts/verify-static.mjs');
  if (runIdx < 0) {
    errors.push('workflow does not run scripts/verify-static.mjs: every guard here is local-only');
    return;
  }
  // It must run in the plan job, before the CDDA source prep, so a structural failure costs
  // seconds instead of a full build.
  const planIdx = yml.indexOf('\n  plan:');
  if (planIdx < 0) { errors.push('workflow has no plan job to host verify-static'); return; }
  const afterPlan = yml.slice(planIdx);
  // Delimit by the next job header generically: hardcoding the next job's name would
  // silently widen the block to the rest of the file if that job is ever renamed.
  const nextJob = afterPlan.slice(1).match(/\n  [a-z][a-z0-9-]*:/);
  const planBlock = nextJob ? afterPlan.slice(0, nextJob.index + 1) : afterPlan;
  if (!/scripts\/verify-static\.mjs/.test(planBlock)) {
    errors.push('verify-static is referenced in the workflow but not inside the plan job');
    return;
  }
  // Ordering is asserted, not assumed: verify-static must precede the CDDA
  // source prep step inside the plan block.
  const verifyAt = planBlock.indexOf('scripts/verify-static.mjs');
  const prepAt = planBlock.indexOf('prepare-cdda-source');
  if (prepAt < 0) errors.push('workflow plan job: no prepare-cdda-source step to order verify-static against');
  else if (verifyAt > prepAt) errors.push('workflow plan job: verify-static runs after CDDA source prep (must run first so structural failures cost seconds)');
  ok.push('CI runs verify-static in the plan job (guards are enforced, not advisory)');
}

function checkPythonUtf8Reads() {
  // The source-anchored harness reads patched C++ that is UTF-8 with Japanese comments. A
  // read_text() / text-mode open() without an explicit encoding uses the process locale — on a
  // Windows dev box that is cp932 and every such read dies with UnicodeDecodeError, while CI
  // (UTF-8 locale) stays green. The encoding must be explicit at each read site.
  const dir = path.join(root, 'bench');
  if (!fs.existsSync(dir)) { errors.push('bench/ missing; cannot verify python read encodings'); return; }
  const problems = [];
  let encodedReads = 0;
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.py')).sort()) {
    const rel = `bench/${f}`;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/read_text\(\s*\)/g)) {
      const line = src.slice(0, m.index).split('\n').length;
      problems.push(`${rel}:${line}: read_text() without encoding (locale-dependent on cp932 hosts)`);
    }
    // subprocess text=True decodes with the locale too: git-show of upstream
    // sources garbles on cp932 and byte-comparison asserts then fail.
    for (const m of src.matchAll(/text\s*=\s*True(?![,\s]*(?:encoding|errors)\s*=)/g)) {
      const line = src.slice(0, m.index).split('\n').length;
      problems.push(`${rel}:${line}: subprocess text=True without encoding (locale-dependent on cp932 hosts)`);
    }
    for (const m of src.matchAll(/\bopen\(([^)]*)\)/g)) {
      const args = m[1];
      const mode = args.match(/['"]([rwxabt+]+)['"]/);
      const isBinary = mode && /b/.test(mode[1]);
      if (!isBinary && !/encoding\s*=/.test(args)) {
        const line = src.slice(0, m.index).split('\n').length;
        problems.push(`${rel}:${line}: text-mode open() without encoding (locale-dependent on cp932 hosts)`);
      }
    }
    encodedReads += (src.match(/read_text\(\s*encoding\s*=/g) || []).length;
  }
  // Anti-vacuity: the harness today has dozens of encoded reads; a regex that stopped matching
  // must fail loudly instead of passing on a scan of nothing.
  if (encodedReads < 30) {
    problems.push(`only ${encodedReads} explicitly-encoded text reads found in bench/*.py (floor 30); the scan is not covering the harness`);
  }
  if (problems.length) errors.push(...problems);
  else ok.push(`bench python reads are locale-independent (${encodedReads} encoded reads)`);
}

function checkPatchManifest() {
  const apply = path.join(root, 'ci/apply-patches.sh');
  const patchDir = path.join(root, 'patches');
  if (!fs.existsSync(apply) || !fs.existsSync(patchDir)) return;
  const s = fs.readFileSync(apply, 'utf8');
  const m = s.match(/PATCHES="([\s\S]*?)"/);
  if (!m) { errors.push('ci/apply-patches.sh: PATCHES manifest not found'); return; }
  const order = m[1].split(/\r?\n/).map(x => x.trim()).filter(Boolean);

  const local = [];
  const seen = new Set();
  for (const name of order) {
    if (seen.has(name)) local.push(`ci/apply-patches.sh: duplicate patch in order: ${name}`);
    seen.add(name);
    const f = path.join(patchDir, `cdda-0I-emscripten-${name}.patch`);
    if (!fs.existsSync(f)) local.push(`ci/apply-patches.sh: listed patch missing on disk: cdda-0I-emscripten-${name}.patch`);
  }

  const onDisk = fs.readdirSync(patchDir)
    .filter(f => f.startsWith('cdda-0I-emscripten-') && f.endsWith('.patch'))
    .map(f => f.replace(/^cdda-0I-emscripten-/, '').replace(/\.patch$/, ''));
  for (const name of onDisk) {
    if (!seen.has(name)) local.push(`patches: ${name}.patch exists but is not applied by ci/apply-patches.sh (patch order SSOT)`);
  }
  if (local.length) errors.push(...local);
  else ok.push(`patch manifest matches patches/ (${order.length} in apply order)`);

  // Order invariants: docs/architecture/PATCH_OWNERSHIP.md is the spec, this is the enforcement.
  const docPath = path.join(root, 'docs/architecture/PATCH_OWNERSHIP.md');
  if (!fs.existsSync(docPath)) {
    errors.push('missing docs/architecture/PATCH_OWNERSHIP.md (declares patch order invariants)');
    return;
  }
  const doc = fs.readFileSync(docPath, 'utf8');
  const inv = [...doc.matchAll(/^\|\s*`([A-Za-z0-9_.-]+)`\s+precedes\s+`([A-Za-z0-9_.-]+)`\s*\|/gm)]
    .map(m => ({ before: m[1], after: m[2] }));
  if (!inv.length) errors.push('PATCH_OWNERSHIP.md: no "`a` precedes `b`" order invariants found (guard would be vacuous)');
  const pos = new Map(order.map((n, i) => [n, i]));
  for (const { before, after } of inv) {
    if (!pos.has(before)) errors.push(`PATCH_OWNERSHIP.md invariant references unknown patch: ${before}`);
    else if (!pos.has(after)) errors.push(`PATCH_OWNERSHIP.md invariant references unknown patch: ${after}`);
    else if (pos.get(before) > pos.get(after)) {
      errors.push(`patch order violated: ${before} must precede ${after} (ci/apply-patches.sh)`);
    }
  }
  if (inv.length && !errors.length) ok.push(`patch order invariants hold (${inv.length})`);
}

checkBash();
checkPython();
checkNode();
checkBeginnerGuidePointer();
checkShellContract();
checkCompositeActions();
checkLocalActionRefs();
checkWorkflowReferences();
checkConfigOwnership();
checkUpstreamRevisionSSOT();
checkCddaSourcePrecondition();
checkBenchRunnerSingle();
checkArchitectureMapPaths();
checkAdrIndex();
checkLayering();
checkWorkflowScriptPaths();
checkShellStorageKeys();
checkBridgeContract();
checkSelfDirResolution();
checkProfilePathSSOT();
checkAssetNameSSOT();
checkBenchTierAccounting();
checkShellInterfaces();
checkPatchOverlapMap();
checkVerifyStaticInCi();
checkPatchManifest();
checkPythonUtf8Reads();

if (errors.length) {
  console.error(`verify-static: FAIL (${errors.length} errors, ${ok.length} passed)`);
  for (const e of errors) console.error('\n---\n' + e);
  process.exit(1);
}
console.log(`verify-static: PASS (${ok.length} checks)`);
for (const o of ok) console.log('  ' + o);
