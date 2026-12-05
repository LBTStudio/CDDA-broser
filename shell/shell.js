// Shared shell elements and the Emscripten Module definition. Encapsulated
// since Round 54: the whole body runs in an IIFE registered as
// window.CDDA_SHELL, returning Module, canvas, loadingMessage and
// settingsMenu. The Emscripten glue reads the global Module, so the IIFE
// also assigns window.Module (the one intentional global of the shell).
// Loaded after profile.js (the ENV initializer reads CDDA_PROFILES) and
// asset-cache.js/ime-bridge.js; boot.js top-level wiring reads CDDA_SHELL
// at load time.
window.CDDA_SHELL = (() => {
  const canvas = document.getElementById("canvas");
  const loadingMessage = document.getElementById("loading-message");
  const settingsMenu = document.getElementById("settings-menu");
  /* Player profiles live in profile.js (loaded first): the LS keys, the
     save-root helpers and the profile picker UI. */
  /* Boot orchestration, the menuready/settings wiring, notices, utility
     libraries and save export live in boot.js (loaded after this file). */
  /* Language-default migration and the IDBFS persistence hooks live in
     persistence.js (loaded after boot.js). */
  const Module = {
    preRun: [function () {
      const profile = window.CDDA_PROFILE || CDDA_PROFILES.PROFILE_DEFAULT;
      const home = CDDA_PROFILES.profileHome(profile);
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
        if (CDDA_ASSETS.assetTags[CDDA_ASSETS.ASSET_DATA]) {
          ENV.CDDA_DATA_VERSION = CDDA_ASSETS.assetTags[CDDA_ASSETS.ASSET_DATA];
        }
      }
      // The XDG path is not IDBFS-mounted (only used by USE_XDG_DIR
      // builds); seed it here so either compile configuration starts in
      // Japanese.  The HOME path is handled by the post-mount hook above.
      const fs = Module.FS || FS;
      CDDA_PERSISTENCE.migrateJapaneseDefault(fs, home + "/.config/cataclysm-dda");
    }],
    postRun: [],
    ENV: (function () {
      const env = {};
      if (window.CDDA_PROFILE) env.HOME = CDDA_PROFILES.profileHome(window.CDDA_PROFILE);
      return env;
    })(),
    canvas: (function () {
      canvas.addEventListener("webglcontextlost", function (e) {
        CDDA_ERRORS.showFatalError("WebGL context lost",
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
  window.Module = Module;
  return {
    Module,
    canvas,
    loadingMessage,
    settingsMenu,
  };
})();
