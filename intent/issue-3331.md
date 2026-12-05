# Winter Glove Korean Landing (`#3331`) — Intent

Date: 2026-12-05
Authority: AK `/sdlc` delegation (2026-12-05), [Issue #3331](https://github.com/WizardFactory/TodayWeather/issues/3331), [Landing spec](../specs/landing.md).

## Problem and Context

The Korean landing page ([`landing/ko/index.html`](../landing/ko/index.html)) currently opens with an evergreen apparel prompt and a November (`11.17`, `11.5°`) hourly chart capture. For the December Korean winter campaign (#3331), visitors arriving from winter ad placements need the hero to open with the winter glove question — **“어제도 손이 시렸는데, 오늘은 장갑 챙길까?”** — supported by a cold-weather same-hour comparison chart while keeping evergreen reversion simple and consent-aware measurement intact.

## Desired Outcome and Acceptance Criteria

- **AC1 (Hero copy & winter hourly chart)**: `landing/ko/index.html` opens with `“어제도 손이 시렸는데, 오늘은 장갑 챙길까?”`, supporting line `“어제 같은 시각과 오늘 아침 기온을 나란히 보세요.”`, and an authentic sub-zero winter TodayWeather hourly capture (`landing/assets/winter-hourly.webp`) showing both temperature series, hour labels, and legend clearly on mobile; `landing/assets/ios-hourly.webp` and `og:image` stay evergreen for seasonal reversion and `web/index.html` link-preview parity.
- **AC2 (Actions, consent & campaign UTM allowlist)**: Existing primary CTA (`https://link.todayweather.ai/open`), Seoul chart link (`https://link.todayweather.ai/place/seoul`), store links (`pt=117919046&ct=landing`, Google Play UTM), and explicit opt-in GA4 behavior (#3288) stay unchanged; `landing/assets/landing-analytics.js` additionally preserves `utm_campaign=winter_2026_12` and `utm_content=gloves|daycare|snow` while stripping unreviewed parameters.
- **AC3 (Font subset, responsive layout, themes & zoom)**: Re-subset `landing/assets/landing-sans.woff2` covers every rendered glyph; browser verification passes across 360 px, 390 px, and 1280 px viewports (light and dark mode) and at 200% zoom with zero horizontal overflow, zero clipping, and visible CTAs.
- **AC4 (Verification, packaging dry-run & operational docs)**: `npm run test:landing`, `node --test landing/tests/analytics.test.mjs`, `vitest run web/test/link-preview.test.ts`, `python3 scripts/check-artifact-policy.py --staged`, and `landing/src/analytics/render.mjs` dry-run packaging pass; `landing/README.md` records winter capture provenance, seasonal reversion steps, and deployment/rollback readiness.

## Scope and Exclusions

- **In scope**: `landing/ko/index.html`, `landing/assets/winter-hourly.webp`, `landing/assets/landing-sans.woff2`, `landing/assets/landing-analytics.js`, `landing/tests/analytics.test.mjs`, `scripts/verification/landing-page.test.mjs`, `landing/README.md`, and SDLC intent/spec/plan/documentation updates.
- **Out of scope**: Merging to `master`, running production S3/CloudFront deployment, changing `og:image` or `web/index.html` previews, changing consent defaults, or tracking private campaign budgets/accounts in this public repository.

## Task Mode and Authority (`pre-merge`)

- **Mode / Endpoint**: `implementation` / `pre-merge` on branch `feat/3331-winter-glove-landing` against `WizardFactory/TodayWeather` `master`.
- **Authorized actions**: Scoped implementation, TDD/smoke verification, local browser verification, packaging dry-run, commits, push, PR creation/updates, CI reads, independent PR review, and fixes.
- **Prohibited actions**: Merging PR, enabling auto-merge/merge-queue, production S3/CloudFront writes, credential transfers, or publishing private operational data.
- **Authorized accounts/providers**: Builder `antigravity` (`gemini-pro-orchestrator-neon`); independent PR reviewers `codex` (`gpt-6.2-astra`, effort `high`) and fallback `claude` (`claude-opus-5-5`, effort `high`), plus optional `grok` (`grok-4.7`, effort `high`).
