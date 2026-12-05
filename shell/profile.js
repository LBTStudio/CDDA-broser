// Player profiles: per-player save roots, the stored profile list and the
// profile picker UI. Encapsulated since Round 53: the whole body runs in
// an IIFE registered as window.CDDA_PROFILES, returning only PROFILE_DEFAULT,
// profileHome, profileSaveRoot and the rendererMode element (the measured
// cross-file surface). Everything else - the picker elements, LS keys,
// sanitize, profile-list storage, tab lock and startGame - is file-private
// by construction; startGame has no external caller. Loaded first because
// shell.js reads CDDA_PROFILES.profileHome at load time; startGame calls
// CDDA_BOOT.boot() from the profile-start click, after every script ran.
// window.CDDA_PROFILE (selected name) and window.CDDA_ACTIVITY_FAST remain
// the window bridge.
window.CDDA_PROFILES = (() => {
  const profileScreen = document.getElementById("profile-screen");
  const profileInput = document.getElementById("profile-input");
  const profileStart = document.getElementById("profile-start");
  const profileList = document.getElementById("profile-list");

  // A device-level renderer choice; never alter world options or saves.
  function prefersWebGL(document) {
    let gl;
    try {
      gl = document.createElement("canvas").getContext("webgl", {
        failIfMajorPerformanceCaveat: true, antialias: false
      });
      return !!gl;
    } catch (_) {
      return false;
    } finally {
      // The probe is not the game canvas. Release its temporary GPU context.
      if (gl) {
        try { gl.getExtension("WEBGL_lose_context")?.loseContext(); } catch (_) {}
      }
    }
  }
  const rendererMode = document.getElementById("renderer-mode");
  rendererMode.value = "game";
  let savedRenderer = null;
  try { savedRenderer = localStorage.getItem("cdda_web_renderer_v1"); } catch (_) {}
  if (["opengles2", "software", "game"].includes(savedRenderer)) {
    rendererMode.value = savedRenderer;
  } else if (prefersWebGL(document)) {
    // Do not automatically choose a software-emulated WebGL backend: it
    // can be slower. The explicit startup choice remains available.
    rendererMode.value = "opengles2";
  }
  rendererMode.addEventListener("change", () => {
    try { localStorage.setItem("cdda_web_renderer_v1", rendererMode.value); } catch (_) {}
  });

  // Activity speed changes scheduling only; it is not serialized into saves.
  const activitySpeed = document.getElementById("activity-speed");
  let savedActivitySpeed = "fast";
  try { savedActivitySpeed = localStorage.getItem("cdda_activity_speed_v1") || "fast"; } catch (_) {}
  activitySpeed.value = savedActivitySpeed === "normal" ? "normal" : "fast";
  window.CDDA_ACTIVITY_FAST = activitySpeed.value === "fast";
  activitySpeed.addEventListener("change", () => {
    window.CDDA_ACTIVITY_FAST = activitySpeed.value !== "normal";
    try { localStorage.setItem("cdda_activity_speed_v1", activitySpeed.value); } catch (_) {}
  });
  // SDL listens above this select. Do not turn arrows/space used to change
  // pacing into movement or an activity-interruption command.
  for (const event of ["keydown", "keyup", "keypress"]) {
    activitySpeed.addEventListener(event, e => e.stopPropagation());
  }

  /* Per-player save isolation: each name maps to /home/<name>/.cataclysm-dda
     inside the game's virtual FS (the game resolves HOME + "/.cataclysm-dda/").
     The name list itself lives in localStorage. */
  const LS_PROFILES = "cdda_web_profiles";
  const LS_LAST = "cdda_web_last_profile";

  /* The profile home is the one place per-player state lives: the game resolves
     HOME + "/.cataclysm-dda/", and mods live under the same root. Declared once
     here; CDDA_BOOT.boot.js, mod-installer.js and shell.js consume the helpers. */
  const PROFILE_DEFAULT = "web_user";
  const SAVE_DIR = "/.cataclysm-dda";
  function profileHome(profile) { return "/home/" + (profile || PROFILE_DEFAULT); }
  function profileSaveRoot(profile) { return profileHome(profile) + SAVE_DIR; }

  function sanitize(name) {
    if (typeof name !== "string") return "";
    const value = name.trim();
    // Reject ambiguous input rather than deleting characters or truncating
    // it into a different existing profile's save directory.
    if (!/^[a-z0-9_-]{1,24}$/i.test(value)) return "";
    return value.toLowerCase();
  }
  function getProfiles() {
    try {
      const stored = JSON.parse(localStorage.getItem(LS_PROFILES) || "[]");
      if (!Array.isArray(stored)) return [];
      const profiles = [];
      for (const value of stored) {
        if (typeof value !== "string") continue;
        const profile = sanitize(value);
        // Profile names are stored only after canonicalization. A legacy
        // or corrupted non-canonical entry must not be remapped to a
        // different save directory on the user's behalf.
        if (profile && profile === value && !profiles.includes(profile)) profiles.push(profile);
      }
      return profiles;
    } catch (e) { return []; }
  }
  function setProfiles(list) {
    try {
      localStorage.setItem(LS_PROFILES, JSON.stringify(list));
      return true;
    } catch (e) {
      console.warn("Could not save the browser profile list.", e);
      return false;
    }
  }
  function getLastProfile() {
    try {
      const stored = localStorage.getItem(LS_LAST) || "";
      // startGame() always stores a canonical name. Do not silently map
      // corrupted/stale data such as "../other" onto another save profile.
      return stored && sanitize(stored) === stored ? stored : "";
    } catch (e) { return ""; }
  }
  function setLastProfile(profile) {
    try { localStorage.setItem(LS_LAST, profile); }
    catch (e) { console.warn("Could not remember the last browser profile.", e); }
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
  profileInput.value = getLastProfile();
  renderProfileChips();

  let profileLaunchPending = false;
  function acquireProfileTabLock(profile) {
    if (typeof navigator === "undefined" || !navigator.locks ||
        typeof navigator.locks.request !== "function") {
      return Promise.resolve(null);
    }
    // Hold an origin-wide exclusive Web Lock for the document lifetime.
    // Do not release it on beforeunload: the user may cancel navigation.
    return new Promise(resolve => {
      let settled = false;
      try {
        const request = navigator.locks.request(
          "cdda-broser-save-profile:" + profile,
          { mode: "exclusive", ifAvailable: true },
          lock => {
            settled = true;
            if (!lock) {
              resolve(false);
              return;
            }
            resolve(true);
            // The browser releases this lock when the tab's document goes
            // away. A never-settling callback keeps a second tab from
            // opening the same IndexedDB-backed save tree concurrently.
            return new Promise(() => {});
          });
        Promise.resolve(request).catch(error => {
          console.warn("Could not reserve browser save profile.", error);
          if (!settled) {
            settled = true;
            resolve(null);
          }
        });
      } catch (error) {
        console.warn("Could not reserve browser save profile.", error);
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }
    });
  }

  async function startGame(profile) {
    // Every caller, including saved-profile chips, must pass a canonical ID.
    if (!profile || sanitize(profile) !== profile || profileLaunchPending || CDDA_BOOT.booted) return;
    profileLaunchPending = true;
    const lockResult = await acquireProfileTabLock(profile);
    if (lockResult !== true) {
      profileLaunchPending = false;
      if (lockResult === false) {
        CDDA_BOOT.noticeMessage("このプロフィールは別のタブで起動中です。保存データの競合を防ぐため起動しません。 / This profile is already open in another tab; close it or choose another profile.");
      } else {
        CDDA_BOOT.noticeMessage("このブラウザではセーブの二重起動を安全に防止できません。最新のChrome/Edgeで開いてください。 / Exclusive save locks are unavailable. Open the game in a current Chrome/Edge browser.");
      }
      return;
    }
    if (!getProfiles().includes(profile)) setProfiles(getProfiles().concat(profile));
    setLastProfile(profile);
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
    CDDA_SHELL.loadingMessage.style.display = "block";
    CDDA_BOOT.boot();
  }
  profileStart.onclick = async () => {
    const p = sanitize(profileInput.value);
    if (!p) {
      profileInput.placeholder = "1–24 ASCII letters, numbers, _ or -";
      CDDA_BOOT.noticeMessage("プロフィール名は1～24文字の英数字・_・-のみ使用できます。記号を削除して別プロフィールへ割り当てることはしません。 / Use 1–24 ASCII letters, numbers, _ or -. Spaces/symbols are rejected to prevent save-profile collisions.");
      return;
    }
    await startGame(p);
  };
  profileInput.addEventListener("keydown", (e) => { if (e.key === "Enter") profileStart.onclick(); });
  return {
    PROFILE_DEFAULT,
    profileHome,
    profileSaveRoot,
    rendererMode,
  };
})();
