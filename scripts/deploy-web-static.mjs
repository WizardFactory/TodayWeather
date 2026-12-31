/**
 * Explicit static artifact uploader. Defaults to an offline dry-run; never
 * provisions AWS resources. `--execute` writes only the verified private copy of
 * an approved master artifact (web-provenance.mjs).
 */
import { readFile, readdir } from "node:fs/promises";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, extname, dirname } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  API_ORIGIN,
  compatibilityProblem,
  readDocument,
  readHeader,
} from "./web-csp.mjs";
import {
  artifactLinks,
  recheckRelease,
  requireValue,
  verifyRelease,
  withPrivateDirectory,
  withReceipt,
  writeProof,
} from "./web-provenance.mjs";
/** Must match web/vite.config.ts release.json and web/src/transport-config.ts defaults. */
export const SITE_DOMAIN = "app.todayweather.ai";
export { API_ORIGIN };
const ROUTE_FUNCTION = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../infra/web/static/route-request.js",
);
const FONT_LICENSE = "assets/Pretendard-OFL.txt";
/**
 * The publisher ID the browser tests build with (#3277 BC-5,
 * web/src/ads/config.ts FIXTURE_CLIENT). An artifact that carries it is a test
 * build and never a deployment candidate.
 */
export const FIXTURE_CLIENT = "ca-pub-0000000000000000";
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
const contentType = (file) =>
  file === FONT_LICENSE ? "text/plain; charset=utf-8" : types[extname(file)];

export async function planUpload({ dir = "web/dist", bucket, distribution }) {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket ?? ""))
    throw new Error("Supply --bucket with the stack BucketName output");
  if (!/^[A-Z0-9]+$/.test(distribution ?? ""))
    throw new Error(
      "Supply --distribution with the stack DistributionId output",
    );
  const release = JSON.parse(await readFile(join(dir, "release.json"), "utf8"));
  if (
    release.schemaVersion !== 1 ||
    release.mode !== "live" ||
    release.transport !== "direct" ||
    release.apiOrigin !== API_ORIGIN ||
    release.siteOrigin !== "https://" + SITE_DOMAIN
  )
    throw new Error(
      "Deployment requires a live/direct app.todayweather.ai build using the existing API",
    );
  const files = [];
  async function walk(path = "") {
    for (const entry of await readdir(join(dir, path), {
      withFileTypes: true,
    })) {
      const rel = path ? path + "/" + entry.name : entry.name;
      if (entry.isSymbolicLink())
        throw new Error("Symlinks are not deployment artifacts");
      if (entry.isDirectory()) await walk(rel);
      else files.push(rel);
    }
  }
  await walk();
  for (const required of [
    "index.html",
    "sw.js",
    "manifest.webmanifest",
    "icons/icon-192.png",
    "icons/icon-512.png",
  ])
    if (!files.includes(required))
      throw new Error("Missing artifact: " + required);
  const worker = await readFile(join(dir, "sw.js"), "utf8");
  if (
    worker.includes("__BUILD_VERSION__") ||
    worker.includes("/*__PRECACHE__*/")
  )
    throw new Error("Run the complete web build including precache generation");
  for (const file of files)
    if (
      !contentType(file) ||
      (!file.startsWith("assets/") &&
        !file.startsWith("icons/") &&
        ![
          "index.html",
          "sw.js",
          "manifest.webmanifest",
          "icon.svg",
          "theme.js",
          "release.json",
        ].includes(file))
    )
      throw new Error("Unexpected artifact: " + file);
  for (const file of files)
    if ((await readFile(join(dir, file))).includes(FIXTURE_CLIENT))
      throw new Error(
        `Refusing the test build: ${file} carries the fixture publisher ID ${FIXTURE_CLIENT} (BC-5); upload the Web app workflow's master push artifact`,
      );
  const priority = (f) =>
    f === "sw.js"
      ? 3
      : f === "index.html"
        ? 2
        : f.startsWith("assets/")
          ? 0
          : 1;
  files.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  return files
    .map((file) => [
      "s3",
      "cp",
      resolve(dir, file),
      `s3://${bucket}/${file}`,
      "--content-type",
      contentType(file),
      "--cache-control",
      file.startsWith("assets/") && file !== FONT_LICENSE
        ? "public,max-age=31536000,immutable"
        : "no-cache",
      "--only-show-errors",
    ])
    .concat([
      [
        "cloudfront",
        "create-invalidation",
        "--distribution-id",
        distribution,
        "--paths",
        "/*",
      ],
    ]);
}
const normalize = (text) => text.replace(/\s+/g, " ").trim();
/**
 * Read-only hosting checks (spec CS-7): alias, S3 origin, Origin Access
 * Control, HTTPS, error mappings, the LIVE route function and an attached
 * response headers policy. They make no claim about an artifact and accept
 * every header state, so the backup step (web-release-snapshot.mjs) can use
 * them before either artifact form. `run` executes one AWS CLI invocation and
 * returns stdout. Every failure throws. Returns the response headers policy ID.
 */
