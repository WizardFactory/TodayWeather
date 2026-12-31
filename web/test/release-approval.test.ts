/**
 * What `deploy-web-static.mjs --execute` writes, and when it writes nothing
 * (#3459 SC-7b): approved origin and bytes, activation record and the live
 * check of linked pages. AWS is fake-aws.cjs, GitHub and the site are test
 * transports.
 */
import { afterEach, expect, it } from "vitest";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
// @ts-expect-error standalone JavaScript deployment command
import { main as deploy } from "../../scripts/deploy-web-static.mjs";
import {
  CITY,
  LINKED,
  LINK_FREE,
  RECORD,
  RUN_ID,
  approval,
  artifactFiles,
  cityPage,
  sha256,
  transport,
  writeFiles,
  // @ts-expect-error synthetic releases shared with the script tests
} from "../../scripts/verification/fixtures/web-release.mjs";
// @ts-expect-error standalone JavaScript release checks
import { parseProof } from "../../scripts/web-provenance.mjs";
// @ts-expect-error CommonJS stand-in CLI of the tests
import { handle } from "./fake-aws.cjs";
import { BUCKET, DISTRIBUTION, Site, writes } from "./release-site";

/** These cases start processes, which can take seconds on a busy machine. */
const SUBPROCESS = { timeout: 30_000 };
const sites: Site[] = [];
afterEach(() => sites.splice(0).forEach((site) => site.close()));

type Options = {
  record?: object | null;
  change?: (published: any) => void;
  /** Answers of the linked page, one for each request; the last one repeats. */
  answers?: (() => unknown)[];
  /** Runs before each AWS call. */
  onAws?: (args: string[], dist: string) => void;
  edit?: (setup: { dist: string; root: string; args: string[] }) => void;
};
/** One in-process upload with a single ordered log of everything it did. */
async function execute(linked: boolean, options: Options = {}) {
  const site = new Site();
  sites.push(site);
  const root = mkdtempSync(join(site.dir, "run-"));
  const files: Record<string, string> = artifactFiles({
    index: linked ? LINKED : LINK_FREE,
  });
  const dist = writeFiles(join(root, "dist"), files);
  const { record = linked ? RECORD : null, change, answers = [cityPage] } = options;
  const approved = approval(dist, root, { record, change });
  const receipt = join(root, "upload.json");
  const args: string[] = [
    "--dir", dist, "--bucket", BUCKET, "--distribution", DISTRIBUTION,
    "--execute", "--receipt", receipt, ...approved.args,
  ];
  options.edit?.({ dist, root, args });
  const events: string[] = [];
  let probes = 0;
  const run = (call: string[]) => {
    options.onAws?.(call, dist);
    events.push(
      call[0] === "s3" ? "write " + call[3].slice(`s3://${BUCKET}/`.length)
        : call[1] === "create-invalidation" ? "write invalidation"
          : "aws " + call[1],
    );
    const result = handle(call, { stateFile: site.stateFile, logFile: site.logFile });
    if (result.status !== 0) throw Error(result.stderr);
    return result.stdout;
  };
  process.env.GH_TOKEN = approved.env.GH_TOKEN;
  // Should an uploader ever ignore `run`, it must not find a real AWS CLI.
  const cli = process.env.AWS_CLI;
  process.env.AWS_CLI = "/does-not-exist";
  let error: Error | undefined;
  try {
    await deploy(args, {
      run,
      fetcher: transport(approved.published, {
        site: () => answers[Math.min(probes++, answers.length - 1)](),
        log: events,
      }),
    });
  } catch (e) {
    error = e as Error;
  } finally {
    delete process.env.GH_TOKEN;
    if (cli === undefined) delete process.env.AWS_CLI;
    else process.env.AWS_CLI = cli;
  }
  return {
    site, files, root, dist, args, error, events, receipt,
    message: error?.message ?? "",
    provenance: join(root, "provenance.json"),
  };
}
/** Nothing public changed: no write call and an empty bucket. */
function expectNoWrite(result: Awaited<ReturnType<typeof execute>>) {
  expect(result.error, "the upload must be refused").toBeDefined();
  expect(writes(result.site.log)).toEqual([]);
  expect(result.events.filter((e) => e.startsWith("write"))).toEqual([]);
  expect(result.site.objects()).toEqual({});
  expect(existsSync(result.receipt)).toBe(false);
}
const drop = (option: string) => ({ args }: { args: string[] }) => {
  args.splice(args.indexOf(option), 2);
};

