// Error reporting: never a blocking alert(); show a readable overlay with a
// recovery hint instead. Encapsulated since Round 52: the whole body runs
// in an IIFE registered as window.CDDA_ERRORS, returning only showFatalError
// (called by shell.js and boot.js), an errorShown accessor (read by
// boot.js and the ime-bridge handlers), and a lastError accessor recording
// the first (root) cause (read by boot.js notices). The overlay consts
// are file-private.
// Loaded last (after shell.js) because it assigns Module.onAbort at load
// time. window.onerror / window.onbeforeunload remain the browser bridge.
window.CDDA_ERRORS = (() => {
  /* ---- Error reporting: never a blocking alert(); show a readable
     overlay with a recovery hint instead.  On 4GB Chromebooks the most
     common failures are memory-growth aborts and tab discards, which
     previously surfaced as a black screen with no menu. ---- */
  const errorOverlay = document.getElementById("error-overlay");
  const errorHint = document.getElementById("error-hint");
  const errorDetail = document.getElementById("error-detail");
  let errorShown = false;
  let lastError = null;
  function showFatalError(kind, detail) {
    console.error("[CDDA-SHELL] " + kind + ":", detail);
    if (errorShown) return; // keep the first (root) cause visible
    lastError = { kind: String(kind), detail: String(detail || "") };
    errorShown = true;
    const text = String(detail || "");
    let hint =
      "再読み込みで直ることが多いです。改善しない場合は他のタブを全て閉じてからやり直してください。<br />" +
      "Reloading usually fixes this. If not, close all other tabs and try again.";
    if (/memory|allocat|OOM|grow/i.test(text)) {
      hint =
        "メモリ不足の可能性があります。他のタブやアプリを閉じてから再読み込みしてください。<br />" +
        "Likely out of memory. Close other tabs/apps, then reload.";
    }
    if (/WebGL|renderer|rendering|display buffer|GL context/i.test(kind + " " + text)) {
      hint = "描画の初期化または継続に失敗しました。可能ならExport Savesでバックアップし、再読み込みしてください。改善しない場合はブラウザのサイトデータを消去してから再読み込みしてください。未保存の変更は再読み込みで失われます。<br />" +
        "Graphics failed. Export saves if possible, then reload. If that does not help, clear this site's browser data and reload. Unsaved progress will be lost on reload.";
    }
    errorHint.innerHTML = hint;
    errorDetail.textContent = kind + "\n" + text;
    errorOverlay.style.display = "block";
    CDDA_SHELL.loadingMessage.style.display = "none";
  }
  window.onerror = function (event, source, lineno, colno, error) {
    let detail = error;
    if (typeof error === "number" && Module.getExceptionMessage) {
      try { detail = Module.getExceptionMessage(error); } catch (e) { /* keep number */ }
    }
    showFatalError("Uncaught exception", detail && detail.stack ? detail.stack : detail || event);
    return true;
  };
  window.addEventListener("unhandledrejection", (e) => {
    showFatalError("Unhandled promise rejection", e.reason && e.reason.stack ? e.reason.stack : e.reason);
  });
  Module.onAbort = function (what) {
    showFatalError("Runtime abort", what);
  };
  window.onbeforeunload = (e) => { if (window.game_unsaved || window.cdda_persistence_pending) { e.preventDefault(); e.returnValue = true; } };
  return {
    showFatalError,
    get errorShown() { return errorShown; },
    get lastError() { return lastError; },
  };
})();
