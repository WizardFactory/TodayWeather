import React from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { defaultLocks, restoreState, startPlaceKeys } from "./state";
import { detectLanguage, setLanguage } from "./i18n";
import { configureFormats } from "./locale";
import "./generated/tokens.css";
import "./style.css";
import { restoreDisplay, applyDisplay } from "./display";
import { startDocument, watchAddress } from "./navigation";
import { NO_KEYS, type PlaceKeys } from "./addresses";
/* Whether this document is clean is decided once, from the address it was loaded with (#3277 AD-9), and what the
   app handed over to it is read. The address watcher goes first, so a typed fragment reloads before the router sees
   it (AD-13). */
startDocument(window);
watchAddress(window);
// Place keys: orphan removal and keys for saved coordinate places, inside the keys lock, before the first route
// renders (AD-5, AD-12).
let keys: PlaceKeys = NO_KEYS;
try {
  keys = await startPlaceKeys({ storage: localStorage, locks: defaultLocks() });
} catch {
  /* Storage unavailable: no keys; saved coordinate places keep their p_… addresses. */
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
const router = createBrowserRouter([
  { path: "*", element: <App initialKeys={keys} /> },
]);
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
