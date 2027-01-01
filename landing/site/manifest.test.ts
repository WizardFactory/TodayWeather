import { describe, expect, it } from "vitest";
import { createManifest, type PageEntry } from "./manifest.ts";

const lastmod = "2026-12-13T00:00:00Z";
const page = (address: string, kind: PageEntry["kind"], language: PageEntry["language"]): PageEntry => ({
  address, kind, language, title: "Title", description: "Description",
  lastmod: kind === "not-found" || kind === "city-index" ? null : lastmod,
  body: () => "",
});

describe("createManifest", () => {
  it("sorts addresses and pairs versions by kind and the address after the language", () => {
    const manifest = createManifest([
      page("/ko/help/", "help", "ko"),
      page("/ko/guide/uv-index/", "guide", "ko"),
      page("/en/about/", "about", "en"),
      page("/en/guide/uv-index/", "guide", "en"),
      page("/ja/guide/uv-index/", "guide", "ja"),
      page("/en/guide/wind/", "guide", "en"),
    ]);
    expect(manifest.pages.map((entry) => entry.address)).toEqual([
      "/en/about/", "/en/guide/uv-index/", "/en/guide/wind/",
      "/ja/guide/uv-index/", "/ko/guide/uv-index/", "/ko/help/",
    ]);
    expect(manifest.pages[1].alternates).toEqual([
      { language: "ko", address: "/ko/guide/uv-index/" },
      { language: "ja", address: "/ja/guide/uv-index/" },
    ]);
    expect(manifest.pages[4].alternates).toEqual([
      { language: "en", address: "/en/guide/uv-index/" },
      { language: "ja", address: "/ja/guide/uv-index/" },
    ]);
    for (const index of [0, 2, 5]) expect(manifest.pages[index].alternates).toEqual([]);
    for (const entry of manifest.pages) expect(entry).not.toHaveProperty("body");
  });

  it("gives city and not-found pages no versions and keeps the 404 lastmod null", () => {
    const manifest = createManifest([
      page("/ko/weather/seoul/", "city", "ko"), page("/404.html", "not-found", "en"),
      page("/en/weather/london/", "city", "en"),
    ]);
    expect(manifest.pages.map(({ alternates }) => alternates)).toEqual([[], [], []]);
    expect(manifest.pages[0].lastmod).toBeNull();
  });

  it("lists a city index without a date and leaves rendering data out", () => {
    const city: PageEntry = { ...page("/ko/weather/seoul/", "city", "ko"), main: { airSource: "none", request: "0a1b" } };
    const { pages } = createManifest([page("/ko/weather/", "city-index", "ko"), city]);
    expect(pages.map((entry) => entry.lastmod)).toEqual([null, lastmod]);
    for (const entry of pages) {
      expect(Object.keys(entry)).toEqual(["address", "kind", "language", "title", "description", "lastmod", "alternates"]);
    }
  });

  it.each([
    ["duplicate address", [page("/ko/help/", "help", "ko"), page("/ko/help/", "help", "ko")], /duplicate address/i],
    ["wrong address for its kind", [page("/ko/help/", "about", "ko")], /address/i],
    ["slug with uppercase", [page("/ko/weather/Seoul/", "city", "ko")], /address/i],
    ["slug too long", [page(`/ko/guide/${"a".repeat(65)}/`, "guide", "ko")], /address/i],
    ["missing trailing slash", [page("/ko/weather", "city-index", "ko")], /address/i],
    ["wrong language segment", [page("/ko/guide/", "guide-index", "en")], /language/i],
    ["non-English 404", [page("/404.html", "not-found", "ko")], /language/i],
    ["duplicate city slug", [page("/ko/weather/seoul/", "city", "ko"), page("/en/weather/seoul/", "city", "en")], /city slug/i],
    ["blank title", [{ ...page("/en/about/", "about", "en"), title: " " }], /title/i],
    ["empty description", [{ ...page("/en/about/", "about", "en"), description: "" }], /description/i],
    ["non-null 404 lastmod", [{ ...page("/404.html", "not-found", "en"), lastmod }], /lastmod/i],
    ["dated city index", [{ ...page("/ko/weather/", "city-index", "ko"), lastmod }], /lastmod/i],
    ["date without time", [{ ...page("/en/help/", "help", "en"), lastmod: "2026-12-13" }], /lastmod/i],
    ["calendar date rollover", [{ ...page("/en/help/", "help", "en"), lastmod: "2026-02-30T00:00:00Z" }], /lastmod/i],
    ["instant with trailing whitespace", [{ ...page("/en/help/", "help", "en"), lastmod: lastmod + "\n" }], /lastmod/i],
    ["several versions without English", [page("/ko/weather/", "city-index", "ko"), page("/ja/weather/", "city-index", "ja")], /English/i],
  ] as const)("rejects %s", (_name, entries, diagnostic) => {
    expect(() => createManifest(entries)).toThrow(diagnostic);
  });

  it.each([
    ["/en/weather/london/", "city"],
    ["/en/guide/", "guide-index"], ["/en/guide/wind/", "guide"],
    ["/en/help/", "help"], ["/en/about/", "about"], ["/en/updates/", "updates"],
  ] as const)("requires a lastmod instant for %s", (address, kind) => {
    expect(() => createManifest([{ ...page(address, kind, "en"), lastmod: null }])).toThrow(/lastmod/i);
  });
});
