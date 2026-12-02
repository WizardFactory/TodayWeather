import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runInNewContext } from "node:vm";
import { createServer } from "node:http";
// @ts-expect-error standalone smoke command
import { checkLivePolicy } from "../../scripts/web-live-smoke.mjs";
// @ts-expect-error standalone policy module shared by the release tools
import * as csp from "../../scripts/web-csp.mjs";
import {
  planHeaderChange,
  verifyHeader,
  // @ts-expect-error standalone header-change tool
} from "../../scripts/web-header-state.mjs";
// @ts-expect-error standalone preview server
import { startStaticPreview } from "../../scripts/web-static-preview.mjs";

const API = "https://todayweather.wizardfactory.net";
const hash = (text: string) =>
  "sha256-" + createHash("sha256").update(text, "utf8").digest("base64");
const ORIGINAL =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://todayweather.wizardfactory.net; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const bridge = (...hashes: string[]) =>
  ORIGINAL.replace(
    "script-src 'self'",
    "script-src 'self' " + hashes.map((h) => `'${h}'`).join(" "),
  );
const REDUCED =
  "worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

// Documents as the spec writes them (independent of the build code).
const BOOT_A = "/* bootstrap A */";
const BOOT_B = "/* bootstrap B */";
const head = (policy: string | null, scripts: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="UTF-8"/>${
    policy === null
      ? ""
      : `<meta http-equiv="Content-Security-Policy" content="${policy}"/>`
  }<meta name="theme-color" content="#f5f7fb"/>${scripts}</head><body><div id="root"></div></body></html>`;
const adFreePolicy = (boot: string, api = API) =>
  `default-src 'self'; script-src '${hash(boot)}' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${api}`;
const adsPolicy = (boot: string) =>
  `default-src 'self'; script-src '${hash(boot)}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https:; frame-src https:`;
const bootstrapTag = (boot: string) =>
  `<script data-entry="/assets/index-new.js">${boot}</script>`;
const DOC = {
  old: head(
    null,
    '<script src="/theme.js"></script><script type="module" crossorigin src="/assets/index-old.js"></script>',
  ),
  adFreeA: head(adFreePolicy(BOOT_A), bootstrapTag(BOOT_A)),
  adFreeB: head(adFreePolicy(BOOT_B), bootstrapTag(BOOT_B)),
  adsA: head(adsPolicy(BOOT_A), bootstrapTag(BOOT_A)),
};
const doc = (html: string) => csp.readDocument(html);
const header = (text: string) => csp.readHeader(text);

describe("document and header reading", () => {
  it("classifies each document form and names its entry module (CS-1, CS-9)", () => {
    expect(doc(DOC.old)).toMatchObject({
      kind: "none",
      entry: "/assets/index-old.js",
      problems: [],
    });
    expect(doc(DOC.adFreeA)).toMatchObject({
      kind: "ad-free",
      bootstrapHash: hash(BOOT_A),
      entry: "/assets/index-new.js",
      problems: [],
    });
    expect(doc(DOC.adsA)).toMatchObject({ kind: "ads", problems: [] });
  });
  it("reports a document policy whose hash does not match its bootstrap (CS-9)", () => {
    const tampered = DOC.adFreeA.replace(BOOT_A, "/* changed */");
    expect(doc(tampered).problems.join()).toMatch(/hash/);
  });
  it("reports an ad-free policy whose connect-src lacks the API origin (CS-9)", () => {
    const html = head(
      adFreePolicy(BOOT_A, "https://other.example"),
      bootstrapTag(BOOT_A),
    );
    expect(doc(html).problems.join()).toMatch(/connect-src/);
  });
  it("reports a second script element next to the bootstrap (CS-1)", () => {
    const html = DOC.adFreeA.replace(
      "</head>",
      '<script src="/theme.js"></script></head>',
    );
    expect(doc(html).problems.join()).toMatch(/script/);
  });
  it("classifies the three header states", () => {
    expect(header(ORIGINAL)).toMatchObject({ state: "original", hashes: [] });
    expect(header(bridge(hash(BOOT_A)))).toMatchObject({
      state: "bridge",
      hashes: [hash(BOOT_A)],
    });
    expect(header(bridge(hash(BOOT_A), hash(BOOT_B))).hashes).toHaveLength(2);
    expect(header(REDUCED).state).toBe("reduced");
    expect(
      header("default-src 'self'; script-src 'self' 'unsafe-inline'").state,
    ).toBe("unknown");
    expect(header("").state).toBe("unknown");
  });
});

describe("compatibility of an artifact with the live header (CS-6)", () => {
  const states = {
    original: ORIGINAL,
    bridgeA: bridge(hash(BOOT_A)),
    bridgeB: bridge(hash(BOOT_B)),
    reduced: REDUCED,
  };
  // Allowed pairs only: no document policy with Original or Bridge; ad-free
  // with Bridge (its hash in the header) or Reduced; ads with Reduced.
  const allowed: Record<string, string[]> = {
    old: ["original", "bridgeA", "bridgeB"],
    adFreeA: ["bridgeA", "reduced"],
    adsA: ["reduced"],
  };
  for (const [name, html] of Object.entries({
    old: DOC.old,
    adFreeA: DOC.adFreeA,
    adsA: DOC.adsA,
  }))
    for (const [state, text] of Object.entries(states))
      it(`${name} with ${state}: ${allowed[name].includes(state) ? "allowed" : "refused with a reason"}`, () => {
        const problem = csp.compatibilityProblem(doc(html), header(text));
        if (allowed[name].includes(state)) expect(problem).toBeNull();
        else expect(problem).toMatch(/\w{8,}/);
      });
  it("refuses an unrecognized header and a header whose connect-src lacks the API", () => {
    expect(
      csp.compatibilityProblem(doc(DOC.old), header("script-src *")),
    ).toMatch(/recogni/);
    expect(
      csp.compatibilityProblem(
        doc(DOC.old),
        header(ORIGINAL.replace(" " + API, "")),
      ),
    ).toMatch(/connect-src/);
  });
});

describe("header changes (CS-8) and the rollout and rollback sequences", () => {
  type Live = { csp: string; html: string };
  const change = (live: Live, to: string, hashes: string[] = []) => {
    const problem = csp.headerChangeProblem({
      from: header(live.csp),
      to,
      hashes,
      document: doc(live.html),
    });
    if (problem) throw Error(problem);
    return { ...live, csp: csp.templateCsp(to, hashes) };
  };
  const upload = (live: Live, html: string) => {
    const problem = csp.compatibilityProblem(doc(html), header(live.csp));
    if (problem) throw Error(problem);
    return { ...live, html };
  };
  const smoke = (live: Live) =>
    expect(
      csp.livePolicyProblems({
        csp: live.csp,
        html: live.html,
        entryStatus: 200,
      }),
    ).toEqual([]);
  it("checks each step of the rollout", () => {
    let live: Live = { csp: ORIGINAL, html: DOC.old };
    smoke(live);
    // 1. Original to Bridge with the candidate's hash: nothing to check.
    live = change(live, "bridge", [hash(BOOT_A)]);
    smoke(live);
    // 2. The first artifact with a document policy (ad-free).
    live = upload(live, DOC.adFreeA);
    smoke(live);
    // A release that changes the bootstrap: two hashes, upload, one hash.
    expect(() => upload(live, DOC.adFreeB)).toThrow(/hash/);
    live = change(live, "bridge", [hash(BOOT_A), hash(BOOT_B)]);
    live = upload(live, DOC.adFreeB);
    live = change(live, "bridge", [hash(BOOT_B)]);
    smoke(live);
    // 3. Bridge to Reduced, then the ads release.
    expect(() => upload(live, DOC.adsA)).toThrow();
    live = change(live, "reduced");
    smoke(live);
    live = upload(live, DOC.adsA);
    smoke(live);
  });
  it("rolls back from an ads release to an artifact from before the change in four steps", () => {
    let live: Live = { csp: REDUCED, html: DOC.adsA };
    // Shortcuts that would leave a disallowed pair are refused.
    expect(() => change(live, "bridge", [hash(BOOT_A)])).toThrow(/ad-free/);
    expect(() => upload(live, DOC.old)).toThrow(/without a script policy/);
    // 1. Ad-free artifact with a document policy, header still Reduced.
    live = upload(live, DOC.adFreeA);
    smoke(live);
    // 2. Reduced to Bridge with the live bootstrap hash.
    expect(() => change(live, "bridge", [hash(BOOT_B)])).toThrow(/hash/);
    expect(() => change(live, "original")).toThrow();
    live = change(live, "bridge", [hash(BOOT_A)]);
    smoke(live);
    // 3. The old artifact.
    expect(() => change(live, "original")).toThrow(/document policy/);
    live = upload(live, DOC.old);
    smoke(live);
    // 4. Bridge to Original.
    live = change(live, "original");
    smoke(live);
  });
  it("refuses a direct change between Original and Reduced and a bridge without a hash", () => {
    const old = doc(DOC.old);
    expect(
      csp.headerChangeProblem({
        from: header(ORIGINAL),
        to: "reduced",
        hashes: [],
        document: old,
      }),
    ).toMatch(/Bridge/);
    expect(
      csp.headerChangeProblem({
        from: header(REDUCED),
        to: "original",
        hashes: [],
        document: doc(DOC.adFreeA),
      }),
    ).toMatch(/Bridge/);
    expect(
      csp.headerChangeProblem({
        from: header(ORIGINAL),
        to: "bridge",
        hashes: [],
        document: old,
      }),
    ).toMatch(/hash/);
  });
  it("plans a header change from the live policy configuration, replacing only the policy text (CS-8)", () => {
    const config = (text: string) => ({
      Name: "app-headers",
      Comment: "",
      SecurityHeadersConfig: {
        ContentSecurityPolicy: { Override: true, ContentSecurityPolicy: text },
        ContentTypeOptions: { Override: true },
      },
    });
    const next = planHeaderChange({
      to: "bridge",
      hashes: [hash(BOOT_A)],
      policyConfig: {
        ETag: "E1",
        ResponseHeadersPolicyConfig: config(ORIGINAL),
      },
      live: { csp: ORIGINAL, html: DOC.old },
    });
    expect(next).toEqual(config(bridge(hash(BOOT_A))));
    // The live response must already show the configured state.
    expect(() =>
      planHeaderChange({
        to: "reduced",
        hashes: [],
        policyConfig: {
          ResponseHeadersPolicyConfig: config(bridge(hash(BOOT_A))),
        },
        live: { csp: ORIGINAL, html: DOC.adFreeA },
      }),
    ).toThrow(/deployed/);
    expect(() =>
      planHeaderChange({
        to: "reduced",
        hashes: [],
        policyConfig: {
          ResponseHeadersPolicyConfig: config(bridge(hash(BOOT_A))),
        },
        live: { csp: bridge(hash(BOOT_A)), html: DOC.old },
      }),
    ).toThrow(/document policy/);
  });
});

describe("live smoke policy checks (CS-9)", () => {
  const problems = (text: string, html: string, entryStatus = 200) =>
    csp.livePolicyProblems({ csp: text, html, entryStatus }).join(" | ");
  it("passes the allowed pairs", () => {
    expect(problems(ORIGINAL, DOC.old)).toBe("");
    expect(problems(bridge(hash(BOOT_A)), DOC.old)).toBe("");
    expect(problems(bridge(hash(BOOT_A)), DOC.adFreeA)).toBe("");
    expect(problems(REDUCED, DOC.adFreeA)).toBe("");
    expect(problems(REDUCED, DOC.adsA)).toBe("");
  });
  it("fails a header without frame-ancestors 'none'", () => {
    expect(
      problems(REDUCED.replace("; frame-ancestors 'none'", ""), DOC.adFreeA),
    ).toMatch(/frame-ancestors/);
  });
  it("fails a document policy whose hash does not match its bootstrap", () => {
    expect(
      problems(REDUCED, DOC.adFreeA.replace(BOOT_A, "/* other */")),
    ).toMatch(/hash/);
  });
  it("fails when the entry module does not return 200", () => {
    expect(problems(REDUCED, DOC.adFreeA, 404)).toMatch(
      /\/assets\/index-new\.js.*404/,
    );
  });
  it("fails an ad-free policy whose connect-src lacks the API origin", () => {
    const html = head(
      adFreePolicy(BOOT_A, "https://x.example"),
      bootstrapTag(BOOT_A),
    );
    expect(problems(REDUCED, html)).toMatch(/connect-src/);
  });
  it("applies today's header checks without a document policy", () => {
    expect(problems(ORIGINAL.replace(" " + API, ""), DOC.old)).toMatch(
      /connect-src/,
    );
    expect(problems(REDUCED, DOC.old)).toMatch(/script policy/);
  });
  it("fails the pairs CS-6 refuses", () => {
    expect(problems(ORIGINAL, DOC.adFreeA)).not.toBe("");
    expect(problems(bridge(hash(BOOT_B)), DOC.adFreeA)).not.toBe("");
    expect(problems(bridge(hash(BOOT_A)), DOC.adsA)).not.toBe("");
  });
  it("reports ads from release.json, absent counting as false", () => {
    expect(csp.releaseAds({})).toBe(false);
    expect(csp.releaseAds({ ads: false })).toBe(false);
    expect(csp.releaseAds({ ads: true })).toBe(true);
    expect(csp.releaseAds({ ads: "true" })).toBe(false);
  });
});

describe("template header policy", () => {
  const template = JSON.parse(
    readFileSync("infra/web/static/stack.json", "utf8"),
  );
  it("keeps one template source for the three header states", () => {
    expect(csp.templateCsp("original", [])).toBe(ORIGINAL);
    expect(csp.templateCsp("bridge", [hash(BOOT_A)])).toBe(
      bridge(hash(BOOT_A)),
    );
    expect(csp.templateCsp("bridge", [hash(BOOT_A), hash(BOOT_B)])).toBe(
      bridge(hash(BOOT_A), hash(BOOT_B)),
    );
    expect(csp.templateCsp("reduced", [])).toBe(REDUCED);
    expect(template.Parameters.HeaderState.Default).toBe("original");
    // The other response headers do not change with the state.
    const others = (state: string, hashes: string[]) => {
      const config = csp.templateHeaders({ state, hashes });
      delete config.SecurityHeadersConfig.ContentSecurityPolicy;
      return config;
    };
    expect(others("reduced", [])).toEqual(others("original", []));
    expect(others("bridge", [hash(BOOT_A)])).toEqual(others("original", []));
  });
  it("refuses the parameter combinations the template's rules refuse", () => {
    expect(() => csp.templateCsp("bridge", [])).toThrow(/BootstrapHashes/);
    expect(() => csp.templateCsp("reduced", [hash(BOOT_A)])).toThrow(
      /BootstrapHashes/,
    );
    expect(() => csp.templateCsp("bridge", ["sha256-short="])).toThrow(
      /BootstrapHashes/,
    );
    expect(() =>
      csp.templateCsp("bridge", [hash("1"), hash("2"), hash("3")]),
    ).toThrow(/BootstrapHashes/);
    expect(() => csp.templateCsp("other", [])).toThrow(/HeaderState/);
  });
});

describe("local preview header state", () => {
  it("serves the header state a test chooses, from the template (CS-6)", async () => {
    const root = mkdtempSync(join(tmpdir(), "tw-preview-state-"));
    try {
      mkdirSync(join(root, "assets"));
      writeFileSync(join(root, "index.html"), DOC.adFreeA);
      const read = async (options: object) => {
        const preview = await startStaticPreview({ root, port: 0, ...options });
        try {
          const r = await fetch(preview.url + "/weather/seoul/hourly");
          expect(r.status).toBe(200);
          expect(r.headers.get("x-frame-options")).toBe("DENY");
          return r.headers.get("content-security-policy");
        } finally {
          await preview.close();
        }
      };
      // Bridge by default, with the hash of the served index.html.
      expect(await read({})).toBe(bridge(hash(BOOT_A)));
      expect(await read({ state: "reduced" })).toBe(REDUCED);
      expect(await read({ state: "original" })).toBe(ORIGINAL);
      expect(
        await read({ state: "bridge", hashes: [hash(BOOT_A), hash(BOOT_B)] }),
      ).toBe(bridge(hash(BOOT_A), hash(BOOT_B)));
      writeFileSync(join(root, "index.html"), DOC.old);
      await expect(startStaticPreview({ root, port: 0 })).rejects.toThrow(
        /hash/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("build: bootstrap and document policy (CS-1, CS-2)", () => {
  const viteOutput =
    '<!doctype html><html lang="ko"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width"/><meta name="theme-color" content="#f5f7fb"/><title>t</title><script src="/theme.js"></script>  <script type="module" crossorigin src="/assets/index-abc.js"></script>\n  <link rel="stylesheet" crossorigin href="/assets/index-def.css">\n</head><body><div id="root"></div></body></html>';
  const theme = readFileSync("web/public/theme.js", "utf8");
  async function plugin() {
    const { default: config } = await import("../vite.config");
    const resolved = (config as Function)({
      mode: "production",
      command: "build",
    });
    return resolved.plugins.find(
      (p: { name?: string }) => p?.name === "document-policy",
    );
  }
  const transform = async (html: string) => {
    const p = await plugin();
    return p.transformIndexHtml.handler(html, {
      path: "/index.html",
      filename: "index.html",
    });
  };
  it("writes the policy first after the charset and exactly one inline script, the bootstrap (CS-1)", async () => {
    const html: string = await transform(viteOutput);
    expect(html).toMatch(
      /^<!doctype html><html lang="ko"><head><meta charset="UTF-8"\/><meta http-equiv="Content-Security-Policy" content="[^"]+"\/><meta name="theme-color" content="#f5f7fb"\/><script data-entry="\/assets\/index-abc\.js">/,
    );
    const scripts = [
      ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g),
    ];
    expect(scripts).toHaveLength(1);
    expect(scripts[0][1]).not.toMatch(/\bsrc=/);
    const policy = html.match(/content="([^"]+)"/)![1];
    expect(policy).toBe(
      `default-src 'self'; script-src '${hash(scripts[0][2])}' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${API}`,
    );
    expect(html).toContain('href="/assets/index-def.css"');
    expect(csp.readDocument(html)).toMatchObject({
      kind: "ad-free",
      entry: "/assets/index-abc.js",
      problems: [],
    });
  });
  it("builds the bootstrap from the /theme.js source; its hash does not depend on the entry name (CS-2)", async () => {
    const first: string = await transform(viteOutput);
    const second: string = await transform(
      viteOutput.replace("index-abc.js", "index-xyz.js"),
    );
    const boot = (html: string) =>
      html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)![1];
    expect(boot(first)).toBe(boot(second));
    expect(boot(first).startsWith(theme)).toBe(true);
    expect(boot(first)).not.toMatch(/index-|adsbygoogle|googlesyndication/);
    expect(second).toContain('data-entry="/assets/index-xyz.js"');
  });
  it("applies the saved appearance, then adds the entry module named in the document (CS-2)", async () => {
    const html: string = await transform(viteOutput);
    const source = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)![1];
    const added: Record<string, string>[] = [];
    const listeners: Record<string, () => void> = {};
    const root = {
      dataset: {} as Record<string, string>,
      style: { setProperty() {} },
    };
    const document = {
      documentElement: root,
      readyState: "loading",
      currentScript: {
        getAttribute: (n: string) =>
          n === "data-entry" ? "/assets/index-abc.js" : null,
      },
      querySelector: () => null,
      createElement: () => ({}) as Record<string, string>,
      head: { appendChild: (s: Record<string, string>) => added.push(s) },
      addEventListener: (name: string, fn: () => void) =>
        (listeners[name] = fn),
    };
    const storage: Record<string, string> = {
      "tw.web.v1.display": JSON.stringify({
        version: 1,
        appearance: "dark",
        heroStyle: "plain",
        textScale: 1,
      }),
    };
    runInNewContext(source, {
      document,
      URL,
      location: {
        href: "https://app.todayweather.ai/settings",
        origin: "https://app.todayweather.ai",
      },
      localStorage: { getItem: (k: string) => storage[k] ?? null },
      matchMedia: () => ({ matches: false }),
    });
    expect(root.dataset.resolvedAppearance).toBe("dark");
    expect(added).toEqual([]);
    listeners.DOMContentLoaded();
    expect(added).toEqual([{ type: "module", src: "/assets/index-abc.js" }]);
  });
  it("CODEX-3283-1: the bootstrap loads only a same-origin entry under /assets/", async () => {
    const html: string = await transform(viteOutput);
    const source = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)![1];
    const load = (entry: string) => {
      const added: Record<string, string>[] = [];
      runInNewContext(source, {
        document: {
          documentElement: { dataset: {}, style: { setProperty() {} } },
          readyState: "complete",
          currentScript: { getAttribute: () => entry },
          querySelector: () => null,
          createElement: () => ({}),
          head: { appendChild: (s: Record<string, string>) => added.push(s) },
          addEventListener() {},
        },
        URL,
        location: {
          href: "https://app.todayweather.ai/weather/seoul/hourly",
          origin: "https://app.todayweather.ai",
        },
        localStorage: { getItem: () => null },
        matchMedia: () => ({ matches: false }),
      });
      return added.map((s) => s.src);
    };
    expect(load("/assets/index-abc.js")).toEqual(["/assets/index-abc.js"]);
    for (const entry of [
      "https://other.example/assets/index-abc.js",
      "//other.example/assets/index-abc.js",
      "/other/index-abc.js",
      "/assets/../x.js",
      "/assets/index-abc.js?x=1",
      "data:text/javascript,alert(1)",
      "",
    ])
      expect(load(entry), entry).toEqual([]);
  });
  it("fails the build when index.html is not in the expected shape", async () => {
    await expect(
      transform(viteOutput.replace('<script src="/theme.js"></script>', "")),
    ).rejects.toThrow(/index\.html/);
    await expect(
      transform(viteOutput.replace("</head>", "<script>x()</script></head>")),
    ).rejects.toThrow(/index\.html/);
  });
  it("CODEX-3283-12: refuses to emit a bootstrap containing CR or NUL", async () => {
    const { applyDocumentPolicy } = await import("../vite.config");
    expect(applyDocumentPolicy(viteOutput, API, "/* ok */\n")).toContain(
      "/* ok */",
    );
    for (const bootstrap of ["/* a */\r\n/* b */", "/* a */\u0000"])
      expect(() => applyDocumentPolicy(viteOutput, API, bootstrap)).toThrow(
        /CR|NUL/,
      );
  });
});

describe("service worker navigations under a document policy (CS-10, CS-11)", () => {
  // The worker is unchanged by WA-2; these pin the behaviour the policy
  // rollout relies on.
  const navigate = async (network: () => Promise<unknown>) => {
    const handlers: Record<string, Function> = {};
    const cached = new Response("<cached shell>", {
      headers: { "content-security-policy": "stored header" },
    });
    runInNewContext(readFileSync("web/public/sw.js", "utf8"), {
      URL,
      Response,
      caches: {
        open: async () => ({
          match: async (r: unknown) =>
            r === "/index.html" ? cached : undefined,
        }),
        keys: async () => [],
      },
      fetch: network,
      self: {
        location: { origin: "https://app.todayweather.ai" },
        addEventListener: (name: string, fn: Function) => (handlers[name] = fn),
      },
    });
    let result: unknown;
    handlers.fetch({
      request: {
        url: "https://app.todayweather.ai/weather/seoul/hourly",
        method: "GET",
        mode: "navigate",
      },
      respondWith: (r: unknown) => (result = r),
    });
    return { response: await result, cached };
  };
  it("asks the network first, so an online navigation gets the current HTML and header (CS-10)", async () => {
    const current = new Response("<current shell>");
    const { response } = await navigate(async () => current);
    expect(response).toBe(current);
  });
  it("answers an offline navigation with the cached index.html and the header stored with it (CS-11)", async () => {
    const { response, cached } = await navigate(async () => {
      throw new TypeError("offline");
    });
    expect(response).toBe(cached);
    expect((response as Response).headers.get("content-security-policy")).toBe(
      "stored header",
    );
  });
});

describe("review round 1 (PR #3283)", () => {
  it("CODEX-3283-2, CODEX-3283-10: a header is a state only when it is byte-equal to the template's text", () => {
    const blocked = bridge(hash(BOOT_A)) + "; script-src-elem 'none'";
    const framed = REDUCED.replace(
      "frame-ancestors 'none'",
      "frame-ancestors 'none' https://x.example",
    );
    const nbsp = REDUCED.replace(
      "frame-ancestors 'none'",
      "frame-ancestors 'none'",
    );
    for (const text of [
      blocked,
      framed,
      nbsp,
      ORIGINAL.split("; ").reverse().join("; "),
      ORIGINAL.replace("; ", ";  "),
      ORIGINAL + "; script-src 'unsafe-inline'",
      bridge("sha256-short="),
    ])
      expect(header(text).state, text).toBe("unknown");
    expect(csp.compatibilityProblem(doc(DOC.adFreeA), header(blocked))).toMatch(
      /recogni.*expected.*got.*script-src-elem/,
    );
    expect(csp.compatibilityProblem(doc(DOC.adsA), header(framed))).toMatch(
      /recogni.*https:\/\/x\.example/,
    );
    expect(csp.compatibilityProblem(doc(DOC.adsA), header(nbsp))).toMatch(
      /recogni.*\\u00a0/,
    );
    const smoke = (text: string, html: string) =>
      csp.livePolicyProblems({ csp: text, html, entryStatus: 200 }).join(" | ");
    expect(smoke(blocked, DOC.adFreeA)).toMatch(/recogni/);
    expect(smoke(framed, DOC.adFreeA)).toMatch(/recogni/);
    expect(smoke(nbsp, DOC.adsA)).toMatch(/recogni/);
  });
  it("CODEX-3283-3: a policy outside the exact head the build writes makes the document invalid under every header", () => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${adFreePolicy(BOOT_A)}"/>`;
    const forms = {
      commented: head(null, `<!--${meta}-->${bootstrapTag(BOOT_A)}`),
      template: head(
        null,
        `<template>${meta}</template>${bootstrapTag(BOOT_A)}`,
      ),
      noscript: head(
        null,
        `<noscript>${meta}</noscript>${bootstrapTag(BOOT_A)}`,
      ),
      afterBootstrap: head(null, bootstrapTag(BOOT_A) + meta),
      inBody: head(null, bootstrapTag(BOOT_A)).replace(
        '<div id="root">',
        meta + '<div id="root">',
      ),
      wrappedInPlace: DOC.adFreeA.replace(meta, `<template>${meta}</template>`),
      secondPolicy: DOC.adFreeA.replace("</head>", meta + "</head>"),
      commentedScript: DOC.adFreeA.replace(
        "</head>",
        "<!--<script>x()</script>--></head>",
      ),
    };
    for (const [name, html] of Object.entries(forms)) {
      expect(doc(html).kind, name).toBe("invalid");
      for (const text of [ORIGINAL, bridge(hash(BOOT_A)), REDUCED])
        expect(csp.compatibilityProblem(doc(html), header(text)), name).toMatch(
          /form the build writes|http-equiv attributes/,
        );
    }
  });
  it("CODEX-3283-8: a document policy that is not byte-equal to the allowed text is refused", () => {
    const extra = head(
      adFreePolicy(BOOT_A) + "; script-src-elem 'none'",
      bootstrapTag(BOOT_A),
    );
    expect(doc(extra).kind).toBe("invalid");
    for (const text of [bridge(hash(BOOT_A)), REDUCED])
      expect(csp.compatibilityProblem(doc(extra), header(text))).toMatch(
        /not an allowed text.*expected.*got.*script-src-elem/,
      );
    expect(
      csp.livePolicyProblems({ csp: REDUCED, html: extra, entryStatus: 200 }),
    ).not.toEqual([]);
  });
  it("CODEX-3283-1: a document naming an entry outside same-origin /assets/ has a problem", () => {
    for (const entry of [
      "https://other.example/assets/index-new.js",
      "//other.example/assets/index-new.js",
      "/other/index-new.js",
    ])
      expect(
        doc(DOC.adFreeA.replace("/assets/index-new.js", entry)).problems.join(),
        entry,
      ).toMatch(/entry/);
  });
  it("CODEX-3283-4: Reduced to Bridge needs an ad-free live document whose hash is in the new header", () => {
    const change = (html: string) =>
      csp.headerChangeProblem({
        from: header(REDUCED),
        to: "bridge",
        hashes: [hash(BOOT_A)],
        document: doc(html),
      });
    expect(change(DOC.old)).toMatch(/ad-free/);
    expect(
      change(readFileSync("web/e2e/pre-policy-shell/index.html", "utf8")),
    ).toMatch(/ad-free/);
    expect(change(DOC.adsA)).toMatch(/ad-free/);
    expect(change(DOC.adFreeB)).toMatch(/hash/);
    expect(change(DOC.adFreeA)).toBeNull();
    expect(
      csp.headerChangeProblem({
        from: header(bridge(hash(BOOT_A))),
        to: "reduced",
        document: doc(DOC.old),
      }),
    ).toMatch(/document policy/);
  });
  it("CODEX-3283-6: verifies that the live header equals the planned configuration", () => {
    const config = {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: REDUCED },
        },
      },
    };
    expect(verifyHeader({ policyConfig: config, live: { csp: REDUCED } })).toBe(
      "reduced",
    );
    expect(() =>
      verifyHeader({
        policyConfig: config,
        live: { csp: bridge(hash(BOOT_A)) },
      }),
    ).toThrow(/does not carry/);
  });
});