it("refuses a clean local build that has the link and no approval", SUBPROCESS, async () => {
  const local = await execute(true, {
    edit: ({ args }) => args.splice(args.indexOf("--approved-artifact")),
  });
  expectNoWrite(local);
});

it("refuses --execute without an approval, a proof target or a GitHub token", SUBPROCESS, async () => {
  const none = await execute(false, { edit: drop("--approved-artifact") });
  expectNoWrite(none);
  expect(none.message).toMatch(/one of --approved-artifact and --retained-proof/);
  const both = await execute(false, {
    edit: ({ args }) => args.push("--retained-proof", "x"),
  });
  expectNoWrite(both);
  expect(both.message).toMatch(/one of --approved-artifact and --retained-proof/);
  const proof = await execute(false, { edit: drop("--provenance-out") });
  expectNoWrite(proof);
  expect(proof.message).toMatch(/--provenance-out/);
  expect(proof.events).toEqual([]);
});

it("uploads exactly the approved bytes and proves them", SUBPROCESS, async () => {
  for (const linked of [false, true]) {
    const result = await execute(linked);
    expect(result.message).toBe("");
    const objects = result.site.objects();
    expect(
      Object.fromEntries(
        Object.entries(objects).map(([key, o]: [string, any]) => [
          key,
          Buffer.from(o.body, "base64").toString("utf8"),
        ]),
      ),
    ).toEqual(result.files);
    const order = result.events.filter((e) => e.startsWith("write"));
    expect(order[0]).toBe("write assets/index-AbCd1234.js");
    expect(order.slice(-3)).toEqual(["write index.html", "write sw.js", "write invalidation"]);
    const proof = JSON.parse(readFileSync(result.provenance, "utf8"));
    expect(proof).toMatchObject({ version: 1, buildRunId: RUN_ID });
    expect(proof.siteActivationDigest === null).toBe(!linked);
    expect(proof.files.map((f: any) => f.path)).toEqual(Object.keys(result.files).sort());
    // The legacy receipt keeps its fields.
    expect(Object.keys(JSON.parse(readFileSync(result.receipt, "utf8")))).toEqual([
      "commit", "builtAt", "invalidationId",
    ]);
  }
});

it("checks the linked page after the hosting checks, immediately before the first write", SUBPROCESS, async () => {
  const { events } = await execute(true);
  const probe = events.indexOf("site " + CITY);
  expect(events.filter((e) => e.startsWith("site"))).toHaveLength(1);
  expect(events[probe - 1]).toBe("aws get-response-headers-policy");
  expect(events[probe + 1]).toBe("write assets/index-AbCd1234.js");
  expect(events.findIndex((e) => e.startsWith("aws"))).toBeGreaterThan(
    events.map((e) => e.startsWith("github")).lastIndexOf(true),
  );
  expect((await execute(false)).events.some((e) => e.startsWith("site"))).toBe(false);
});

