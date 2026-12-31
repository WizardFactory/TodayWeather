import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { build } from "vite";
// @ts-expect-error JavaScript module shared with the release tools
import * as csp from "../../scripts/web-csp.mjs";

// #3459 SC-7: the real WebApp build keeps the shell's <noscript> block, byte
// for byte, in the ad-free and the fixture-ads document.
export const BLOCK =
  '<noscript><div class="noscript"><h1>오늘날씨</h1><p>어제 같은 시간과 비교한 오늘의 날씨를 시간별 예보, 미세먼지와 함께 보여 주는 서비스입니다.</p><ul><li><a href="https://todayweather.ai/">오늘날씨 소개</a></li><li><a href="https://todayweather.ai/ko/weather/">도시별 날씨 보기</a></li></ul></div></noscript>';

/** The document's <noscript> markup problems; empty when it is exactly BLOCK in place. */
export function noscriptProblems(html: string): string[] {
  const problems: string[] = [];
  const count = html.match(/<noscript\b/gi)?.length ?? 0;
  if (count !== 1) problems.push(`expected one <noscript>, found ${count}`);
  const start = html.search(/<body\b[^>]*>/i);
  const body = html.match(/<body\b[^>]*>/i)?.[0] ?? "";
  const rest = start < 0 ? "" : html.slice(start + body.length);
  if (!rest.startsWith(BLOCK + '<div id="root">'))
    problems.push("the block is not exactly BLOCK right after <body>, before #root");
  return problems;
}

const web = fileURLToPath(new URL("..", import.meta.url));
const fixture = JSON.parse(
  readFileSync(new URL("../e2e/ads-fixture.json", import.meta.url), "utf8"),
);

async function indexHtml(client: string, units: string): Promise<string> {
  vi.stubEnv("VITE_ADSENSE_CLIENT", client);
  vi.stubEnv("VITE_ADSENSE_UNITS", units);
  const result = await build({
    root: web,
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    logLevel: "silent",
    build: { write: false },
  });
  const outputs = (Array.isArray(result) ? result : [result as never]).flatMap(
    (r: { output: { fileName: string; source?: unknown }[] }) => r.output,
  );
  const index = outputs.find((o) => o.fileName === "index.html");
  return String(index?.source);
}

afterEach(() => vi.unstubAllEnvs());

describe("WebApp <noscript> block (#3459)", () => {
  const cases = [
    ["ad-free", "", ""],
    ["ads", fixture.client, JSON.stringify(fixture.units)],
  ] as const;
  for (const [kind, client, units] of cases)
    it(`is exactly the fixed block in the built ${kind} document`, async () => {
      const html = await indexHtml(client, units);
      expect(csp.readDocument(html)).toMatchObject({ kind, problems: [] });
      expect(noscriptProblems(html)).toEqual([]);
      expect(html.match(/<noscript\b[\s\S]*?<\/noscript>/i)?.[0]).toBe(BLOCK);
      expect(BLOCK).not.toMatch(
        /<script|\sstyle\s*=|<style|http-equiv|content-security-policy/i,
      );
    }, 20000);

  it("rejects a commented-out, altered or duplicated block", () => {
    const doc = `<html><body>${BLOCK}<div id="root"></div></body></html>`;
    expect(noscriptProblems(doc)).toEqual([]);
    const city = '<a href="https://todayweather.ai/ko/weather/">도시별 날씨 보기</a>';
    for (const bad of [
      doc.replace(city, `<!--${city}-->`),
      doc.replace("/ko/weather/", "/ko/weather"),
      doc.replace("<p>", '<p style = "display:none">'),
      doc.replace(BLOCK, BLOCK + BLOCK),
      doc.replace(BLOCK, ""),
      doc.replace('<div id="root">', BLOCK.replace("<noscript>", "<noscript hidden>") + '<div id="root">').replace(BLOCK, ""),
    ])
      expect(noscriptProblems(bad), bad).not.toEqual([]);
  });
});