describe("review round 2 (PR #3283): the smoke's policy check over HTTP", () => {
  /** Serves `html` at / with `header` as the CSP, its entry and /sw.js. */
  async function smokeOverHttp(header: string, html: string) {
    const entry = csp.readDocument(html).entry ?? "/assets/index-new.js";
    const server = createServer((req, res) => {
      const path = new URL(req.url!, "http://local").pathname;
      if (path === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": header,
          "Cache-Control": "no-cache",
        });
        res.end(html);
      } else if (path === entry || path === "/sw.js") {
        res.writeHead(200, {
          "Content-Type": "text/javascript",
          "Cache-Control":
            path === "/sw.js"
              ? "no-cache"
              : "public, max-age=31536000, immutable",
        });
        res.end("export {};");
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const base = "http://127.0.0.1:" + (server.address() as any).port;
    try {
      return await checkLivePolicy(async (path: string) => {
        const r = await fetch(base + path);
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          text: r.text(),
        };
      }).then(
        (ok: { policy: object }) => ok.policy,
        (error: Error) => error.message,
      );
    } finally {
      server.close();
    }
  }
  const meta = DOC.adFreeA.match(/<meta http-equiv=[^>]*\/>/)![0];
  const nbspReduced = REDUCED.replace(
    "frame-ancestors 'none'",
    "frame-ancestors 'none'",
  );
  it("passes the build's documents and the template texts where the spec allows them", async () => {
    const shell = readFileSync("web/e2e/pre-policy-shell/index.html", "utf8");
    expect(await smokeOverHttp(ORIGINAL, shell)).toMatchObject({
      header: "original",
      document: "none",
    });
    expect(await smokeOverHttp(bridge(hash(BOOT_A)), shell)).toMatchObject({
      header: "bridge",
    });
    expect(
      await smokeOverHttp(bridge(hash(BOOT_A)), DOC.adFreeA),
    ).toMatchObject({ header: "bridge", document: "ad-free" });
    expect(await smokeOverHttp(REDUCED, DOC.adFreeA)).toMatchObject({
      header: "reduced",
      document: "ad-free",
    });
    expect(await smokeOverHttp(REDUCED, DOC.adsA)).toMatchObject({
      document: "ads",
    });
  });
  it("CODEX-3283-3: refuses a policy wrapped in <template> or <noscript>", async () => {
    for (const wrapper of ["template", "noscript"])
      for (const header of [bridge(hash(BOOT_A)), REDUCED])
        expect(
          await smokeOverHttp(
            header,
            DOC.adFreeA.replace(meta, `<${wrapper}>${meta}</${wrapper}>`),
          ),
        ).toMatch(/form the build writes/);
  });
  it("CODEX-3283-8: refuses a document policy with an extra script-src-elem 'none'", async () => {
    const extra = DOC.adFreeA.replace(
      `${API}"/>`,
      `${API}; script-src-elem 'none'"/>`,
    );
    for (const header of [bridge(hash(BOOT_A)), REDUCED])
      expect(await smokeOverHttp(header, extra)).toMatch(/not an allowed text/);
  });
  it("CODEX-3283-10: refuses a header with U+00A0 between frame-ancestors and 'none'", async () => {
    expect(await smokeOverHttp(nbspReduced, DOC.adFreeA)).toMatch(
      /not a recognized state.*\\u00a0/,
    );
  });
});

