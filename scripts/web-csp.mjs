/**
 * Content security policy rules shared by the WebApp release tools: the
 * document policy the build writes into index.html, the three states of the
 * CloudFront response header (spec CS, specs/issue-3277.md), the allowed
 * artifact/header pairs (CS-6), the header-change checks (CS-8) and the live
 * smoke's policy checks (CS-9). The header texts come from
 * infra/web/static/stack.json, the single template source.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** Must match web/src/transport-config.ts and scripts/deploy-web-static.mjs. */
export const API_ORIGIN = "https://todayweather.wizardfactory.net";
export const HEADER_STATES = ["original", "bridge", "reduced"];
const TEMPLATE = new URL("../infra/web/static/stack.json", import.meta.url);

/** CSP hash source (without quotes) of an inline script's exact text. */
export const scriptHash = (text) =>
  "sha256-" + createHash("sha256").update(text, "utf8").digest("base64");

/** Directive name (lower case) to its source tokens; the first one wins. */
export function parsePolicy(text) {
  const policy = new Map();
  for (const part of String(text ?? "").split(";")) {
    const [name, ...tokens] = part.trim().split(/\s+/).filter(Boolean);
    if (name && !policy.has(name.toLowerCase()))
      policy.set(name.toLowerCase(), tokens);
  }
  return policy;
}
const unquote = (token) => token.replace(/^'|'$/g, "");
const hashesOf = (tokens = []) =>
  tokens.filter((t) => /^'sha256-[A-Za-z0-9+/]+=*'$/.test(t)).map(unquote);
const allows = (policy, directive, source) =>
  (policy.get(directive) ?? policy.get("default-src") ?? []).includes(source);
/** The entry form the build writes and the bootstrap accepts. */
const ENTRY = /^\/assets\/[A-Za-z0-9._-]+\.js$/;

/**
 * Differences between two policies as directive sets (names case-insensitive,
 * order and repeated sources ignored), or null when they are equal. A
 * directive that appears twice is a difference: browsers use the first one.
 */
export function policyDifference(actual, expected) {
  const read = (text) => {
    const map = new Map();
    let repeated = null;
    for (const part of String(text ?? "").split(";")) {
      const [name, ...tokens] = part.trim().split(/\s+/).filter(Boolean);
      if (!name) continue;
      const key = name.toLowerCase();
      if (map.has(key)) repeated ??= key;
      else map.set(key, [...new Set(tokens)].sort().join(" "));
    }
    return { map, repeated };
  };
  const a = read(actual);
  const e = read(expected);
  if (a.repeated) return `${a.repeated} appears more than once`;
  const names = [...new Set([...a.map.keys(), ...e.map.keys()])];
  const differing = names.filter((n) => a.map.get(n) !== e.map.get(n));
  if (!differing.length) return null;
  const show = (map, n) => (map.has(n) ? `"${map.get(n)}"` : "absent");
  return differing
    .map((n) => `${n} is ${show(a.map, n)}, expected ${show(e.map, n)}`)
    .join("; ");
}

/**
 * The policy facts of a built index.html: `kind` is `none` (no document
 * policy), `ad-free` or `ads` (a policy that admits `https:`); `entry` is the
 * entry module the document names (the bootstrap's `data-entry`, or the
 * module script of an artifact without a policy). `problems` lists why a
 * document policy cannot work as written.
 */
export function readDocument(html, { apiOrigin = API_ORIGIN } = {}) {
  // Comments are inert; a policy counts only in <head> before the first
  // script (the bootstrap), where the build writes it (CS-1).
  const text = String(html ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const head = text.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1] ?? "";
  const beforeScripts = head.split(/<script\b/i)[0];
  const metas = [
    ...beforeScripts.matchAll(
      /<meta\s+http-equiv=["']?Content-Security-Policy["']?\s+content="([^"]*)"\s*\/?>/gi,
    ),
  ];
  const scripts = [
    ...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi),
  ].map((m) => ({ attributes: m[1], text: m[2] }));
  const attribute = (script, name) =>
    script?.attributes.match(new RegExp(`\\s${name}="([^"]*)"`, "i"))?.[1] ??
    null;
  if (!metas.length) {
    const module = scripts.find((s) => /\stype="module"/i.test(s.attributes));
    return {
      kind: "none",
      policy: null,
      bootstrap: null,
      bootstrapHash: null,
      entry: attribute(module, "src"),
      problems: [],
    };
  }
  const policyText = metas[0][1];
  const policy = parsePolicy(policyText);
  const tokens = [...policy.values()].flat();
  const kind = tokens.includes("https:") ? "ads" : "ad-free";
  const problems = [];
  if (metas.length > 1) problems.push("more than one document policy");
  const inline = scripts.filter((s) => !attribute(s, "src"));
  if (scripts.length !== 1 || inline.length !== 1)
    problems.push(
      `the document has ${scripts.length} script elements; the bootstrap must be the only one`,
    );
  const bootstrap = inline[0]?.text ?? null;
  const bootstrapHash = bootstrap === null ? null : scriptHash(bootstrap);
  const scriptSrc = policy.get("script-src") ?? [];
  if (bootstrapHash && !hashesOf(scriptSrc).includes(bootstrapHash))
    problems.push(
      `the document policy's script-src hash does not match its bootstrap (${bootstrapHash})`,
    );
  if (!scriptSrc.includes("'strict-dynamic'"))
    problems.push("the document policy's script-src lacks 'strict-dynamic'");
  const entry = attribute(inline[0], "data-entry");
  if (!entry) problems.push("the bootstrap names no entry module (data-entry)");
  else if (!ENTRY.test(entry))
    problems.push(
      `the bootstrap's entry ${entry} is not a same-origin script under /assets/, so the bootstrap would not load it`,
    );
  if (kind === "ad-free" && !allows(policy, "connect-src", apiOrigin))
    problems.push(
      `the ad-free document policy's connect-src lacks ${apiOrigin}`,
    );
  return {
    kind,
    policy: policyText,
    bootstrap,
    bootstrapHash,
    entry,
    problems,
  };
}