export function preflightHosting(run, { bucket, distribution }) {
  const cf = JSON.parse(
    run([
      "cloudfront",
      "get-distribution-config",
      "--id",
      distribution,
      "--output",
      "json",
    ]),
  ).DistributionConfig;
  const behavior = cf.DefaultCacheBehavior;
  const target = cf.Origins.Items.find((o) => o.Id === behavior.TargetOriginId);
  if (!cf.Aliases?.Items?.includes(SITE_DOMAIN))
    throw Error(
      `Distribution ${distribution} does not have the ${SITE_DOMAIN} alias`,
    );
  if (!target?.DomainName?.startsWith(bucket + ".s3."))
    throw Error(
      `Default cache behavior origin ${behavior.TargetOriginId} does not target the S3 bucket ${bucket}`,
    );
  if (!target.OriginAccessControlId)
    throw Error(
      `S3 origin ${target.Id} has no Origin Access Control; the bucket must stay private behind OAC`,
    );
  if (behavior.ViewerProtocolPolicy !== "redirect-to-https")
    throw Error(
      `Default cache behavior has ViewerProtocolPolicy ${behavior.ViewerProtocolPolicy}; redirect-to-https is required`,
    );
  // An error-to-page mapping would serve index.html for missing assets and API paths.
  const errorPage = cf.CustomErrorResponses?.Items?.find(
    (e) => e.ResponsePagePath,
  );
  if (errorPage)
    throw Error(
      `CustomErrorResponses maps ${errorPage.ErrorCode} to ResponsePagePath ${errorPage.ResponsePagePath}; remove page paths so missing files are not served as HTML`,
    );
  if (target.OriginPath)
    throw Error(
      `S3 origin ${target.Id} has OriginPath ${JSON.stringify(target.OriginPath)}; the uploader writes to the bucket root and requires an empty OriginPath`,
    );
  const association = behavior.FunctionAssociations?.Items?.find(
    (f) => f.EventType === "viewer-request",
  );
  const functionName =
    association?.FunctionARN?.match(/:function\/([^/]+)$/)?.[1];
  if (!functionName)
    throw Error(
      "Default cache behavior has no viewer-request CloudFront Function association; publish infra/web/static/route-request.js and attach it",
    );
  if (!behavior.ResponseHeadersPolicyId)
    throw Error(
      "Default cache behavior has no response headers policy; attach a policy with the app CSP",
    );
  // get-function streams the code to a required outfile and prints metadata on stdout.
  const tmp = mkdtempSync(join(tmpdir(), "tw-cf-function-"));
  let live;
  try {
    const outfile = join(tmp, "function.js");
    run([
      "cloudfront",
      "get-function",
      "--name",
      functionName,
      "--stage",
      "LIVE",
      "--output",
      "json",
      outfile,
    ]);
    live = readFileSync(outfile, "utf8");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (normalize(live) !== normalize(readFileSync(ROUTE_FUNCTION, "utf8")))
    throw Error(
      `Viewer-request function ${functionName} LIVE code does not match infra/web/static/route-request.js; publish the repository version first`,
    );
  return behavior.ResponseHeadersPolicyId;
}
/**
 * The upload preflight: the hosting checks, then the artifact-to-live-header
 * compatibility check (spec CS-6) of `dir`/index.html against the live
 * response headers policy. Read-only; every failure throws before any write.
 */
export function preflight(run, { bucket, distribution, dir = "web/dist" }) {
  const policyId = preflightHosting(run, { bucket, distribution });
  const policy = JSON.parse(
    run([
      "cloudfront",
      "get-response-headers-policy",
      "--id",
      policyId,
      "--output",
      "json",
    ]),
  ).ResponseHeadersPolicy?.ResponseHeadersPolicyConfig;
  const csp =
    policy?.SecurityHeadersConfig?.ContentSecurityPolicy
      ?.ContentSecurityPolicy ?? "";
  const header = readHeader(csp);
  const document = readDocument(readFileSync(join(dir, "index.html"), "utf8"));
  const problem = compatibilityProblem(document, header);
  if (problem)
    throw Error(
      `Artifact ${document.kind === "none" ? "without a document policy" : `with ${document.kind === "ads" ? "an ads" : "an ad-free"} document policy`} and response headers policy ${policyId} (${header.state} header) are not an allowed pair: ${problem}`,
    );
}
/** The AWS CLI gets no GitHub token and no approval value. */
export function awsEnvironment(env = process.env) {
  const {
    GH_TOKEN: _token,
    GITHUB_TOKEN: _githubToken,
    WEB_APPROVED_PROOF_SHA256: _proof,
    WEB_APPROVED_SNAPSHOT_SHA256: _snapshot,
    SITE_ACTIVATION_JSON: _activation,
    ...rest
  } = env;
  return { ...rest, AWS_PAGER: "" };
}
function runAws(args) {
  const p = spawnSync(process.env.AWS_CLI ?? "aws", args, {
    encoding: "utf8",
    env: awsEnvironment(),
  });
  if (p.error) throw p.error;
  if (p.status !== 0) throw Error(p.stderr || "AWS CLI failed");
  return p.stdout;
}
const readRelease = async (dir) =>
  JSON.parse(await readFile(join(dir, "release.json"), "utf8"));
/** `run` and `fetcher` are for tests; no option or variable replaces them. */
export async function main(argv, { run = runAws, fetcher = fetch } = {}) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === "--execute") options.execute = true;
    else if (
      [
        "--bucket",
        "--distribution",
        "--dir",
        "--receipt",
        "--approved-artifact",
        "--retained-proof",
        "--provenance-out",
        "--site-activation",
      ].includes(key)
    ) {
      if (!argv[i + 1] || argv[i + 1].startsWith("--"))
        throw Error("Missing value: " + key);
      options[key.slice(2)] = argv[++i];
    } else throw Error("Unknown option: " + key);
  }
  const dir = resolve(options.dir ?? "web/dist");
  if (options.execute) {
    // Refuse before any planning or AWS call: a dirty build is not traceable.
    if (String((await readRelease(dir)).commit ?? "").endsWith("-dirty"))
      throw Error(
        "Refusing to upload a build made from uncommitted changes (release commit ends with -dirty); build from a clean commit or use the CI artifact",
      );
  }
  const commands = await planUpload(options);
  if (!options.execute) {
    const { commit = "unknown", builtAt = "unknown" } = await readRelease(dir);
    const siteLinks = await artifactLinks(dir);
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          permitsWrite: false,
          site: "https://" + SITE_DOMAIN,
          release: { commit, builtAt },
          siteLinks,
          waitingFor: [
            "the approved master artifact or retained proof",
            "the hosting and response header checks",
            ...(siteLinks.length
              ? [
                  "the current site activation record",
                  "the live check of the linked pages",
                ]
              : []),
          ],
          commands,
        },
        null,
        2,
      ),
    );
    return;
  }
  requireValue(
    options["provenance-out"],
    "Supply --provenance-out with a file for the release proof",
  );
  const others = {
    "--provenance-out": options["provenance-out"],
    "--approved-artifact": options["approved-artifact"],
    "--retained-proof": options["retained-proof"],
    "--site-activation": options["site-activation"],
  };
  const release = (receipt) => withPrivateDirectory(async (work) => {
    const verified = await verifyRelease(
      {
        dir,
        approvedArtifact: options["approved-artifact"],
        retainedProof: options["retained-proof"],
        approvedProofDigest: process.env.WEB_APPROVED_PROOF_SHA256,
        siteActivation: options["site-activation"],
        token: process.env.GH_TOKEN,
        fetcher,
      },
      work,
    );
    await upload(verified, { ...options, dir: verified.dist, source: dir, receipt }, run, fetcher);
  });
  await withReceipt(options.receipt, others, dir, release);
}
/** Every step reads the verified private copy, never the given directory. */
async function upload(verified, options, run, fetcher) {
  const commands = await planUpload(options);
  const { commit, builtAt = "unknown" } = await readRelease(options.dir);
  preflight(run, options);
  const digest = await writeProof(
    options["provenance-out"],
    verified.proof,
    options.source,
  );
  console.log(`Release proof SHA-256 for the private release log: ${digest}`);
  await options.receipt?.check();
  // Last step before the first public write: same bytes, working targets.
  await recheckRelease(verified, { fetcher });
  let invalidationId;
  for (const command of commands) {
    const result = run(command);
    if (command[0] === "cloudfront" && options.receipt) {
      invalidationId = JSON.parse(result).Invalidation?.Id;
      if (!/^[A-Z0-9]+$/.test(invalidationId ?? ""))
        throw Error(
          "Invalidation response lacks a valid ID; reconcile before retry",
        );
    }
  }
  await options.receipt?.write(
    JSON.stringify({ commit, builtAt, invalidationId }, null, 2) + "\n",
  );
  console.log(
    `Uploaded static release ${commit} (built ${builtAt}) and requested CloudFront invalidation. Verify https://${SITE_DOMAIN} after invalidation completes.`,
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
