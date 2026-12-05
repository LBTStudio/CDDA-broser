// Boot orchestration, settings wiring, notices and save export. Loaded after
// shell.js (its top-level wiring reads the canvas/settingsMenu/loadingMessage
// constants declared there); startGame() calls boot() from shell.js, and
// noticeMessage/booted are consumed by the IDBFS hooks and mod-installer.js
// inside handlers that run after every script.
let booted = false;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Could not load " + src));
    document.body.appendChild(script);
  });
}

async function boot() {
  if (booted) return;
  booted = true;
  try {
    /* Ask the browser to shield our storage bucket from eviction.
       This protects the cached assets above AND the IDBFS save data.
       Denial is fine; everything still works, just less durably. */
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (e) { /* optional */ }

    /* Drop cache buckets from older shell versions so a naming bump
       never strands ~200MB of unreachable data on a small disk. */
    try {
      const names = await caches.keys();
      for (const name of names) {
        if (name.indexOf(ASSET_CACHE_PREFIX) === 0 && name !== ASSET_CACHE) await caches.delete(name);
      }
    } catch (e) { /* optional */ }

    /* Fetch both large assets in parallel through the persistent
       cache.  Either failing independently falls back to the stock
       loader for that asset. */
    const dataPromise = cachedAssetResponse(ASSET_DATA, "データ")
      .then((r) => r.arrayBuffer())
      .catch((e) => { console.warn("Data cache path unavailable; stock XHR loader will run:", e); return null; });
    const wasmPromise = cachedAssetResponse(ASSET_WASM, "本体")
      .catch((e) => { console.warn("Wasm cache path unavailable; stock loader will run:", e); return null; });
    let dataBuf = await dataPromise;
    let wasmResp = await wasmPromise;

    if (dataBuf) {
      /* file_packager's generated loader asks this hook for the
         package before falling back to its own XHR.  Hand the buffer
         over exactly once and drop our reference so the ~85MB is not
         retained twice. */
      Module.getPreloadedPackage = function () {
        const buf = dataBuf;
        dataBuf = null;
        return buf;
      };
    }
    if (wasmResp) {
      Module.instantiateWasm = function (imports, receiveInstance) {
        (async () => {
          try {
            const response = wasmResp;
            wasmResp = null;
            const out = await instantiateCachedWasm(response, imports);
            receiveInstance(out.instance, out.module);
          } catch (e) {
            /* Last resort: bypass the cache entirely. */
            try {
              const response = await fetch(ASSET_WASM, { cache: "reload" });
              if (!response.ok) throw new Error("Could not download WebAssembly");
              const out = await WebAssembly.instantiate(await response.arrayBuffer(), imports);
              receiveInstance(out.instance, out.module);
            } catch (e2) {
              console.error(e, e2);
              showFatalError("WebAssembly instantiation failed", String(e2));
            }
          } finally {
            wasmResp = null;
            delete Module.instantiateWasm;
          }
        })();
        return {};
      };
    }

    /* The data pack registers its preRun callback.  It must finish
       evaluating before the game runtime starts, otherwise CDDA scans
       lang/mo before the Japanese MO catalog exists in its virtual FS. */
    await loadScript(ASSET_DATA + ".js");
    await loadScript(ASSET_BASE + ".js");
  } catch (error) {
    booted = false;
    console.error(error);
    loadingMessage.textContent =
      "読み込みに失敗しました。再読み込みしてください。 / Failed to load game data. Reload and try again.";
  }
}

window.addEventListener("menuready", () => { loadingMessage.style.display = "none"; });
document.getElementById("settings-gear").onclick = () => {
  settingsMenu.style.display = settingsMenu.style.display === "none" ? "inherit" : "none";
};
canvas.addEventListener("click", () => { settingsMenu.style.display = "none"; });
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
  settingsMenu.style.display = "none";
  if (window.game_unsaved) {
    if (!confirm("Unsaved progress may be lost. Switch player anyway?\n（セーブしていない進行は失われる可能性があります）")) return;
  }
  location.reload();
};
let noticeTimer = null;
function noticeMessage(message) {
  // Non-fatal notice: reuse the loading message area briefly instead of
  // hijacking the fatal-error overlay.  Overlapping notices reset the
  // timer instead of racing each other.
  loadingMessage.textContent = message;
  loadingMessage.style.display = "block";
  if (noticeTimer !== null) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    noticeTimer = null;
    if (!errorShown) loadingMessage.style.display = "none";
  }, 6000);
}
document.getElementById("export-saves").onclick = async () => {
  // Guard the CDN dependencies and the pre-boot state so a menu click
  // can never surface as a fatal-looking uncaught error.
  if (typeof JSZip === "undefined" || typeof saveAs === "undefined") {
    noticeMessage("エクスポート用ライブラリを読み込めていません。接続を確認して再読み込みしてください。 / Export libraries did not load. Reload and try again.");
    return;
  }
  if (!window.Module || !Module.FS || !booted) {
    noticeMessage("ゲーム起動後にお使いください。 / Start the game first, then export.");
    return;
  }
  try {
    const zip = new JSZip();
    function isRealDir(p) { return p !== "." && p !== ".."; }
    function recurse(fs_path, zip_path) {
      const entries = Module.FS.readdir(fs_path).filter(isRealDir);
      for (const entry of entries) {
        const efs = fs_path + "/" + entry, ezp = zip_path + "/" + entry;
        const stat = FS.stat(efs);
        if (FS.isDir(stat.mode)) recurse(efs, ezp);
        else if (FS.isFile(stat.mode)) zip.file(ezp, FS.readFile(efs, { encoding: "binary" }));
      }
    }
    const saveRoot = profileSaveRoot(window.CDDA_PROFILE);
    recurse(saveRoot, "");
    saveAs(await zip.generateAsync({ type: "blob" }), "saves-" + (window.CDDA_PROFILE || "default") + ".zip");
  } catch (error) {
    console.error("Export failed:", error);
    noticeMessage("エクスポートに失敗しました: " + error + " / Export failed.");
  }
};
