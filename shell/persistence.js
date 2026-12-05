// Persistence hooks: run the one-time Japanese-default migration the first
// time the real IDBFS config is visible, and keep save-sync failures on
// screen until they clear. Loaded after boot.js (noticeMessage); the patched
// runtime calls these hooks by name after syncfs.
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