it.each<[string, Options, RegExp]>([
  ["a missing page", { answers: [() => new Response("", { status: 403 })] }, /403/],
  ["a redirect", { answers: [() => new Response(null, { status: 302, headers: { location: "/" } })] }, /302/],
  ["a 200 with other content", { answers: [() => cityPage("페이지를 찾을 수 없습니다")] }, /heading/],
  ["a 200 for another address", { answers: [() => cityPage(undefined, "https://todayweather.ai/")] }, /canonical/],
  ["a page that cannot be reached", { answers: [() => { throw Error("timeout"); }] }, /not ready: timeout/],
  ["no activation record", { edit: drop("--site-activation") }, /--site-activation/],
  [
    "a replaced activation record",
    { edit: ({ root }) => writeFileSync(join(root, "site-activation.json"), JSON.stringify({ ...RECORD, completedAt: "2026-12-29T00:00:00Z" })) },
    /differs from the approved/,
  ],
  [
    "a malformed activation record",
    { edit: ({ root }) => writeFileSync(join(root, "site-activation.json"), "{}") },
    /exactly these fields/,
  ],
  ["a future activation record", { record: { ...RECORD, completedAt: "2999-01-01T00:00:00Z" } }, /completedAt/],
  ["a manual build", { change: (p) => (p.run.event = "workflow_dispatch") }, /master-push/],
  [
    "a clean build of the integration branch",
    { change: (p) => (p.run.head_branch = p.artifact.workflow_run.head_branch = "integration/3277-web-ads") },
    /master-push/,
  ],
  ["an expired artifact without an approved proof", { change: (p) => (p.artifact.expired = true) }, /expiry/],
  ["bytes changed after the approval", { edit: ({ dist }) => writeFileSync(join(dist, "theme.js"), "x") }, /theme\.js/],
  ["an extra file", { edit: ({ dist }) => writeFileSync(join(dist, "assets/more.js"), "x") }, /more\.js/],
  [
    "a replaced candidate",
    {
      edit: ({ root }) => {
        const file = join(root, "approved-candidate.json");
        const value = JSON.parse(readFileSync(file, "utf8"));
        value.sourceCommit = value.artifactBinding.sourceCommit = "e".repeat(40);
        writeFileSync(file, JSON.stringify(value));
      },
    },
    /master-push/,
  ],
])("writes nothing for a linked artifact with %s", SUBPROCESS, async (_name, options, message) => {
  const result = await execute(true, options);
  expectNoWrite(result);
  expect(result.message).toMatch(message);
});

it("refuses an activation record for an artifact without the link", SUBPROCESS, async () => {
  const result = await execute(false, { record: RECORD });
  expectNoWrite(result);
  expect(result.message).toMatch(/no link/);
});

it("uploads the verified copy when the given directory changes later", SUBPROCESS, async () => {
  const result = await execute(false, {
    onAws: (_args, dist) => writeFileSync(join(dist, "index.html"), "changed"),
  });
  expect(result.message).toBe("");
  expect(result.site.live().html).toBe(LINK_FREE);
  // The private copy is gone.
  for (const call of writes(result.site.log).filter((c) => c[0] === "s3")) {
    expect(call[2].startsWith(result.root)).toBe(false);
    expect(existsSync(call[2])).toBe(false);
  }
});

it("keeps an existing different proof and writes nothing", SUBPROCESS, async () => {
  const result = await execute(false, {
    edit: ({ root }) => writeFileSync(join(root, "provenance.json"), "earlier"),
  });
  expectNoWrite(result);
  expect(readFileSync(result.provenance, "utf8")).toBe("earlier");
});

const proofFile = (root: string) => join(root, "provenance.json");
const receiptAt = (path: (root: string, dist: string) => string, prepare: (root: string) => void = () => {}) =>
  ({ root, dist, args }: { root: string; dist: string; args: string[] }) => {
    prepare(root);
    args[args.indexOf("--receipt") + 1] = path(root, dist);
  };
