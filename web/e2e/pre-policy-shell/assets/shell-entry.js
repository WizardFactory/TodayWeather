// Stand-in for the app bundle of the frozen pre-change shell (web/e2e/
// document-policy.spec.ts). index.html, theme.js and sw.js are the built
// shell of master 9923acf03 (before the document policy); only the bundle and
// stylesheet names and the precache list point at these small files. Like
// web/src/App.tsx it registers /sw.js, and it shows what /theme.js applied.
const root = document.getElementById("root");
const started = document.createElement("p");
started.id = "started";
started.textContent =
  "started " + document.documentElement.dataset.resolvedAppearance;
root.append(started);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
