/**
 * Reads from the exact bytes of a released document which of the new pages of
 * todayweather.ai it links to (specs/issue-3452.md "Link promotion"), and the
 * canonical address and headings of such a page.
 *
 * The input is HTML of our own generators, so the reader accepts a strict
 * subset of HTML and refuses everything a browser could read in two ways. It
 * never evaluates the document. Text, comments and the contents of scripts and
 * styles are not links.
 */

/** Fixed addresses and headings; requests are built from these only. */
export const SITE_ORIGIN = "https://todayweather.ai";
/** The public WebApp, read once more after a release. */
export const WEBAPP_ORIGIN = "https://app.todayweather.ai";
export const TARGETS = Object.freeze({
  "/ko/weather/": "도시별 날씨",
  "/ko/guide/": "날씨 가이드",
  "/ko/help/": "오늘날씨 이용 안내",
});
const SITES = {
  webapp: { origin: WEBAPP_ORIGIN, targets: ["/ko/weather/"] },
  marketing: { origin: SITE_ORIGIN, targets: Object.keys(TARGETS) },
};

const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
const REFUSED = new Set([
  "applet", "embed", "frame", "frameset", "iframe", "noembed", "noframes", "object", "plaintext", "portal", "xmp",
]);
const VOID = new Set([
  "area", "br", "col", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);
const LINK_ATTRIBUTES = new Set(["href", "xlink:href", "action", "formaction"]);
const REFERENCES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", sol: "/", colon: ":", period: ".", num: "#", quest: "?", equals: "=", percnt: "%", bsol: "\\", copy: "©", middot: "·", hellip: "…", ndash: "–", mdash: "—" };

const refuse = (what) => {
  throw Error(`Document has ${what}; its links cannot be read reliably`);
};

/** Resolves character references. Every `&` of an attribute has to be one. */
function decodeReferences(text) {
  return text.replace(/&(?:#(\d{1,7});|#[xX]([0-9a-fA-F]{1,6});|([a-zA-Z][a-zA-Z0-9]*);)?/g, (all, decimal, hex, name) => {
    if (name) return Object.hasOwn(REFERENCES, name) ? REFERENCES[name] : refuse("an unknown character reference");
    const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : 0;
    // 0x80-0x9f are remapped by browsers, surrogates and NUL replaced.
    if (!code || code > 0x10ffff || (code >= 0x80 && code <= 0x9f) || (code >= 0xd800 && code <= 0xdfff))
      refuse("an ambiguous character reference");
    return String.fromCodePoint(code);
  });
}

function* tokenize(html) {
  if (typeof html !== "string" || !html.trim()) refuse("no content");
  if (html.includes("\0")) refuse("a NUL character");
  let position = 0;
  let foreign = 0; // depth of svg and math, where raw text elements are ordinary
  let noscript = false;
  const attribute =
    /[\t\n\f\r ]+([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'=<>`]+)))?/y;
  // With scripting on, a noscript element ends at the first "</noscript".
  const outsideNoscript = (text) => {
    if (noscript && /<\/noscript/i.test(text)) refuse("an ambiguous end of noscript");
    return text;
  };
  while (position < html.length) {
    const open = html.indexOf("<", position);
    if (open < 0) {
      yield { type: "text", text: html.slice(position) };
      break;
    }
    if (open > position) yield { type: "text", text: html.slice(position, open) };
    const rest = html.slice(open, open + 64);
    if (rest.startsWith("<!--")) {
      const end = html.indexOf("-->", open + 4);
      if (end < 0) refuse("an unclosed comment");
      const text = html.slice(open + 4, end);
      if (/^-?>/.test(text) || text.includes("--!>") || text.endsWith("<!-")) refuse("an ambiguous comment");
      outsideNoscript(text);
      position = end + 3;
      continue;
    }
    if (/^<!doctype[\t\n\f\r ]+html[\t\n\f\r ]*>/i.test(rest)) {
      position = html.indexOf(">", open) + 1;
      continue;
    }
    const closing = /^<\/([a-zA-Z][a-zA-Z0-9:-]*)[\t\n\f\r ]*>/.exec(rest);
    if (closing) {
      const name = closing[1].toLowerCase();
      if (name === "svg" || name === "math") foreign = Math.max(0, foreign - 1);
      if (name === "noscript") {
        if (!noscript) refuse("an unexpected end of noscript");
        noscript = false;
      }
      yield { type: "end", name };
      position = open + closing[0].length;
      continue;
    }
    const start = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(rest);
    if (!start) refuse("unsupported markup");
    const name = start[1].toLowerCase();
    if (REFUSED.has(name)) refuse(`an unsupported <${name}> element`);
    const attributes = new Map();
    attribute.lastIndex = open + start[0].length;
    let after = attribute.lastIndex;
    for (let match; (match = attribute.exec(html)); after = attribute.lastIndex) {
      const key = match[1].toLowerCase();
      if (attributes.has(key)) refuse("a repeated attribute");
      const raw = match[2] ?? match[3] ?? match[4] ?? "";
      attributes.set(key, decodeReferences(outsideNoscript(raw)));
    }
    const finish = /^[\t\n\f\r ]*(\/?)>/.exec(html.slice(after, after + 64));
    if (!finish) refuse("a malformed tag");
    position = after + finish[0].length;
    const selfClosing = finish[1] === "/" && foreign > 0;
    yield { type: "start", name, attributes, selfClosing };
    if (selfClosing) continue;
    if (name === "svg" || name === "math") foreign++;
    if (name === "noscript") {
      if (noscript || foreign) refuse("a nested noscript");
      noscript = true;
    }
    if (RAW_TEXT.has(name)) {
      const ending = new RegExp(`</${name}[\\t\\n\\f\\r ]*>`, "gi");
      ending.lastIndex = position;
      const match = ending.exec(html);
      if (!match) refuse(`an unclosed <${name}>`);
      const text = html.slice(position, match.index);
      if (new RegExp(`</${name}[\\t\\n\\f\\r /]`, "i").test(text)) refuse(`an ambiguous end of <${name}>`);
      if (name === "script" && text.includes("<!--")) refuse("a comment opening inside a script");
      if (foreign && text.includes("<")) refuse(`markup inside <${name}> of an image`);
      outsideNoscript(text);
      yield { type: "raw", name, text };
      yield { type: "end", name };
      position = match.index + match[0].length;
    }
  }
  if (noscript) refuse("an unclosed noscript");
}

function percentDecoded(text) {
  for (let i = 0; i < 5; i++) {
    const next = text.replace(/%([0-7][0-9a-f])/gi, (_all, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (next === text) break;
    text = next;
  }
  return text;
}

const SECTION = "/+(?:ko|en|ja|de|fr|pt|es)/+(?:weather|guide|help|about|updates)(?![a-z0-9-])";
const CONTROLLED_PATH = new RegExp(`^${SECTION}`);
/** A generated address inside another value, for example a script or a redirect parameter. */
const MENTION = new RegExp(`(?:todayweather\\.ai\\.?(?::\\d+)?|^|[\\s"'\`=(,;])${SECTION}`);
const comparable = (text) => percentDecoded(text).toLowerCase().replaceAll("\\", "/");

/** The controlled target of one link value, or null for an ordinary link. */
function controlledTarget(value, { origin, targets }) {
  const reject = (why) => {
    throw Error(`Document has a link that ${why}`);
  };
  const exact = targets.find(
    (path) => value === SITE_ORIGIN + path || (origin === SITE_ORIGIN && value === path),
  );
  if (exact) return exact;
  if (/[\u0000-\u0020\u007f\\]/.test(value)) reject("contains whitespace, a control character or a backslash");
  if (value.startsWith("//")) reject("has no scheme");
  let url;
  try {
    url = new URL(value, origin + "/");
  } catch {
    reject("is not a valid address");
  }
  if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) reject("has an unsupported scheme");
  const host = url.hostname.replace(/\.$/, "");
  const own = host === "todayweather.ai" || host.endsWith(".todayweather.ai");
  if (own && url.protocol !== "https:") reject("leaves HTTPS");
  if ((own && CONTROLLED_PATH.test(comparable(url.pathname))) || MENTION.test(comparable(value)))
    reject("leads to a generated page but is not one of its approved exact addresses");
  return null;
}

function checkRedirects({ name, attributes }) {
  if (name === "base") refuse("a <base> element");
  if (name === "meta" && attributes.get("http-equiv")?.trim().toLowerCase() === "refresh")
    refuse("a refresh redirect");
}

/** The controlled targets one document links to, in the order of TARGETS. */
export function readLinks(html, site) {
  const rules = Object.hasOwn(SITES, site) ? SITES[site] : undefined;
  if (!rules) throw Error("Unknown site for the link check");
  const found = new Set();
  for (const token of tokenize(html)) {
    if (token.type !== "start") continue;
    checkRedirects(token);
    for (const [name, value] of token.attributes)
      if (LINK_ATTRIBUTES.has(name)) {
        const target = controlledTarget(value, rules);
        if (target) found.add(target);
      } else if (MENTION.test(comparable(value))) refuse(`a generated address in the attribute ${name}`);
  }
  return rules.targets.filter((path) => found.has(path));
}

/** The targets of a complete package. The marketing pages link to all three or none. */
export function packageLinks(documents, site) {
  const found = new Set(documents.flatMap((html) => readLinks(html, site)));
  const targets = SITES[site].targets.filter((path) => found.has(path));
  if (site === "marketing" && targets.length && targets.length !== SITES[site].targets.length)
    throw Error("The marketing pages must link to all three new sections or to none");
  return targets;
}

const STRUCTURE = ["html", "head", "body"];
/** Anything else ends the head in a browser, whatever the markup says. */
const HEAD_ELEMENTS = new Set(["meta", "link", "title", "style", "script"]);

/**
 * Canonical addresses in the head and the text of the headings a reader sees.
 * The page is one of ours: html, head and body are written out once, in this
 * order, and elements have to be closed in order.
 */
export function readPageFacts(html) {
  const canonicals = [];
  const headings = [];
  const stack = [];
  let heading = null;
  let structure = 0;
  for (const token of tokenize(html)) {
    const inHead = stack.length === 2 && stack[1].name === "head";
    const outsideBody = stack.length < 2 || inHead;
    if (token.type === "text") {
      if (outsideBody && /[^\t\n\f\r ]/.test(token.text)) refuse("text outside its body");
      if (heading !== null) heading += decodeReferences(token.text);
    } else if (token.type === "end") {
      if (stack.pop()?.name !== token.name) refuse("elements that are not closed in order");
      if (token.name === "h1") {
        if (heading !== null) headings.push(heading.replace(/[\t\n\f\r ]+/g, " ").trim());
        heading = null;
      }
    } else if (token.type === "start") {
      const { name, attributes } = token;
      checkRedirects(token);
      if (heading !== null) refuse("markup inside its main heading");
      if (STRUCTURE.includes(name)) {
        if (name !== STRUCTURE[structure] || stack.length !== Math.min(structure, 1)) refuse(`an unexpected <${name}>`);
        structure++;
      } else if (outsideBody && !(inHead && HEAD_ELEMENTS.has(name))) refuse(`a <${name}> outside its body`);
      if (name === "meta" && attributes.has("charset") && attributes.get("charset").toLowerCase() !== "utf-8")
        refuse("another character set");
      if (name === "link" && (attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("canonical")) {
        if (!inHead) refuse("a canonical address outside its head");
        canonicals.push(attributes.get("href") ?? "");
      }
      if (VOID.has(name) || token.selfClosing) continue;
      const hidden =
        stack.at(-1)?.hidden ||
        ["noscript", "template", "svg", "math", "dialog", "details"].includes(name) ||
        attributes.has("hidden") ||
        attributes.get("aria-hidden")?.toLowerCase() === "true" ||
        /none|hidden/i.test(attributes.get("style") ?? "");
      stack.push({ name, hidden });
      if (name === "h1" && !hidden) heading = "";
    }
  }
  if (stack.length) refuse("elements that are not closed");
  if (structure !== STRUCTURE.length) refuse("no complete html, head and body");
  return { canonicals, headings };
}
