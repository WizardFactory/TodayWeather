/**
 * The two forms of the marketing pages (specs/issue-3452.md "Link promotion").
 * The checked-in pages have no link to the generated pages. `linkPage` adds the
 * three links to the page menu, and the structured data to the head of the home
 * page. Preview, release package, font and tree check all use it. It needs no
 * packages, reads no file and gives the same bytes for the same source.
 */
import { SITE_ORIGIN, TARGETS, packageLinks, readLinks } from "./site-links.mjs";

export const MARKETING_PAGES = Object.freeze([
  { address: "/", source: "landing/ko/index.html", key: "index.html" },
  { address: "/ko/compare/", source: "landing/ko/compare/index.html", key: "ko/compare/index.html" },
  { address: "/ko/widget/", source: "landing/ko/widget/index.html", key: "ko/widget/index.html" },
]);

const LABELS = { "/ko/weather/": "도시별 날씨", "/ko/guide/": "날씨 가이드", "/ko/help/": "이용 안내" };
const TARGET_LIST = Object.keys(TARGETS);
const LINKS = TARGET_LIST.map((address) => `<a href="${address}">${LABELS[address]}</a>`).join("");

/** Facts that the home page itself shows in its footer and its site name. */
const ORGANIZATION = `${SITE_ORIGIN}/#organization`;
const STRUCTURED_DATA = `<script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": ORGANIZATION,
      name: "주식회사 플라잉",
      url: `${SITE_ORIGIN}/`,
      email: "todayweather@wizardfactory.net",
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_ORIGIN}/#website`,
      name: "오늘날씨",
      url: `${SITE_ORIGIN}/`,
      inLanguage: "ko",
      publisher: { "@id": ORGANIZATION },
    },
  ],
})}</script>`;

/** The script that the consent step of a release adds (landing/src/analytics/render.mjs). */
const ANALYTICS = /<script defer src="\/landing-assets\/[0-9a-f]{12}\/landing-analytics-[0-9a-f]{12}\.js" data-measurement-id="G-[A-Z0-9]+"><\/script>/g;
const MENU = /<nav aria-label="페이지 메뉴">([\s\S]*?)<\/nav>/g;

const requireValue = (ok, message) => {
  if (!ok) throw Error(message);
};
const count = (text, part) => text.split(part).length - 1;

function requirePage(html, address) {
  requireValue(MARKETING_PAGES.some((page) => page.address === address), "Not the address of a marketing page");
  requireValue(
    count(html, '<link rel="canonical"') === 1 && html.includes(`<link rel="canonical" href="${SITE_ORIGIN}${address}">`),
    `The page is not the one of ${address}`,
  );
  requireValue(count(html, "</head>") === 1, `${address} needs one head`);
}

/** What the one page menu contains, and where it ends. */
function menuOf(html, address) {
  const menus = [...html.matchAll(MENU)];
  requireValue(menus.length === 1, `${address} needs one page menu`);
  const [[whole, links]] = menus;
  return { links, end: menus[0].index + whole.length - "</nav>".length };
}

/** The linked form of one checked-in page. */
export function linkPage(html, address) {
  requireValue(documentForm(html, address) === "unlinked", `${address} has the new links already`);
  requireValue(!/<script/i.test(html), `${address} has a script in its source`);
  const { end } = menuOf(html, address);
  const linked = html.slice(0, end) + LINKS + html.slice(end);
  return address === "/" ? linked.replace("</head>", () => `  ${STRUCTURED_DATA}\n</head>`) : linked;
}

/** The linked form of the three pages by address. `read` gives the text of a repository file. */
export const linkedPages = (read) =>
  new Map(MARKETING_PAGES.map(({ address, source }) => [address, linkPage(read(source), address)]));

/**
 * "linked" or "unlinked", read from the exact bytes of a source or a packaged
 * page. Everything in between is refused: the three links stand together at the
 * end of the menu and nowhere else, with the structured data on the home page.
 */
export function documentForm(html, address) {
  requirePage(html, address);
  const targets = readLinks(html, "marketing");
  const linked = targets.length > 0;
  if (linked) {
    const { links, end } = menuOf(html, address);
    const rest = html.slice(0, end - LINKS.length) + html.slice(end);
    requireValue(
      links.endsWith(LINKS) && readLinks(rest, "marketing").length === 0,
      `${address} must have exactly the three new links, at the end of its menu`,
    );
  }
  const structured = linked && address === "/";
  const head = html.slice(0, html.indexOf("</head>"));
  requireValue(
    count(html, STRUCTURED_DATA) === Number(structured) && count(head, STRUCTURED_DATA) === Number(structured),
    `${address} must ${structured ? "have its structured data once, in its head" : "have no structured data"}`,
  );
  const analytics = html.match(ANALYTICS)?.length ?? 0;
  requireValue(
    analytics <= 1 && (html.match(/<script/gi)?.length ?? 0) === Number(structured) + analytics,
    `${address} has a script that is not allowed`,
  );
  return linked ? "linked" : "unlinked";
}

/** The one form of the three pages of a package, given by address. */
export function packageForm(documents) {
  requireValue(
    documents.size === MARKETING_PAGES.length && MARKETING_PAGES.every(({ address }) => documents.has(address)),
    "A package has the three marketing pages",
  );
  const forms = new Set([...documents].map(([address, html]) => documentForm(html, address)));
  requireValue(forms.size === 1, "The three marketing pages must have one form");
  const [form] = forms;
  const links = packageLinks([...documents.values()], "marketing");
  requireValue(links.length === (form === "linked" ? TARGET_LIST.length : 0), "The links of the package differ from its form");
  return form;
}
