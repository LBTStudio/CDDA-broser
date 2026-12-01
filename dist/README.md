# dist/

This directory is a tracked snapshot of the browser shell assets for convenience.

- **SSOT**: `../shell/` (`index.html`, `shell.css`, `shell.js`, `favicon.ico`, `Terminus.ttf`)
- Sync: `node scripts/sync-dist.mjs`
- Guard: `node scripts/verify-static.mjs` fails if `dist/` drifts from `shell/`

Deployment does not publish `dist/` directly; CI assembles `site/` from build outputs and stages shell assets via `ci/stage-site.sh`.
