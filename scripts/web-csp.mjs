/**
 * Content security policy rules shared by the WebApp build and release
 * tools: the document head and policy the build writes into index.html, the
 * three states of the CloudFront response header (spec CS,
 * specs/issue-3277.md), the allowed artifact/header pairs (CS-6), the
 * header-change checks (CS-8) and the live smoke's policy checks (CS-9).
 *
 * Every check is an exact byte comparison with text this module builds: a
 * document must start with documentHead() and carry documentPolicyText() for
 * the hash of its bootstrap; a header must equal the template's text
 * (infra/web/static/stack.json) for its state. Nothing is parsed or
 * normalised, so a form a browser could read differently (a policy in a
 * comment, <template> or <noscript>, an extra directive, a non-ASCII space)
 * is simply not one of the allowed texts.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

/** Must match web/src/transport-config.ts and scripts/deploy-web-static.mjs. */
export const API_ORIGIN = "https://todayweather.wizardfactory.net";
export const HEADER_STATES = ["original", "bridge", "reduced"];
const TEMPLATE = new URL("../infra/web/static/stack.json", import.meta.url);

/** A text in quotes for a message, with every non-ASCII character escaped. */
export const quoted = (text) =>
  JSON.stringify(String(text)).replace(
    /[^\x20-\x7e]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );

/** CSP hash source (without quotes) of an inline script's exact text. */
export const scriptHash = (text) =>
  "sha256-" + createHash("sha256").update(text, "utf8").digest("base64");

/** The spec's document policy text of a kind for a bootstrap hash. */
export function documentPolicyText(kind, hash, apiOrigin = API_ORIGIN) {
  if (kind === "ad-free")
    return `default-src 'self'; script-src '${hash}' 'strict-dynamic' 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' ${apiOrigin}`;
  if (kind === "ads")
    return `default-src 'self'; script-src '${hash}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data: https:; connect-src 'self' https:; frame-src https:`;
  throw Error("Unknown document policy kind " + kind);
}

/**
 * The exact start of a built index.html, up to the bootstrap's text: the
 * character set, the policy, the theme colour the bootstrap updates (so it
 * must be parsed before it), and the bootstrap's opening tag naming the entry
 * module. The build writes this; the checks compare with it.
 */
export const documentHead = ({ lang, policy, themeColor, entry }) =>
  `<!doctype html><html lang="${lang}"><head><meta charset="UTF-8"/><meta http-equiv="Content-Security-Policy" content="${policy}"/><meta name="theme-color" content="${themeColor}"/><script data-entry="${entry}">`;
