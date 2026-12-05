// Japanese (IME) input bridge: keeps a hidden proxy input focused while the
// game wants text, and hands committed text to the runtime via
// window.cddaImeState. Encapsulated since Round 50: the whole body runs in
// an IIFE exposing no lexical names at all — the only surface is the window
// bridge (cddaImeState drained by the runtime, CDDA_SET_TEXT_INPUT called by
// it). It references CDDA_SHELL.canvas and CDDA_ERRORS.errorShown only
// inside handlers, after every script has run.
(() => {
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
  window.cddaImeState = { commits: [], commitOffset: 0, preview: null };
  const imeProxy = document.getElementById("ime-proxy");
  let imeWanted = false;   // game-side text input state
  let imeComposing = false;

  function imeRefocus() {
    if (!imeWanted || CDDA_ERRORS.errorShown) return;
    // Never steal focus from real UI (profile screen, dialogs).
    const a = document.activeElement;
    if (a && a !== document.body && a !== CDDA_SHELL.canvas && a !== imeProxy) return;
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
      window.cddaImeState.commitOffset = 0;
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
    if (imeWanted && !CDDA_ERRORS.errorShown && e.target === imeProxy &&
        (imeComposing || e.isComposing || e.keyCode === 229)) {
      e.stopImmediatePropagation();
    }
  }
  window.addEventListener("keydown", imeSwallowKey, true);
  window.addEventListener("keyup", imeSwallowKey, true);

  imeProxy.addEventListener("compositionstart", () => {
    if (!imeWanted || CDDA_ERRORS.errorShown) return;
    imeComposing = true;
    window.cddaImeState.preview = "";
  });
  imeProxy.addEventListener("compositionupdate", (e) => {
    if (!imeWanted || CDDA_ERRORS.errorShown) return;
    window.cddaImeState.preview = e.data || "";
  });
  imeProxy.addEventListener("compositionend", (e) => {
    imeComposing = false;
    if (!imeWanted || CDDA_ERRORS.errorShown) { imeProxy.value = ""; return; }
    const text = e.data || "";
    if (text) window.cddaImeState.commits.push(text);
    window.cddaImeState.preview = "";
    imeProxy.value = "";
  });
  // Anything that lands in the proxy outside a composition (e.g. a
  // paste, or an IME that commits without composition events) is
  // forwarded as committed text as well.
  imeProxy.addEventListener("input", (e) => {
    if (!imeWanted || CDDA_ERRORS.errorShown) { imeProxy.value = ""; return; }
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
})();
