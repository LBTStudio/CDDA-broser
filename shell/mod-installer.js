// Mod installer: drop a mod zip in, no rebuild needed. Encapsulated since
// Round 51: the whole body runs in an IIFE registered as window.CDDA_MODS,
// returning only fsReady (consumed by boot.js save export). modRoot,
// listInstalledMods, removeDirRecursive, renderModList and requestPersist
// are file-private by construction. Loaded after shell.js; it consumes
// CDDA_PROFILES.profileSaveRoot (profile.js), CDDA_BOOT accessors and the game
// FS via Module.FS once the game has booted.
window.CDDA_MODS = (() => {
  /* ---- Mod installer: drop a mod zip in, no rebuild needed ----
     Mods are unpacked into <profile HOME>/.cataclysm-dda/mods/<id>/,
     which is the game's standard user-mod search path
     (PATH_INFO::user_moddir) AND lives inside the IDBFS mount, so
     installed mods persist across reloads like saves do.  The game
     scans that directory at startup, so newly installed mods appear
     in the world's mod list after one reload. */
  function modRoot() {
    return CDDA_PROFILES.profileSaveRoot(window.CDDA_PROFILE) + "/mods";
  }
  function fsReady() {
    return !!(CDDA_BOOT.booted && window.Module && Module.FS && CDDA_PERSISTENCE.cddaFilesystemReady);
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
          CDDA_BOOT.noticeMessage("MODを削除しました。反映には再読み込みが必要です。 / Mod removed. Reload to apply.");
        } catch (error) {
          console.error("Mod removal failed:", error);
          CDDA_BOOT.noticeMessage("削除に失敗しました: " + error + " / Removal failed.");
        }
      };
      row.appendChild(name);
      row.appendChild(del);
      listEl.appendChild(row);
    }
  }
  document.getElementById("manage-mods").onclick = () => {
    CDDA_SHELL.settingsMenu.style.display = "none";
    if (!fsReady()) {
      CDDA_BOOT.noticeMessage("ゲーム起動後にお使いください。 / Start the game first.");
      return;
    }
    renderModList();
    document.getElementById("mod-overlay").style.display = "block";
  };
  document.getElementById("install-mod").onclick = async () => {
    CDDA_SHELL.settingsMenu.style.display = "none";
    if (!fsReady()) {
      CDDA_BOOT.noticeMessage("ゲーム起動後にお使いください。 / Start the game first, then install mods.");
      return;
    }
    try {
      await CDDA_ASSETS.ensureUtilityLibrary("vendor/jszip-3.10.1.min.js", "JSZip");
      document.getElementById("mod-zip-input").click();
    } catch (error) {
      CDDA_BOOT.noticeMessage("ZIP展開ライブラリを利用できません。オンラインで一度読み込むか、ブラウザ保存領域を確認してください。 / ZIP library unavailable; connect once to cache it or check browser storage.");
    }
  };
  document.getElementById("mod-zip-input").addEventListener("change", async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    // ZIP parsing and expanded file buffers compete with the game WASM
    // heap. Bound both the compressed archive and its declared expansion
    // before reading any entry into MEMFS; ZIP bombs and huge local files
    // must not be able to freeze/crash low-memory Chromebooks.
    const MAX_MOD_ZIP_BYTES = 128 * 1024 * 1024;
    const MAX_MOD_ZIP_EXPANDED_BYTES = 256 * 1024 * 1024;
    const MAX_MOD_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
    const MAX_MOD_ZIP_ENTRIES = 20000;

    // Archive metadata is untrusted. A crafted DEFLATE stream can produce
    // more bytes than its declared uncompressedSize, so check actual output
    // incrementally before buffering a whole file or writing it to MEMFS.
    async function readZipEntryBounded(entry, expansionState) {
      return new Promise((resolve, reject) => {
        const declaredBytes = entry && entry._data && entry._data.uncompressedSize;
        let output = null;
        let fileBytes = 0;
        let settled = false;
        let stream;
        const fail = error => {
          if (settled) return;
          settled = true;
          try { if (stream) stream.pause(); } catch (e) { /* best effort stop */ }
          // Drop the sole expanded-file buffer immediately on all failures.
          output = null;
          reject(error instanceof Error ? error : new Error(String(error)));
        };
        try {
          if (!Number.isSafeInteger(declaredBytes) || declaredBytes < 0 ||
              declaredBytes > MAX_MOD_ZIP_ENTRY_BYTES) {
            throw new Error("MOD ZIP entry has an invalid declared expansion size");
          }
          // Allocate the final byte buffer once. The previous chunk-list +
          // flattening pass temporarily kept two copies of up to 64 MiB.
          output = new Uint8Array(declaredBytes);
          stream = entry.internalStream("uint8array");
          stream.on("data", chunk => {
            if (settled) return;
            if (!chunk || !Number.isSafeInteger(chunk.byteLength) || chunk.byteLength < 0) {
              fail(new Error("MOD ZIP yielded an invalid data chunk"));
              return;
            }
            const nextFileBytes = fileBytes + chunk.byteLength;
            const nextExpandedBytes = expansionState.totalBytes + chunk.byteLength;
            if (!Number.isSafeInteger(nextFileBytes) || nextFileBytes > MAX_MOD_ZIP_ENTRY_BYTES) {
              fail(new Error("MOD file actual expansion exceeds the 64 MiB per-file limit"));
              return;
            }
            if (nextFileBytes > declaredBytes) {
              fail(new Error("MOD file actual expansion exceeds its declared size; the 64 MiB per-file limit remains enforced"));
              return;
            }
            if (!Number.isSafeInteger(nextExpandedBytes) ||
                nextExpandedBytes > MAX_MOD_ZIP_EXPANDED_BYTES) {
              fail(new Error("MOD ZIP actual expansion exceeds the 256 MiB total limit"));
              return;
            }
            try {
              // Copy synchronously into the final buffer; never retain stream chunks.
              output.set(chunk, fileBytes);
            } catch (error) {
              fail(error);
              return;
            }
            fileBytes = nextFileBytes;
            expansionState.totalBytes = nextExpandedBytes;
          }).on("error", fail).on("end", () => {
            if (settled) return;
            if (fileBytes !== declaredBytes) {
              fail(new Error("MOD file actual expansion does not match its declared size"));
              return;
            }
            settled = true;
            const result = output;
            output = null;
            resolve(result);
          });
          stream.resume();
        } catch (error) {
          fail(error);
        }
      });
    }

    // Count central-directory records before JSZip parses them into an object graph.
    // The post-parse entry limit alone is too late for ZIPs with millions of tiny entries.
    function preflightZipEntryCount(buffer, maxEntries) {
      const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const length = bytes.byteLength;
      const signatureAt = (offset, signature) =>
        offset >= 0 && offset + 4 <= length && view.getUint32(offset, true) === signature;
      const readU64 = offset => {
        if (offset < 0 || offset + 8 > length) throw new Error("Truncated ZIP64 field");
        const value = view.getUint32(offset + 4, true) * 0x100000000 +
          view.getUint32(offset, true);
        if (!Number.isSafeInteger(value)) throw new Error("ZIP64 offset or size is too large");
        return value;
      };

      // EOCD may be followed by up to 65535 bytes of comment.
      let eocd = -1;
      const firstCandidate = Math.max(0, length - 22 - 0xffff);
      for (let offset = length - 22; offset >= firstCandidate; --offset) {
        if (signatureAt(offset, 0x06054b50) &&
            offset + 22 + view.getUint16(offset + 20, true) === length) {
          eocd = offset;
          break;
        }
      }
      if (eocd < 0) throw new Error("Invalid ZIP: end-of-central-directory record not found");
      if (view.getUint16(eocd + 4, true) !== 0 ||
          view.getUint16(eocd + 6, true) !== 0) {
        throw new Error("Multi-disk ZIP archives are not supported");
      }

      let declaredOnDisk = view.getUint16(eocd + 8, true);
      let declaredTotal = view.getUint16(eocd + 10, true);
      let centralSize = view.getUint32(eocd + 12, true);
      let centralOffset = view.getUint32(eocd + 16, true);
      let centralEnd = eocd;
      const locator = eocd - 20;
      const hasZip64Locator = signatureAt(locator, 0x07064b50);

      if (hasZip64Locator) {
        if (view.getUint32(locator + 4, true) !== 0 ||
            view.getUint32(locator + 16, true) !== 1) {
          throw new Error("Multi-disk ZIP64 archives are not supported");
        }
        const zip64Offset = readU64(locator + 8);
        if (!signatureAt(zip64Offset, 0x06064b50) || zip64Offset + 56 > length) {
          throw new Error("Invalid ZIP64 end-of-central-directory record");
        }
        const recordSize = readU64(zip64Offset + 4);
        if (recordSize < 44 || zip64Offset + 12 + recordSize !== locator) {
          throw new Error("Invalid ZIP64 end-of-central-directory length");
        }
        if (view.getUint32(zip64Offset + 16, true) !== 0 ||
            view.getUint32(zip64Offset + 20, true) !== 0) {
          throw new Error("Multi-disk ZIP64 archives are not supported");
        }
        const entriesOnDisk64 = readU64(zip64Offset + 24);
        declaredTotal = readU64(zip64Offset + 32);
        if (entriesOnDisk64 !== declaredTotal) {
          throw new Error("Inconsistent ZIP64 entry count");
        }
        centralSize = readU64(zip64Offset + 40);
        centralOffset = readU64(zip64Offset + 48);
        declaredOnDisk = entriesOnDisk64;
        centralEnd = zip64Offset;
      } else if (declaredOnDisk === 0xffff || declaredTotal === 0xffff ||
                 centralSize === 0xffffffff || centralOffset === 0xffffffff) {
        // A saturated entry count alone already exceeds our safe limit.
        if (declaredOnDisk === 0xffff && declaredTotal === 0xffff) {
          return { tooMany: true, count: 0xffff };
        }
        throw new Error("ZIP64 archive is missing its locator");
      }

      if (declaredOnDisk !== declaredTotal) throw new Error("Inconsistent ZIP entry counts");
      if (!Number.isSafeInteger(centralSize) || centralSize < 0 ||
          !Number.isSafeInteger(centralOffset) || centralOffset < 0 ||
          centralSize > centralEnd) {
        throw new Error("Invalid ZIP central-directory bounds");
      }
      // Derive the physical start from the checked end and size, so prepended
      // self-extracting data does not make a declared offset trusted input.
      const actualCentralOffset = centralEnd - centralSize;
      if (actualCentralOffset < 0) throw new Error("Invalid ZIP central-directory offset");
      if (declaredTotal > maxEntries) return { tooMany: true, count: declaredTotal };

      let offset = actualCentralOffset;
      let actualCount = 0;
      while (offset < centralEnd) {
        if (offset + 46 > centralEnd || !signatureAt(offset, 0x02014b50)) {
          throw new Error("Invalid ZIP central-directory entry");
        }
        const nameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const next = offset + 46 + nameLength + extraLength + commentLength;
        if (next > centralEnd) throw new Error("Truncated ZIP central-directory entry");
        actualCount++;
        if (actualCount > maxEntries) return { tooMany: true, count: actualCount };
        offset = next;
      }
      if (offset !== centralEnd || actualCount !== declaredTotal) {
        throw new Error("ZIP central-directory entry count does not match its records");
      }
      return { tooMany: false, count: actualCount };
    }

    if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_MOD_ZIP_BYTES) {
      CDDA_BOOT.noticeMessage("MOD ZIPが空か、圧縮サイズ上限128 MiBを超えています。 / ZIP is empty or exceeds the 128 MiB archive limit.");
      return;
    }
    try {
      CDDA_BOOT.noticeMessage("MODを展開しています... / Unpacking mod...");
      const archiveBytes = await file.arrayBuffer();
      const entryPreflight = preflightZipEntryCount(archiveBytes, MAX_MOD_ZIP_ENTRIES);
      if (entryPreflight.tooMany) {
        CDDA_BOOT.noticeMessage("MOD ZIPのエントリ数が上限20000件を超えています。 / ZIP entry count exceeds the 20000-entry limit.");
        return;
      }
      const zip = await JSZip.loadAsync(archiveBytes);
      // Canonicalize harmless ./ segments, but reject absolute paths,
      // parent traversal, backslashes and ambiguous duplicate destinations.
      function safeZipPath(value) {
        if (typeof value !== "string" || !value || value.startsWith("/") ||
            value.includes("\\") || /^[A-Za-z]:/.test(value)) return null;
        const parts = [];
        for (const part of value.split("/")) {
          if (!part || part === ".") continue;
          if (part === ".." || /[\u0000-\u001f]/.test(part)) return null;
          parts.push(part);
        }
        if (!parts.length) return null;
        if (parts[parts.length - 1].toLowerCase() === "modinfo.json") {
          parts[parts.length - 1] = "modinfo.json";
        }
        return parts.join("/");
      }
      const modDirs = [];
      const zipFiles = [];
      const zipPaths = new Set();
      let invalidPathFound = false;
      let resourceLimitFound = false;
      let resourceLimitReason = "";
      let entryCount = 0;
      let expandedBytes = 0;
      zip.forEach((relPath, entry) => {
        entryCount++;
        if (entryCount > MAX_MOD_ZIP_ENTRIES) {
          resourceLimitFound = true;
          resourceLimitReason = "more than 20000 ZIP entries";
          return;
        }
        if (entry.dir) return;
        // JSZip 3.10.1 exposes parsed sizes on its CompressedObject.
        // Refuse unknown/malformed sizes rather than decompressing first.
        const uncompressedBytes = entry && entry._data && entry._data.uncompressedSize;
        if (!Number.isSafeInteger(uncompressedBytes) || uncompressedBytes < 0) {
          resourceLimitFound = true;
          resourceLimitReason = "an entry has an unknown or invalid expanded size";
          return;
        }
        if (uncompressedBytes > MAX_MOD_ZIP_ENTRY_BYTES) {
          resourceLimitFound = true;
          resourceLimitReason = "a file exceeds the 64 MiB per-file expansion limit";
          return;
        }
        expandedBytes += uncompressedBytes;
        if (!Number.isSafeInteger(expandedBytes) || expandedBytes > MAX_MOD_ZIP_EXPANDED_BYTES) {
          resourceLimitFound = true;
          resourceLimitReason = "total expanded size exceeds 256 MiB";
          return;
        }
        const safePath = safeZipPath(relPath);
        if (!safePath || zipPaths.has(safePath)) {
          invalidPathFound = true;
          return;
        }
        zipPaths.add(safePath);
        zipFiles.push([safePath, entry]);
        const parts = safePath.split("/");
        if (parts[parts.length - 1] === "modinfo.json") {
          modDirs.push(parts.slice(0, -1).join("/"));
        }
      });
      if (resourceLimitFound) {
        CDDA_BOOT.noticeMessage("MOD ZIPの展開上限を超えています（" + resourceLimitReason +
          "）。導入前に中止しました。 / ZIP resource limit exceeded (" +
          resourceLimitReason + "); no mods were installed.");
        return;
      }
      if (invalidPathFound) {
        CDDA_BOOT.noticeMessage("ZIPに危険なパス、または重複する保存先があります。MODは導入していません。 / Unsafe or duplicate paths in ZIP; no mods were installed.");
        return;
      }
      if (modDirs.length === 0) {
        CDDA_BOOT.noticeMessage("modinfo.json が見つかりません。CDDA用MODのzipか確認してください。 / No modinfo.json found in this zip.");
        return;
      }
      // Deepest-first so nested duplicates resolve to the closest mod dir.
      modDirs.sort((a, b) => b.length - a.length);
      const root = modRoot();
      const profileRoot = root.slice(0, root.lastIndexOf("/"));
      const stagingRoot = profileRoot + "/.mod-installer-staging";
      const specs = [];
      const targetNames = new Set();
      for (const prefix of modDirs) {
        const sourceName = prefix ? prefix.split("/").pop() : file.name.replace(/\.zip$/i, "");
        const dirName = sourceName.replace(/[^A-Za-z0-9 ._-]/g, "_").trim() || "mod";
        if (dirName === "." || dirName === ".." || targetNames.has(dirName)) {
          CDDA_BOOT.noticeMessage("MOD名が安全でないか、導入先が重複しています。ZIPを確認してください。 / Unsafe or duplicate MOD directory name; no mods were installed.");
          return;
        }
        targetNames.add(dirName);
        specs.push({ prefix, dirName });
      }

      const fs = Module.FS;
      let installed = 0;
      let storageTouched = false;
      const installedNames = [];
      const errors = [];
      const handled = new Set();
      // Aggregate actual decompression bytes across every MOD in this ZIP,
      // not just the metadata-declared sizes checked during the first pass.
      const actualExpansion = { totalBytes: 0 };
      for (const { prefix, dirName } of specs) {
        if ([...handled].some((h) => prefix.startsWith(h + "/") || prefix === h)) continue;
        handled.add(prefix);
        const target = root + "/" + dirName;
        const targetExists = fs.analyzePath(target).exists;
        if (targetExists && !fs.isDir(fs.stat(target).mode)) {
          errors.push(dirName + ": target path exists but is not a MOD directory");
          continue;
        }
        if (targetExists && !confirm('Mod "' + dirName + '" already exists. Overwrite?\n（同名のMODを上書きします）')) continue;

        const prefixSlash = prefix ? prefix + "/" : "";
        // Nested MOD_INFO roots are installed independently below their
        // own ID. Do not copy their payload into the parent's directory too.
        const nestedModRoots = [...handled].filter((h) =>
          h && (prefix === "" || h.startsWith(prefix + "/")));
        const files = zipFiles.filter(([relPath]) =>
          relPath.startsWith(prefixSlash) &&
          !nestedModRoots.some((h) => relPath.startsWith(h + "/")));
        let transactionRoot = "";
        let stage = "";
        let backup = "";
        let backupMoved = false;
        let recoveryFailed = false;
        try {
          const token = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
          transactionRoot = stagingRoot + "/" + token;
          let suffix = 0;
          while (fs.analyzePath(transactionRoot).exists) {
            transactionRoot = stagingRoot + "/" + token + "-" + (++suffix);
          }
          stage = transactionRoot + "/new";
          backup = transactionRoot + "/previous";
          storageTouched = true;
          fs.mkdirTree(stage);
          for (const [relPath, entry] of files) {
            const rel = relPath.slice(prefixSlash.length);
            const components = rel.split("/");
            if (!rel || rel.startsWith("/") ||
                components.some((part) => !part || part === "." || part === "..")) {
              throw new Error("Unsafe path inside MOD payload");
            }
            const dest = stage + "/" + rel;
            const parent = dest.slice(0, dest.lastIndexOf("/"));
            fs.mkdirTree(parent);
            const contents = await readZipEntryBounded(entry, actualExpansion);
            fs.writeFile(dest, contents);
          }
          if (!fs.analyzePath(stage + "/modinfo.json").exists) {
            throw new Error("modinfo.json missing from staged MOD");
          }
          const modInfo = JSON.parse(fs.readFile(stage + "/modinfo.json", { encoding: "utf8" }));
          if (!Array.isArray(modInfo) ||
              !modInfo.some((item) => item && item.type === "MOD_INFO" &&
                typeof item.id === "string" && item.id.trim())) {
            throw new Error("Invalid MOD_INFO in modinfo.json");
          }

          if (targetExists) {
            fs.rename(target, backup);
            backupMoved = true;
          }
          try {
            fs.rename(stage, target);
          } catch (installError) {
            if (backupMoved) {
              try {
                fs.rename(backup, target);
                backupMoved = false;
              } catch (restoreError) {
                recoveryFailed = true;
                throw new Error("Install failed; previous MOD preserved at " + backup +
                  " (restore error: " + restoreError + ")");
              }
            }
            throw installError;
          }

          installed++;
          installedNames.push(dirName);
          if (backupMoved) {
            try {
              removeDirRecursive(fs, backup);
              backupMoved = false;
            } catch (cleanupError) {
              errors.push(dirName + ": new version installed, but prior backup remains at " +
                backup + " (" + cleanupError + ")");
              console.warn("Could not remove previous MOD backup:", backup, cleanupError);
            }
          }
        } catch (error) {
          errors.push(dirName + ": " + (error && error.message ? error.message : error));
          console.error("MOD install failed for " + dirName + ":", error);
        } finally {
          try {
            if (stage && fs.analyzePath(stage).exists) {
              removeDirRecursive(fs, stage);
            }
          } catch (cleanupError) {
            errors.push(dirName + ": temporary files remain at " + stage);
            console.warn("Could not clean MOD staging directory:", stage, cleanupError);
          }
          if (transactionRoot && !backupMoved && !recoveryFailed) {
            try {
              if (fs.analyzePath(transactionRoot).exists) removeDirRecursive(fs, transactionRoot);
            } catch (cleanupError) {
              errors.push(dirName + ": temporary directory remains at " + transactionRoot);
              console.warn("Could not clean MOD transaction directory:", transactionRoot, cleanupError);
            }
          }
        }
      }
      if (storageTouched) requestPersist();
      if (installed > 0 && errors.length === 0) {
        CDDA_BOOT.noticeMessage("MODを導入しました: " + installedNames.join(", ") +
          " — 再読み込み後、ワールド作成/編集画面のMOD一覧に表示されます。 / Installed. Reload, then enable it in the world's mod list.");
      } else if (installed > 0) {
        CDDA_BOOT.noticeMessage("導入: " + installedNames.join(", ") + "。一部の処理で問題が発生しました: " +
          errors.join(" | ") + " / Some installation steps failed; see the console for details.");
      } else if (errors.length > 0) {
        CDDA_BOOT.noticeMessage("MODの導入に失敗しました: " + errors.join(" | ") + " / Mod installation failed.");
      }
    } catch (error) {
      console.error("Mod install failed:", error);
      CDDA_BOOT.noticeMessage("MODの導入に失敗しました: " + error + " / Mod install failed.");
    }
  });
  return {
    fsReady,
  };
})();