// Reads the values documentHead() was called with; the match is then
// compared byte for byte with documentHead() of those values.
const HEAD =
  /^<!doctype html><html lang="([A-Za-z-]{2,12})"><head><meta charset="UTF-8"\/><meta http-equiv="Content-Security-Policy" content="([^"<>]*)"\/><meta name="theme-color" content="(#[0-9A-Fa-f]{6})"\/><script data-entry="(\/assets\/[A-Za-z0-9._-]+\.js)">/;
const HEAD_FORM =
  '<!doctype html><html lang=…><head><meta charset="UTF-8"/><meta http-equiv="Content-Security-Policy" content=…/><meta name="theme-color" content=…/><script data-entry="/assets/<entry>.js">bootstrap</script> at the start, no other script element and no other mention of a Content-Security-Policy';

/**
 * The policy facts of a built index.html. `kind` is `none` (the document
 * never mentions a Content-Security-Policy: an artifact from before the
 * document policy), `ad-free` or `ads` (it starts with documentHead() and its
 * policy is byte-equal to that kind's text for its bootstrap's hash), or
 * `invalid` (anything else; `problems` says why). `entry` is the entry module
 * the document names.
 */
export function readDocument(html, { apiOrigin = API_ORIGIN } = {}) {
  const text = String(html ?? "");
  const mentions = text.match(/content-security-policy/gi)?.length ?? 0;
  // Attribute names are never decoded from character references, so this
  // count cannot be disguised the way a policy value can.
  const equivs = text.match(/http-equiv/gi)?.length ?? 0;
  const facts = {
    policy: null,
    bootstrap: null,
    bootstrapHash: null,
    entry: null,
  };
  if (!mentions && !equivs)
    return {
      kind: "none",
      ...facts,
      entry:
        text.match(
          /<script type="module" crossorigin src="(\/assets\/[A-Za-z0-9._-]+\.js)"><\/script>/,
        )?.[1] ?? null,
      problems: [],
    };
  const invalid = (problem) => ({
    kind: "invalid",
    ...facts,
    problems: [problem],
  });
  if (equivs !== 1)
    return invalid(
      `the document has ${equivs} http-equiv attributes; a document with a policy has exactly one, in the head the build writes, and a document without one has none`,
    );
  const match = text.match(HEAD);
  if (
    !match ||
    mentions !== 1 ||
    (text.match(/<script\b/gi)?.length ?? 0) !== 1
  )
    return invalid(
      `the document mentions a Content-Security-Policy but does not have the form the build writes (${HEAD_FORM})`,
    );
  const [head, lang, policy, themeColor, entry] = match;
  if (head !== documentHead({ lang, policy, themeColor, entry }))
    return invalid("the document head differs from documentHead()");
  const end = text.indexOf("</script>", head.length);
  const bootstrap = end < 0 ? "" : text.slice(head.length, end);
  // The HTML parser ends a script at its first "</script", turns CR LF into
  // LF and NUL into U+FFFD; a bootstrap without "<", CR and NUL is exactly the
  // text the browser hashes.
  if (end < 0 || /[<\r\u0000]/.test(bootstrap))
    return invalid(
      "the bootstrap is not an inline script without '<', CR (U+000D) and NUL (U+0000)",
    );
  Object.assign(facts, {
    policy,
    bootstrap,
    bootstrapHash: scriptHash(bootstrap),
    entry,
  });
  for (const kind of ["ad-free", "ads"])
    if (policy === documentPolicyText(kind, facts.bootstrapHash, apiOrigin))
      return { kind, ...facts, problems: [] };
  return {
    kind: "invalid",
    ...facts,
    problems: [
      `the document policy is not an allowed text for its bootstrap's hash ${facts.bootstrapHash}: expected ${quoted(documentPolicyText("ad-free", facts.bootstrapHash, apiOrigin))} (ad-free) or ${quoted(documentPolicyText("ads", facts.bootstrapHash))} (ads), got ${quoted(policy)}`,
    ],
  };
}

/**
 * State of a Content-Security-Policy response header: `original`, `bridge`
 * (with its bootstrap hashes) or `reduced` when the header is byte-equal to
 * the template's text for that state, otherwise `unknown` with the expected
 * and actual texts in `difference`.
 */
export function readHeader(text) {
  text = String(text ?? "");
  const hashes = [...text.matchAll(/'(sha256-[A-Za-z0-9+/]{43}=)'/g)].map(
    (m) => m[1],
  );
  const nearest = hashes.length
    ? "bridge"
    : text.includes("script-src")
      ? "original"
      : "reduced";
  let expected;
  try {
    expected = templateCsp(nearest, nearest === "bridge" ? hashes : []);
  } catch (error) {
    expected = null;
    if (nearest !== "bridge") throw error;
  }
  if (text === expected)
    return { state: nearest, hashes: nearest === "bridge" ? hashes : [], text };
  return {
    state: "unknown",
    hashes: [],
    text,
    difference: `expected the template's ${nearest} text ${expected === null ? "(none for these hashes)" : quoted(expected)}, got ${quoted(text)}`,
  };
}

/**
 * Why an artifact (readDocument) and a live header (readHeader) cannot be
 * served together, or null for the allowed pairs of CS-6: no document policy
 * with Original or Bridge; ad-free with Bridge (its hash in the header) or
 * Reduced; ads with Reduced. An invalid document is refused under every
 * header.
 */
export function compatibilityProblem(document, header) {
  if (!HEADER_STATES.includes(header.state))
    return `the live Content-Security-Policy header is not a recognized state (byte-equal to the template's Original, Bridge or Reduced text): ${header.difference}`;
  if (document.problems.length) return document.problems.join("; ");
  if (document.kind === "none")
    return header.state === "reduced"
      ? "an artifact without a document policy would run without a script policy under the Reduced header; change the header to Bridge first"
      : null;
  if (document.kind === "ad-free") {
    if (header.state === "original")
      return `the Original header blocks the bootstrap; change the header to Bridge with ${document.bootstrapHash} first`;
    if (
      header.state === "bridge" &&
      !header.hashes.includes(document.bootstrapHash)
    )
      return `the Bridge header lacks the artifact's bootstrap hash ${document.bootstrapHash}; add it to the header first`;
    return null;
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
    if (document.kind !== "ad-free")
      return "Reduced to Bridge needs a live index.html that is ad-free with a valid document policy; upload such an artifact first";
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

/**
 * Problems of the live response for the smoke (spec CS-9). The header must
 * be one of the template's texts, which all end with frame-ancestors 'none'.
 */
export function livePolicyProblems({
  csp,
  html,
  entryStatus,
  apiOrigin = API_ORIGIN,
}) {
  const problems = [];
  const document = readDocument(html, { apiOrigin });
  const pair = compatibilityProblem(document, readHeader(csp));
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
