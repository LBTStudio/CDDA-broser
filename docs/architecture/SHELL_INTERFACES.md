# Shell Script Interfaces

The eight shell scripts are classic scripts, but since Rounds 47–54 every
one of them is encapsulated: its whole body runs inside an IIFE, so nothing
leaks into shared lexical scope except the deliberate surface — a
`window.CDDA_*` **registry** object (the public contract, itemized per file
below), the `window.*` bridge assignments to the C++ runtime, and
`window.Module` (the Emscripten contract). Every other name in a file is
**file-private by construction**: another script referencing it bare would
be a browser `ReferenceError`.

**Enforcement**: `checkShellInterfaces` in `scripts/verify-static.mjs`
re-derives the three sets from the sources and fails on any drift — an
unclassified new top-level name, a vanished one, a registry member appearing
or disappearing, a `window.*` assignment appearing or disappearing, or a
bare cross-file reference to another file's IIFE-internal name (the guard
enumerates the internal names per file and scans the other scripts'
comment/string-stripped code; the negative harness traps a violation).
Changing an interface means updating this document and the guard's expected
sets in the same commit. Duplicate top-level names across files are already
impossible: `checkShellContract` parses the concatenation as one scope.

Load order (also asserted by the guard): `profile.js` → `asset-cache.js` →
`ime-bridge.js` → `shell.js` → `boot.js` → `persistence.js` →
`mod-installer.js` → `error-reporting.js`.

## profile.js — player profiles & startup preferences

Encapsulated since Round 53: the whole body runs inside an IIFE assigned to
`window.CDDA_PROFILES`, returning only `PROFILE_DEFAULT`, `profileHome`,
`profileSaveRoot` and `rendererMode` (`{value}`, the auto-detected graphics
mode read by persistence.js for the post-mount renderer choice; there is
no user-selectable graphics mode). `startGame` is file-private — measured to
have no external caller (its former "public" classification came only from a
boot.js header comment). `window.CDDA_PROFILE` and
`window.CDDA_ACTIVITY_FAST` remain the window bridge. Internal by
construction: LS keys, `SAVE_DIR`, profile list storage/canonicalization
(`sanitize`, `getProfiles`, `setProfiles`, `getLastProfile`, `setLastProfile`,
`renderProfileChips`), the per-tab lock (`acquireProfileTabLock`,
`profileLaunchPending`), the WebGL probe (`prefersWebGL`, `savedRenderer`), and
the private element consts.

## asset-cache.js — atomic release bundle cache & utility libraries

Encapsulated since Round 47: the whole body runs inside an IIFE assigned to
`window.CDDA_ASSETS`, so nothing leaks into the shared lexical scope except
the registry object. The public interface is exactly the registry members
below; every other name in the file (bundle naming constants, progress
display, bundle read/validate helpers, utility-loader internals, batch
state variables) is file-private by construction, not just by convention.
`activeAssetCacheName` is exposed read-only for asset_loader_test
introspection; no shell caller depends on it.

Registry (public): `ACTIVE_GLUE_JS`, `ACTIVE_WASM`, `ASSET_BASE`,
`ASSET_CACHE_V1`, `ASSET_DATA`, `ASSET_DATA_JS`, `ASSET_GLUE_JS`,
`ASSET_GLUE_JS_JSPI`, `ASSET_WASM`, `ASSET_WASM_JSPI`,
`BOOT_ASSET_URLS`, `USE_JSPI_BACKEND`, `assetTags`,
`cachedAssetResponse`, `commitAssetCacheBatch`, `ensureUtilityLibrary`,
`instantiateCachedWasm`, `pendingAssetCacheWrites`, `precacheUtilityScripts`,
`readCompleteCachedBundle`, plus accessors `assetCacheBatchActive`,
`assetCacheFallbackUsed`, `activeAssetCacheName` (the two booleans are
settable batch-state shared with boot.js). Window bridge: `CDDA_ASSETS` itself.

## ime-bridge.js — Japanese input bridge

Encapsulated since Round 50: the whole body runs in a bare IIFE exposing no
lexical names at all (there is not even a registry object). The only surface
is the window bridge: `window.cddaImeState` (drained by the patched runtime)
and `window.CDDA_SET_TEXT_INPUT` (called by the patched runtime). Everything
else (`imeProxy`, `imeWanted`, `imeComposing`, `imeRefocus`, `imeSwallowKey`)
is file-private by construction.

## shell.js — shared element consts & the Module definition

Encapsulated since Round 54: the whole body runs inside an IIFE assigned to
`window.CDDA_SHELL`, returning `Module`, `canvas`, `loadingMessage` and
`settingsMenu`. The Emscripten glue reads the global `Module`, so the IIFE
also assigns `window.Module` — the one intentional global of the shell
(Module's own properties remain the contract with the generated runtime).
Every other script consumes the element handles via `CDDA_SHELL.*`; boot.js
does so at load time (it loads after shell.js).

## boot.js — boot orchestration, settings, notices, save export

Encapsulated since Round 48: the whole body runs inside an IIFE assigned to
`window.CDDA_BOOT`, returning only `boot`, `noticeMessage`, `freeBootData`
(change #42: opt-in `?memfree=1` release of the resident boot-data copies,
called from C++ `do_turn` via EM_ASM), `ensureLazyMods` (change #51:
opt-in `?lazymods=1` fetch+unpack of deferred mod payloads, awaited
from C++ `load_mods_from` via EM_ASYNC_JS), and a `booted`
accessor (get/set over the internal flag). `loadScript`, `loadScriptDirect`
and `noticeTimer` are file-private by construction. Window bridge:
`CDDA_BOOT` itself.

## persistence.js — post-mount migration & save-warning state machine

Encapsulated since Round 49: the whole body runs inside an IIFE assigned to
`window.CDDA_PERSISTENCE`, returning only `migrateJapaneseDefault` (called by
shell.js `Module.preRun`), `requestStorageProtection` (called by boot.js
`boot()`), and a `cddaFilesystemReady` accessor (read by mod-installer.js
`fsReady`). `applyWebRenderer`, `saveWarning`, `updateSaveWarning` and the
warning state flags are file-private by construction. Window bridge:
`CDDA_PERSISTENCE` itself plus the runtime-called hooks
`window.CDDA_ON_IDBFS_MOUNTED`, `window.CDDA_ON_IDBFS_SYNC_STATE`,
`window.CDDA_ON_IDBFS_ERROR`, and `window.CDDA_ON_STORAGE_PERSIST` (invoked
from persistence.js itself when the storage-protection request settles;
boot.js reaches it only via `CDDA_PERSISTENCE.requestStorageProtection`).

## mod-installer.js — MOD ZIP installation

Encapsulated since Round 51: the whole body runs inside an IIFE assigned to
`window.CDDA_MODS`, returning only `fsReady` (called by boot.js save export).
`modRoot`, `listInstalledMods`, `removeDirRecursive`, `renderModList` and
`requestPersist` are file-private by construction. Window bridge:
`CDDA_MODS` itself.

## error-reporting.js — fatal error overlay & global handlers

Encapsulated since Round 52: the whole body runs inside an IIFE assigned to
`window.CDDA_ERRORS`, returning only `showFatalError` (called by shell.js and
boot.js), an `errorShown` accessor (read by ime-bridge.js handlers and
boot.js), and a `lastError` accessor (the first/root cause, read by boot.js
`noticeMessage`). The overlay element consts are file-private by construction.
Window bridge: `CDDA_ERRORS` itself plus `window.onerror` and
`window.onbeforeunload` (handlers the browser runtime invokes).
