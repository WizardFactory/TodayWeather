import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error JavaScript module shared with the release tools
import * as csp from "../../scripts/web-csp.mjs";
import { applyDocumentPolicy } from "../vite.config";

// #3459 SC-7: the shell's <noscript> block survives the real document-policy
// transform for both build kinds.
const API = csp.API_ORIGIN as string;
const source = readFileSync(new URL("../index.html", import.meta.url), "utf8");
// Vite adds `crossorigin` to the entry module tag when it builds the shell.
const built = source.replace(
  '<script type="module" src="/src/main.tsx"></script>',
  '<script type="module" crossorigin src="/assets/index-abc.js"></script>',
);

describe("WebApp <noscript> block (#3459)", () => {
  for (const kind of ["ad-free", "ads"] as const) {
    it(`keeps one valid block in the ${kind} document`, () => {
      expect(built).not.toBe(source);
      const html = applyDocumentPolicy(built, API, undefined, kind);
      expect(csp.readDocument(html)).toMatchObject({ kind, problems: [] });
      const blocks = html.match(/<noscript\b[\s\S]*?<\/noscript>/gi) ?? [];
      expect(html.match(/<noscript\b/gi)).toHaveLength(1);
      expect(blocks).toHaveLength(1);
      const block = blocks[0];
      expect(block).toContain("<h1>오늘날씨</h1>");
      expect(block).toContain(
        "어제 같은 시간과 비교한 오늘의 날씨를 시간별 예보, 미세먼지와 함께 보여 주는 서비스입니다.",
      );
      expect(block).toContain('<a href="https://todayweather.ai/">');
      expect(block).toContain('<a href="https://todayweather.ai/ko/weather/">');
      expect(block).not.toMatch(
        /<script|style=|<style|http-equiv|content-security-policy/i,
      );
      expect(html).toContain('<body><noscript>');
      expect(html.indexOf("</noscript>")).toBeLessThan(
        html.indexOf('<div id="root">'),
      );
    });
  }
});
