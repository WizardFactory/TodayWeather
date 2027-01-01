/** Which new pages of todayweather.ai a released document links to (SC-7b, #3459). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TARGETS, packageLinks, readLinks, readPageFacts } from "../site-links.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFileSync(root + file, "utf8");
const page = (body, head = "") =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
const CITY = "https://todayweather.ai/ko/weather/";

test("the target list is fixed", () => {
  assert.deepEqual(TARGETS, {
    "/ko/weather/": "도시별 날씨",
    "/ko/guide/": "날씨 가이드",
    "/ko/help/": "오늘날씨 이용 안내",
  });
  assert.ok(Object.isFrozen(TARGETS));
});

test("finds the link of the checked-in WebApp shell inside noscript", () => {
  const html = read("web/index.html");
  assert.deepEqual(readLinks(html, "webapp"), ["/ko/weather/"]);
  const linkFree = html.replace(/<noscript>[\s\S]*<\/noscript>/, "");
  assert.notEqual(linkFree, html);
  assert.deepEqual(readLinks(linkFree, "webapp"), []);
});

test("the checked-in marketing pages carry no controlled link", () => {
  const pages = ["landing/ko/index.html", "landing/ko/compare/index.html", "landing/ko/widget/index.html"].map(read);
  for (const html of pages) assert.deepEqual(readLinks(html, "marketing"), []);
  assert.deepEqual(packageLinks(pages, "marketing"), []);
});

test("reads every spelling of the exact address", () => {
  for (const link of [
    `<a href="${CITY}">x</a>`,
    `<A HREF='${CITY}'>x</A>`,
    `<a class=b href=${CITY}>x</a>`,
    `<a\n href = "${CITY}"\n>x</a>`,
    `<a href="https:&#47;&#x2F;todayweather.ai&sol;ko/weather/">x</a>`,
    `<map><area href="${CITY}" alt=""></map>`,
    `<form action="${CITY}"></form>`,
    `<button formaction="${CITY}">x</button>`,
    `<svg><a xlink:href="${CITY}"><title>x</title></a></svg>`,
    `<template><a href="${CITY}">x</a></template>`,
  ])
    assert.deepEqual(readLinks(page(link), "webapp"), ["/ko/weather/"], link);
  assert.deepEqual(readLinks(page("", `<link rel="prefetch" href="${CITY}">`), "webapp"), ["/ko/weather/"]);
  // Root-relative on its own host only.
  assert.deepEqual(readLinks(page('<a href="/ko/guide/">x</a>'), "marketing"), ["/ko/guide/"]);
});

test("comments, scripts, styles and text are not links", () => {
  const html = page(
    `<!-- <a href="${CITY}">x</a> --><script>const a = '<a href="${CITY}">';</script>` +
      `<style>/* <a href="${CITY}"> */</style><p>${CITY} &lt;a href="${CITY}"&gt;</p><textarea><a href="${CITY}"></textarea>`,
    `<title>${CITY}</title><script type="application/ld+json">{"url":"${CITY}"}</script>`,
  );
  assert.deepEqual(readLinks(html, "webapp"), []);
});

test("keeps ordinary links", () => {
  const html = page(
    [
      "https://todayweather.ai/", "https://todayweather.ai/ko/widget/", "https://todayweather.ai/mobile/privacy.html",
      "https://app.todayweather.ai/", "https://link.todayweather.ai/open", "/", "#main", "../assets/app-icon.png",
      "mailto:todayweather@wizardfactory.net", "https://example.com/ko/weatherman/",
      "https://apps.apple.com/kr/app/apple-store/id1?pt=1&amp;ct=landing",
      "https://play.google.com/store/apps/details?id=x&amp;referrer=utm_source%3Dtodayweather.ai%26utm_medium%3Dweb",
    ].map((href) => `<a href="${href}">x</a>`).join(""),
  );
  assert.deepEqual(readLinks(html, "marketing"), []);
  assert.deepEqual(readLinks(html, "webapp"), []);
});

test("refuses other spellings of a controlled page", () => {
  for (const href of [
    "http://todayweather.ai/ko/weather/",
    "//todayweather.ai/ko/weather/",
    "HTTPS://TodayWeather.ai/ko/weather/",
    "https://todayweather.ai:443/ko/weather/",
    "https://todayweather.ai./ko/weather/",
    "https://www.todayweather.ai/ko/weather/",
    "https://user@todayweather.ai/ko/weather/",
    "https://todayweather.ai/ko/weather",
    "https://todayweather.ai/ko/weather/?a=1",
    "https://todayweather.ai/ko/weather/#top",
    "https://todayweather.ai/ko/weather/index.html",
    "https://todayweather.ai/ko/weather/seoul/",
    "https://todayweather.ai/ko/Weather/",
    "https://todayweather.ai/ko//weather/",
    "https://todayweather.ai/ko/%77eather/",
    "https://todayweather.ai/ko/%2577eather/",
    "https://todayweather.ai/ko%2Fweather/",
    "https://todayweather.ai/mobile/../ko/weather/",
    "https://todayweather.ai/mobile/%2e%2e/ko/weather/",
    "https:\\\\todayweather.ai\\ko\\weather\\",
    " https://todayweather.ai/ko/weather/",
    "https://todayweather.ai/ko/wea&#10;ther/",
    "https://todayweather.ai/en/weather/",
    "https://todayweather.ai/ko/about/",
    "https://todayweather.ai/ko/updates/",
    "https://example.com/?to=https%3A%2F%2Ftodayweather.ai%2Fko%2Fweather%2F",
    "javascript:location='https://todayweather.ai/ko/weather/'",
    "javascript:void(0)",
    "data:text/html,x",
    "https://[bad",
  ])
    for (const site of ["webapp", "marketing"])
      assert.throws(() => readLinks(page(`<a href="${href}">x</a>`), site), /link/i, `${site} ${href}`);
  // The app host has no such page, and it may link to the city index only.
  assert.throws(() => readLinks(page('<a href="/ko/weather/">x</a>'), "webapp"), /link/i);
  assert.throws(() => readLinks(page('<a href="https://todayweather.ai/ko/guide/">x</a>'), "webapp"), /link/i);
});

test("refuses markup that could hide a link", () => {
  for (const body of [
    `<a href="/" href="${CITY}">x</a>`,
    `<a href="/" HREF="${CITY}">x</a>`,
    `<a href="${CITY}>x</a>`,
    `<a href="${CITY}"`,
    `<a href="/"title="x">x</a>`,
    `<a href="https:&#47/todayweather.ai/ko/weather/">x</a>`,
    `<a href="https://todayweather.ai&unknown;ko/weather/">x</a>`,
    `<a href="/?a=1&b=2">x</a>`,
    `<!-- open <a href="${CITY}">x</a>`,
    `<!--><a href="${CITY}">x</a>-->`,
    `<!-- a --!><a href="${CITY}">x</a> -->`,
    `<![CDATA[<a href="${CITY}">x</a>]]>`,
    `<?x <a href="${CITY}">?>`,
    `</a href="${CITY}">`,
    `<script><!--<script></script><a href="${CITY}">x</a>--></script>`,
    `<script>open`,
    `<noscript><!--</noscript><a href="${CITY}">x</a>--></noscript>`,
    `<noscript><p title="</noscript><a href='${CITY}'>">x</p></noscript>`,
    `<noscript><a href="/">x</a>`,
    `<noscript><noscript></noscript></noscript>`,
    `<svg><style><a href="${CITY}">x</a></style></svg>`,
    `<iframe src="${CITY}"></iframe>`,
    `<object data="${CITY}"></object>`,
    `<xmp><a href="${CITY}"></xmp>`,
    `<plaintext><a href="${CITY}">`,
    `<div onclick="location='${CITY}'">x</div>`,
    `<div data-href="/ko/weather/">x</div>`,
    `< a href="${CITY}">x</a>`,
  ])
    assert.throws(() => readLinks(page(body), "webapp"), undefined, body);
  for (const head of [
    '<base href="https://todayweather.ai/">',
    `<meta http-equiv="refresh" content="0; url=${CITY}">`,
    `<META HTTP-EQUIV=' Refresh ' CONTENT="5">`,
  ])
    assert.throws(() => readLinks(page("", head), "webapp"), undefined, head);
  assert.throws(() => readLinks("", "webapp"));
  assert.throws(() => readLinks(page(""), "other"), /site/);
});

