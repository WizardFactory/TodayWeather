import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readTransportSettings } from "./src/transport-config";
import { readAdSettings } from "./src/ads/config";
import {
  documentHead,
  documentPolicyText,
  scriptHash,
  // @ts-expect-error JavaScript module shared with the release tools
} from "../scripts/web-csp.mjs";
type Env = Record<string, string | undefined>;
type Git = (command: string) => string;
const git: Git = (command) =>
  execFileSync("git", command.split(" "), {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
/** Source commit for release.json: CI's GITHUB_SHA, else the local HEAD. */
export function releaseCommit(env: Env, run: Git = git): string {
  if (env.GITHUB_SHA) return env.GITHUB_SHA;
  try {
    const head = run("rev-parse HEAD").trim();
    if (!head) return "unknown";
    // Uncommitted changes make the build unreproducible from the commit.
    return run("status --porcelain").trim() ? head + "-dirty" : head;
  } catch {
    return "unknown";
  }
}
/** Build time; SOURCE_DATE_EPOCH (seconds) pins it for reproducible builds. */
function releaseBuiltAt(env: Env): string {
  const epoch = Number(env.SOURCE_DATE_EPOCH);
  return new Date(
    env.SOURCE_DATE_EPOCH && Number.isFinite(epoch) ? epoch * 1000 : Date.now(),
  ).toISOString();
}
/**
 * Loads the entry module named by the bootstrap's `data-entry` once the
 * document is parsed (the module expects #root), as the deferred module
 * script did. Appended to the /theme.js source to form the bootstrap; it
 * names no file, so the bootstrap hash changes only with its source.
 */
// The attribute is not covered by the hash, and 'strict-dynamic' trusts what
// the bootstrap adds, so it loads only a same-origin script directly under
// /assets/ (the form the build writes) and otherwise nothing.
const ENTRY_LOADER =
  "(function(){var entry=document.currentScript.getAttribute('data-entry'),url;" +
  "try{url=new URL(entry,location.href);}catch(e){return;}" +
  "if(!/^\\/assets\\/[A-Za-z0-9._-]+\\.js$/.test(entry)||url.origin!==location.origin||url.pathname!==entry)return;" +
  "function start(){var s=document.createElement('script');s.type='module';s.src=url.pathname;document.head.appendChild(s);}" +
  "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();})();\n";
/** The inline bootstrap: the saved appearance (web/public/theme.js), then the entry. */
export function bootstrapSource(
  theme = readFileSync(new URL("./public/theme.js", import.meta.url), "utf8"),
): string {
  return theme + ENTRY_LOADER;
}
/**
 * Rewrites the built shell into the exact head of scripts/web-csp.mjs
 * (documentHead: charset, the ad-free or ads document policy, theme colour, hashed
 * bootstrap naming the entry), followed by the rest of the head without the
 * parser-inserted /theme.js and entry scripts (CS-1, CS-2). The release
 * checks compare documents byte for byte with the same functions.
 */
export function applyDocumentPolicy(
  html: string,
  apiOrigin: string,
  bootstrap: string = bootstrapSource(),
  kind: "ad-free" | "ads" = "ad-free",
): string {
  const start = html.match(
    /^<!doctype html><html lang="([A-Za-z-]{2,12})"><head><meta charset="UTF-8"\/>/,
  );
  const themeColor = html.match(
    /<meta name="theme-color" content="(#[0-9A-Fa-f]{6})"\/>/g,
  );
  const scripts = html.match(/<script\b[^>]*>[\s\S]*?<\/script>\s*/gi) ?? [];
  const theme = scripts.filter((s) =>
    /^<script src="\/theme\.js"><\/script>/.test(s),
  );
  const entries = scripts.flatMap((s) => {
    const src = s.match(
      /^<script type="module" crossorigin src="(\/assets\/[A-Za-z0-9._-]+\.js)"><\/script>/,
    )?.[1];
    return src ? [{ tag: s, src }] : [];
  });
  if (
    !start ||
    themeColor?.length !== 1 ||
    scripts.length !== 2 ||
    theme.length !== 1 ||
    entries.length !== 1 ||
    /content-security-policy|http-equiv/i.test(html)
  )
    throw Error(
      "index.html must start with the doctype, html lang, head and UTF-8 charset, and contain one theme-color meta, the /theme.js script and one entry module script, no other script and no http-equiv or Content-Security-Policy, before the document policy is written",
    );
  // The browser hashes the parsed text: it ends a script at "</script",
  // turns CR LF into LF and NUL into U+FFFD (see readDocument).
  if (/[<\r\u0000]/.test(bootstrap))
    throw Error(
      "The bootstrap must not contain '<', CR (U+000D) or NUL (U+0000)",
    );
  const rest = html
    .slice(start[0].length)
    .replace(themeColor[0], "")
    .replace(theme[0], "")
    .replace(entries[0].tag, "");
  return (
    documentHead({
      lang: start[1],
      policy: documentPolicyText(kind, scriptHash(bootstrap), apiOrigin),
      themeColor: themeColor[0].match(/#[0-9A-Fa-f]{6}/)![0],
      entry: entries[0].src,
    }) +
    bootstrap +
    "</script>" +
    rest
  );
}
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...process.env };
  const settings = readTransportSettings(env);
  // #3277 BC-1 to BC-4: the ad values decide the document policy and
  // release.json `ads`; invalid values fail here. The release switch
  // (web/ads-release.json) is read by the workflow, never by the build.
  const ads = readAdSettings(env) !== null;
  return {
    plugins: [
      react(),
      {
        name: "document-policy",
        apply: "build",
        transformIndexHtml: {
          order: "post",
          handler: (html: string) =>
            applyDocumentPolicy(
              html,
              settings.apiOrigin,
              bootstrapSource(),
              ads ? "ads" : "ad-free",
            ),
        },
      },
      {
        name: "static-release",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "assets/Pretendard-OFL.txt",
            source: readFileSync(
              new URL("./src/assets/Pretendard-OFL.txt", import.meta.url),
              "utf8",
            ),
          });
          this.emitFile({
            type: "asset",
            fileName: "release.json",
            source: JSON.stringify(
              {
                schemaVersion: 1,
                siteOrigin: "https://app.todayweather.ai",
                ...settings,
                ads,
                commit: releaseCommit(process.env),
                builtAt: releaseBuiltAt(process.env),
              },
              null,
              2,
            ),
          });
        },
      },
    ],
    server: {
      host: "127.0.0.1",
      port: 5173,
    },
    build: { target: "es2022", sourcemap: false },
  };
});