const upload = (root: string) => join(root, "upload.json");
it.each<[string, Options["edit"]]>([
  ["the proof", receiptAt(proofFile)],
  ["another spelling of the proof", receiptAt((root) => `${root}/./x/../provenance.json`, (root) => mkdirSync(join(root, "x")))],
  ["a symbolic link to the later proof", receiptAt(upload, (root) => symlinkSync(proofFile(root), upload(root)))],
  ["a symbolic link to another file", receiptAt(upload, (root) => symlinkSync(join(root, "transport.json"), upload(root)))],
  ["a hard link to the candidate", receiptAt(upload, (root) => linkSync(join(root, "approved-candidate.json"), upload(root)))],
  ["the approved candidate", receiptAt((root) => join(root, "approved-candidate.json"))],
  ["the activation record", receiptAt((root) => join(root, "site-activation.json"))],
  ["a file of the artifact", receiptAt((_root, dist) => join(dist, "release.json"))],
  ["a directory", receiptAt((_root, dist) => dist)],
])("refuses a receipt that is %s before any request", SUBPROCESS, async (_name, edit) => {
  let inputs: Record<string, Buffer> = {};
  const read = (root: string) =>
    Object.fromEntries(
      ["approved-candidate.json", "site-activation.json", "transport.json", "dist/release.json"].map((name) => [name, readFileSync(join(root, name))]),
    );
  const result = await execute(true, {
    edit: (setup) => {
      edit?.(setup);
      inputs = read(setup.root);
    },
  });
  expect(result.message).toMatch(/receipt/);
  expect(result.events).toEqual([]);
  expect(result.site.objects()).toEqual({});
  expect(read(result.root)).toEqual(inputs);
  expect(existsSync(result.provenance)).toBe(false);
});
it("never writes the receipt over the proof when the paths change during the upload", SUBPROCESS, async () => {
  // After the checks the receipt's name starts to lead to the proof.
  const result = await execute(false, {
    onAws: (args, dist) => {
      const root = join(dist, "..");
      if (args[1] !== "create-invalidation") return;
      rmSync(upload(root), { force: true });
      symlinkSync(proofFile(root), upload(root));
    },
  });
  expect(result.message).toBe("");
  const { files } = parseProof(readFileSync(result.provenance, "utf8"));
  expect(files.map((file: any) => file.path)).toEqual(Object.keys(result.files).sort());
});
it("stops before the first write when the proof becomes the receipt's file", SUBPROCESS, async () => {
  // The proof's place is taken by a link to the receipt after the first check.
  const result = await execute(false, {
    onAws: (args, dist) => {
      if (args[1] === "get-response-headers-policy") linkSync(upload(join(dist, "..")), proofFile(join(dist, "..")));
    },
  });
  expect(result.error).toBeDefined();
  expect(writes(result.site.log)).toEqual([]);
  expect(result.site.objects()).toEqual({});
});
it("keeps an earlier receipt until an upload has finished, then replaces it", SUBPROCESS, async () => {
  const earlier = "an earlier and much longer receipt ".repeat(20);
  const seed = ({ root }: { root: string }) => writeFileSync(upload(root), earlier);
  const refused = await execute(true, { edit: seed, answers: [() => new Response("", { status: 503 })] });
  expect(refused.message).toMatch(/503/);
  expect(refused.site.objects()).toEqual({});
  expect(readFileSync(refused.receipt, "utf8")).toBe(earlier);
  const done = await execute(true, { edit: seed });
  expect(done.message).toBe("");
  expect(Object.keys(JSON.parse(readFileSync(done.receipt, "utf8")))).toEqual(["commit", "builtAt", "invalidationId"]);
});

it("restores a retained copy of an expired artifact only with its approved proof", SUBPROCESS, async () => {
  const first = await execute(false);
  const expired = (published: any) => (published.artifact.expired = true);
  const proof = readFileSync(first.provenance);
  const retained = ({ root, args }: { root: string; args: string[] }) => {
    writeFileSync(join(root, "retained.json"), proof);
    args.splice(args.indexOf("--approved-artifact"), 2, "--retained-proof", join(root, "retained.json"));
  };
  for (const [pin, ok] of [[sha256(proof), true], ["0".repeat(64), false], ["", false]] as const) {
    process.env.WEB_APPROVED_PROOF_SHA256 = pin;
    try {
      const result = await execute(false, { change: expired, edit: retained });
      if (ok) {
        expect(result.message).toBe("");
        expect(result.events.some((e) => e.endsWith("/zip"))).toBe(false);
        expect(result.site.live().html).toBe(LINK_FREE);
      } else {
        expectNoWrite(result);
        expect(result.message).toMatch(/WEB_APPROVED_PROOF_SHA256/);
      }
    } finally {
      delete process.env.WEB_APPROVED_PROOF_SHA256;
    }
  }
});

