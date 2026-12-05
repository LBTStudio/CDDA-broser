// Mod installer: drop a mod zip in, no rebuild needed. Loaded after shell.js;
// it consumes profileSaveRoot, booted, settingsMenu and noticeMessage from
// there, and the game FS via Module.FS once the game has booted.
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
