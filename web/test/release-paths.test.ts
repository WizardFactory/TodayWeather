/**
 * Upload and rollback through both release paths with stubbed AWS calls
 * (spec CS-6 to CS-9): the manual uploader, and the guarded release
 * workflow's script sequence (backup, upload, invalidation wait, smoke). The
 * stand-in CLI (fake-aws.cjs) keeps the bucket and the header policy as
 * state; the last test replays every call shape through the real AWS CLI's
 * parser against an unreachable local endpoint (no account is contacted).
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
// @ts-expect-error standalone policy module shared by the release tools
import { scriptHash } from "../../scripts/web-csp.mjs";
import { BOOT, INDEX, Site, writes } from "./release-site";

/** Today's deployment, put in place before the sequence under test. */
const seed = async (site: Site, dist: string) => {
  const result = site.upload(dist);
  expect(result.status, result.stderr).toBe(0);
  await site.smoke();
};
const COMMIT = (n: number) => String(n).repeat(40).slice(0, 40);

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
