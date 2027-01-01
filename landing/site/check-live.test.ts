import { describe, expect, it } from "vitest";
import { checkLive, expectedPages, liveArguments, reportLines, type LiveOptions } from "./check-live.ts";
import { cities, releasePolicy } from "./cities/policy.ts";
import { answerFor, cityOf, dataTimeOf, runAt, syntheticPolicy, viewsOf } from "./cities/tests/fixtures.ts";
import { testSources } from "./cities/tests/publication.ts";
import { buildSite } from "./build.ts";
import { cityProvider } from "./cities/provider.ts";
import { contentProviders, pageProviders } from "./pages.ts";

const origin = "https://todayweather.ai";
const tree = buildSite({ ...testSources(), providers: [...pageProviders, cityProvider(cities, viewsOf(cities.map((city) => [city, answerFor(city)]))), ...contentProviders] });
const marketing = ["/", "/ko/compare/", "/ko/widget/"];
const observed = Date.parse(dataTimeOf(cityOf("seoul")));
const sitemap = tree.get("sitemap.xml")!.toString();
const entry = (path: string) => `  <url>\n    <loc>${path}</loc>\n  </url>\n`;
const seoul = "/ko/weather/seoul/";

type Reply = () => Response | Promise<Response>;
const reply = (body: string | Buffer, { status = 200, type = "text/html; charset=utf-8", headers = {} as Record<string, string> } = {}): Reply =>
  () => new Response(status === 301 ? null : new Uint8Array(Buffer.from(body)), { status, headers: { ...(type ? { "Content-Type": type } : {}), ...headers } });
const htmlOf = (path: string) => (path === "/404.html" ? tree.get("404.html")! : tree.get(`${path.slice(1)}index.html`)!).toString();

/** The public site as the first publishing build leaves it. `changes` replaces the reply of single addresses. */
async function check(changes: Record<string, Reply> = {}, options: Partial<LiveOptions> = {}) {
  const requested: string[] = [];
  const replies: Record<string, Reply> = {
    ...Object.fromEntries(marketing.map((path) => [path, reply("<!doctype html><h1>오늘날씨</h1><script src=\"/landing-assets/a.js\"></script>")])),
    ...Object.fromEntries([...tree.keys()].filter((file) => file.endsWith("/index.html")).map((file) => {
      const path = `/${file.slice(0, -"index.html".length)}`;
      return [path, reply(htmlOf(path))];
    })),
    "/404.html": reply(htmlOf("/404.html")),
    "/sitemap.xml": reply(sitemap, { type: "application/xml; charset=utf-8" }),
    ...changes,
  };
  const report = await checkLive({
    sources: testSources(), cities, policy: releasePolicy, now: () => runAt,
    transport: async (url, init) => {
      expect(url.startsWith(`${origin}/`), url).toBe(true);
      expect([init.method, init.redirect, init.credentials]).toEqual(["GET", "manual", "omit"]);
      const path = url.slice(origin.length);
      requested.push(path);
      return (replies[path] ?? reply("missing", { status: 403 }))();
    },
    ...options,
  });
  return { ...report, requested, text: report.failures.join("\n") };
}
const listing = (change: (xml: string) => string) => {
  expect(change(sitemap)).not.toBe(sitemap);
  return { "/sitemap.xml": reply(change(sitemap), { type: "application/xml; charset=utf-8" }) };
};
const withoutSeoul = (xml: string) => xml.replace(/  <url>\n    <loc>https:\/\/todayweather\.ai\/ko\/weather\/seoul\/<\/loc>[\s\S]*?<\/url>\n/, "");

describe("the expected pages", () => {
  it("are 156 sitemap addresses and the not-found page", () => {
    const pages = expectedPages(testSources(), cities);
    expect(pages.filter(({ listed }) => listed)).toHaveLength(156);
    expect(pages.filter(({ listed }) => !listed).map(({ address }) => address)).toEqual(["/404.html"]);
    expect(pages.find(({ address }) => address === seoul)).toMatchObject({ heading: "서울 날씨", city: { slug: "seoul" } });
    expect(pages.filter(({ heading }) => !heading).map(({ address }) => address).sort()).toEqual(marketing);
  });
});

