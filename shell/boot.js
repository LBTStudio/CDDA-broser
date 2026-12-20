// Boot orchestration, settings wiring, notices and save export. Encapsulated
// in an IIFE registered as window.CDDA_BOOT (see SHELL_INTERFACES.md): loaded
// after shell.js because its top-level wiring reads the CDDA_SHELL canvas/
// settingsMenu/loadingMessage elements. profile.js startGame calls
// CDDA_BOOT.boot(); persistence.js and mod-installer.js consume
// CDDA_BOOT.noticeMessage from handlers that run after every script.
window.CDDA_BOOT = (() => {
  let booted = false;
  function loadScriptDirect(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load " + src));
      document.body.appendChild(script);
    });
  }

  /* The binary assets use Cache Storage, but an ordinary <script src>
     only consults the short-lived HTTP cache. Load the two generated JS
     companions through the same persistent cache, then execute the bytes
     from a temporary Blob URL. Their remaining binary/package lookups are
     supplied by Module.instantiateWasm / getPreloadedPackage below.
     Keep the normal URL loader as a CSP/storage fallback. */
  async function loadScript(src, responseOverride = null, strictCachedBundle = false) {
    const isDataLoader = src.endsWith(".data.js");
    const hasPreloadedPayload = isDataLoader
      ? typeof Module !== "undefined" && typeof Module.getPreloadedPackage === "function"
      : typeof Module !== "undefined" && typeof Module.instantiateWasm === "function";
    // The generated loaders derive sibling paths from document.currentScript.
    // Blob URLs are safe only when their payload overrides are installed;
    // otherwise preserve the original URL for the stock Emscripten loader.
    if (!hasPreloadedPayload) return loadScriptDirect(src);
    const label = isDataLoader ? "データローダー" : "JavaScript本体";
    let objectUrl = "";
    try {
      const response = responseOverride || await CDDA_ASSETS.cachedAssetResponse(src, label);
      const source = await response.text();
      objectUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      await new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = objectUrl;
        script.onload = resolve;
        script.onerror = () => reject(new Error("Could not execute cached script " + src));
        document.body.appendChild(script);
      });
    } catch (error) {
      // When a response is pinned to a coherent four-file bundle, never
      // fetch a mutable sibling URL after a Blob execution failure. That
      // URL may now serve a different release from the selected WASM/data.
      if (strictCachedBundle || responseOverride) throw error;
      console.warn("Cached script path unavailable; trying normal script request:", src, error);
      await loadScriptDirect(src);
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }
  async function boot() {
    if (booted) return;
    booted = true;
    // Warm persistent copies without making startup depend on these optional
    // utilities. First-time offline visits still get the explicit UI error.
    CDDA_ASSETS.precacheUtilityScripts().catch(error => console.warn("Utility pre-cache failed:", error));
    try {
      /* Ask the browser to shield our storage bucket from eviction.
         This protects the cached assets above AND the IDBFS save data.
         Denial is fine; everything still works, just less durably. */
      // This is best-effort, but a denied request matters for save durability:
      // keep the game playable and show a persistent backup warning instead.
      CDDA_PERSISTENCE.requestStorageProtection().catch(error => {
        console.warn("Could not update persistent-storage status:", error);
      });

      /* Do not delete rollback data before a replacement snapshot has
         actually been committed. v1 has no completeness marker and is
         never eligible for offline fallback. */
      try { await caches.delete(CDDA_ASSETS.ASSET_CACHE_V1); } catch (e) { /* optional */ }
      const previouslyCompleteBundle = await CDDA_ASSETS.readCompleteCachedBundle();

      /* Select the four runtime assets as one release. A failed request
         must never combine a stale cached file with a fresh file from a
         newer deployment. Cache writes remain staged until every resource
         has either validated (200/304) successfully. */
      CDDA_ASSETS.assetCacheBatchActive = true;
      CDDA_ASSETS.assetCacheFallbackUsed = false;
      CDDA_ASSETS.pendingAssetCacheWrites.clear();
      const candidateResults = await Promise.all([
        CDDA_ASSETS.cachedAssetResponse(CDDA_ASSETS.ASSET_DATA, "データ")
          .catch(error => { console.warn("Data cache path unavailable:", error); return null; }),
        CDDA_ASSETS.cachedAssetResponse(CDDA_ASSETS.ACTIVE_WASM, "本体")
          .catch(error => { console.warn("Wasm cache path unavailable:", error); return null; }),
        CDDA_ASSETS.cachedAssetResponse(CDDA_ASSETS.ASSET_DATA_JS, "データローダー")
          .catch(error => { console.warn("Data loader cache path unavailable:", error); return null; }),
        CDDA_ASSETS.cachedAssetResponse(CDDA_ASSETS.ACTIVE_GLUE_JS, "JavaScript本体")
          .catch(error => { console.warn("JavaScript cache path unavailable:", error); return null; }),
      ]);

      let assetResponses = candidateResults;
      let useCachedAssets = assetResponses.every(Boolean) && !CDDA_ASSETS.assetCacheFallbackUsed;
      let usedPreviousCompleteBundle = false;

      if (!useCachedAssets) {
        // Ignore every candidate fetched during a partial network failure.
        // Only an explicitly completed cache bundle is safe for fallback.
        CDDA_ASSETS.pendingAssetCacheWrites.clear();
        if (previouslyCompleteBundle) {
          assetResponses = CDDA_ASSETS.BOOT_ASSET_URLS.map(url => previouslyCompleteBundle.assets[url]);
          useCachedAssets = true;
          usedPreviousCompleteBundle = true;
          CDDA_ASSETS.assetTags[CDDA_ASSETS.ASSET_DATA] =
            assetResponses[0].headers.get("x-cdda-etag") || "";
        } else {
          assetResponses = [null, null, null, null];
          useCachedAssets = false;
        }
      } else {
        /* Persist the freshly downloaded bundle in the background: the cache
           write (~0.6-0.9s for ~147MB) is not needed to start this boot, and
           the runtime path below (data buffer, script execution, wasm
           compile, package preload, runtime start) takes longer than the
           write, so overlapping removes it from the critical path. The
           function snapshots its staged writes itself and only activates the
           pointer once complete, so a failed write is harmless. */
        CDDA_ASSETS.commitAssetCacheBatch().catch(error => console.warn("Asset bundle cache update failed in the background:", error));

      }

      CDDA_ASSETS.assetCacheBatchActive = false;
      CDDA_ASSETS.pendingAssetCacheWrites.clear();

      let dataBuf = null;
      let wasmResp = null;
      if (useCachedAssets) {
        dataBuf = await assetResponses[0].arrayBuffer();
        wasmResp = assetResponses[1];
        const selectedWasmTag = wasmResp.headers.get("x-cdda-etag") || "";
        /* file_packager's generated loader asks this hook for the
           package before falling back to its own XHR. Hand over the
           buffer once and release our reference after consumption. */
        Module.getPreloadedPackage = function () {
          const buf = dataBuf;
          dataBuf = null;
          return buf;
        };
        Module.instantiateWasm = function (imports, receiveInstance) {
          (async () => {
            try {
              const response = wasmResp;
              wasmResp = null;
              const out = await CDDA_ASSETS.instantiateCachedWasm(response, imports);
              receiveInstance(out.instance, out.module);
            } catch (e) {
              /* Last resort: retry only the same asset release. Fetching
                 an arbitrary current URL here could pair a newer wasm with
                 older cached data/JS after a partial deployment or offline
                 fallback. Without a stable ETag, fail closed. */
              try {
                if (!selectedWasmTag) {
                  throw new Error("Cannot safely retry WebAssembly without a release ETag");
                }
                const response = await fetch(CDDA_ASSETS.ACTIVE_WASM, { cache: "reload" });
                if (!response.ok) throw new Error("Could not download WebAssembly");
                const fetchedTag = response.headers.get("ETag") || "";
                if (fetchedTag !== selectedWasmTag) {
                  throw new Error("Refusing WebAssembly from a different asset release");
                }
                const out = await WebAssembly.instantiate(await response.arrayBuffer(), imports);
                receiveInstance(out.instance, out.module);
              } catch (e2) {
                console.error(e, e2);
                CDDA_ERRORS.showFatalError("WebAssembly instantiation failed", String(e2));
              }
            } finally {
              wasmResp = null;
              delete Module.instantiateWasm;
            }
          })();
          return {};
        };
        /* The data pack must register preRun before the game runtime starts. */
        await loadScript(CDDA_ASSETS.ASSET_DATA_JS, assetResponses[2], usedPreviousCompleteBundle);
        await loadScript(CDDA_ASSETS.ACTIVE_GLUE_JS, assetResponses[3], usedPreviousCompleteBundle);
      } else {
        // No coherent persistent bundle exists. Let the stock loader fetch
        // all resources by their original URL, or show its regular failure
        // if the browser is genuinely offline.
        delete Module.getPreloadedPackage;
        delete Module.instantiateWasm;
        await loadScriptDirect(CDDA_ASSETS.ASSET_DATA_JS);
        await loadScriptDirect(CDDA_ASSETS.ACTIVE_GLUE_JS);
      }
    } catch (error) {
      CDDA_ASSETS.assetCacheBatchActive = false;
      CDDA_ASSETS.pendingAssetCacheWrites.clear();
      booted = false;
      console.error(error);
      CDDA_SHELL.loadingMessage.textContent =
        "読み込みに失敗しました。再読み込みしてください。 / Failed to load game data. Reload and try again.";
    }
  }

  window.addEventListener("menuready", () => { CDDA_SHELL.loadingMessage.style.display = "none"; });
  // change #42: free the resident boot-data copies (raw json/raw trees)
  // after the new game is fully created (first do_turn calls this from
  // C++). Gated on ?memfree=1 - the default build never frees anything,
  // because late-session readers (debug menus, new-world debug flows)
  // would otherwise hit missing files. Page reload restores everything.
  function freeBootData() {
    try {
      const params = new URLSearchParams(location.search);
      const enabled = params.has("memfree") || window.__CDDA_MEMFREE === true;
      if (!enabled) return { freed: false, reason: "not-enabled" };
      const FS = window.FS || window.Module?.FS;
      if (!FS || window.CDDA_BOOT.dataFreed) return { freed: false, reason: window.CDDA_BOOT.dataFreed ? "already" : "no-fs" };
      window.CDDA_BOOT.dataFreed = true;
      let freedBytes = 0, freedFiles = 0;
      const freeTree = (dirpath) => {
        for (const entry of FS.readdir(dirpath)) {
          if (entry === '.' || entry === '..') continue;
          const full = (dirpath === '/' ? '' : dirpath) + '/' + entry;
          let stat;
          try { stat = FS.stat(full); } catch (error) { continue; }
          if (FS.isDir(stat.mode)) freeTree(full);
          else if (FS.isFile(stat.mode)) {
            try { FS.unlink(full); freedBytes += stat.size; freedFiles++; } catch (error) { /* keep going */ }
          }
        }
      };
      for (const base of ['/data/json', '/data/raw']) {
        try { if (FS.stat(base)) freeTree(base); } catch (error) { /* base not mounted */ }
      }
      window.CDDA_BOOT.freedDataBytes = freedBytes;
      window.CDDA_BOOT.freedDataFiles = freedFiles;
      // The measurement harness captures state at movement end; mirror the
      // result there too (CDDA_BOOT may be re-created by a fixture reload
      // before capture, which would drop the properties above).
      if (window.__cddaMeasure) {
        window.__cddaMeasure.freedDataBytes = freedBytes;
        window.__cddaMeasure.freedDataFiles = freedFiles;
      }
      return { freed: freedFiles > 0, freedBytes, freedFiles };
    } catch (error) { return { freed: false, reason: String(error) }; }
  }
  // change #51: lazy mod payloads (distribution-integrated variant of
  // the reverted #49 experiment). When ?lazymods=1 is set, fetch and
  // unpack every deferred mod from mods-lazy/<id>.zip into MEMFS
  // before mod enumeration (awaited from C++ via EM_ASYNC_JS), so
  // enumeration sees a complete directory and fetched mods are
  // byte-identical to preloaded ones. A mod counts as materialized
  // only when its directory (with modinfo.json) exists, so a partial
  // fetch retries on the next enumeration instead of silently
  // dropping the mod. The payloads ship next to the bundle
  // (ci/prepare-data.sh writes mods-lazy/ when
  // CDDA_LAZY_DATA_EXCLUDE=1) and are fetched from the same origin /
  // Cache Storage. Default off without the flag.
  let lazyModsPromise = null;
  async function ensureLazyMods() {
    if (lazyModsPromise) return lazyModsPromise;
    lazyModsPromise = (async () => {
      try {
        const params = new URLSearchParams(location.search);
        // The harness fixture URL carries no query string (the flag
        // arrives via the local fixture page), so also honor a session
        // flag the harness can set before boot (window.__CDDA_LAZYMODS),
        // mirroring the ?memfree=1 / __CDDA_MEMFREE pair from change #42.
        if (!params.has("lazymods") && window.__CDDA_LAZYMODS !== true) return { fetched: false, reason: "not-enabled" };
        const FS = window.FS || window.Module?.FS || globalThis.FS;
        if (!FS) return { fetched: false, reason: "no-fs" };
        const manifestResp = await fetch("mods-lazy/manifest.json");
        if (!manifestResp.ok) return { fetched: false, reason: "no-manifest:" + manifestResp.status };
        const manifest = await manifestResp.json();
        await CDDA_ASSETS.ensureUtilityLibrary("vendor/jszip-3.10.1.min.js", "JSZip");
        const JSZipLib = window.JSZip;
        if (!JSZipLib) return { fetched: false, reason: "no-jszip" };
        let fetchedFiles = 0;
        let fetchedMods = 0;
        for (const modId of manifest.mods || []) {
          const dir = "/data/mods/" + modId;
          let present = false;
          try { present = !!FS.stat(dir + "/modinfo.json"); } catch (_) { present = false; }
          if (present) continue;
          const zipResp = await fetch("mods-lazy/" + encodeURIComponent(modId) + ".zip");
          if (!zipResp.ok) throw new Error("lazy mod fetch failed: " + modId + " " + zipResp.status);
          const zip = await JSZipLib.loadAsync(await zipResp.arrayBuffer());
          for (const [relPath, entry] of Object.entries(zip.files)) {
            if (entry.dir) continue;
            const dest = dir + "/" + relPath;
            const slash = dest.lastIndexOf("/");
            if (slash > 0) FS.mkdirTree(dest.slice(0, slash));
            FS.writeFile(dest, await entry.async("uint8array"));
            fetchedFiles++;
          }
          fetchedMods++;
        }
        return { fetched: fetchedMods > 0, fetchedMods, fetchedFiles };
      } catch (error) {
        // Fail open to the preloaded set: enumeration proceeds with
        // whatever is present (same failure mode as a broken deploy).
        console.warn("ensureLazyMods failed:", error);
        lazyModsPromise = null;
        return { fetched: false, reason: String(error) };
      }
    })();
    return lazyModsPromise;
  }
  document.getElementById("settings-gear").onclick = () => {
    CDDA_SHELL.settingsMenu.style.display = CDDA_SHELL.settingsMenu.style.display === "none" ? "inherit" : "none";
  };
  CDDA_SHELL.canvas.addEventListener("click", () => { CDDA_SHELL.settingsMenu.style.display = "none"; });
  document.getElementById("toggle-fullscreen").onclick = () => {
    // screenfull comes from a CDN; a blocked/offline CDN must not turn
    // fullscreen into an uncaught error.  Fall back to the native API.
    // Both paths return promises that reject when the browser denies
    // fullscreen (e.g. no user-gesture credit); swallow those so they
    // never surface through the unhandledrejection handler.
    try {
      if (typeof screenfull !== "undefined" && screenfull.isEnabled) {
        Promise.resolve(screenfull.toggle()).catch(() => {});
        return;
      }
      if (document.fullscreenElement) {
        Promise.resolve(document.exitFullscreen()).catch(() => {});
      } else if (document.documentElement.requestFullscreen) {
        Promise.resolve(document.documentElement.requestFullscreen()).catch(() => {});
      }
    } catch (e) { console.warn("Fullscreen unavailable:", e); }
  };
  document.getElementById("switch-player").onclick = () => {
    CDDA_SHELL.settingsMenu.style.display = "none";
    if (window.game_unsaved || window.cdda_persistence_pending) {
      if (!confirm("Unsaved progress may be lost. Switch player anyway?\n（セーブしていない進行は失われる可能性があります）")) return;
    }
    location.reload();
  };
  let noticeTimer = null;
  function noticeMessage(message) {
    // Non-fatal notice: reuse the loading message area briefly instead of
    // hijacking the fatal-error overlay.  Overlapping notices reset the
    // timer instead of racing each other.
    const lastError = CDDA_ERRORS.lastError;
    CDDA_SHELL.loadingMessage.textContent = message + (lastError ? " [" + lastError.kind + "]" : "");
    CDDA_SHELL.loadingMessage.style.display = "block";
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (!CDDA_ERRORS.errorShown) CDDA_SHELL.loadingMessage.style.display = "none";
    }, 6000);
  }
  document.getElementById("export-saves").onclick = async () => {
    if (!CDDA_MODS.fsReady()) {
      noticeMessage("セーブ領域の復元が終わってからエクスポートしてください。 / Wait until the save filesystem has finished loading, then export.");
      return;
    }
    try {
      await Promise.all([
        CDDA_ASSETS.ensureUtilityLibrary("vendor/jszip-3.10.1.min.js", "JSZip"),
        CDDA_ASSETS.ensureUtilityLibrary("vendor/FileSaver-2.0.0.min.js", "saveAs"),
      ]);
      const zip = new JSZip();
      function isRealDir(p) { return p !== "." && p !== ".."; }
      function recurse(fs_path, zip_path) {
        const entries = Module.FS.readdir(fs_path).filter(isRealDir);
        for (const entry of entries) {
          const efs = fs_path + "/" + entry;
          const ezp = zip_path ? zip_path + "/" + entry : entry;
          const stat = FS.stat(efs);
          if (FS.isDir(stat.mode)) recurse(efs, ezp);
          else if (FS.isFile(stat.mode)) zip.file(ezp, FS.readFile(efs, { encoding: "binary" }));
        }
      }
      const saveRoot = CDDA_PROFILES.profileSaveRoot(window.CDDA_PROFILE);
      recurse(saveRoot, "");
      saveAs(await zip.generateAsync({ type: "blob" }), "saves-" + (window.CDDA_PROFILE || "default") + ".zip");
    } catch (error) {
      console.error("Export failed:", error);
      noticeMessage("エクスポートに失敗しました: " + error + " / Export failed.");
    }
  };
  /* Recovery path for evicted/lost browser storage: restore an Export
     Saves zip into the current profile's save root. Entries are
     validated (paths, duplicates, expanded sizes) before any write. */
  document.getElementById("import-saves").onclick = async () => {
    if (!CDDA_MODS.fsReady()) {
      noticeMessage("セーブ領域の復元が終わってからインポートしてください。 / Wait until the save filesystem has finished loading, then import.");
      return;
    }
    try {
      await CDDA_ASSETS.ensureUtilityLibrary("vendor/jszip-3.10.1.min.js", "JSZip");
      document.getElementById("saves-zip-input").click();
    } catch (error) {
      console.error("Import failed:", error);
      noticeMessage("インポートに失敗しました: " + error + " / Import failed.");
    }
  };
  document.getElementById("saves-zip-input").addEventListener("change", async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    const MAX_SAVE_ZIP_BYTES = 128 * 1024 * 1024;
    const MAX_SAVE_ZIP_ENTRIES = 20000;
    const MAX_SAVE_ENTRY_BYTES = 256 * 1024 * 1024;
    const MAX_SAVE_EXPANDED_BYTES = 512 * 1024 * 1024;
    try {
      if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_SAVE_ZIP_BYTES) {
        noticeMessage("ZIPが空か、圧縮サイズ上限128 MiBを超えています。 / ZIP is empty or exceeds the 128 MiB archive limit.");
        return;
      }
      noticeMessage("セーブをインポートしています... / Importing saves...");
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      function safeSaveZipPath(value) {
        if (typeof value !== "string" || !value || value.startsWith("/") ||
            value.includes("\\") || /^[A-Za-z]:/.test(value)) return null;
        const parts = [];
        for (const part of value.split("/")) {
          if (!part || part === ".") continue;
          if (part === ".." || /[\u0000-\u001f]/.test(part)) return null;
          parts.push(part);
        }
        return parts.length ? parts.join("/") : null;
      }
      const saveRoot = CDDA_PROFILES.profileSaveRoot(window.CDDA_PROFILE);
      const planned = [];
      const seenPaths = new Set();
      let expandedBytes = 0;
      let hasSav = false;
      zip.forEach((relPath, entry) => {
        if (entry.dir) return;
        const uncompressedBytes = entry && entry._data && entry._data.uncompressedSize;
        if (!Number.isSafeInteger(uncompressedBytes) || uncompressedBytes < 0 ||
            uncompressedBytes > MAX_SAVE_ENTRY_BYTES) {
          throw new Error("a file exceeds the per-file expansion limit or has an invalid size");
        }
        expandedBytes += uncompressedBytes;
        if (!Number.isSafeInteger(expandedBytes) || expandedBytes > MAX_SAVE_EXPANDED_BYTES) {
          throw new Error("total expanded size exceeds 512 MiB");
        }
        const safePath = safeSaveZipPath(relPath);
        if (!safePath || seenPaths.has(safePath)) throw new Error("invalid or duplicate path in ZIP: " + relPath);
        seenPaths.add(safePath);
        if (safePath.endsWith(".sav")) hasSav = true;
        planned.push([safePath, entry]);
        if (planned.length > MAX_SAVE_ZIP_ENTRIES) throw new Error("more than 20000 ZIP entries");
      });
      if (!planned.length) throw new Error("ZIP contains no files");
      if (!hasSav) throw new Error("no .sav file found — this does not look like an Export Saves zip");
      const fs = Module.FS || window.FS;
      for (const [safePath, entry] of planned) {
        const dest = saveRoot + "/" + safePath;
        const slash = dest.lastIndexOf("/");
        if (slash > 0) fs.mkdirTree(dest.slice(0, slash));
        fs.writeFile(dest, await entry.async("uint8array"));
      }
      await new Promise((resolve, reject) => {
        try { fs.syncfs(false, (e) => (e ? reject(e) : resolve())); }
        catch (e) { reject(e); }
      });
      noticeMessage("インポートが完了しました。再読み込みするとロード画面に表示されます。 / Import complete. Reload the page to see the character in the load list.");
    } catch (error) {
      console.error("Import failed:", error);
      noticeMessage("インポートに失敗しました: " + error + " / Import failed.");
    }
  });
  return {
    boot,
    noticeMessage,
    freeBootData,
    ensureLazyMods,
    get booted() { return booted; },
    set booted(v) { booted = v; },
  };
})();
