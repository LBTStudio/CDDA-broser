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

      /* Boot orchestration, the menuready/settings wiring, notices and save
         export live in boot.js (loaded after this file); startGame() above
         calls boot() from there. */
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


      /* The mod installer lives in mod-installer.js (loaded after this file);
         it consumes profileSaveRoot, booted, settingsMenu and noticeMessage
         from here, and the game FS via Module.FS once booted. */
      /* The Japanese (IME) input bridge lives in ime-bridge.js (loaded before
         this file); the game runtime reaches it via window.CDDA_SET_TEXT_INPUT
         and drains window.cddaImeState. */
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
      /* Error reporting lives in error-reporting.js (loaded after this file);
         it assigns Module.onAbort at load time, so it must run last. */