it("keeps the GitHub token and the approval pins from the AWS CLI", SUBPROCESS, () => {
  const root = mkdtempSync(join(tmpdir(), "tw-aws-environment-"));
  try {
    const dist = writeFiles(join(root, "dist"), artifactFiles());
    const approved = approval(dist, root);
    const cli = join(root, "aws.cjs");
    writeFileSync(
      cli,
      `#!/usr/bin/env node\nrequire("node:fs").writeFileSync(${JSON.stringify(join(root, "env.json"))}, JSON.stringify(process.env)); process.exit(1);\n`,
      { mode: 0o755 },
    );
    const result = spawnSync(
      process.execPath,
      [
        ...approved.nodeArgs, "scripts/deploy-web-static.mjs", "--execute", "--dir", dist,
        "--bucket", BUCKET, "--distribution", DISTRIBUTION, ...approved.args,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env, ...approved.env, AWS_CLI: cli, AWS_REGION: "ap-northeast-2",
          GITHUB_TOKEN: "x", WEB_APPROVED_PROOF_SHA256: "x", WEB_APPROVED_SNAPSHOT_SHA256: "x",
          SITE_ACTIVATION_JSON: "x",
        },
      },
    );
    expect(result.status).toBe(1);
    const env = JSON.parse(readFileSync(join(root, "env.json"), "utf8"));
    expect(env).toMatchObject({ AWS_REGION: "ap-northeast-2", AWS_PAGER: "" });
    for (const name of [
      "GH_TOKEN", "GITHUB_TOKEN", "WEB_APPROVED_PROOF_SHA256", "WEB_APPROVED_SNAPSHOT_SHA256", "SITE_ACTIVATION_JSON",
    ])
      expect(env, name).not.toHaveProperty(name);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("plans offline: no record, network or AWS, and never a permission to write", SUBPROCESS, () => {
  const root = mkdtempSync(join(tmpdir(), "tw-offline-plan-"));
  try {
    const block = join(root, "no-network.mjs");
    writeFileSync(block, 'globalThis.fetch = () => { console.error("NETWORK USED"); process.exit(9); };');
    for (const [name, index, links] of [
      ["linked", LINKED, ["/ko/weather/"]],
      ["free", LINK_FREE, []],
    ] as const) {
      const dist = writeFiles(join(root, name), artifactFiles({ index }));
      const { GH_TOKEN: _a, GITHUB_TOKEN: _b, ...env } = process.env;
      const plan = spawnSync(
        process.execPath,
        ["--import", block, "scripts/deploy-web-static.mjs", "--dir", dist, "--bucket", BUCKET, "--distribution", DISTRIBUTION],
        { encoding: "utf8", env: { ...env, AWS_CLI: "/does-not-exist" } },
      );
      expect(plan.status, plan.stderr).toBe(0);
      const output = JSON.parse(plan.stdout);
      expect(output).toMatchObject({ dryRun: true, permitsWrite: false, siteLinks: links });
      expect(output.waitingFor.join(" ")).toMatch(/approved/);
      expect(/activation/.test(output.waitingFor.join(" "))).toBe(links.length > 0);
      expect(output.commands.at(-1).slice(0, 2)).toEqual(["cloudfront", "create-invalidation"]);
    }
    const dist = writeFiles(join(root, "ambiguous"), artifactFiles({ index: LINKED.replace("/ko/weather/", "/ko/weather") }));
    const plan = spawnSync(
      process.execPath,
      ["scripts/deploy-web-static.mjs", "--dir", dist, "--bucket", BUCKET, "--distribution", DISTRIBUTION],
      { encoding: "utf8", env: { ...process.env, AWS_CLI: "/does-not-exist" } },
    );
    expect(plan.status).toBe(1);
    expect(plan.stderr).toMatch(/approved exact addresses/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
