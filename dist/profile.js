// Player profiles: per-player save roots, the stored profile list and the
// profile picker UI. Loaded first because shell.js's Module ENV initializer
// calls profileHome() at load time; startGame() calls boot() (boot.js) later.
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
