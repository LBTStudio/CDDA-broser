// Persistence hooks: run the one-time Japanese-default migration the first
// time the real IDBFS config is visible, and keep save-sync failures on
// screen until they clear. Encapsulated in an IIFE registered as
// window.CDDA_PERSISTENCE (see SHELL_INTERFACES.md): only migrateJapaneseDefault,
// requestStorageProtection and the cddaFilesystemReady accessor are public;
// the IDBFS window hooks remain the bridge to the patched runtime.
// Loaded after boot.js so the error hook can reach CDDA_BOOT.noticeMessage.
window.CDDA_PERSISTENCE = (() => {
  /* Migrate the prior English default to Japanese exactly once per
     profile, but never overwrite a language selected afterwards.
     Returns true when files were changed so the caller can persist. */
  function migrateJapaneseDefault(fs, configDir) {
    const optionsPath = configDir + "/options.json";
    const migrationPath = configDir + "/.web-ja-default-v3";
    if (fs.analyzePath(migrationPath).exists) return false;

    let options = [];
    if (fs.analyzePath(optionsPath).exists) {
      let saved;
      try {
        saved = JSON.parse(fs.readFile(optionsPath, { encoding: "utf8" }));
      } catch (error) {
        // A one-time language migration must never replace an unreadable
        // settings file with defaults. Preserve the original for recovery.
        console.warn("Could not read saved CDDA options; preserving the original file.", error);
        return false;
      }
      if (!Array.isArray(saved)) {
        console.warn("Saved CDDA options are not an array; preserving the original file.");
        return false;
      }
      options = saved;
    }

    fs.mkdirTree(configDir);
    const languageOption = options.find((option) => option && option.name === "USE_LANG");
    if (!languageOption) {
      options.push({ name: "USE_LANG", value: "ja" });
    } else if (!languageOption.value || languageOption.value === "en") {
      languageOption.value = "ja";
    }

    // The options file may already be mutated when writing the migration
    // marker fails (for example, a quota error). Still report the mutation
    // so the caller schedules IDBFS sync; retrying the marker is safe.
    fs.writeFile(optionsPath, JSON.stringify(options));
    try {
      fs.writeFile(migrationPath, "v3\n");
    } catch (error) {
      console.warn("Could not write CDDA language migration marker; updated options still need persistence.", error);
    }
    return true;
  }

  // The software SDL backend retains large CPU-side tileset surfaces.
  // WebGL avoids those copies; actual game/AI timing is not changed here.
  // Apply only after IDBFS restore. The mode is auto-detected at startup
  // (profile.js): opengles2 when hardware WebGL is available, else software.
  function applyWebRenderer(fs, configDir, mode) {
    if (!["opengles2", "software"].includes(mode)) return false;
    const file = configDir + "/options.json";
    try {
      let options = [];
      if (fs.analyzePath(file).exists) {
        options = JSON.parse(fs.readFile(file, { encoding: "utf8" }));
        if (!Array.isArray(options) || options.some(o => !o || typeof o !== "object")) {
          throw new Error("Invalid options array");
        }
      }
      const renderer = options.find(o => o.name === "RENDERER");
      if (renderer && renderer.value === mode) return false;
      if (renderer) renderer.value = mode;
      else options.push({ name: "RENDERER", value: mode });
      fs.mkdirTree(configDir);
      fs.writeFile(file, JSON.stringify(options));
      return true;
    } catch (error) {
      // Do not replace malformed/unreadable saved options with defaults.
      console.warn("Could not apply graphics choice; saved options retained.", error);
      return false;
    }
  }

  /* The runtime mounts IDBFS over HOME/.cataclysm-dda and restores
     IndexedDB content *after* preRun; anything written there earlier
     would be shadowed by the mount.  This hook (called by the patched
     runtime right after syncfs(true)) is the first moment the real
     persistent config is visible.  Returning true persists changes. */
  // Module.FS exists before the asynchronous IndexedDB restore finishes.
  // Mark the save tree ready only after restore + optional config migration;
  // if persistence is unavailable, the error hook marks MEMFS ready instead.
  let cddaFilesystemReady = false;
  window.CDDA_ON_IDBFS_MOUNTED = function (mountPoint) {
    const fs = Module.FS || FS;
    const configDir = mountPoint + "/config";
    try {
      const languageChanged = migrateJapaneseDefault(fs, configDir);
      const rendererChanged = applyWebRenderer(fs, configDir, CDDA_PROFILES.rendererMode.value);
      return languageChanged || rendererChanged;
    } finally {
      cddaFilesystemReady = true;
    }
  };

  /* Keep independent causes of reduced durability separate so a successful
     sync cannot hide a denied persistent-storage request. */
  const saveWarning = document.getElementById("save-warning");
  let cddaStorageProtectionGranted = null;
  let cddaSyncFailure = false;
  let cddaFilesystemUnavailable = false;

  function updateSaveWarning() {
    const messages = [];
    if (cddaFilesystemUnavailable) {
      messages.push("ブラウザ保存を利用できません。再読み込み・終了前にExport Savesでバックアップしてください。 / Browser persistence unavailable; export a backup before leaving.");
    } else {
      if (cddaSyncFailure) {
        messages.push("セーブのブラウザ保存に失敗しました。自動再試行中です。再読み込み・終了をせず、Export Savesでバックアップしてください。 / Save sync failed; retrying. Export a backup before leaving.");
      }
      if (cddaStorageProtectionGranted === false) {
        messages.push("ブラウザのストレージ保護が許可されていません。ストレージ整理でセーブが削除される可能性があります。定期的にExport Savesでバックアップしてください。 / Persistent-storage protection was not granted; browser cleanup may evict saves. Export backups regularly.");
      }
    }
    saveWarning.hidden = messages.length === 0;
    saveWarning.textContent = messages.join(" ");
  }

  window.CDDA_ON_STORAGE_PERSIST = function (granted) {
    // Tri-state: true = granted, false = denied under storage pressure
    // (warn), null = denied/unknown without pressure (no warning).
    cddaStorageProtectionGranted = granted === true ? true : (granted === false ? false : null);
    updateSaveWarning();
  };

  /* persist() is denied by default for most origins (browsers grant it
     silently only with engagement/install), so denial alone is not a
     user-visible problem. Warn only when the origin is actually close
     to its quota, where eviction of non-persistent storage becomes
     plausible. */
  function storageUnderPressure() {
    try {
      if (navigator.storage && typeof navigator.storage.estimate === "function") {
        return Promise.resolve(navigator.storage.estimate()).then(est => {
          if (!est || !est.quota) return false;
          return est.usage / est.quota >= 0.85;
        }, () => false);
      }
    } catch (_) { /* fall through to no-pressure */ }
    return Promise.resolve(false);
  }

  function settleStorageProtection(granted) {
    if (granted === true) {
      window.CDDA_ON_STORAGE_PERSIST(true);
      return Promise.resolve(true);
    }
    return storageUnderPressure().then(pressure => {
      window.CDDA_ON_STORAGE_PERSIST(pressure ? false : null);
      return !pressure;
    });
  }

  function requestStorageProtection() {
    try {
      if (navigator.storage && typeof navigator.storage.persist === "function") {
        return Promise.resolve(navigator.storage.persist()).then(
          granted => settleStorageProtection(granted === true),
          error => {
            console.warn("Persistent storage protection request failed:", error);
            return settleStorageProtection(false);
          }
        );
      }
      window.CDDA_ON_STORAGE_PERSIST(null);
      return Promise.resolve(false);
    } catch (error) {
      console.warn("Persistent storage protection request failed:", error);
      return settleStorageProtection(false);
    }
  }

  window.CDDA_ON_IDBFS_SYNC_STATE = function (failed, detail) {
    cddaSyncFailure = !!failed;
    /* The patched runtime's save gating (mapbuffer/overmap hash gates) reads
       this to fall back to full writes while a flush has failed, so no
       skipped write can strand a file that never reached IndexedDB. */
    window.cdda_idbfs_failed = !!failed;
    updateSaveWarning();
    if (failed) console.warn("IDBFS sync failed:", detail);
  };

  /* Called by the patched runtime when IndexedDB is unavailable (storage
     pressure, private browsing, corrupted DB).  The game continues on
     in-memory storage; make that visible instead of failing silently. */
  window.CDDA_ON_IDBFS_ERROR = function (detail) {
    // The runtime falls back to volatile MEMFS after a failed restore.
    // It is safe to use/export that in-memory tree, although it will not persist.
    cddaFilesystemReady = true;
    cddaFilesystemUnavailable = true;
    updateSaveWarning();
    console.warn("IDBFS unavailable:", detail);
    CDDA_BOOT.noticeMessage(
      "\u6ce8\u610f: \u3053\u306e\u30d6\u30e9\u30a6\u30b6\u3067\u306f\u30bb\u30fc\u30d6\u3092\u4fdd\u5b58\u3067\u304d\u307e\u305b\u3093\uff08\u518d\u8aad\u307f\u8fbc\u307f\u3067\u6d88\u3048\u307e\u3059\uff09\u3002 / " +
      "Warning: saves cannot be persisted in this browser session.");
  };
  return {
    migrateJapaneseDefault,
    requestStorageProtection,
    get cddaFilesystemReady() { return cddaFilesystemReady; },
    set cddaFilesystemReady(v) { cddaFilesystemReady = v; },
  };
})();
