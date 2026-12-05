// Persistent asset cache: the ~120MB wasm+data pair cached in Cache Storage so a
// repeat visit starts from local disk (see the section comment below for why).
// Loaded before shell.js; boot() there consumes cachedAssetResponse,
// instantiateCachedWasm and the ASSET_* constants declared here. The
// asset_loader test evaluates this file together with boot() from shell.js.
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
const ASSET_CACHE_PREFIX = "cdda-assets-";
const ASSET_CACHE = ASSET_CACHE_PREFIX + "v1";
/* The Emscripten output base name, declared once for the runtime. The
   build declares the same names in ci/make-args.sh (CDDA_TARGET_JS /
   CDDA_TARGET_WASM); verify-static fails unless the two agree. */
const ASSET_BASE = "cataclysm-tiles";
const ASSET_WASM = ASSET_BASE + ".wasm";
const ASSET_DATA = ASSET_BASE + ".data";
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
  loadingMessage.textContent = "ダウンロード中 / Downloading: " + parts.join(" ・ ");
}
/* Resolved content identity per asset URL.  The game runtime keys
   its persisted JSON parse cache on the data package's identity, so
   a game update invalidates stale parse results wholesale. */
const assetTags = {};
async function cachedAssetResponse(url, label) {
  let cache = null;
  try { cache = await caches.open(ASSET_CACHE); } catch (e) { /* http:// or blocked storage */ }
  let cached = null;
  if (cache) { try { cached = await cache.match(url); } catch (e) { cached = null; } }
  const condHeaders = {};
  let cachedTag = "";
  if (cached) {
    cachedTag = cached.headers.get("x-cdda-etag") || "";
    if (cachedTag) condHeaders["If-None-Match"] = cachedTag;
  }
  let net = null;
  try { net = await fetch(url, { headers: condHeaders, cache: "no-cache" }); } catch (e) { net = null; }
  if (cached && net && net.status === 304) { assetTags[url] = cachedTag; return cached; }  // still current
  if (cached && (!net || !net.ok)) { assetTags[url] = cachedTag; return cached; }          // offline: play from cache
  if (!net || !net.ok) throw new Error("Could not download " + url);
  const total = Number(net.headers.get("Content-Length")) || 0;
  const etag = net.headers.get("ETag") || "";
  assetTags[url] = etag;
  let body;
  if (net.body && typeof TransformStream !== "undefined") {
    let loaded = 0;
    let lastProgress = 0;
    // Let the browser build Blob storage from a stream. Do not retain
    // every downloaded chunk in a JS array alongside the completed Blob.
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
    body = await new Response(net.body.pipeThrough(progress)).blob();
  } else {
    body = await net.blob();
  }
  const storeHeaders = {
    "Content-Type": net.headers.get("Content-Type") || "application/octet-stream",
  };
  if (etag) storeHeaders["x-cdda-etag"] = etag;
  if (cache) {
    // Blob is immutable and replayable; no Response tee/clone is needed.
    try { await cache.put(url, new Response(body, { headers: storeHeaders })); } catch (e) { console.warn("Asset cache write failed (quota?):", e); }
  }
  return new Response(body, { headers: storeHeaders });
}

async function instantiateCachedWasm(response, imports) {
  if (typeof WebAssembly.instantiateStreaming === "function" &&
      response.headers.get("Content-Type") === "application/wasm") {
    try {
      // Consume the only response. Keeping an unread clone as a fallback
      // queues the entire wasm body and can retain it throughout play.
      return await WebAssembly.instantiateStreaming(response, imports);
    } catch (e) {
      // Streaming may have consumed the body. Reacquire ONLY on failure.
      response = await cachedAssetResponse(ASSET_WASM, "本体");
    }
  }
  return WebAssembly.instantiate(await response.arrayBuffer(), imports);
}
