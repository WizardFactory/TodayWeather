import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error JavaScript module shared with the release tools
import * as csp from "../../scripts/web-csp.mjs";

// #3277 BC-1, BC-2, BC-3, BC-4 at the build: the document policy kind and release.json `ads`.
const CLIENT = "ca-pub-0000000000000000";
const UNITS = JSON.stringify({
  weather: {
    light: { slot: "1000000001", layoutKey: "-fb+5w+4e-db+86" },
    dark: { slot: "1000000002", layoutKey: "-fb+5w+4e-db+86" },
  },
});
const viteOutput =
  '<!doctype html><html lang="ko"><head><meta charset="UTF-8"/><meta name="theme-color" content="#f5f7fb"/><title>t</title><script src="/theme.js"></script>  <script type="module" crossorigin src="/assets/index-abc.js"></script>\n</head><body><div id="root"></div></body></html>';

type Plugin = {
  name?: string;
  transformIndexHtml?: { handler: (html: string, ctx: object) => string };
  generateBundle?: (this: { emitFile: (file: { fileName: string; source: string }) => void }) => void;
};
async function build(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { default: config } = await import("../vite.config");
  const resolved = (config as Function)({ mode: "production", command: "build" });
  const plugins = resolved.plugins as Plugin[];
  const html = plugins
    .find((p) => p?.name === "document-policy")!
    .transformIndexHtml!.handler(viteOutput, { path: "/index.html", filename: "index.html" });
  const emitted: Record<string, string> = {};
  plugins
    .find((p) => p?.name === "static-release")!
    .generateBundle!.call({ emitFile: (f) => (emitted[f.fileName] = f.source) });
  return { html, release: JSON.parse(emitted["release.json"]) };
}
afterEach(() => vi.unstubAllEnvs());

describe("ads values at the build", () => {
  it("BC-1 without ad values: the ad-free document policy and release.json ads false", async () => {
    const { html, release } = await build({ VITE_ADSENSE_CLIENT: "", VITE_ADSENSE_UNITS: "" });
    expect(csp.readDocument(html)).toMatchObject({ kind: "ad-free", problems: [] });
    expect(release.ads).toBe(false);
  });

  it("BC-2 with valid values: the ads document policy of scripts/web-csp.mjs and release.json ads true", async () => {
    const { html, release } = await build({ VITE_ADSENSE_CLIENT: CLIENT, VITE_ADSENSE_UNITS: UNITS });
    const document = csp.readDocument(html);
    expect(document).toMatchObject({ kind: "ads", problems: [] });
    expect(document.policy).toBe(csp.documentPolicyText("ads", document.bootstrapHash));
    expect(release.ads).toBe(true);
    // The publisher and units are build values of the client bundle, not of release.json.
    expect(JSON.stringify(release)).not.toContain(CLIENT);
  });

  it("BC-3 a malformed value fails the build naming it", async () => {
    await expect(build({ VITE_ADSENSE_CLIENT: CLIENT, VITE_ADSENSE_UNITS: "" })).rejects.toThrow(
      /VITE_ADSENSE_UNITS/,
    );
    await expect(build({ VITE_ADSENSE_CLIENT: "ca-pub-1", VITE_ADSENSE_UNITS: UNITS })).rejects.toThrow(
      /VITE_ADSENSE_CLIENT/,
    );
  });

  it("BC-4 valid values in a demo build fail the build", async () => {
    await expect(
      build({ VITE_ADSENSE_CLIENT: CLIENT, VITE_ADSENSE_UNITS: UNITS, VITE_WEB_MODE: "demo" }),
    ).rejects.toThrow(/demo/);
  });
});
