import type { Language } from "./i18n";

/*
 * The privacy policy the WebApp links to (#3277 CP-4, CP-8). The pages are `client/fastlane/privacy/privacy*.html`,
 * published by hand to `todayweather.ai/mobile/`. Korean, English and Japanese are published today; every other UI
 * language links to the English page. The link opens the WebApp section (`id="webapp"`). `web/test/privacy-policy.test.ts`
 * checks that each language's link names a page in the repository with that section.
 */

const POLICY_ORIGIN = "https://todayweather.ai/mobile/";
/** The published policy page of each language that has one. */
export const POLICY_PAGES: Partial<Record<Language, string>> = {
  ko: "privacy.html",
  en: "privacy.en.html",
  ja: "privacy.ja.html",
};
/** The WebApp section's ID on every policy page. */
export const WEBAPP_SECTION = "webapp";

export const policyUrl = (language: Language) =>
  `${POLICY_ORIGIN}${POLICY_PAGES[language] ?? POLICY_PAGES.en}#${WEBAPP_SECTION}`;

/** Google's page where a reader turns off personalized ads (AdSense required content, answer 1348695). */
export const GOOGLE_ADS_SETTINGS = "https://adssettings.google.com/";
