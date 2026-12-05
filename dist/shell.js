      const canvas = document.getElementById("canvas");
      const loadingMessage = document.getElementById("loading-message");
      const settingsMenu = document.getElementById("settings-menu");
      const profileScreen = document.getElementById("profile-screen");
      const profileInput = document.getElementById("profile-input");
      const profileStart = document.getElementById("profile-start");
      const profileList = document.getElementById("profile-list");

      /* Per-player save isolation: each name maps to /home/<name>/.cataclysm-dda
         inside the game's virtual FS (the game resolves HOME + "/.cataclysm-dda/").
         The name list itself lives in localStorage. */
      const LS_PROFILES = "cdda_web_profiles";
      const LS_LAST = "cdda_web_last_profile";

      /* The profile home is the one place per-player state lives: the game resolves
         HOME + "/.cataclysm-dda/", and mods live under the same root. It was computed by hand in
         five places with three different defaults, so a change to either the default name or the
         directory layout had to be found five times. */
      const PROFILE_DEFAULT = "web_user";
      const SAVE_DIR = "/.cataclysm-dda";
      function profileHome(profile) { return "/home/" + (profile || PROFILE_DEFAULT); }
      function profileSaveRoot(profile) { return profileHome(profile) + SAVE_DIR; }

      function getProfiles() {
        try { return JSON.parse(localStorage.getItem(LS_PROFILES) || "[]"); }
        catch (e) { return []; }
      }
      function setProfiles(list) { localStorage.setItem(LS_PROFILES, JSON.stringify(list)); }
      function sanitize(name) {
        return name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 24);
      }
      function renderProfileChips() {
        profileList.innerHTML = "";
        for (const p of getProfiles()) {
          const chip = document.createElement("span");
          chip.className = "profile-chip";
          chip.textContent = p;
          chip.onclick = () => startGame(p);
          const del = document.createElement("span");
          del.className = "del";
          del.textContent = "×";
          del.title = "Remove from list (save data stays in the browser)";
          del.onclick = (ev) => {
            ev.stopPropagation();
            setProfiles(getProfiles().filter((x) => x !== p));
            renderProfileChips();
          };
          chip.appendChild(del);
          profileList.appendChild(chip);
        }
      }
      profileInput.value = localStorage.getItem(LS_LAST) || "";
      renderProfileChips();

      function startGame(profile) {
        if (!profile) return;
        if (!getProfiles().includes(profile)) setProfiles(getProfiles().concat(profile));
        localStorage.setItem(LS_LAST, profile);
        window.CDDA_PROFILE = profile;
        // Module.ENV is created before a player chooses a profile.  Update
        // all locale-relevant paths before the Emscripten runtime starts.
        // CDDA 0.I can use either HOME/config or XDG_CONFIG_HOME depending on
        // its compile configuration, so both must refer to this profile.
        if (window.Module && Module.ENV) {
          const home = profileHome(profile);
          Module.ENV.HOME = home;
          Module.ENV.XDG_CONFIG_HOME = home + "/.config";
          Module.ENV.LANG = "ja";
          Module.ENV.LANGUAGE = "ja";
        }
        profileScreen.style.display = "none";
        loadingMessage.style.display = "block";
        boot();
      }
      profileStart.onclick = () => {
        const p = sanitize(profileInput.value);
        if (!p) { profileInput.placeholder = "letters/numbers only"; profileInput.value = ""; return; }
        startGame(p);
      };
      profileInput.addEventListener("keydown", (e) => { if (e.key === "Enter") profileStart.onclick(); });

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

      /* Migrate the prior English default to Japanese exactly once per
         profile, but never overwrite a language selected afterwards.
         Returns true when files were changed so the caller can persist. */
      function migrateJapaneseDefault(fs, configDir) {
        const optionsPath = configDir + "/options.json";
        const migrationPath = configDir + "/.web-ja-default-v3";
        if (fs.analyzePath(migrationPath).exists) return false;

        fs.mkdirTree(configDir);
        let options = [];
        if (fs.analyzePath(optionsPath).exists) {
          try {
            const saved = JSON.parse(fs.readFile(optionsPath, { encoding: "utf8" }));
            if (Array.isArray(saved)) options = saved;
          } catch (error) {
            console.warn("Could not read saved CDDA options; using defaults.", error);
          }
        }

        const languageOption = options.find((option) => option && option.name === "USE_LANG");
        if (!languageOption) {
          options.push({ name: "USE_LANG", value: "ja" });
        } else if (!languageOption.value || languageOption.value === "en") {
          languageOption.value = "ja";
        }

        fs.writeFile(optionsPath, JSON.stringify(options));
        fs.writeFile(migrationPath, "v3\n");
        return true;
      }

      /* The runtime mounts IDBFS over HOME/.cataclysm-dda and restores
         IndexedDB content *after* preRun; anything written there earlier
         would be shadowed by the mount.  This hook (called by the patched
         runtime right after syncfs(true)) is the first moment the real
         persistent config is visible.  Returning true persists changes. */
      window.CDDA_ON_IDBFS_MOUNTED = function (mountPoint) {
        const fs = Module.FS || FS;
        return migrateJapaneseDefault(fs, mountPoint + "/config");
      };

      /* Persistence errors stay visible until all pending writes succeed.
         A transient toast could disappear while the save is still at risk. */
      const saveWarning = document.getElementById("save-warning");
      window.CDDA_ON_IDBFS_SYNC_STATE = function (failed, detail) {
        saveWarning.hidden = !failed;
        saveWarning.textContent = failed ?
          "セーブのブラウザ保存に失敗しました。自動再試行中です。再読み込み・終了をせず、Export Savesでバックアップしてください。 / Save sync failed; retrying. Export a backup before leaving." : "";
        if (failed) console.warn("IDBFS sync failed:", detail);
      };

      /* Called by the patched runtime when IndexedDB is unavailable (storage
         pressure, private browsing, corrupted DB).  The game continues on
         in-memory storage; make that visible instead of failing silently. */
      window.CDDA_ON_IDBFS_ERROR = function (detail) {
        saveWarning.hidden = false;
        saveWarning.textContent = "ブラウザ保存を利用できません。再読み込み・終了前にExport Savesでバックアップしてください。 / Browser persistence unavailable; export a backup before leaving.";
        console.warn("IDBFS unavailable:", detail);
        noticeMessage(
          "\u6ce8\u610f: \u3053\u306e\u30d6\u30e9\u30a6\u30b6\u3067\u306f\u30bb\u30fc\u30d6\u3092\u4fdd\u5b58\u3067\u304d\u307e\u305b\u3093\uff08\u518d\u8aad\u307f\u8fbc\u307f\u3067\u6d88\u3048\u307e\u3059\uff09\u3002 / " +
          "Warning: saves cannot be persisted in this browser session.");
      };


      /* ---- Mod installer: drop a mod zip in, no rebuild needed ----
         Mods are unpacked into <profile HOME>/.cataclysm-dda/mods/<id>/,
         which is the game's standard user-mod search path
         (PATH_INFO::user_moddir) AND lives inside the IDBFS mount, so
         installed mods persist across reloads like saves do.  The game
         scans that directory at startup, so newly installed mods appear
         in the world's mod list after one reload. */
      function modRoot() {
        return profileSaveRoot(window.CDDA_PROFILE) + "/mods";
      }
      function fsReady() {
        return booted && window.Module && Module.FS;
      }
      function requestPersist() {
        if (typeof window.setFsNeedsSync === "function") window.setFsNeedsSync();
      }
      function listInstalledMods() {
        const fs = Module.FS;
        const root = modRoot();
        if (!fs.analyzePath(root).exists) return [];
        const out = [];
        for (const entry of fs.readdir(root)) {
          if (entry === "." || entry === "..") continue;
          const dir = root + "/" + entry;
          try {
            if (!fs.isDir(fs.stat(dir).mode)) continue;
          } catch (e) { continue; }
          let name = entry;
          try {
            const raw = fs.readFile(dir + "/modinfo.json", { encoding: "utf8" });
            const info = JSON.parse(raw).find((o) => o && o.type === "MOD_INFO");
            if (info) name = (info.name || entry) + "  [" + (info.id || entry) + "]";
          } catch (e) { /* keep directory name */ }
          out.push({ dir: entry, label: name });
        }
        return out;
      }
      function removeDirRecursive(fs, path) {
        for (const entry of fs.readdir(path)) {
          if (entry === "." || entry === "..") continue;
          const child = path + "/" + entry;
          if (fs.isDir(fs.stat(child).mode)) removeDirRecursive(fs, child);
          else fs.unlink(child);
        }
        fs.rmdir(path);
      }
      function renderModList() {
        const listEl = document.getElementById("mod-list");
        listEl.innerHTML = "";
        const mods = listInstalledMods();
        if (mods.length === 0) {
          listEl.innerHTML = '<div style="opacity:0.6; padding: 10px;">No user mods installed. / 追加MODはまだありません。</div>';
          return;
        }
        for (const mod of mods) {
          const row = document.createElement("div");
          row.className = "mod-row";
          const name = document.createElement("span");
          name.className = "mod-name";
          name.textContent = mod.label;
          const del = document.createElement("button");
          del.textContent = "削除 / Remove";
          del.onclick = () => {
            if (!confirm('Remove mod "' + mod.dir + '"?\n（このMODを削除します。ワールドが使用中の場合はロードできなくなる可能性があります）')) return;
            try {
              removeDirRecursive(Module.FS, modRoot() + "/" + mod.dir);
              requestPersist();
              renderModList();
              noticeMessage("MODを削除しました。反映には再読み込みが必要です。 / Mod removed. Reload to apply.");
            } catch (error) {
              console.error("Mod removal failed:", error);
              noticeMessage("削除に失敗しました: " + error + " / Removal failed.");
            }
          };
          row.appendChild(name);
          row.appendChild(del);
          listEl.appendChild(row);
        }
      }
      document.getElementById("manage-mods").onclick = () => {
        settingsMenu.style.display = "none";
        if (!fsReady()) {
          noticeMessage("ゲーム起動後にお使いください。 / Start the game first.");
          return;
        }
        renderModList();
        document.getElementById("mod-overlay").style.display = "block";
      };
      document.getElementById("install-mod").onclick = () => {
        settingsMenu.style.display = "none";
        if (typeof JSZip === "undefined") {
          noticeMessage("ZIP展開ライブラリを読み込めていません。接続を確認して再読み込みしてください。 / Zip library did not load. Reload and try again.");
          return;
        }
        if (!fsReady()) {
          noticeMessage("ゲーム起動後にお使いください。 / Start the game first, then install mods.");
          return;
        }
        document.getElementById("mod-zip-input").click();
      };
      document.getElementById("mod-zip-input").addEventListener("change", async (ev) => {
        const file = ev.target.files && ev.target.files[0];
        ev.target.value = "";
        if (!file) return;
        try {
          noticeMessage("MODを展開しています... / Unpacking mod...");
          const zip = await JSZip.loadAsync(await file.arrayBuffer());
          // Find every modinfo.json; each parent directory is one mod.
          // Handles zips with a top-level folder, without one, and
          // multi-mod bundles alike.
          const modDirs = [];
          zip.forEach((relPath, entry) => {
            if (entry.dir) return;
            const parts = relPath.split("/");
            if (parts[parts.length - 1].toLowerCase() === "modinfo.json") {
              modDirs.push(parts.slice(0, -1).join("/"));
            }
          });
          if (modDirs.length === 0) {
            noticeMessage("modinfo.json が見つかりません。CDDA用MODのzipか確認してください。 / No modinfo.json found in this zip.");
            return;
          }
          // Deepest-first so nested duplicates resolve to the closest mod dir.
          modDirs.sort((a, b) => b.length - a.length);
          const fs = Module.FS;
          let installed = 0;
          const installedNames = [];
          const handled = new Set();
          for (const prefix of modDirs) {
            if ([...handled].some((h) => prefix.startsWith(h + "/") || prefix === h)) continue;
            handled.add(prefix);
            // Mod directory name: last path segment, or the zip name for root-level mods.
            const dirName = (prefix ? prefix.split("/").pop() : file.name.replace(/\.zip$/i, ""))
              .replace(/[^A-Za-z0-9 ._-]/g, "_").trim() || "mod";
            const target = modRoot() + "/" + dirName;
            if (fs.analyzePath(target).exists) {
              if (!confirm('Mod "' + dirName + '" already exists. Overwrite?\n（同名のMODを上書きします）')) continue;
              removeDirRecursive(fs, target);
            }
            fs.mkdirTree(target);
            const prefixSlash = prefix ? prefix + "/" : "";
            const files = [];
            zip.forEach((relPath, entry) => {
              if (!entry.dir && relPath.startsWith(prefixSlash)) files.push([relPath, entry]);
            });
            for (const [relPath, entry] of files) {
              const rel = relPath.slice(prefixSlash.length);
              if (!rel || rel.includes("..")) continue;
              const dest = target + "/" + rel;
              const parent = dest.slice(0, dest.lastIndexOf("/"));
              fs.mkdirTree(parent);
              fs.writeFile(dest, new Uint8Array(await entry.async("arraybuffer")));
            }
            installed++;
            installedNames.push(dirName);
          }
          if (installed > 0) {
            requestPersist();
            noticeMessage("MODを導入しました: " + installedNames.join(", ") +
              " — 再読み込み後、ワールド作成/編集画面のMOD一覧に表示されます。 / Installed. Reload, then enable it in the world's mod list.");
          }
        } catch (error) {
          console.error("Mod install failed:", error);
          noticeMessage("MODの導入に失敗しました: " + error + " / Mod install failed.");
        }
      });

      /* ---- Japanese (IME) input bridge ----
         Browser IMEs compose only into focused editable DOM elements; the
         game's canvas never receives composition events, so kanji/kana
         could not be typed into any in-game text field.  The patched game
         runtime calls window.CDDA_SET_TEXT_INPUT(1/0) whenever it starts or
         stops SDL text input (i.e. whenever an in-game text field is or is
         not accepting characters), and drains window.cddaImeState from its
         event pump, re-injecting the text as regular SDL text events.

         Plain ASCII typing is unaffected: keydown/keyup bubble from the
         proxy up to the document, where SDL's own listeners consume them
         (and preventDefault keeps them out of the proxy's value).  During
         IME composition the browser suppresses those raw key events itself,
         so nothing is double-entered. */
      window.cddaImeState = { commits: [], preview: null };
      const imeProxy = document.getElementById("ime-proxy");
      let imeWanted = false;   // game-side text input state
      let imeComposing = false;

      function imeRefocus() {
        if (!imeWanted || errorShown) return;
        // Never steal focus from real UI (profile screen, dialogs).
        const a = document.activeElement;
        if (a && a !== document.body && a !== canvas && a !== imeProxy) return;
        try { imeProxy.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }

      window.CDDA_SET_TEXT_INPUT = function (on) {
        const want = !!on;
        if (want === imeWanted) { if (want) imeRefocus(); return; }
        imeWanted = want;
        if (want) {
          imeRefocus();
        } else {
          imeComposing = false;
          imeProxy.value = "";
          // Text queued for a closed field must not become map commands or
          // appear in the next filter. Blur may itself emit compositionend;
          // the handlers below check imeWanted before accepting that event.
          window.cddaImeState.commits.length = 0;
          window.cddaImeState.preview = null;
          if (document.activeElement === imeProxy) imeProxy.blur();
        }
      };

      /* While a composition is in progress the raw key events (the Enter
         that confirms a conversion, arrow keys that move between candidates,
         Escape that cancels it) belong to the IME, not to the game.  SDL's
         own listeners live on window; register capture-phase handlers first
         so those keys never reach the game as game input.  keyCode 229 is
         the standard "IME is processing" marker. */
      function imeSwallowKey(e) {
        if (imeWanted && !errorShown && e.target === imeProxy &&
            (imeComposing || e.isComposing || e.keyCode === 229)) {
          e.stopImmediatePropagation();
        }
      }
      window.addEventListener("keydown", imeSwallowKey, true);
      window.addEventListener("keyup", imeSwallowKey, true);

      imeProxy.addEventListener("compositionstart", () => {
        if (!imeWanted || errorShown) return;
        imeComposing = true;
        window.cddaImeState.preview = "";
      });
      imeProxy.addEventListener("compositionupdate", (e) => {
        if (!imeWanted || errorShown) return;
        window.cddaImeState.preview = e.data || "";
      });
      imeProxy.addEventListener("compositionend", (e) => {
        imeComposing = false;
        if (!imeWanted || errorShown) { imeProxy.value = ""; return; }
        const text = e.data || "";
        if (text) window.cddaImeState.commits.push(text);
        window.cddaImeState.preview = "";
        imeProxy.value = "";
      });
      // Anything that lands in the proxy outside a composition (e.g. a
      // paste, or an IME that commits without composition events) is
      // forwarded as committed text as well.
      imeProxy.addEventListener("input", (e) => {
        if (!imeWanted || errorShown) { imeProxy.value = ""; return; }
        if (imeComposing || e.isComposing) return;
        const text = imeProxy.value;
        if (text) window.cddaImeState.commits.push(text);
        imeProxy.value = "";
      });
      // Keep the proxy focused while the game wants text input: clicking
      // the canvas (to move the cursor, close menus, ...) must not silently
      // turn Japanese input off.
      imeProxy.addEventListener("blur", () => {
        if (!imeWanted) return;
        setTimeout(imeRefocus, 0);
      });
      document.addEventListener("mousedown", () => {
        if (imeWanted) setTimeout(imeRefocus, 0);
      });

      var Module = {
        preRun: [function () {
          const profile = window.CDDA_PROFILE || PROFILE_DEFAULT;
          const home = profileHome(profile);
          // Emscripten's generated runtime keeps its actual getenv() state in
          // the live global ENV object; Module.ENV is not imported into it.
          // Set this during preRun, before CDDA initializes PATH_INFO and
          // mounts IDBFS at getenv("HOME")/.cataclysm-dda.
          if (typeof ENV === "object") {
            ENV.HOME = home;
            ENV.XDG_CONFIG_HOME = home + "/.config";
            ENV.LANG = "ja_JP.UTF-8";
            ENV.LANGUAGE = "ja";
            /* Identity of the loaded data package (its HTTP ETag).  The
               runtime keeps its persisted JSON parse cache under a
               directory named after this value, so a new release starts a
               fresh cache and old ones are cleaned up.  When unknown
               (stock loader path) the runtime falls back to the game
               version string. */
            if (assetTags[ASSET_DATA]) {
              ENV.CDDA_DATA_VERSION = assetTags[ASSET_DATA];
            }
          }
          // The XDG path is not IDBFS-mounted (only used by USE_XDG_DIR
          // builds); seed it here so either compile configuration starts in
          // Japanese.  The HOME path is handled by the post-mount hook above.
          const fs = Module.FS || FS;
          migrateJapaneseDefault(fs, home + "/.config/cataclysm-dda");
        }],
        postRun: [],
        ENV: (function () {
          const env = {};
          if (window.CDDA_PROFILE) env.HOME = profileHome(window.CDDA_PROFILE);
          return env;
        })(),
        canvas: (function () {
          canvas.addEventListener("webglcontextlost", function (e) {
            showFatalError("WebGL context lost",
              "描画コンテキストが失われました。ページを再読み込みしてください。\nThe browser dropped the WebGL context (usually memory pressure). Reload the page.");
            e.preventDefault();
          }, false);
          return canvas;
        })(),
        setStatus: function (text) {
          if (text) loadingMessage.innerHTML = text;
          else loadingMessage.innerHTML = "Starting...";
        },
        totalDependencies: 0,
        monitorRunDependencies: function (left) {
          this.totalDependencies = Math.max(this.totalDependencies, left);
          Module.setStatus(left
            ? "Preparing... (" + (this.totalDependencies - left) + "/" + this.totalDependencies + ")"
            : "All downloads complete.");
        },
      };
      Module.setStatus("Downloading...");

      /* ---- Error reporting: never a blocking alert(); show a readable
         overlay with a recovery hint instead.  On 4GB Chromebooks the most
         common failures are memory-growth aborts and tab discards, which
         previously surfaced as a black screen with no menu. ---- */
      const errorOverlay = document.getElementById("error-overlay");
      const errorHint = document.getElementById("error-hint");
      const errorDetail = document.getElementById("error-detail");
      let errorShown = false;
      function showFatalError(kind, detail) {
        console.error("[CDDA-SHELL] " + kind + ":", detail);
        if (errorShown) return; // keep the first (root) cause visible
        errorShown = true;
        const text = String(detail || "");
        let hint =
          "再読み込みで直ることが多いです。改善しない場合は他のタブを全て閉じてからやり直してください。<br />" +
          "Reloading usually fixes this. If not, close all other tabs and try again.";
        if (/memory|allocat|OOM|grow/i.test(text)) {
          hint =
            "メモリ不足の可能性があります。他のタブやアプリを閉じてから再読み込みしてください。<br />" +
            "Likely out of memory. Close other tabs/apps, then reload.";
        }
        errorHint.innerHTML = hint;
        errorDetail.textContent = kind + "\n" + text;
        errorOverlay.style.display = "block";
        loadingMessage.style.display = "none";
      }
      window.onerror = function (event, source, lineno, colno, error) {
        let detail = error;
        if (typeof error === "number" && Module.getExceptionMessage) {
          try { detail = Module.getExceptionMessage(error); } catch (e) { /* keep number */ }
        }
        showFatalError("Uncaught exception", detail && detail.stack ? detail.stack : detail || event);
        return true;
      };
      window.addEventListener("unhandledrejection", (e) => {
        showFatalError("Unhandled promise rejection", e.reason && e.reason.stack ? e.reason.stack : e.reason);
      });
      Module.onAbort = function (what) {
        showFatalError("Runtime abort", what);
      };
      window.onbeforeunload = (e) => { if (window.game_unsaved) e.preventDefault(); };
