// Error reporting: never a blocking alert(); show a readable overlay with a
// recovery hint instead. Loaded last (after shell.js) because it assigns
// Module.onAbort at load time; showFatalError/errorShown are consumed by
// shell.js and ime-bridge.js inside handlers that run after every script.
/* ---- Error reporting: never a blocking alert(); show a readable
   overlay with a recovery hint instead.  On 4GB Chromebooks the most
   common failures are memory-growth aborts and tab discards, which
   previously surfaced as a black screen with no menu. ---- */
const errorOverlay = document.getElementById("error-overlay");
const errorHint = document.getElementById("error-hint");
const errorDetail = document.getElementById("error-detail");
let errorShown = false;
function showFatalError(kind, detail) {
  console.error("[CDDA-SHELL] " + kind + ":", detail);
  if (errorShown) return; // keep the first (root) cause visible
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
  errorHint.innerHTML = hint;
  errorDetail.textContent = kind + "\n" + text;
  errorOverlay.style.display = "block";
  loadingMessage.style.display = "none";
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
window.onbeforeunload = (e) => { if (window.game_unsaved) e.preventDefault(); };
