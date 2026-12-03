import React from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { SALT_KEY, restoreState, startSalt, usableSalt } from "./state";
import { detectLanguage, setLanguage } from "./i18n";
import { configureFormats } from "./locale";
import "./generated/tokens.css";
import "./style.css";
import { restoreDisplay, applyDisplay } from "./display";
import { startController, startDocument, watchAddress } from "./navigation";
import type { Salt } from "./addresses";
/* Whether this document is clean is decided once, from the address it was loaded with (#3277 AD-9), and what the
   app handed over to it is read. The address watcher goes first, so a typed fragment reloads before the router sees
   it (AD-13). */
startDocument(window);
watchAddress(window);
// Another tab may remove or replace the salt while this start awaits; listen before the first await
// (CODEX-3285-29).
let saltChanged = false;
const noticeSalt = (event: StorageEvent) => {
  if (event.key === SALT_KEY || event.key === null) saltChanged = true;
};
addEventListener("storage", noticeSalt);
/* Whether the controlling worker knows s_<key> addresses: asked now, awaited before the first render alongside the salt
   and the language, so a fresh document names a saved coordinate place by its s_ address at once (#3277 AD-10). */
const controllerAtStart = startController();
// The address salt (AD-1, AD-5, AD-12): read, or created once inside its lock; only the creation can wait.
let salt: Salt = null;
try {
  salt = await startSalt(localStorage);
} catch {
  /* Storage unavailable: no salt; saved coordinate places keep their p_… addresses. */
}
// Apply the saved theme before the first render to avoid a light flash.
let saved: ReturnType<typeof restoreState> | undefined;
try {
  saved = restoreState(localStorage);
  applyDisplay(
    restoreDisplay(localStorage),
    matchMedia("(prefers-color-scheme: dark)").matches,
  );
} catch {
  /* Storage unavailable: the default theme and browser language apply. */
}
// Regional date/number conventions come from the browser locale.
configureFormats(navigator.languages ?? []);
// Render once the UI language (saved, else the browser's) is loaded.
await setLanguage(
  saved?.settings.language ?? detectLanguage(navigator.languages ?? []),
).catch(() => setLanguage("ko"));
const client = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      networkMode: "always",
    },
  },
});
// The last wait: the worker check. Nothing is awaited after it (CODEX-3285-36).
const shell = await controllerAtStart;
// Immediately before the first render: the salt as stored now. A value that changed meanwhile is used only when it is
// canonical; otherwise the app starts without one and reads or creates it again once its own listener is in place.
let latest: string | null | undefined;
try {
  latest = localStorage.getItem(SALT_KEY);
} catch {
  latest = undefined;
}
if (saltChanged || latest !== salt) salt = usableSalt(latest);
removeEventListener("storage", noticeSalt);
const router = createBrowserRouter([
  { path: "*", element: <App initialSalt={salt} initialShell={shell} /> },
]);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