describe("review round 3 (PR #3283)", () => {
  const meta = DOC.adFreeA.match(/<meta http-equiv=[^>]*\/>/)![0];
  const disguise = (m: string) =>
    m.replace(
      'http-equiv="Content-Security-Policy"',
      'http-equiv="Content&#45;Security-Policy"',
    );
  it("CODEX-3283-11: a policy meta written with character references is counted", () => {
    // A second policy the text search would miss: the browser applies it.
    const second = DOC.adFreeA.replace(
      "</head>",
      disguise(meta).replace(adFreePolicy(BOOT_A), "script-src 'none'") +
        "</head>",
    );
    // The real policy re-encoded: no longer an exact head, and not pre-policy.
    const reencoded = DOC.adFreeA.replace(meta, disguise(meta));
    for (const html of [second, reencoded]) {
      expect(doc(html).kind).toBe("invalid");
      for (const text of [ORIGINAL, bridge(hash(BOOT_A)), REDUCED])
        expect(csp.compatibilityProblem(doc(html), header(text))).toMatch(
          /http-equiv/,
        );
    }
    // A pre-policy document with any http-equiv is not pre-policy either.
    expect(
      doc(
        DOC.old.replace(
          "</head>",
          '<meta HTTP-EQUIV="refresh" content="0"/></head>',
        ),
      ).kind,
    ).toBe("invalid");
    expect(doc(DOC.old).kind).toBe("none");
    expect(doc(DOC.adFreeA).kind).toBe("ad-free");
  });
  it("CODEX-3283-12: a bootstrap containing CR or NUL is invalid", () => {
    for (const boot of ["/* a */\r\n/* b */", "/* a */\u0000"]) {
      const html = head(adFreePolicy(boot), bootstrapTag(boot));
      expect(doc(html).kind).toBe("invalid");
      expect(
        csp.compatibilityProblem(doc(html), header(bridge(hash(boot)))),
      ).toMatch(/CR|NUL/);
    }
  });
  it("CODEX-3283-13: verify fails for a header that equals the configuration but is no template state", () => {
    const odd = ORIGINAL + "; upgrade-insecure-requests";
    const config = {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentSecurityPolicy: { ContentSecurityPolicy: odd },
        },
      },
    };
    expect(() =>
      verifyHeader({ policyConfig: config, live: { csp: odd } }),
    ).toThrow(/not a recognized state.*expected.*got/);
  });
});