test("the marketing package links to all three pages or none", () => {
  const link = (path) => `<a href="${path}">x</a>`;
  const [weather, guide, help] = Object.keys(TARGETS).map(link);
  assert.deepEqual(packageLinks([page(weather + guide), page(help), page("")], "marketing"), Object.keys(TARGETS));
  assert.throws(() => packageLinks([page(weather + guide), page("")], "marketing"), /all three/);
  assert.deepEqual(packageLinks([page(link(CITY))], "webapp"), ["/ko/weather/"]);
});

test("reads canonical addresses and visible headings of a target page", () => {
  const facts = readPageFacts(
    page('<header hidden><h1>숨김</h1></header><!-- <h1>주석</h1> --><script>"<h1>x</h1>"</script><main><h1>\n 도시별  날씨 </h1></main>',
      `<link rel="canonical" href="${CITY}"><link rel="alternate" href="/x">`),
  );
  assert.deepEqual(facts, { canonicals: [CITY], headings: ["도시별 날씨"] });
  for (const inert of ["noscript", "template", "svg", 'div hidden', 'div aria-hidden="true"', 'div style="display:none"', "dialog", "details"])
    assert.deepEqual(readPageFacts(page(`<${inert}><h1>도시별 날씨</h1></${inert.split(" ")[0]}>`)).headings, [], inert);
  assert.deepEqual(readPageFacts(page('<h1 hidden>도시별 날씨</h1>')).headings, []);
  for (const bad of [
    page("<h1>도시별 날씨<span hidden>x</span></h1>"),
    page("<div><h1>도시별 날씨</h1>"),
    page("<h1>도시별 날씨</div>"),
    page("<h1>도시별 날씨</h1>", '<base href="/x/">'),
    page("<h1>도시별 날씨</h1>", '<meta http-equiv="refresh" content="0">'),
    page(`<link rel="canonical" href="${CITY}"><h1>x</h1>`),
    page("<h1>도시별 날씨</h1>").replace("utf-8", "euc-kr"),
  ])
    assert.throws(() => readPageFacts(bad), undefined, bad);
});
