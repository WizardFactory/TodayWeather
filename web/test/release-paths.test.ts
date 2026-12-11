/**
 * Upload and rollback through both release paths with stubbed AWS calls
 * (spec CS-6 to CS-9): the manual uploader, and the guarded release
 * workflow's script sequence (backup, upload, invalidation wait, smoke). The
 * stand-in CLI (fake-aws.cjs) keeps the bucket and the header policy as
 * state; the last test replays every call shape through the real AWS CLI's
 * parser against an unreachable local endpoint (no account is contacted).
 */
import { afterAll, describe, expect, it } from "vitest";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  livePolicyProblems,
  readHeader,
  scriptHash,
  // @ts-expect-error standalone policy module shared by the release tools
} from "../../scripts/web-csp.mjs";
// @ts-expect-error standalone smoke command
import { checkLivePolicy } from "../../scripts/web-live-smoke.mjs";
// @ts-expect-error standalone preview server
import { startStaticPreview } from "../../scripts/web-static-preview.mjs";
import {
  planHeaderChange,
  verifyHeader,
  // @ts-expect-error standalone header-change tool
} from "../../scripts/web-header-state.mjs";
// @ts-expect-error standalone backup step of the guarded workflow
import { snapshot } from "../../scripts/web-release-snapshot.mjs";
// @ts-expect-error CommonJS stand-in CLI of the tests
import { handle } from "./fake-aws.cjs";

const API = "https://todayweather.wizardfactory.net";
const BUCKET = "test-live-bucket";
const BACKUP = "test-private-backup";
const DISTRIBUTION = "D123";
const POLICY_ID = "hp-123";
const ACCOUNT = "123456789012";
const BOOT = { a: "/* bootstrap A */", b: "/* bootstrap B */" };
const policyHead = (policy: string, boot: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="UTF-8"/><meta http-equiv="Content-Security-Policy" content="${policy}"/><meta name="theme-color" content="#f5f7fb"/><script data-entry="/assets/index-new.js">${boot}</script></head><body><div id="root"></div></body></html>`;
const INDEX = {
  old: '<!doctype html><html><head><meta charset="UTF-8"/><script src="/theme.js"></script><script type="module" crossorigin src="/assets/index-old.js"></script></head><body><div id="root"></div></body></html>',
  adFree: (boot: string) =>
    policyHead(
      `default-src 'self'; script-src '${scriptHash(boot)}' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${API}`,
      boot,
    ),
  ads: (boot: string) =>
    policyHead(
      `default-src 'self'; script-src '${scriptHash(boot)}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https:; frame-src https:`,
      boot,
    ),
};
const ORIGINAL =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://todayweather.wizardfactory.net; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";