describe("the live check", () => {
  it("passes when all 62 cities are public, and requests each address once", async () => {
    const report = await check();
    expect(report).toMatchObject({ result: "passed", failures: [], late: [] });
    expect(report.requested).toHaveLength(156 + 2);
    expect(new Set(report.requested).size).toBe(158);
    expect(report.requested).toContain("/404.html");
  });

  it("reports a city missing in the sitemap and still requests its page", async () => {
    const report = await check(listing(withoutSeoul));
    expect(report.result).toBe("failed");
    expect(report.failures).toEqual([`${seoul}: missing in the sitemap`]);
    expect(report.requested).toContain(seoul);
  });

  it("fails for a surplus address of the site, and reads it", async () => {
    const add = (path: string) => listing((xml) => xml.replace("</urlset>", `${entry(origin + path)}</urlset>`));
    const good = await check({ ...add("/en/weather/old/"), "/en/weather/old/": reply(htmlOf("/en/weather/new-york/")) });
    expect(good.failures).toEqual(["/en/weather/old/: unexpected in the sitemap"]);
    expect(good.requested).toContain("/en/weather/old/");
    const bad = await check({ ...add("/en/news/"), "/en/news/": reply('<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>') });
    expect(bad.text).toMatch(/\/en\/news\/: unexpected in the sitemap\n(?:.*\n)*.*\/en\/news\/: has an ad script/);
    const missing = await check(add("/en/news/"));
    expect(missing.text).toContain("/en/news/: answered 403");
  });

  it("fails when the sitemap lists the not-found page, and still reads and judges that page once", async () => {
    const listed = listing((xml) => xml.replace("</urlset>", `${entry(`${origin}/404.html`)}</urlset>`));
    const report = await check(listed);
    expect(report.result).toBe("failed");
    expect(report.failures).toEqual(["/404.html: unexpected in the sitemap"]);
    expect(report.requested).toHaveLength(158);
    expect(report.requested.filter((path) => path === "/404.html")).toHaveLength(1);
    for (const [answer, reason] of [
      [reply(htmlOf("/404.html"), { status: 404 }), "answered 404"],
      [reply(htmlOf("/404.html").replace("noindex", "index")), "does not say noindex"],
      [reply(htmlOf("/en/help/").replace("<head>", '<head><meta name="robots" content="noindex">')), "does not have its expected heading"],
    ] as const) {
      expect((await check({ ...listed, "/404.html": answer })).failures).toEqual(["/404.html: unexpected in the sitemap", `/404.html: ${reason}`]);
    }
    // An exception for a city does not cover it.
    expect((await check(listed, { exceptions: ["seoul"] })).result).toBe("failed");
  });

  it("stays on the site for an address that starts with two slashes", async () => {
    const report = await check(listing((xml) => xml.replace("</urlset>", `${entry(`${origin}//example.invalid/x/`)}</urlset>`)));
    expect(report.requested).toContain("//example.invalid/x/");
    expect(report.text).toContain("//example.invalid/x/: unexpected in the sitemap");
  });

  it.each([
    ["another host", entry("https://example.invalid/")],
    ["another scheme", entry("http://todayweather.ai/en/news/")],
    ["a host that only starts alike", entry("https://todayweather.ai.example.invalid/")],
    ["a user in front of the host", entry("https://todayweather.ai@example.invalid/")],
    ["no address", entry("soon")],
    ["a repeated address", entry(`${origin}${seoul}`)],
    ["other markup", "<sitemap/>"],
  ])("refuses a sitemap with %s and takes no address from it", async (_name, more) => {
    const report = await check(listing((xml) => xml.replace("</urlset>", `${entry(`${origin}/en/surplus/`)}${more}</urlset>`)));
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toMatch(/^\/sitemap\.xml: /);
    expect(report.requested).toHaveLength(158);
    expect(report.requested).not.toContain("/en/surplus/");
  });

  it.each([
    ["is missing", reply("", { status: 404 }), "answered 404"],
    ["has another type", reply(sitemap), "is not XML in UTF-8"],
    ["is redirected", reply("", { status: 301, headers: { Location: "/sitemap2.xml" } }), "answered 301"],
  ])("still checks the known pages when the sitemap %s", async (_name, answer, reason) => {
    const report = await check({ "/sitemap.xml": answer });
    expect(report.failures).toEqual([`/sitemap.xml: ${reason}`]);
    expect(report.requested).toHaveLength(158);
  });

  it.each([
    ["/en/help/", "a redirect", reply("", { status: 301, headers: { Location: "https://example.invalid/" } }), "answered 301"],
    ["/en/help/", "an error", reply(htmlOf("/en/help/"), { status: 500 }), "answered 500"],
    ["/en/help/", "another success status", reply(htmlOf("/en/help/"), { status: 203 }), "answered 203"],
    ["/en/help/", "another type", reply(htmlOf("/en/help/"), { type: "application/octet-stream" }), "is not HTML"],
    ["/en/help/", "no type", reply(htmlOf("/en/help/"), { type: "" }), "is not HTML"],
    ["/en/help/", "another charset", reply(htmlOf("/en/help/"), { type: "text/html; charset=euc-kr" }), "is not HTML"],
    ["/en/help/", "the page of another language", reply(htmlOf("/ko/help/")), "heading"],
    ["/en/help/", "two headings", reply(htmlOf("/en/help/").replace("<h1>", "<h1>Help</h1><h1>")), "heading"],
    ["/en/help/", "broken text", reply(Buffer.from([0xff, 0xfe])), "UTF-8"],
    ["/en/help/", "an empty page", reply(""), "heading"],
    ["/en/help/", "no answer", () => Promise.reject(new Error("secret socket text")), "no answer"],
    ["/en/help/", "too many bytes", reply("x".repeat(2_000_001)), "too large"],
    ["/en/help/", "an ad script", reply(htmlOf("/en/help/").replace("</main>", "<script>(adsbygoogle = window.adsbygoogle || []).push({})</script></main>")), "ad script"],
    ["/", "an ad script", reply('<h1>오늘날씨</h1><script src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"></script>'), "ad script"],
    ["/ko/widget/", "no heading", reply("<p>오늘날씨</p>"), "heading"],
    ["/404.html", "an index directive", reply(htmlOf("/404.html").replace("noindex", "index")), "noindex"],
    ["/404.html", "the error status", reply(htmlOf("/404.html"), { status: 404 }), "answered 404"],
    [seoul, "no time", reply(htmlOf(seoul).replace("data-weather", "data-x")), "weather time"],
    [seoul, "two times", reply(htmlOf(seoul).replace("<h1>", '<time data-weather datetime="2026-09-24T00:00:00Z"></time><h1>')), "weather time"],
    [seoul, "air", reply(htmlOf(seoul).replace("<h1>", "<p>PM10 31</p><h1>")), "air"],
  ])("fails for %s with %s", async (path, _name, answer, reason) => {
    const report = await check({ [path]: answer });
    expect(report.result).toBe("failed");
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain(`${path}: `);
    expect(report.failures[0]).toContain(reason);
    expect(report.text).not.toContain("secret");
  });

  describe("of a generated page", () => {
    const help = htmlOf("/en/help/");
    const city = htmlOf(seoul);
    const index = "/ko/weather/";
    it.each([
      ["/en/help/", "a bare heading", help.match(/<h1>.*<\/h1>/)![0]],
      ["/en/help/", "a bare document", `<!doctype html><html lang="en"><head><title>Help</title></head><body>${help.match(/<h1>.*<\/h1>/)![0]}</body></html>`],
      ["/en/help/", "no main element", help.replace("<main", "<div").replace("</main>", "</div>")],
      ["/en/help/", "no header", help.replace(/<header[\s\S]*?<\/header>/, "")],
      ["/en/help/", "no footer", help.replace(/<footer[\s\S]*?<\/footer>/, "")],
      ["/en/help/", "two main elements", help.replace("</main>", "</main><main></main>")],
      ["/en/help/", "a cut end", help.slice(0, help.indexOf("</footer>"))],
      ["/en/help/", "no title", help.replace(/<title>[\s\S]*?<\/title>/, "")],
      ["/en/help/", "an empty title", help.replace(/<title>[\s\S]*?<\/title>/, "<title> </title>")],
      ["/en/help/", "another language", help.replace('<html lang="en">', '<html lang="ko">')],
      ["/en/help/", "the address of another page", help.replace('rel="canonical" href="https://todayweather.ai/en/help/"', 'rel="canonical" href="https://todayweather.ai/en/about/"')],
      ["/en/help/", "one section less", help.replace(/<h2[\s\S]*?(?=<h2)/, "")],
      ["/en/help/", "a section without text", help.replace(/(<h2[^>]*>[^<]*<\/h2>)[\s\S]*?(?=<h2)/, "$1")],
      ["/en/guide/", "nothing under its heading", htmlOf("/en/guide/").replace(/(<\/h1>)[\s\S]*(<\/main>)/, "$1$2")],
      ["/en/guide/", "one guide less", htmlOf("/en/guide/").replace(/ *<li><a href="\/en\/guide\/uv-index\/">.*<\/li>\n/, "")],
      [index, "one city less", htmlOf(index).replace(/ *<li><a href="\/ko\/weather\/busan\/">.*<\/li>\n/, "")],
      ["/404.html", "nothing under its heading", htmlOf("/404.html").replace(/(<\/h1>)[\s\S]*(<\/main>)/, "$1$2")],
      [seoul, "no present weather", city.replace(/ *<section class="city-now">[\s\S]*?<\/section>\n/, "")],
      [seoul, "no sources", city.replace(/ *<section class="city-sources">[\s\S]*?<\/section>\n/, "")],
      [seoul, "an empty section", city.replace(/(<section class="city-now">\s*<h2>[^<]*<\/h2>)[\s\S]*?(<\/section>)/, "$1$2")],
      [seoul, "an empty section and no forecast", city.replace(/(<section class="city-now">\s*<h2>[^<]*<\/h2>)[\s\S]*?(<\/section>)/, "$1$2").replace(/ *<section class="city-(?:hourly|daily)">[\s\S]*?<\/section>\n/g, "")],
      [seoul, "no digest of its request", city.replace(/ data-request="[^"]*"/, "")],
      [seoul, "a malformed digest of its request", city.replace(/ data-request="[^"]*"/, ' data-request="x"')],
    ])("fails for %s with %s, also in a trial", async (path, _name, html) => {
      expect(html).not.toBe(htmlOf(path));
      for (const exceptions of [[], ["seoul"]]) {
        const report = await check({ [path]: reply(html) }, { exceptions });
        expect([report.result, report.excepted]).toEqual(["failed", []]);
        expect(report.failures).toHaveLength(1);
        expect(report.failures[0]).toContain(`${path}: is not a complete page: `);
      }
    });

    const newYork = "/en/weather/new-york/";
    const [now, sources, hourly] = ["city-now", "city-sources", "city-hourly"].map((name) => new RegExp(`(<section class="${name}">)([\\s\\S]*?)(</section>)`));
    const heading = /<h2>[^<]*<\/h2>/;
    const [temperature, credit] = [/ *<p class="city-temperature">.*<\/p>\n/, /<a href="[^"]*">[^<]*<\/a>/];
    const change = (html: string, section: RegExp, edit: (body: string) => string) => html.replace(section, (_all, start, body, end) => start + edit(body) + end);
    const degrees = (text: string) => city.replace(/(<p class="city-temperature"><strong>)[^<]*/, `$1${text}`);
    const page = htmlOf(newYork);
    it.each<[string, string, string, string]>([
      [seoul, "both required sections empty", change(change(city, now, () => ""), sources, () => ""), "sections, temperature, weather credit"],
      [seoul, "an empty present weather", change(city, now, () => " \n"), "sections, temperature"],
      [seoul, "empty sources", change(city, sources, () => " \n"), "sections, weather credit"],
      [seoul, "an empty forecast", change(city, hourly, () => ""), "sections"],
      [seoul, "no heading of the present weather", change(city, now, (body) => body.replace(heading, "")), "sections"],
      [seoul, "an empty heading of the present weather", change(city, now, (body) => body.replace(heading, "<h2> </h2>")), "sections"],
      [seoul, "the heading of the present weather in front of its section", change(city.replace('<section class="city-now">', '<h2>현재 날씨</h2><section class="city-now">'), now, (body) => body.replace(heading, "")), "sections"],
      [seoul, "no heading of the sources", change(city, sources, (body) => body.replace(heading, "")), "sections"],
      [seoul, "only headings", change(change(city, now, (body) => body.match(heading)![0]), sources, (body) => body.match(heading)![0]), "sections, temperature, weather credit"],
      [seoul, "two sections of the present weather", city.replace(now, "$&$&"), "sections, temperature"],
      ...["city-now", "city-sources", "city-hourly"].flatMap((name) => {
        const [empty, valid] = [`<section class="${name}"></section>`, city.match(new RegExp(`<section class="${name}">[\\s\\S]*?</section>`))![0]];
        return ([["in front of", empty + valid], ["behind", valid + empty]] as const).map(([place, both]): [string, string, string, string] =>
          [seoul, `an empty second ${name} ${place} the valid one`, city.replace(valid, both), "sections"]);
      }),
      [seoul, "no section of the present weather", city.replace(now, ""), "sections, temperature"],
      [seoul, "no section of the sources", city.replace(sources, ""), "sections, weather credit"],
      [seoul, "only a heading in the present weather and text behind it", change(city, now, (body) => body.match(heading)![0]).replace(/ *<section class="city-(?:hourly|daily)">[\s\S]*?<\/section>\n/g, ""), "sections, temperature"],
      [seoul, "the temperature behind its section", city.replace(temperature, "").replace(now, '$&<p class="city-temperature">21°C</p>'), "temperature"],
      [seoul, "the weather credit behind its section", change(city, sources, (body) => body.replace(credit, "")).replace(sources, `$&${city.match(sources)![2].match(credit)![0]}`), "weather credit"],
      [seoul, "no temperature", city.replace(temperature, ""), "temperature"],
      [seoul, "an empty temperature", degrees(""), "temperature"],
      [seoul, "a dash as its temperature", degrees("-"), "temperature"],
      [seoul, "a unit without a number", degrees("°C"), "temperature"],
      [seoul, "a number without a unit", degrees("21"), "temperature"],
      [seoul, "the unit of another country", degrees("21°F"), "temperature"],
      [newYork, "the unit of another country", page.replace(/(<p class="city-temperature"><strong>[^<]*)°F/, "$1°C"), "temperature"],
      [seoul, "words as its temperature", degrees("NaN°C"), "temperature"],
      [seoul, "a feels-like temperature only", degrees("").replace("<dd>", "<dd>21°C "), "temperature"],
      [seoul, "the temperature in front of its section", city.replace(temperature, "").replace('<section class="city-now">', '<p class="city-temperature">21°C</p><section class="city-now">'), "temperature"],
      [seoul, "no weather credit", change(city, sources, (body) => body.replace(credit, "")), "weather credit"],
      [seoul, "a weather credit with another link", change(city, sources, (body) => body.replace(/href="[^"]*"/, 'href="https://example.invalid/"')), "weather credit"],
      [seoul, "a weather credit with another text", change(city, sources, (body) => body.replace(credit, (link) => link.replace(/>[^<]*</, ">Weather<"))), "weather credit"],
      [newYork, "a weather credit without its text", page.replace("Weather Data Provided by Visual Crossing", ""), "weather credit"],
      [seoul, "the weather credit in front of its section", change(city, sources, (body) => body.replace(credit, "")).replace('<section class="city-sources">', `${city.match(sources)![2].match(credit)![0]}<section class="city-sources">`), "weather credit"],
      [seoul, "the weather credit in a comment", change(city, sources, (body) => body.replace(credit, "<!-- $& -->")), "weather credit"],
    ])("fails for %s with %s, also in a trial and when it is old", async (path, _name, html, parts) => {
      expect(html).not.toBe(htmlOf(path));
      for (const options of [{}, { exceptions: ["seoul", "new-york"] }, { now: () => observed + 6 * 3_600_000 + 1, exceptions: cities.map(({ slug }) => slug) }]) {
        const report = await check({ [path]: reply(html) }, options);
        expect(report).toMatchObject({ result: "failed", failures: [`${path}: is not a complete page: ${parts}`] });
      }
    });

    it("takes every temperature the generator can write, and either weather credit whatever the country", async () => {
      for (const text of ["-3.5°C", "\u22123.5°C", "-3,5°C", "0°C", "7.3°C", "41°C"]) {
        expect((await check({ [seoul]: reply(degrees(text)) })).failures, text).toEqual([]);
      }
      expect((await check({ [newYork]: reply(page.replace(/(<p class="city-temperature"><strong>)[^<]*/, "$1104°F")) })).failures).toEqual([]);
      const other = change(city, sources, (body) => body.replace(credit, '<a lang="en" href="https://www.visualcrossing.com/">Weather Data Provided by Visual Crossing</a>'));
      expect(other).not.toBe(city);
      expect((await check({ [seoul]: reply(other) })).failures).toEqual([]);
    });

    it("takes other prose, an earlier request and a page without forecasts as complete", async () => {
      const prose = help.replace(/(<main[\s\S]*?<p[^>]*>)[^<]*/, "$1Other words.");
      const partial = city.replace(/ *<section class="city-(?:hourly|daily)">[\s\S]*?<\/section>\n/g, "").replace(/ data-request="[^"]*"/, ` data-request="${"0".repeat(64)}"`);
      expect(prose).not.toBe(help);
      expect(partial.match(/<h2/g)).toHaveLength(2);
      expect(await check({ "/en/help/": reply(prose), [seoul]: reply(partial) })).toMatchObject({ result: "passed", failures: [] });
    });
  });

  it("gives up on an answer that does not come or does not end", async () => {
    for (const answer of [() => new Promise<Response>(() => undefined), () => new Response(new ReadableStream({ start: (stream) => stream.enqueue(new Uint8Array(1)) }), { headers: { "Content-Type": "text/html; charset=utf-8" } })]) {
      const report = await check({ "/en/help/": answer }, { timeoutMs: 20 });
      expect(report.failures).toEqual(["/en/help/: no answer in time"]);
    }
  });

  it.each([
    [90 * 60_000, "passed", 0], [90 * 60_000 + 1, "passed", 62], [6 * 3_600_000, "passed", 62], [6 * 3_600_000 + 1, "failed", 62],
  ] as const)("at an age of %i ms the result is %s with %i late pages", async (age, result, late) => {
    const report = await check({}, { now: () => observed + age });
    expect([report.result, report.late.length]).toEqual([result, late]);
    if (result === "failed") expect(report.failures).toHaveLength(62);
  });

  it("allows a time ten minutes ahead and not more", async () => {
    expect((await check({}, { now: () => observed - 600_000 })).result).toBe("passed");
    expect((await check({}, { now: () => observed - 600_001 })).failures).toHaveLength(62);
  });

  it("follows the policy for air", async () => {
    const page = buildSite({ ...testSources(), providers: [cityProvider([cityOf("seoul")], viewsOf([[cityOf("seoul"), answerFor(cityOf("seoul"), "airkorea")]], syntheticPolicy), syntheticPolicy)] })
      .get("ko/weather/seoul/index.html")!;
    expect((await check({ [seoul]: reply(page) })).text).toContain("not selected");
    expect((await check({ [seoul]: reply(page) }, { policy: syntheticPolicy })).result).toBe("passed");
  });
});

describe("a named exception", () => {
  const down = { ...listing(withoutSeoul), [seoul]: reply("", { status: 403 }) };

  it("gives a trial and never a pass", async () => {
    const report = await check(down, { exceptions: ["seoul"] });
    expect(report).toMatchObject({ result: "trial", failures: [] });
    expect(report.excepted).toEqual([`${seoul}: missing in the sitemap`, `${seoul}: answered 403`]);
    expect((await check({}, { exceptions: ["seoul"] })).result).toBe("trial");
  });

  /** The index of a run that left Seoul out. */
  const unlinked = { "/ko/weather/": reply(htmlOf("/ko/weather/").replace(/ *<li><a href="\/ko\/weather\/seoul\/">.*<\/li>\n/, "")) };

  it.each([403, 404])("covers a page that answers %i, is out of the sitemap and is not in the index", async (status) => {
    const report = await check({ ...down, ...unlinked, [seoul]: reply("", { status }) }, { exceptions: ["seoul"] });
    expect(report).toMatchObject({ result: "trial", failures: [], excepted: [`${seoul}: missing in the sitemap`, `${seoul}: answered ${status}`] });
    expect((await check({ ...down, ...unlinked }, { exceptions: ["busan"] })).failures).toHaveLength(3);
  });

  const old = { now: () => observed + 6 * 3_600_000 + 1, exceptions: cities.map(({ slug }) => slug) };
  it("covers an old page", async () => {
    const report = await check({ ...listing(withoutSeoul), ...unlinked }, old);
    expect(report).toMatchObject({ result: "trial", failures: [] });
    expect(report.excepted).toHaveLength(63);
  });

  const page = htmlOf(seoul);
  it.each<[string, Reply, string]>([
    ["a redirect", reply("", { status: 301, headers: { Location: "/" } }), "answered 301"],
    ["a server error", reply("", { status: 500 }), "answered 500"],
    ["another status of a missing page", reply("", { status: 410 }), "answered 410"],
    ["another type", reply(page, { type: "application/octet-stream" }), "is not HTML"],
    ["broken text", reply(Buffer.from([0xff, 0xfe])), "UTF-8"],
    ["too many bytes", reply("x".repeat(2_000_001)), "too large"],
    ["no answer", () => Promise.reject(new Error("x")), "no answer"],
    ["the page of another city", reply(htmlOf("/ko/weather/busan/")), "heading"],
    ["the page of another city under its heading", reply(htmlOf("/ko/weather/busan/").replace(/<h1>[^<]*/, "<h1>서울 날씨")), "complete page"],
    ["a bare heading", reply("<h1>서울 날씨</h1>"), "complete page"],
    ["no time", reply(page.replace("data-weather", "data-x")), "weather time"],
    ["a repeated time mark", reply(page.replace("data-weather", "data-weather data-weather")), "weather time"],
    ["a time ahead", reply(page.replace(/data-weather datetime="[^"]*"/, 'data-weather datetime="2026-12-24T09:00:00+09:00"')), "ahead"],
    ["a noindex directive", reply(page.replace("<head>", '<head><meta name="robots" content="noindex">')), "says noindex"],
    ["air", reply(page.replace("<h1>", "<p>PM10 31</p><h1>")), "may not stay public"],
    ["an ad script", reply(page.replace("<h1>", "<script>adsbygoogle</script><h1>")), "ad script"],
  ])("does not cover %s, whether the page is current, unlisted or old", async (_name, answer, reason) => {
    for (const [changes, options] of [[{}, { exceptions: ["seoul"] }], [{ ...listing(withoutSeoul), ...unlinked }, { exceptions: ["seoul"] }], [listing(withoutSeoul), old]] as const) {
      const report = await check({ ...changes, [seoul]: answer }, options);
      expect(report.result).toBe("failed");
      expect(report.failures.length).toBeGreaterThan(0);
      for (const failure of report.failures) expect(failure).toContain(`${seoul}: `);
      expect(report.text).toContain(reason);
    }
  });

  it("does not cover air whose credit differs from the permission", async () => {
    const withAir = buildSite({ ...testSources(), providers: [cityProvider([cityOf("seoul")], viewsOf([[cityOf("seoul"), answerFor(cityOf("seoul"), "airkorea")]], syntheticPolicy), syntheticPolicy)] })
      .get("ko/weather/seoul/index.html")!;
    const policy = { ...syntheticPolicy, air: { KR: { ...syntheticPolicy.air.KR, credit: "Another credit" } } };
    const report = await check({ [seoul]: reply(withAir) }, { policy, exceptions: ["seoul"] });
    expect(report.result).toBe("failed");
    expect(report.text).toContain("may not stay public: its content differs from its permission");
  });

  const ad = '<!doctype html><html><head><script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script></head><body>secret text</body></html>';
  it.each<[string, string | Buffer, string]>([
    ["HTML", ad, "text/html; charset=utf-8"],
    ["HTML without a charset", ad, "text/html"],
    ["HTML in capitals", ad.replaceAll("adsbygoogle", "AdsByGoogle").replace("googlesyndication", "GOOGLESYNDICATION"), "Text/HTML; charset=UTF-8"],
    ["a body without a type", ad, ""],
    ["XML", ad, "application/xml"],
    ["HTML that is not UTF-8", Buffer.concat([Buffer.from([0xff]), Buffer.from(ad)]), "text/html; charset=euc-kr"],
    ["HTML in UTF-16", Buffer.from(ad, "utf16le"), "text/html; charset=utf-16"],
    ["HTML with the script at its end", " ".repeat(2_000_000 - ad.length) + ad, "text/html"],
  ])("does not cover an ad script in a missing page of %s", async (_name, body, type) => {
    for (const status of [403, 404]) {
      const answers = { ...listing(withoutSeoul), ...unlinked, [seoul]: reply(body, { status, type }) };
      const report = await check(answers, { exceptions: ["seoul"] });
      expect(report).toMatchObject({ result: "failed", failures: [`${seoul}: has an ad script`], excepted: [`${seoul}: missing in the sitemap`, `${seoul}: answered ${status}`] });
      expect(report.requested).toHaveLength(158);
      expect(reportLines(report).join()).not.toContain("secret");
      expect((await check({ [seoul]: reply(body, { status, type }) })).failures).toEqual([`${seoul}: has an ad script`, `${seoul}: answered ${status}`]);
    }
  });

  it("does not cover a missing page whose body cannot be read to its end", async () => {
    const endless = () => new Response(new ReadableStream({ start: (stream) => stream.enqueue(new Uint8Array(1)) }), { status: 404 });
    const broken = () => new Response(new ReadableStream({ start: (stream) => stream.error(new Error("secret socket text")) }), { status: 404 });
    for (const [answer, reason] of [[reply(" ".repeat(2_000_001), { status: 404 }), "is too large"], [endless, "no answer in time"], [broken, "no answer"]] as const) {
      const report = await check({ [seoul]: answer }, { exceptions: ["seoul"], timeoutMs: 200 });
      expect(report).toMatchObject({ result: "failed", failures: [`${seoul}: ${reason}`], excepted: [] });
    }
  });

  it("covers a missing page with a clean body: the error of the bucket, the not-found page or nothing", async () => {
    const error = '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>';
    for (const answer of [reply(error, { status: 403, type: "application/xml" }), reply(htmlOf("/404.html"), { status: 404 }), reply(htmlOf("/404.html"), { status: 404, type: "text/html" }), () => new Response(null, { status: 404 })]) {
      const report = await check({ ...listing(withoutSeoul), ...unlinked, [seoul]: answer }, { exceptions: ["seoul"] });
      expect(report).toMatchObject({ result: "trial", failures: [] });
      expect(report.excepted).toHaveLength(2);
    }
  });

  it("covers neither another city, air nor an ad script", async () => {
    expect((await check(down, { exceptions: ["busan"] })).result).toBe("failed");
    expect((await check({ [seoul]: reply(htmlOf(seoul).replace("<h1>", "<p>PM10 31</p><h1>")) }, { exceptions: ["seoul"] })).result).toBe("failed");
    expect((await check({ [seoul]: reply(htmlOf(seoul).replace("<h1>", "<script>adsbygoogle</script><h1>")) }, { exceptions: ["seoul"] })).result).toBe("failed");
  });

  it("has to name a city of the list", async () => {
    await expect(check({}, { exceptions: ["atlantis"] })).rejects.toThrow("atlantis");
    expect(liveArguments([])).toEqual([]);
    expect(liveArguments(["--trial-without", "seoul,busan"])).toEqual(["seoul", "busan"]);
    for (const wrong of [["--trial-without"], ["--trial-without", ""], ["--origin", "http://localhost"], ["seoul"], ["--trial-without", "seoul", "x"]]) expect(() => liveArguments(wrong), wrong.join(" ")).toThrow("Usage");
  });
});

describe("the report", () => {
  it("names a trial as no pass and prints no control character of the public site", async () => {
    expect(reportLines(await check()).at(-1)).toBe("PASSED: 0 failures, 0 excepted, 0 late");
    expect(reportLines(await check({}, { exceptions: ["seoul"] })).at(-1)).toBe("TRIAL ONLY, not a pass: 0 failures, 0 excepted, 0 late");
    const lines = reportLines(await check(listing((xml) => xml.replace("</urlset>", `${entry("\u001b[2Jhttps://example.invalid/")}</urlset>`)), { now: () => observed + 2 * 3_600_000 }));
    expect(lines[0]).toMatch(/^FAIL \/sitemap\.xml: /);
    expect(lines.join("")).not.toContain("\u001b");
    expect(lines).toContain(`LATE ${seoul} is over 90 minutes old`);
    expect(lines.at(-1)).toBe("FAILED: 1 failures, 0 excepted, 62 late");
  });
});
