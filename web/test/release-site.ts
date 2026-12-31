/**
 * The deployed WebApp with stubbed AWS calls, for the tests of both release
 * paths: the bucket and the header policy are the state of fake-aws.cjs.
 */
import { expect } from "vitest";
import {
  copyFileSync,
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
// @ts-expect-error deployed state shared with the release smoke
import { ACCOUNT, POLICY_ID, deployment } from "../../scripts/verification/fixtures/web-deployment.mjs";
// @ts-expect-error synthetic releases shared with the script tests
import { approval } from "../../scripts/verification/fixtures/web-release.mjs";
// @ts-expect-error CommonJS stand-in CLI of the tests
import { handle } from "./fake-aws.cjs";

const API = "https://todayweather.wizardfactory.net";
export const BUCKET = "test-live-bucket";
export const BACKUP = "test-private-backup";
export const DISTRIBUTION = "D123";
export const BOOT = { a: "/* bootstrap A */", b: "/* bootstrap B */" };
const policyHead = (policy: string, boot: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="UTF-8"/><meta http-equiv="Content-Security-Policy" content="${policy}"/><meta name="theme-color" content="#f5f7fb"/><script data-entry="/assets/index-new.js">${boot}</script></head><body><div id="root"></div></body></html>`;
export const INDEX = {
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

export type Log = string[][];
export class Site {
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
      JSON.stringify(
        deployment({ bucket: BUCKET, backup: BACKUP, distribution: DISTRIBUTION }),
      ),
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
  node(
    script: string,
    args: string[],
    env: Record<string, string> = {},
    nodeArgs: string[] = [],
  ) {
    return spawnSync(process.execPath, [...nodeArgs, script, ...args], {
      encoding: "utf8",
      env: this.env(env),
    });
  }
  approvals = 0;
  /**
   * The manual uploader (README "Upload a release") with a synthetic approval
   * of exactly these bytes. GitHub and the linked page are test transports.
   */
  upload(dist: string, receipt?: string, options: object = {}) {
    const root = join(this.dir, `approval-${++this.approvals}`);
    mkdirSync(root);
    const approved = approval(dist, root, options);
    return this.node(
      "scripts/deploy-web-static.mjs",
      [
        "--dir",
        dist,
        "--bucket",
        BUCKET,
        "--distribution",
        DISTRIBUTION,
        "--execute",
        ...approved.args,
        ...(receipt ? ["--receipt", receipt] : []),
      ],
      approved.env,
      approved.nodeArgs,
    );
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

export const writes = (log: Log) =>
  log.filter(
    (c) => (c[0] === "s3" && c[1] === "cp") || c[1] === "create-invalidation",
  );
