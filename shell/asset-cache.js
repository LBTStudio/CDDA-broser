// Persistent asset cache: the release bundle (wasm+data+loaders) cached in
// Cache Storage as immutable snapshots so a repeat visit starts from the last
// complete release (see the section comment below for why). Encapsulated in an
// IIFE registered as window.CDDA_ASSETS: only the returned names are the public
// interface (see docs/architecture/SHELL_INTERFACES.md); everything else is
// file-private. boot() in boot.js consumes the registry. The asset_loader and
// offline_dependency tests evaluate this file together with boot.js regions.
window.CDDA_ASSETS = (() => {
  /* ---- Persistent asset cache ----------------------------------------
     GitHub Pages serves every asset with cache-control: max-age=600, so
     the regular HTTP cache re-downloads the ~120MB wasm+data pair on
     almost every visit (and low-disk Chromebooks evict it even sooner).
     Cache Storage entries do not expire by header; combined with
     navigator.storage.persist() they survive disk pressure, making every
     visit after the first start from local disk in seconds and keeping
     the game playable offline.  A conditional GET against the stored
     ETag still picks up new deployments automatically, and every failure
     path falls back to the stock Emscripten XHR loader, so this can only
     ever make loading faster, never break it. */
  /* Cache immutable release snapshots in separate buckets. Updating a
     release must never overwrite the last known-good offline bundle until
     every new object has been written and validated. */
  const LEGACY_ASSET_CACHE = "cdda-assets-v2";
  const ASSET_CACHE_V1 = "cdda-assets-v1";
  const LEGACY_ASSET_BUNDLE_COMPLETE = "__cdda_bundle_complete_v2__";
  const ASSET_BUNDLE_PREFIX = "cdda-assets-bundle-v3-";
  const ASSET_META_CACHE = "cdda-assets-meta-v3";
  const ASSET_ACTIVE_KEY = "__cdda_active_bundle_v3__";
  const ASSET_BUNDLE_COMPLETE = "__cdda_bundle_complete_v3__";
  const ASSET_BASE = "cataclysm-tiles";
  const ASSET_WASM = ASSET_BASE + ".wasm";
  const ASSET_WASM_JSPI = ASSET_BASE + "-jspi.wasm";
  const ASSET_DATA = ASSET_BASE + ".data";
  const ASSET_DATA_JS = ASSET_DATA + ".js";
  const ASSET_GLUE_JS = ASSET_BASE + ".js";
  const ASSET_GLUE_JS_JSPI = ASSET_BASE + "-jspi.js";
  /* Dual-backend selection: the staged site carries both the Asyncify and
     the JSPI glue/wasm pair (shared data package). JSPI suspends via native
     wasm stack switching, which measured roughly half the renderer CPU of
     Asyncify unwinding on worldgen/load; browsers without
     WebAssembly.promising keep the Asyncify pair. Selection is per-browser
     capability, so a cached bundle only ever contains one backend's set. */
  const USE_JSPI_BACKEND =
    typeof WebAssembly !== "undefined" &&
    typeof WebAssembly.promising === "function";
  const ACTIVE_WASM = USE_JSPI_BACKEND ? ASSET_WASM_JSPI : ASSET_WASM;
  const ACTIVE_GLUE_JS = USE_JSPI_BACKEND ? ASSET_GLUE_JS_JSPI : ASSET_GLUE_JS;
  const BOOT_ASSET_URLS = [
    ASSET_DATA, ACTIVE_WASM,
    ASSET_DATA_JS, ACTIVE_GLUE_JS,
  ];
  const assetProgress = {};
  function showLoadProgress(label, loaded, total) {
    assetProgress[label] = { loaded: loaded, total: total };
    const parts = [];
    for (const key in assetProgress) {
      const p = assetProgress[key];
      const mb = (p.loaded / (1024 * 1024)).toFixed(1);
      if (p.total > 0) {
        /* Content-Length is the compressed size while the reader counts
           decompressed bytes, so never announce more than 99%. */
        const pct = Math.min(99, Math.floor((p.loaded / p.total) * 100));
        parts.push(key + " " + mb + " MB (" + pct + "%)");
      } else {
        parts.push(key + " " + mb + " MB");
      }
    }
    CDDA_SHELL.loadingMessage.textContent = "ダウンロード中 / Downloading: " + parts.join(" ・ ");
  }
  /* Resolved content identity per asset URL. The game runtime keys its
     persisted JSON parse cache on the data package's identity. */
  const assetTags = {};
  let assetCacheBatchActive = false;
  let assetCacheFallbackUsed = false;
  let assetReadCache = null;
  let activeAssetCacheName = "";
  const pendingAssetCacheWrites = new Map();

  async function cachedAssetResponse(url, label) {
    const cache = assetReadCache;
    let cached = null;
    if (cache) { try { cached = await cache.match(url); } catch (e) { cached = null; } }
    const condHeaders = {};
    let cachedTag = "";
    if (cached) {
      cachedTag = cached.headers.get("x-cdda-etag") || "";
      if (cachedTag) condHeaders["If-None-Match"] = cachedTag;
    }
    /* Prefer a compressed sibling staged next to the raw asset
       (stage-site.sh generates it): brotli first (change #50:
       measured data 36.8MB -> 31.5MB, wasm 11.6MB -> 6.3MB vs gzip),
       then gzip, so a cold visit transfers far fewer bytes. The
       stored x-cdda-etag is whichever variant answered, so
       conditional revalidation stays self-consistent; a
       missing/failing variant simply falls back to the next one and
       ultimately to the raw URL below. */
    const wantCompressed = typeof DecompressionStream !== "undefined" && /\.(wasm|data)$/.test(url);
    let net = null;
    let gz = false;
    let compressedFormat = null;
    if (wantCompressed) {
      for (const [suffix, format] of [[".br", "brotli"], [".gz", "gzip"]]) {
        try { net = await fetch(url + suffix, { headers: condHeaders, cache: "no-cache" }); } catch (e) { net = null; }
        if (net && (net.status === 304 || net.ok)) {
          compressedFormat = format;
          gz = format === "gzip";
          break;
        }
        net = null;
      }
    }
    if (!net) {
      try { net = await fetch(url, { headers: condHeaders, cache: "no-cache" }); } catch (e) { net = null; }
    }
    if (cached && net && net.status === 304) {
      assetTags[url] = cachedTag;
      return cached;
    }
    if (cached && (!net || !net.ok)) {
      // Never mix this older file with fresh files from the same release.
      // boot() will select the last complete four-file snapshot as a unit.
      assetTags[url] = cachedTag;
      assetCacheFallbackUsed = true;
      return cached;
    }
    if (!net || !net.ok) throw new Error("Could not download " + url);
    const total = Number(net.headers.get("Content-Length")) || 0;
    const etag = net.headers.get("ETag") || "";
    assetTags[url] = etag;
    let body;
    if (net.body) {
      let stream = net.body;
      if (typeof TransformStream !== "undefined") {
        let loaded = 0;
        let lastProgress = 0;
        // Let the browser build Blob storage from a stream. Do not retain
        // every downloaded chunk in a JS array alongside the completed Blob.
        // Progress counts compressed bytes when the .gz variant answered,
        // so the percentage stays meaningful against its Content-Length.
        const progress = new TransformStream({
          transform(chunk, controller) {
            loaded += chunk.byteLength;
            const now = performance.now();
            if (now - lastProgress >= 100) {
              showLoadProgress(label, loaded, total);
              lastProgress = now;
            }
            controller.enqueue(chunk);
          },
          flush() { showLoadProgress(label, loaded, total); },
        });
        stream = stream.pipeThrough(progress);
      }
      if (compressedFormat) stream = stream.pipeThrough(new DecompressionStream(compressedFormat));
      body = await new Response(stream).blob();
    } else {
      body = await net.blob();
    }
    const storeHeaders = {
      "Content-Type": gz
        ? (url.endsWith(".wasm") ? "application/wasm" : "application/octet-stream")
        : (net.headers.get("Content-Type") || "application/octet-stream"),
    };
    if (etag) storeHeaders["x-cdda-etag"] = etag;
    // During boot, stage the new response in memory. The active cache
    // bucket remains immutable; commitAssetCacheBatch creates a new bucket.
    if (assetCacheBatchActive) {
      pendingAssetCacheWrites.set(url, { body, headers: storeHeaders });
    }
    return new Response(body, { headers: storeHeaders });
  }

  async function readBundleFromCache(name, markerKey) {
    let cache = null;
    try { cache = await caches.open(name); } catch (e) { return null; }
    if (!cache) return null;
    try {
      const marker = await cache.match(markerKey);
      if (!marker) return null;
      const responses = await Promise.all(BOOT_ASSET_URLS.map(url => cache.match(url)));
      if (!responses.every(Boolean)) {
        try { await cache.delete(markerKey); } catch (_) {}
        return null;
      }
      const assets = {};
      BOOT_ASSET_URLS.forEach((url, i) => { assets[url] = responses[i]; });
      return { name, cache, assets };
    } catch (e) {
      console.warn("Could not validate cached asset bundle:", name, e);
      return null;
    }
  }

  async function readCompleteCachedBundle() {
    // The active pointer is written only after a versioned bucket is
    // complete. A failed update therefore leaves the previous pointer intact.
    try {
      const meta = await caches.open(ASSET_META_CACHE);
      const pointer = await meta.match(ASSET_ACTIVE_KEY);
      if (pointer) {
        const name = await pointer.text();
        const active = await readBundleFromCache(name, ASSET_BUNDLE_COMPLETE);
        if (active) {
          activeAssetCacheName = active.name;
          assetReadCache = active.cache;
          return active;
        }
        try { await meta.delete(ASSET_ACTIVE_KEY); } catch (_) {}
      }
    } catch (e) {
      console.warn("Could not read active asset cache pointer:", e);
    }

    // If the active bucket was evicted or damaged, recover the most recent
    // other complete v3 snapshot before falling back to the legacy bucket.
    // Cache names contain a zero-padded timestamp, so reverse lexical order
    // gives newest-first ordering without reading the large assets into JS.
    try {
      const names = ( await caches.keys() )
        .filter(name => name.startsWith(ASSET_BUNDLE_PREFIX))
        .sort()
        .reverse();
      for (const name of names) {
        const backup = await readBundleFromCache(name, ASSET_BUNDLE_COMPLETE);
        if (!backup) continue;
        activeAssetCacheName = backup.name;
        assetReadCache = backup.cache;
        try {
          const meta = await caches.open(ASSET_META_CACHE);
          await meta.put(ASSET_ACTIVE_KEY, new Response(name, {
            headers: { "Content-Type": "text/plain" },
          }));
        } catch (e) {
          console.warn("Recovered a complete cached bundle but could not restore its pointer:", e);
        }
        console.warn("Recovered previous complete asset bundle:", name);
        return backup;
      }
    } catch (e) {
      console.warn("Could not search prior complete asset bundles:", e);
    }

    // Upgrade path: v2 bundles have a completion marker but shared mutable
    // entries. Preserve one as rollback until a new v3 snapshot is active.
    const legacy = await readBundleFromCache(
      LEGACY_ASSET_CACHE, LEGACY_ASSET_BUNDLE_COMPLETE );
    if (legacy) {
      activeAssetCacheName = legacy.name;
      assetReadCache = legacy.cache;
      return legacy;
    }

    activeAssetCacheName = "";
    assetReadCache = null;
    return null;
  }

  async function commitAssetCacheBatch() {
    /* Snapshot the staged writes at entry: boot() may start the next boot's
       staging (or clear the shared map) while this commit is still running
       in the background, and the map is then no longer ours. */
    const staged = new Map(pendingAssetCacheWrites);
    if (staged.size === 0) {
      // Every resource was validated by a 304 against the active snapshot.
      // There is nothing new to write, and no cache mutation is necessary.
      return;
    }

    const previousName = activeAssetCacheName;
    const stagingName = ASSET_BUNDLE_PREFIX +
      Date.now().toString().padStart(13, "0") + "-" +
      Math.random().toString(36).slice(2, 9);
    let staging = null;
    let activated = false;
    try {
      staging = await caches.open(stagingName);
      if (!staging) throw new Error("Could not open staging cache");
      for (const url of BOOT_ASSET_URLS) {
        const item = staged.get(url);
        let response = null;
        if (item) {
          response = new Response(item.body, { headers: item.headers });
        } else if (assetReadCache) {
          response = await assetReadCache.match(url);
        }
        if (!response) {
          throw new Error("Missing " + url + " while preparing the new asset bundle");
        }
        await staging.put(url, response);
      }

      await staging.put(ASSET_BUNDLE_COMPLETE, new Response("complete-v3", {
        headers: { "Content-Type": "text/plain" },
      }));
      const verified = await Promise.all(BOOT_ASSET_URLS.map(url => staging.match(url)));
      if (!verified.every(Boolean)) throw new Error("Staged asset bundle did not validate");

      const meta = await caches.open(ASSET_META_CACHE);
      await meta.put(ASSET_ACTIVE_KEY, new Response(stagingName, {
        headers: { "Content-Type": "text/plain" },
      }));
      activated = true;
      activeAssetCacheName = stagingName;
      assetReadCache = staging;
    } catch (e) {
      // A failed put/verification/pointer update only damages this staging
      // bucket. The last known-good bucket and active pointer stay untouched.
      if (!activated) {
        try { await caches.delete(stagingName); } catch (_) {}
      }
      console.warn("Asset bundle cache update failed; previous bundle retained:", e);
      return;
    } finally {
      /* Delete only the entries this commit snapshot consumed: a later
         boot may have staged newer writes for the same URLs while this
         commit was running, and clearing the whole map would silently
         drop them (cache miss on the next visit). */
      for (const [stagedUrl, stagedItem] of staged) {
        if (pendingAssetCacheWrites.get(stagedUrl)?.body === stagedItem.body) {
          pendingAssetCacheWrites.delete(stagedUrl);
        }
      }
    }

    // Keep the current and immediately previous immutable buckets. This
    // bounds storage while retaining rollback for one subsequent release.
    try {
      const names = await caches.keys();
      const keep = new Set([stagingName, previousName]);
      try {
        const meta = await caches.open(ASSET_META_CACHE);
        const pointer = await meta.match(ASSET_ACTIVE_KEY);
        if (pointer) keep.add(await pointer.text());
      } catch (e) { /* pointer read is advisory */ }
      for (const name of names) {
        if (name.startsWith(ASSET_BUNDLE_PREFIX) && !keep.has(name)) {
          try { await caches.delete(name); } catch (_) {}
        }
      }
      // Keep v2 only when it was the previous complete bundle. If there
      // was no marked v2 bundle, any remaining v2 entries are legacy debris
      // and must not occupy scarce disk space indefinitely.
      if (previousName !== LEGACY_ASSET_CACHE) {
        try { await caches.delete(LEGACY_ASSET_CACHE); } catch (_) {}
      }
      try { await caches.delete(ASSET_CACHE_V1); } catch (_) {}
    } catch (e) {
      console.warn("Asset cache cleanup failed:", e);
    }
  }

  async function instantiateCachedWasm(response, imports) {
    // Every boot asset must remain from the same selected release. A stream
    // compile failure consumes its body, so a retry must verify the ETag
    // before accepting the re-fetched wasm; otherwise a deployment that
    // races startup could mix a new wasm with the selected data/JS files.
    const expectedTag = response.headers.get("x-cdda-etag") || "";
    if (typeof WebAssembly.instantiateStreaming === "function" &&
        response.headers.get("Content-Type") === "application/wasm") {
      try {
        // Consume the only response. Keeping an unread clone as a fallback
        // queues the entire wasm body and can retain it throughout play.
        return await WebAssembly.instantiateStreaming(response, imports);
      } catch (e) {
        // Streaming may have consumed the body. Reacquire ONLY on failure,
        // and only if it is still the exact wasm release selected at boot.
        const retry = await cachedAssetResponse(ACTIVE_WASM, "本体");
        const retryTag = retry.headers.get("x-cdda-etag") || "";
        if (!expectedTag || retryTag !== expectedTag) {
          throw new Error("Refusing to mix WebAssembly from a different or unidentified asset release");
        }
        response = retry;
      }
    }
    return WebAssembly.instantiate(await response.arrayBuffer(), imports);
  }

  /* JSZip/FileSaver power user-initiated save export and MOD installation.
     Cache them separately from the atomic game bundle so they remain usable
     after the browser's ordinary HTTP cache expires. Versioned file names
     make a cached script immutable; a new library version gets a new URL. */
  const UTILITY_SCRIPT_CACHE = "cdda-utility-scripts-v1";
  const utilityTextLoads = new Map();
  const utilityLibraryLoads = new Map();
  const utilityScriptUrls = [
    "vendor/jszip-3.10.1.min.js",
    "vendor/FileSaver-2.0.0.min.js",
  ];

  function getUtilityScriptText(src) {
    const url = new URL(src, document.baseURI).href;
    if (utilityTextLoads.has(url)) return utilityTextLoads.get(url);
    const task = (async () => {
      let cache = null;
      try { cache = await caches.open(UTILITY_SCRIPT_CACHE); } catch (e) { /* optional storage */ }
      if (cache) {
        try {
          const cached = await cache.match(url);
          if (cached) return await cached.text();
        } catch (e) { console.warn("Could not read cached utility script:", src, e); }
      }

      let response;
      try {
        response = await fetch(url, { cache: "no-cache" });
      } catch (error) {
        throw new Error("Utility script is unavailable offline and has no persistent copy: " + src);
      }
      if (!response || !response.ok) {
        throw new Error("Could not download utility script: " + src);
      }
      const source = await response.text();
      if (cache) {
        try {
          await cache.put(url, new Response(source, {
            headers: { "Content-Type": "text/javascript" },
          }));
        } catch (e) {
          console.warn("Could not persist utility script (quota?):", src, e);
        }
      }
      return source;
    })();
    utilityTextLoads.set(url, task);
    task.finally(() => {
      if (utilityTextLoads.get(url) === task) utilityTextLoads.delete(url);
    }).catch(() => {});
    return task;
  }

  async function ensureUtilityLibrary(src, globalName) {
    if (typeof window[globalName] !== "undefined") return;
    if (utilityLibraryLoads.has(src)) return utilityLibraryLoads.get(src);
    const task = (async () => {
      const source = await getUtilityScriptText(src);
      const objectUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
      try {
        await new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = objectUrl;
          script.onload = resolve;
          script.onerror = () => reject(new Error("Could not execute cached utility script: " + src));
          document.body.appendChild(script);
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      if (typeof window[globalName] === "undefined") {
        throw new Error("Utility script did not define " + globalName + ": " + src);
      }
    })();
    utilityLibraryLoads.set(src, task);
    try {
      await task;
    } finally {
      if (utilityLibraryLoads.get(src) === task) utilityLibraryLoads.delete(src);
    }
  }

  async function precacheUtilityScripts() {
    await Promise.all(utilityScriptUrls.map(async src => {
      try { await getUtilityScriptText(src); }
      catch (e) { console.warn("Utility script pre-cache skipped:", src, e); }
    }));
  }
  return {
    ACTIVE_GLUE_JS,
    ACTIVE_WASM,
    ASSET_BASE,
    ASSET_CACHE_V1,
    ASSET_DATA,
    ASSET_DATA_JS,
    ASSET_GLUE_JS,
    ASSET_GLUE_JS_JSPI,
    ASSET_WASM,
    ASSET_WASM_JSPI,
    BOOT_ASSET_URLS,
    USE_JSPI_BACKEND,
    assetTags,
    cachedAssetResponse,
    commitAssetCacheBatch,
    ensureUtilityLibrary,
    instantiateCachedWasm,
    pendingAssetCacheWrites,
    precacheUtilityScripts,
    readCompleteCachedBundle,
    get assetCacheBatchActive() { return assetCacheBatchActive; },
    set assetCacheBatchActive(v) { assetCacheBatchActive = v; },
    get assetCacheFallbackUsed() { return assetCacheFallbackUsed; },
    set assetCacheFallbackUsed(v) { assetCacheFallbackUsed = v; },
    get activeAssetCacheName() { return activeAssetCacheName; },
  };
})();