type Log = string[][];
class Site {
  dir = mkdtempSync(join(tmpdir(), "tw-release-paths-"));
  cli = join(this.dir, "aws.cjs");
  stateFile = join(this.dir, "state.json");
  logFile = join(this.dir, "log.jsonl");
  snapshots = 0;
  constructor() {
    copyFileSync("web/test/fake-aws.cjs", this.cli);
    spawnSync("chmod", ["755", this.cli]);
    writeFileSync(this.logFile, "");
    writeFileSync(
      this.stateFile,
      JSON.stringify({
        account: ACCOUNT,
        distribution: {
          id: DISTRIBUTION,
          etag: "E1",
          config: {
            Aliases: { Quantity: 1, Items: ["app.todayweather.ai"] },
            Origins: {
              Quantity: 1,
              Items: [
                {
                  Id: "static-assets",
                  DomainName: BUCKET + ".s3.ap-northeast-2.amazonaws.com",
                  OriginPath: "",
                  OriginAccessControlId: "E2OAC",
                  S3OriginConfig: { OriginAccessIdentity: "" },
                },
              ],
            },
            CustomErrorResponses: { Quantity: 0, Items: [] },
            ViewerCertificate: {
              ACMCertificateArn:
                "arn:aws:acm:us-east-1:123456789012:certificate/abc",
              SslSupportMethod: "sni-only",
              MinimumProtocolVersion: "TLSv1.2_2021",
            },
            DefaultCacheBehavior: {
              TargetOriginId: "static-assets",
              ViewerProtocolPolicy: "redirect-to-https",
              CachePolicyId: "cache-1",
              ResponseHeadersPolicyId: POLICY_ID,
              FunctionAssociations: {
                Quantity: 1,
                Items: [
                  {
                    EventType: "viewer-request",
                    FunctionARN:
                      "arn:aws:cloudfront::123456789012:function/app-navigation",
                  },
                ],
              },
            },
          },
        },
        functionCode: readFileSync("infra/web/static/route-request.js", "utf8"),
        headersPolicy: {
          id: POLICY_ID,
          etag: "H1",
          config: {
            Name: "app-headers",
            Comment: "app.todayweather.ai security headers",
            SecurityHeadersConfig: {
              ContentSecurityPolicy: {
                Override: true,
                ContentSecurityPolicy: ORIGINAL,
              },
              ContentTypeOptions: { Override: true },
              FrameOptions: { FrameOption: "DENY", Override: true },
              ReferrerPolicy: { ReferrerPolicy: "no-referrer", Override: true },
              StrictTransportSecurity: {
                AccessControlMaxAgeSec: 31536000,
                IncludeSubdomains: false,
                Preload: false,
                Override: true,
              },
            },
            CustomHeadersConfig: {
              Quantity: 1,
              Items: [
                {
                  Header: "Permissions-Policy",
                  Value: "geolocation=(self)",
                  Override: true,
                },
              ],
            },
          },
        },
        cachePolicy: {
          MinTTL: 0,
          DefaultTTL: 0,
          MaxTTL: 31536000,
          ParametersInCacheKeyAndForwardedToOrigin: {
            CookiesConfig: { CookieBehavior: "none" },
            HeadersConfig: { HeaderBehavior: "none" },
            QueryStringsConfig: { QueryStringBehavior: "none" },
          },
        },
        certificate: {
          Status: "ISSUED",
          NotAfter: "2099-01-01T00:00:00Z",
          DomainName: "app.todayweather.ai",
        },
        buckets: {
          [BUCKET]: { versioning: "Enabled", objects: {} },
          [BACKUP]: { versioning: "Enabled", blockPublic: true, objects: {} },
        },
      }),
    );
  }
  get state() {
    return JSON.parse(readFileSync(this.stateFile, "utf8"));
  }
  set state(value) {
    writeFileSync(this.stateFile, JSON.stringify(value));
  }
  get log(): Log {
    return readFileSync(this.logFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }
  env(extra: Record<string, string> = {}) {
    return {
      ...process.env,
      AWS_CLI: this.cli,
      FAKE_AWS_STATE: this.stateFile,
      FAKE_AWS_LOG: this.logFile,
      ...extra,
    };
  }
  /** A complete live/direct artifact whose index.html is `index`. */
  artifact(name: string, index: string, commit: string) {
    const dist = join(this.dir, name);
    mkdirSync(join(dist, "assets"), { recursive: true });
    mkdirSync(join(dist, "icons"));
    writeFileSync(join(dist, "index.html"), index);
    const entry = index.match(
      /(?:data-entry|src)="(\/assets\/index-[a-z]+\.js)"/,
    )![1];
    writeFileSync(join(dist, entry.slice(1)), "export {};");
    for (const f of [
      "manifest.webmanifest",
      "icons/icon-192.png",
      "icons/icon-512.png",
      "theme.js",
    ])
      writeFileSync(join(dist, f), "fixture");
    writeFileSync(join(dist, "sw.js"), 'const VERSION="abc";');
    writeFileSync(
      join(dist, "release.json"),
      JSON.stringify({
        schemaVersion: 1,
        commit,
        builtAt: "2026-12-03T00:00:00.000Z",
        siteOrigin: "https://app.todayweather.ai",
        apiOrigin: API,
        mode: "live",
        transport: "direct",
      }),
    );
    return dist;
  }
  node(script: string, args: string[], env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: this.env(env),
    });
  }
  /** The manual uploader (README "Upload a release"). */
  upload(dist: string, receipt?: string) {
    return this.node("scripts/deploy-web-static.mjs", [
      "--dir",
      dist,
      "--bucket",
      BUCKET,
      "--distribution",
      DISTRIBUTION,
      "--execute",
      ...(receipt ? ["--receipt", receipt] : []),
    ]);
  }
  /** The guarded workflow's sequence: backup, upload, wait, smoke. */
  async release(dist: string) {
    // The backup step's function, in process with the same stand-in CLI
    // (its main() only reads these values from the environment).
    await snapshot(
      (args: string[]) => {
        const result = handle(args, {
          stateFile: this.stateFile,
          logFile: this.logFile,
        });
        if (result.status !== 0) throw Error(result.stderr);
        return result.stdout;
      },
      {
        bucket: BUCKET,
        distribution: DISTRIBUTION,
        backupBucket: BACKUP,
        snapshotId: `${100 + ++this.snapshots}-1`,
        account: ACCOUNT,
        preflightReference: "inventory-20261203",
      },
    );
    const receipt = join(this.dir, "upload.json");
    rmSync(receipt, { force: true });
    const upload = this.upload(dist, receipt);
    if (upload.status !== 0) return upload;
    const { invalidationId } = JSON.parse(readFileSync(receipt, "utf8"));
    const wait = spawnSync(
      this.cli,
      [
        "cloudfront",
        "wait",
        "invalidation-completed",
        "--distribution-id",
        DISTRIBUTION,
        "--id",
        invalidationId,
      ],
      { encoding: "utf8", env: this.env() },
    );
    expect(wait.status, wait.stderr).toBe(0);
    await this.smoke();
    return upload;
  }
  /** The live response: header, index.html and the entry module's status. */
  live() {
    const state = this.state;
    const objects = state.buckets[BUCKET].objects;
    const html = objects["index.html"]
      ? Buffer.from(objects["index.html"].body, "base64").toString("utf8")
      : "";
    const entry = html.match(
      /(?:data-entry|src)="\/(assets\/index-[a-z]+\.js)"/,
    )?.[1];
    return {
      csp: state.headersPolicy.config.SecurityHeadersConfig
        .ContentSecurityPolicy.ContentSecurityPolicy as string,
      html,
      entryStatus: entry && objects[entry] ? 200 : 404,
    };
  }
  served = 0;
  /**
   * The live smoke's policy check: the CS-9 rules on the live state, and the
   * smoke's own check over HTTP against the preview serving the bucket's
   * current files in the live header state. Returns the served header.
   */
  async smoke() {
    const live = this.live();
    expect(livePolicyProblems(live)).toEqual([]);
    const root = join(this.dir, `served-${++this.served}`);
    for (const [key, o] of Object.entries(
      this.objects() as Record<string, { body: string }>,
    )) {
      mkdirSync(dirname(join(root, key)), { recursive: true });
      writeFileSync(join(root, key), Buffer.from(o.body, "base64"));
    }
    const { state, hashes } = readHeader(live.csp);
    const preview = await startStaticPreview({ root, state, hashes, port: 0 });
    try {
      const checked = await checkLivePolicy(async (path: string) => {
        const r = await fetch(preview.url + path, { redirect: "manual" });
        return {
          status: r.status,
          headers: Object.fromEntries(r.headers),
          text: r.text(),
        };
      });
      expect(checked.policy.header).toBe(state);
      const r = await fetch(preview.url + "/");
      return r.headers.get("content-security-policy") ?? "";
    } finally {
      await preview.close();
    }
  }
  /**
   * The operator's header change (README "Header states"): plan from the
   * live configuration, then update-response-headers-policy with its output.
   */
  async changeHeader(to: string, hashes: string[] = []) {
    const state = this.state;
    const next = planHeaderChange({
      to,
      hashes,
      policyConfig: {
        ETag: state.headersPolicy.etag,
        ResponseHeadersPolicyConfig: state.headersPolicy.config,
      },
      live: this.live(),
    });
    const file = join(this.dir, `policy-${to}.json`);
    writeFileSync(file, JSON.stringify(next));
    // The runbook's commands around the plan (README "Header states").
    this.updates.push(
      [
        "cloudfront",
        "get-response-headers-policy-config",
        "--id",
        POLICY_ID,
        "--output",
        "json",
      ],
      ["cloudfront", "wait", "distribution-deployed", "--id", DISTRIBUTION],
    );
    this.updates.push([
      "cloudfront",
      "update-response-headers-policy",
      "--id",
      POLICY_ID,
      "--if-match",
      state.headersPolicy.etag,
      "--response-headers-policy-config",
      "file://" + file,
    ]);
    state.headersPolicy.config = next;
    state.headersPolicy.etag =
      "H" + (Number(state.headersPolicy.etag.slice(1)) + 1);
    this.state = state;
    // The runbook's verify step, then the smoke (CODEX-3283-6).
    const served = await this.smoke();
    expect(verifyHeader({ policyConfig: next, live: { csp: served } })).toBe(
      to,
    );
  }
  updates: Log = [];
  objects() {
    return this.state.buckets[BUCKET].objects;
  }
  close() {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** Today's deployment, put in place before the sequence under test. */
const seed = async (site: Site, dist: string) => {
  const result = site.upload(dist);
  expect(result.status, result.stderr).toBe(0);
  await site.smoke();
};
const COMMIT = (n: number) => String(n).repeat(40).slice(0, 40);
const writes = (log: Log) =>
  log.filter(
    (c) => (c[0] === "s3" && c[1] === "cp") || c[1] === "create-invalidation",
  );

describe.each([
  ["the manual uploader", "manual"],
  ["the guarded release workflow's script sequence", "guarded"],
] as const)(
  "rollout and rollback through %s, with the smoke policy check over HTTP (CS-6 to CS-9, CODEX-3283-6, CODEX-3283-7)",
  (_name, path) => {
    const sites: Site[] = [];
    afterAll(() => sites.forEach((s) => s.close()));
    const ship = async (site: Site, dist: string) => {
      const result =
        path === "manual" ? site.upload(dist) : await site.release(dist);
      expect(result.status, result.stderr).toBe(0);
      if (path === "manual") await site.smoke();
    };
    it(
      "rolls out the document policy and an ads release, and rolls back to an artifact from before the change",
      { timeout: 60_000 },
      async () => {
        const site = new Site();
        sites.push(site);
        const old = site.artifact("old", INDEX.old, COMMIT(1));
        const adFree = site.artifact("adfree", INDEX.adFree(BOOT.a), COMMIT(2));
        const ads = site.artifact("ads", INDEX.ads(BOOT.a), COMMIT(3));
        // Today: Original header, artifact without a document policy.
        await seed(site, old);
        // Rollout 1-3.
        await site.changeHeader("bridge", [scriptHash(BOOT.a)]);
        await ship(site, adFree);
        await site.changeHeader("reduced");
        await ship(site, ads);
        // Rollback 1-4.
        await ship(site, adFree);
        await site.changeHeader("bridge", [scriptHash(BOOT.a)]);
        await ship(site, old);
        await site.changeHeader("original");
        expect(site.live().html).toBe(INDEX.old);
      },
    );
    it(
      "refuses an artifact the live header cannot serve before any write",
      { timeout: 60_000 },
      async () => {
        const site = new Site();
        sites.push(site);
        const old = site.artifact("old", INDEX.old, COMMIT(1));
        const adFree = site.artifact("adfree", INDEX.adFree(BOOT.a), COMMIT(2));
        const adFreeB = site.artifact(
          "adfreeb",
          INDEX.adFree(BOOT.b),
          COMMIT(4),
        );
        const ads = site.artifact("ads", INDEX.ads(BOOT.a), COMMIT(3));
        await seed(site, old);
        const refuse = async (dist: string, reason: RegExp) => {
          const before = site.objects();
          const calls = site.log.length;
          const result =
            path === "manual" ? site.upload(dist) : await site.release(dist);
          expect(result.status).toBe(1);
          expect(result.stderr).toMatch(reason);
          expect(writes(site.log.slice(calls))).toEqual([]);
          expect(site.objects()).toEqual(before);
        };
        await refuse(adFree, /Original header blocks the bootstrap/);
        await refuse(ads, /needs the Reduced header/);
        await site.changeHeader("bridge", [scriptHash(BOOT.a)]);
        await refuse(adFreeB, /lacks the artifact's bootstrap hash/);
        await ship(site, adFree);
        await site.changeHeader("reduced");
        await refuse(old, /without a script policy/);
      },
    );
  },
);

// Shapes of every AWS call the tools and the runbook make, kept for replay.
const replay = new Site();
afterAll(() => replay.close());
const AWS = spawnSync("aws", ["--version"], { encoding: "utf8" }).status === 0;
it.skipIf(!AWS)(
  "every AWS CLI call of both paths parses with the real CLI",
  { timeout: 120_000 },
  async () => {
    const old = replay.artifact("old", INDEX.old, COMMIT(1));
    const adFree = replay.artifact("adfree", INDEX.adFree(BOOT.a), COMMIT(2));
    await seed(replay, old);
    expect((await replay.release(old)).status).toBe(0);
    await replay.changeHeader("bridge", [scriptHash(BOOT.a)]);
    expect((await replay.release(adFree)).status).toBe(0);
    const scratch = join(replay.dir, "replay");
    mkdirSync(scratch);
    const body = join(scratch, "body");
    writeFileSync(body, "x");
    const shapes = new Map<string, string[]>();
    for (const call of [...replay.log, ...replay.updates]) {
      const key = call.slice(0, call[1] === "wait" ? 3 : 2).join(" ");
      if (!shapes.has(key)) shapes.set(key, call);
    }
    expect([...shapes.keys()].sort()).toEqual(
      [
        "acm describe-certificate",
        "cloudfront create-invalidation",
        "cloudfront get-cache-policy",
        "cloudfront get-distribution-config",
        "cloudfront get-function",
        "cloudfront get-response-headers-policy",
        "cloudfront get-response-headers-policy-config",
        "cloudfront update-response-headers-policy",
        "cloudfront wait distribution-deployed",
        "cloudfront wait invalidation-completed",
        "s3 cp",
        "s3api get-bucket-versioning",
        "s3api get-object",
        "s3api get-public-access-block",
        "s3api head-object",
        "s3api list-object-versions",
        "s3api list-objects-v2",
        "s3api put-object",
        "sts get-caller-identity",
      ].sort(),
    );
    for (const [key, call] of shapes) {
      // Temporary files of the run are gone: inputs point at an existing
      // file, outfiles at the scratch directory.
      const args = [...call];
      if (key === "s3api get-object" || key === "cloudfront get-function")
        args[args.length - 1] = join(scratch, "out");
      if (args.includes("--body")) args[args.indexOf("--body") + 1] = body;
      if (key === "s3 cp") args[2] = body;
      const config = args.find((a) => a.startsWith("file://"));
      if (config) expect(existsSync(config.slice(7))).toBe(true);
      const result = spawnSync(
        "aws",
        [
          ...args,
          "--endpoint-url",
          "http://127.0.0.1:9",
          "--cli-connect-timeout",
          "1",
        ],
        {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            HOME: scratch,
            AWS_CONFIG_FILE: "/dev/null",
            AWS_SHARED_CREDENTIALS_FILE: "/dev/null",
            AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
            AWS_SECRET_ACCESS_KEY: "example",
            AWS_DEFAULT_REGION: "us-east-1",
            AWS_EC2_METADATA_DISABLED: "true",
            AWS_MAX_ATTEMPTS: "1",
          },
        },
      );
      // Parsed and validated: the only failure is the unreachable endpoint.
      // The wording of that failure depends on the CLI's transfer client
      // (`s3 cp` through the CRT client reports the socket error itself).
      const output = result.stdout + result.stderr;
      expect(output, key).not.toMatch(
        /usage: aws|Unknown options|Invalid choice|Parameter validation failed|the following arguments are required|Error parsing parameter/,
      );
      expect(output, key).toMatch(
        /Could not connect to the endpoint URL|AWS_IO_SOCKET_CONNECTION_REFUSED|Connection refused/,
      );
    }
  },
);
