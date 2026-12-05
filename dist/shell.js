      const canvas = document.getElementById("canvas");
      const loadingMessage = document.getElementById("loading-message");
      const settingsMenu = document.getElementById("settings-menu");
      /* Player profiles live in profile.js (loaded first): the LS keys, the
         save-root helpers and the profile picker UI. */
      /* Boot orchestration, the menuready/settings wiring, notices and save
         export live in boot.js (loaded after this file); startGame() above
         calls boot() from there. */
      /* Language-default migration and the IDBFS persistence hooks live in
         persistence.js (loaded after boot.js). */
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
