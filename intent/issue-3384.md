# Restore AirKorea 608×772 hourly dust forecasts in server1 (#3384)

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `intent` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 1 (`e5bd3486d27bcd5f29fc4757375eae8e03bb892f`) |
| Source / authority | [Issue #3384](https://github.com/WizardFactory/TodayWeather/issues/3384); AK directive (`1번 유지`, `진행 premerge까지`, `planning and breakdown`) on 2026-12-09 |
| Consumed inputs | `reports/sdlc/issue-3384/triage.md`, `docs/operations/airkorea-image-forecast.md`, `server/lib/airkoreaImageLayout.js` |
| Acceptance criteria | `AC1`, `AC2`, `AC3`, `AC4`, `AC5`, `AC6` |
| Candidate / base | `e5bd3486d27bcd5f29fc4757375eae8e03bb892f` |
| Status / decision | complete / `PROCEED` |
| Reason / evidence / next action | Scope, exclusions, and acceptance criteria are settled; advance to `investigation` and `spec` |
| Issue update assessment | No useful new information before characterization/PR; issue stays open via `Refs #3384` |

## Problem and Context

Starting at the `2026-12-01/05` KST cycle, public AirKorea NIER 09km PM10 and PM2.5 `2days.ani.gif` animations changed from `820×820` (vertical 36-band legend at `x=680`) to `608×772` (title strip above map, horizontal gradient legend in a bottom-right box inside the map, and wind-arrow/boundary overlays over the concentration field). `server1` (`server/`) rejects every pair as `INVALID_IMAGE` (`ImgParser> Unsupported AirKorea image layout`), leaving new image-derived hourly forecasts uncollected.

## Outcome and Observable Acceptance Criteria

- **AC1 (All 4 cycles decoded & dated):** `server1` decodes characterized `608×772` PM10 and PM2.5 GIFs from all four six-hour cycles (`05`, `11`, `17`, `23`) with independent frame counts, preserving every frame with exact KST `dataTime` strings (`cycle + 1` hour start) and UTC BSON `date` instants across timezones and calendar rollovers, producing grade-consistent nonnegative concentrations and valid AirKorea AQI grades.
- **AC2 (Geodetic calibration & overrides):** Geographic mapping is checked against ≥10 identifiable map features (including coastline points, cities, and Jeju/islands) within the stated characterization tolerance (RMSE ≤ 2.5 px, max ≤ 4.0 px) under default NIER LCC calibration, while explicit `AIRKOREA_KOREA_IMAGE_*` overrides and the explicit `820×820` profile remain honored and validated.
- **AC3 (Overlay & boundary isolation):** Wind arrows, coastlines, provincial boundaries, anti-aliased dark halos, and the bottom-right legend box do not produce spurious high values: affected pixels resolve to the surrounding clean concentration band or are omitted (`undefined`).
- **AC4 (Fail-closed rejection & consecutive-failure visibility):** Unsupported layouts, malformed/shifted/corrupted legends (on any frame including the final frame), out-of-bounds calibrations, or invalid/missing pollutant paths are rejected before any station write (`0` rows written), and parser logs record observed vs configured layout dimensions/reasons plus an explicit alert on ≥2 consecutive `INVALID_IMAGE` failures.
- **AC5 (Maintained documentation, evidence & diagram):** `docs/operations/airkorea-image-forecast.md` (including private host calibration rollout notes), `docs/operations/private-inputs.md` (`llm-keys` table update without secrets), `docs/architecture/weather-collection.md`, `docs/evidence/tasks/issue-3384/characterization.md` (including GIF hashes, landmark errors, smoke results, and GPT-6.2 Astra vs Claude Fable 5.2 vision evaluation with Gemini 429 limitation), `server/test/offline/README.md`, and the regenerated/visually verified `weather-collection` Archify diagram are updated and pass artifact-policy checks.
- **AC6 (Pre-merge readiness without merge/deploy):** One coherent PR targeting `master` (`Refs #3384`) passes applicable offline CI (Node 16 and Node 22) and both required independent PR reviews (`codex/gpt-6.2-sol` high and `claude/claude-opus-5-5` high) with zero unresolved Required findings and `merge_authorized: false`.

## Scope, Exclusions, and Endpoint Authority

- **In scope:** `server/` AirKorea image layout, parser, config defaults, offline harness/tests/smoke, `intent/`/`specs/`/`plans/`, `docs/operations/`, `docs/architecture/` + Archify diagram, `docs/evidence/tasks/issue-3384/`.
- **Out of scope:** `server2/` (`#3385` tracked separately), KAQ defaults or `airForecastSource` client behavior, Gemini API billing/project migration/key rotation (`1번 유지`), PR merge, auto-merge, merge queue, production host modification, or live `/gather/*` execution.
- **Pre-merge endpoint contract:** Covers scoped code/test/doc edits, isolated offline tests and local-GIF smokes, scoped commit/push/PR/CI updates (`hwanjjang`), and evidence/review transfer with configured `openai/codex` (`codex/gpt-6.2-sol`) and `anthropic/claude` (`claude/claude-opus-5-5`) reviewers from author `google/antigravity`. Excludes credential values, permission changes, merge, and production actions. Issue `#3384` remains open (`Refs #3384`) until a separately authorized rollout verifies criterion 5 in production.
