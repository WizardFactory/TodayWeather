import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readTransportSettings } from "./src/transport-config";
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
/** Document policy of an ad-free build (spec CS, specs/issue-3277.md). */
export function adFreeDocumentPolicy(hash: string, apiOrigin: string): string {
  return `default-src 'self'; script-src '${hash}' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${apiOrigin}`;
}
/**
 * Replaces the built shell's parser-inserted scripts (/theme.js and the entry
 * module) with the hashed bootstrap, and writes the document policy as the
 * first element after the character set (CS-1, CS-2).
 */
export function applyDocumentPolicy(html: string, apiOrigin: string): string {
  const charset = '<meta charset="UTF-8"/>';
  const scripts = [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>\s*/gi)];
  const theme = scripts.filter((m) =>
    /^<script src="\/theme\.js"><\/script>/.test(m[0]),
  );
  const entries = scripts.flatMap((m) => {
    const src = m[0].match(
      /^<script type="module" crossorigin src="(\/assets\/[^"]+\.js)"><\/script>/,
    )?.[1];
    return src ? [{ tag: m[0], src }] : [];
  });
  if (
    html.split(charset).length !== 2 ||
    scripts.length !== 2 ||
    theme.length !== 1 ||
    entries.length !== 1
  )
    throw Error(
      "index.html must contain the UTF-8 charset, the /theme.js script and one entry module script, and no other script, before the document policy is written",
    );
  const bootstrap = bootstrapSource();
  const hash =
    "sha256-" + createHash("sha256").update(bootstrap, "utf8").digest("base64");
  return html
    .replace(entries[0].tag, "")
    .replace(
      theme[0][0],
      `<script data-entry="${entries[0].src}">${bootstrap}</script>`,
    )
    .replace(
      charset,
      `${charset}<meta http-equiv="Content-Security-Policy" content="${adFreeDocumentPolicy(hash, apiOrigin)}"/>`,
    );
}
export default defineConfig(({ mode }) => {
  const settings = readTransportSettings({
    ...loadEnv(mode, process.cwd(), "VITE_"),
    ...process.env,
  });
  return {
    plugins: [
      react(),
      {
        name: "document-policy",
        apply: "build",
        transformIndexHtml: {
          order: "post",
          handler: (html: string) =>
            applyDocumentPolicy(html, settings.apiOrigin),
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
