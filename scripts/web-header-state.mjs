/**
 * Operator tool for the WebApp's Content-Security-Policy response header
 * states (infra/web/static/README.md, "Header states"). Read-only: it reads
 * files and the live site and prints; the operator applies the printed
 * configuration with the AWS CLI.
 *
 *   node scripts/web-header-state.mjs hash <artifact dir>
 *     Prints the bootstrap hash of an artifact's index.html (sha256-...), or
 *     fails when the artifact has no document policy.
 *
 *   node scripts/web-header-state.mjs plan --to original|bridge|reduced
 *       [--hashes sha256-A[,sha256-B]] --policy-config <file> [--base <origin>]
 *     <file> is the output of `aws cloudfront get-response-headers-policy-config
 *     --id <id> --output json`. Reads the live response of <origin>/ (default
 *     https://app.todayweather.ai), checks that it carries the configured
 *     header and that the change is allowed for the live index.html (spec
 *     CS-8), then prints the configuration with only the policy text replaced
 *     by the template's text for the new state.
 *
 *   node scripts/web-header-state.mjs verify --policy-config <file> [--base <origin>]
 *     After the change is deployed: fails unless the live response header
 *     equals the policy of <file> (the configuration `plan` printed, or the
 *     output of get-response-headers-policy-config), and prints its state.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  HEADER_STATES,
  headerChangeProblem,
  quoted,
  readDocument,
  readHeader,
  templateCsp,
} from "./web-csp.mjs";

const policyOf = (policyConfig) => {
  const config = policyConfig?.ResponseHeadersPolicyConfig ?? policyConfig;
  const text =
    config?.SecurityHeadersConfig?.ContentSecurityPolicy?.ContentSecurityPolicy;
  if (!text)
    throw Error("The policy configuration has no Content-Security-Policy");
  return { config, text };
};

/**
 * The state of the live header when it equals the configuration's policy;
 * otherwise an error naming the difference (the change is not deployed yet,
 * or another policy is attached).
 */
export function verifyHeader({ policyConfig, live }) {
  const { text } = policyOf(policyConfig);
  if (live.csp !== text)
    throw Error(
      `The live response does not carry the configured Content-Security-Policy (expected ${quoted(text)}, got ${quoted(live.csp)}); wait until the distribution is deployed (aws cloudfront wait distribution-deployed), then retry`,
    );
  const header = readHeader(text);
  if (header.state === "unknown")
    throw Error(
      `The live header equals the configuration but is not a recognized state (byte-equal to the template's Original, Bridge or Reduced text): ${header.difference}`,
    );
  return header.state;
}

/**
 * The new response headers policy configuration for a header change, or an
 * error naming why the change is not allowed now. `live` is the live
 * response of the site root: its header (`csp`) and body (`html`).
 */
export function planHeaderChange({ to, hashes = [], policyConfig, live }) {
  if (!HEADER_STATES.includes(to))
    throw Error(`--to must be one of ${HEADER_STATES.join(", ")}`);
  const { config, text } = policyOf(policyConfig);
  verifyHeader({ policyConfig, live });
  const problem = headerChangeProblem({
    from: readHeader(text),
    to,
    hashes,
    document: readDocument(live.html),
  });
  if (problem) throw Error(problem);
  const next = structuredClone(config);
  next.SecurityHeadersConfig.ContentSecurityPolicy.ContentSecurityPolicy =
    templateCsp(to, hashes);
  return next;
}

export function artifactHash(dir) {
  const document = readDocument(readFileSync(join(dir, "index.html"), "utf8"));
  if (document.kind === "none")
    throw Error(
      `${dir}/index.html has no document policy and no bootstrap hash`,
    );
  if (document.problems.length) throw Error(document.problems.join("; "));
  return document.bootstrapHash;
}

const USAGE =
  "Usage: web-header-state.mjs hash <dir> | plan --to <state> [--hashes a,b] --policy-config <file> [--base <origin>] | verify --policy-config <file> [--base <origin>]";

export async function main(argv, { fetch: get = fetch } = {}) {
  const [command, ...rest] = argv;
  if (command === "hash" && rest.length === 1) {
    console.log(artifactHash(resolve(rest[0])));
    return;
  }
  if (command !== "plan" && command !== "verify") throw Error(USAGE);
  const allowed =
    command === "plan"
      ? ["--to", "--hashes", "--policy-config", "--base"]
      : ["--policy-config", "--base"];
  const options = { base: "https://app.todayweather.ai", hashes: "" };
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i];
    if (!allowed.includes(key)) throw Error("Unknown option: " + key);
    if (!rest[i + 1] || rest[i + 1].startsWith("--"))
      throw Error("Missing value: " + key);
    options[key.slice(2).replace("-config", "Config")] = rest[++i];
  }
  if (!options.policyConfig) throw Error("Missing --policy-config");
  const policyConfig = JSON.parse(readFileSync(options.policyConfig, "utf8"));
  const base = new URL(options.base).origin;
  const response = await get(base + "/", { redirect: "manual" });
  if (response.status !== 200)
    throw Error(`${base}/ returned ${response.status}`);
  const live = {
    csp: response.headers.get("content-security-policy") ?? "",
    html: await response.text(),
  };
  if (command === "verify") {
    console.log(
      `${base}/ carries the configured ${verifyHeader({ policyConfig, live })} header`,
    );
    return;
  }
  const next = planHeaderChange({
    to: options.to,
    hashes: options.hashes ? options.hashes.split(",") : [],
    policyConfig,
    live,
  });
  console.log(JSON.stringify(next, null, 2));
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
