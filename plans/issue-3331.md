# Winter Glove Korean Landing (`#3331`) — Plan

Consumed inputs: [Intent](../intent/issue-3331.md) · [Specification](../specs/issue-3331.md) · `reports/sdlc/winter-landing-3331/investigation.md`.
Design stage: Skipped with rationale (no architecture, hosting boundary, or pipeline flow changes; seasonal hero copy, chart asset, and UTM enum extension within the existing static landing workspace).

## User Scenarios
Mapped in [`plans/issue-3331.scenarios.json`](issue-3331.scenarios.json) covering `AC1`–`AC4`.

## Files to Add or Change
- `landing/assets/winter-hourly.webp` (add): `720×486` WebP cropped from `docs/user/ios-app/screenshots/03-current-location.png` at `(0, 646)`. Keep `landing/assets/ios-hourly.webp` intact.
- `landing/ko/index.html` (edit): Update hero `<h1>`, `<p>`, and `<figure class="forecast">` reading/chart/alt for the `-1.1°` winter Seoul Myeongdong capture while preserving all CTAs, store links, `og:*` tags, and analytics markers.
- `landing/assets/landing-sans.woff2` (update): Regenerate via `scripts/landing-font-subset.py`.
- `landing/assets/landing-analytics.js` (edit): Allow `utm_campaign=winter_2026_12` and `utm_content=gloves|daycare|snow`.
- `landing/tests/analytics.test.mjs` & `scripts/verification/landing-page.test.mjs` (edit): Add TDD regression assertions for winter hero content, retained evergreen `ios-hourly.webp`, and winter UTM allowlist filtering.
- `landing/README.md` (edit): Record winter capture provenance, seasonal reversion steps, and packaging/deploy/rollback readiness.
- `docs/user/landing/winter-campaign-guide.md` & `docs/user/landing/winter-campaign-guide.pdf` (add): Concise maintained manual & visual check artifact satisfying `ux_ui_changed: true` manual requirements cleanly in tracked docs.

## Ordered Implementation Steps
1. **Test-Design & TDD Red**: Add focused assertions in `scripts/verification/landing-page.test.mjs` and `landing/tests/analytics.test.mjs`; run both to verify intended Red before changing `landing/ko/index.html` or `landing/assets/landing-analytics.js`.
2. **Build**: Add `landing/assets/winter-hourly.webp`, update `landing/ko/index.html` and `landing/assets/landing-analytics.js`, regenerate `landing/assets/landing-sans.woff2` via `scripts/landing-font-subset.py`, and update `landing/README.md` + maintained landing guide & rendered PDF.
3. **Green & Self-Verification**: Run `npm run test:landing`, `node --test landing/tests/analytics.test.mjs`, `npx vitest run web/test/link-preview.test.ts`, `landing/src/analytics/render.mjs` dry-run packaging, and Ego Lite browser checks across `360×800`, `390×844`, `1280×800` (light/dark) and `200%` zoom.
4. **Cleanup & Artifact Policy Check**: Remove disposable tmp files, verify `git diff`, stage intended files only, run `python3 scripts/check-artifact-policy.py --staged` and `python3 scripts/check-artifact-policy.py --range origin/master HEAD` after committing.
5. **Push, PR & Independent Review (`pre-merge`)**: Push `feat/3331-winter-glove-landing`, open PR against `master`, run independent review (`codex/gpt-6.2-astra` high + optional `grok/grok-4.7` high), address findings, verify CI, and complete SDLC `pre-merge` gate (`merge_authorized: false`).

## Risks, Rollback & Blast Radius
- **Blast radius**: Isolated to Korean static landing hero and analytics UTM allowlist; WebApp (`web/`), native apps, and backend untouched.
- **Riskiest part**: Missing glyphs in `landing-sans.woff2` or unallowlisted UTM parameters stripped on redirect. Both are covered by automated assertions (`landing-page.test.mjs`, `analytics.test.mjs`) and Ego Lite verification.
- **Seasonal reversion / rollback**: Restore `landing/ko/index.html` hero text and swap `winter-hourly.webp` back to `ios-hourly.webp`, rerun `scripts/landing-font-subset.py`, and redeploy via allowlist uploader or restore S3 `index.html` version ID.
