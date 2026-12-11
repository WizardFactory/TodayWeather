import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES } from "../src/i18n";
import { policyUrl } from "../src/privacy-policy";

describe("CP-8 privacy policy links", () => {
  it.each(LANGUAGES)("%s points to the WebApp section of the corresponding published page", (lang) => {
    const url = new URL(policyUrl(lang));
    const expected = lang === "ko" ? "privacy.html" : lang === "ja" ? "privacy.ja.html" : "privacy.en.html";
    expect(url.origin).toBe("https://todayweather.ai");
    expect(url.pathname).toBe(`/mobile/${expected}`);
    expect(url.hash).toBe("#webapp");
    const page = readFileSync(new URL(`../../client/fastlane/privacy/${expected}`, import.meta.url), "utf8");
    expect(page).toMatch(/<section id="webapp">[\s\S]+?adssettings\.google\.com[\s\S]+?<\/section>/);
  });
});
