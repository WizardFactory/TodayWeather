/**
 * The artifact directory the browser tests run against (#3277 build table): web/dist by default, another directory
 * through WEB_E2E_DIST (the fixture ads build web/dist-ads-fixture, the ad-free test build web/dist-adfree, or an ads
 * candidate in web/dist). `playwright.config.ts` serves it and chooses the suite by its release.json `ads`.
 */
export const DIST = process.env.WEB_E2E_DIST ?? "web/dist";