/**
 * State of a Content-Security-Policy response header: `original`, `bridge`
 * (with its bootstrap hashes) or `reduced` when its directives equal the
 * template's policy for that state, otherwise `unknown` with the
 * `difference` from the nearest state.
 */
export function readHeader(text) {
  text = String(text ?? "");
  const script = parsePolicy(text).get("script-src");
  const hashes = hashesOf(script ?? []);
  const nearest = !script ? "reduced" : hashes.length ? "bridge" : "original";
  let expected;
  try {
    expected = templateCsp(nearest, nearest === "bridge" ? hashes : []);
  } catch (error) {
    return { state: "unknown", hashes: [], text, difference: error.message };
  }
  const difference = policyDifference(text, expected);
  return difference
    ? {
        state: "unknown",
        hashes: [],
        text,
        difference: `${difference} (compared with the ${nearest} policy)`,
      }
    : { state: nearest, hashes, text };
}

/**
 * Why an artifact (readDocument) and a live header (readHeader) cannot be
 * served together, or null for the allowed pairs of CS-6: no document policy
 * with Original or Bridge; ad-free with Bridge (its hash in the header) or
 * Reduced; ads with Reduced.
 */
export function compatibilityProblem(
  document,
  header,
  { apiOrigin = API_ORIGIN } = {},
) {
  if (!HEADER_STATES.includes(header.state))
    return `the live Content-Security-Policy header is not a recognized state (the template's Original, Bridge or Reduced policy): ${header.difference ?? "unrecognized"}`;
  if (document.problems.length) return document.problems.join("; ");
  // Original and Bridge equal the template, whose connect-src has the API.
  const headerConnect = () =>
    allows(parsePolicy(header.text), "connect-src", apiOrigin)
      ? null
      : `the live header's connect-src lacks ${apiOrigin}`;
  if (document.kind === "none")
    return header.state === "reduced"
      ? "an artifact without a document policy would run without a script policy under the Reduced header; change the header to Bridge first"
      : headerConnect();
  if (document.kind === "ad-free") {
    if (header.state === "original")
      return `the Original header blocks the bootstrap; change the header to Bridge with ${document.bootstrapHash} first`;
    if (
      header.state === "bridge" &&
      !header.hashes.includes(document.bootstrapHash)
    )
      return `the Bridge header lacks the artifact's bootstrap hash ${document.bootstrapHash}; add it to the header first`;
    return header.state === "bridge" ? headerConnect() : null;
  }
  return header.state === "reduced"
    ? null
    : "an ads artifact needs the Reduced header; under Original or Bridge its scripts are blocked";
}

/** Header changes of the rollout and rollback (spec CS-8). */
const STEPS = [
  "original>bridge",
  "bridge>reduced",
  "reduced>bridge",
  "bridge>original",
  "bridge>bridge",
];
/**
 * Why the header may not change from `from` (readHeader of the live header)
 * to `to` with `hashes` while `document` (readDocument of the live
 * index.html) is served, or null. Every allowed change ends in an allowed
 * pair of CS-6.
 */
export function headerChangeProblem({ from, to, hashes = [], document }) {
  if (!STEPS.includes(`${from.state}>${to}`))
    return `${from.state} to ${to} is not a header change of the rollout or rollback; go through Bridge`;
  let text;
  try {
    text = templateCsp(to, hashes);
  } catch (error) {
    return error.message;
  }
  // The checks of CS-8 on the live document, before the resulting pair.
  const step = `${from.state}>${to}`;
  if (step === "bridge>reduced" && document.kind === "none")
    return "the live index.html has no document policy; upload an artifact with one first";
  if (step === "reduced>bridge") {
    if (document.kind !== "ad-free" || document.problems.length)
      return "Reduced to Bridge needs a live index.html that is ad-free with a working document policy; upload such an artifact first";
    if (!hashes.includes(document.bootstrapHash))
      return `the new Bridge header lacks the live bootstrap hash ${document.bootstrapHash}`;
  }
  if (step === "bridge>original" && document.kind !== "none")
    return "the live index.html carries a document policy; upload an artifact without one first";
  const problem = compatibilityProblem(document, readHeader(text));
  return problem
    ? `the live index.html cannot be served under the new header: ${problem}`
    : null;
}

/** Problems of the live response for the smoke (spec CS-9). */
export function livePolicyProblems({
  csp,
  html,
  entryStatus,
  apiOrigin = API_ORIGIN,
}) {
  const problems = [];
  if (!(parsePolicy(csp).get("frame-ancestors") ?? []).includes("'none'"))
    problems.push("the header lacks frame-ancestors 'none'");
  const document = readDocument(html, { apiOrigin });
  const pair = compatibilityProblem(document, readHeader(csp), { apiOrigin });
  if (pair) problems.push(pair);
  if (!document.entry) problems.push("index.html names no entry module");
  else if (entryStatus !== 200)
    problems.push(`entry module ${document.entry} returned ${entryStatus}`);
  return problems;
}

/** `ads` of release.json; a release.json from before the field counts as false. */
export const releaseAds = (release) => release?.ads === true;

/** Values of the template's intrinsic functions used by the Headers resource. */
function evaluate(template, parameters) {
  const value = (node) => {
    if (Array.isArray(node)) return node.map(value);
    if (!node || typeof node !== "object") return node;
    const keys = Object.keys(node);
    if (keys.length === 1) {
      const [key] = keys;
      const arg = node[key];
      if (key === "Ref") {
        if (Object.hasOwn(parameters, arg)) return parameters[arg];
        if (arg === "AWS::StackName") return "stack";
        throw Error("Unresolved template reference " + arg);
      }
      if (key === "Condition") return value(template.Conditions[arg]);
      if (key === "Fn::If")
        return value(template.Conditions[arg[0]])
          ? value(arg[1])
          : value(arg[2]);
      if (key === "Fn::Equals") return value(arg[0]) === value(arg[1]);
      if (key === "Fn::Not") return !value(arg[0]);
      if (key === "Fn::Join") return value(arg[1]).join(arg[0]);
      if (key === "Fn::Split") return String(value(arg[1])).split(arg[0]);
      if (key === "Fn::Sub")
        return arg.replace(/\$\{([^}]+)\}/g, (_, name) => value({ Ref: name }));
    }
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [k, value(v)]),
    );
  };
  return value;
}

/**
 * The response headers policy configuration of the template for a header
 * state, after the parameter checks CloudFormation would apply (allowed
 * values, pattern and rules).
 */
let cachedTemplate;
export function templateHeaders(
  { state, hashes = [] },
  template = (cachedTemplate ??= JSON.parse(readFileSync(TEMPLATE, "utf8"))),
) {
  const parameters = {};
  for (const [name, spec] of Object.entries(template.Parameters))
    if (Object.hasOwn(spec, "Default")) parameters[name] = spec.Default;
  parameters.HeaderState = state;
  parameters.BootstrapHashes = hashes.join(",");
  for (const name of ["HeaderState", "BootstrapHashes"]) {
    const spec = template.Parameters[name];
    if (spec.AllowedValues && !spec.AllowedValues.includes(parameters[name]))
      throw Error(`${name} must be one of ${spec.AllowedValues.join(", ")}`);
    if (
      spec.AllowedPattern &&
      !new RegExp(spec.AllowedPattern).test(parameters[name])
    )
      throw Error(`${name} does not match ${spec.AllowedPattern}`);
  }
  const value = evaluate(template, parameters);
  for (const rule of Object.values(template.Rules ?? {}))
    if (!rule.RuleCondition || value(rule.RuleCondition))
      for (const assertion of rule.Assertions)
        if (!value(assertion.Assert)) throw Error(assertion.AssertDescription);
  return value(
    template.Resources.Headers.Properties.ResponseHeadersPolicyConfig,
  );
}

/** The template's Content-Security-Policy header text for a state. */
export const templateCsp = (state, hashes = []) =>
  templateHeaders({ state, hashes }).SecurityHeadersConfig.ContentSecurityPolicy
    .ContentSecurityPolicy;
