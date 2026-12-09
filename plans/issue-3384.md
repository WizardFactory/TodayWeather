# Implementation and Pre-Merge Plan: Issue #3384

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `plan` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 4 (Unified JSON decoder, 3 canonical seed JSONs & S3 profile store) |
| Source / authority | `intent/issue-3384.md` (rev 3), `specs/issue-3384.md` (rev 3) |
| Consumed inputs | `intent/issue-3384.md`, `specs/issue-3384.md`, `reports/sdlc/issue-3384/investigation.md` |
| Acceptance criteria | `AC1`, `AC2`, `AC3`, `AC4`, `AC5`, `AC6` |
| Candidate / base | `e5bd3486d27bcd5f29fc4757375eae8e03bb892f` |
| Status / decision | complete / `PROCEED` |
| Reason / evidence / next action | Ordered task graph, single PR boundary, scenarios, and checks are ready; advance to `test-design` |
| Issue update assessment | Pending PR creation (`Refs #3384`) |

## PR Boundary and Integration Ownership

- **Single coherent PR** targeting `master` (`WizardFactory/TodayWeather`) from branch `fix/3384-airkorea-image-layout`.
- **Single integration owner:** Main coordinator owns SDLC state (`reports/sdlc/issue-3384/`), `.planning/2026-12-09-issue-3384/`, all code/test/doc edits, commit, PR creation, CI monitoring, and independent review coordination.
- **Strict boundary exclusions:** Zero `server2/` files (`#3385`), zero merges/auto-merge, zero live `/gather/*` calls or production writes.

## Ordered Slices (Critical Path: T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → T11)

1. **T1 (Done):** Live GIF characterization (12 GIFs, 6 manifests, 468 frames, 15-landmark LCC fit, overlay/halo audit, GPT-6.2 Astra vs Claude Fable 5.2 vision benchmark in ignored `reports/airkorea-3384/`).
2. **T2 (Active):** Complete SDLC state, PWF notebook, `intent/issue-3384.md`, `specs/issue-3384.md`, `plans/issue-3384.md`, `plans/issue-3384.scenarios.json`, `pre-merge-authority.json`.
3. **T3 (TDD Red):** Update `server/test/offline/airkorea-image-harness.js` and `server/test/offline/airkorea-image.test.js` with failing 608×772, overlay/halo, LCC landmark, explicit 820×820, and consecutive-failure log regressions; verify intended Red failures.
4. **T4 (Build):** Implement `608x772` + `820x820` layout profiles, 5-row averaged horizontal legend validation, 6-piece continuous curve value mapping, NIER LCC + override projection, 8-neighbor dark-overlay halo rejection + ring-median sampling, and consecutive `INVALID_IMAGE` alert logging across:
   - `server/config/config.js`
   - `server/lib/airkoreaImageLayout.js`
   - `server/lib/airkorea.finedust.image.parser.js`
   - Verify compatibility in `server/controllers/airkorea.dust.image.controller.js`.
5. **T5 (Verify & Smoke):** Confirm TDD Green (`airkorea-image.test.js` under `TZ=UTC` and `TZ=America/Los_Angeles`), full `npm --prefix server run test:offline` (baseline + `+400d` clock shift), `source-fingerprints.js --root .`, `air-forecast-fallback-smoke.js`, and update/run `server/test/offline/airkorea-image-smoke.js` across all 6 real-GIF manifests (`2026/12/08` 05/11/17/23, `2026/12/01/17`, `2026/11/30/23` rejected under default and green under explicit 820×820).
6. **T6 (Docs, Evidence & Archify):** Update `docs/operations/airkorea-image-forecast.md`, `docs/operations/private-inputs.md` (`llm-keys` table, zero secrets), `docs/architecture/weather-collection.md`, `server/test/offline/README.md`, `docs/evidence/tasks/issue-3384/characterization.md`; update `docs/architecture/diagrams/weather-collection.json` and regenerate/visually check `weather-collection.html` via Archify; finalize `build` and `self-verification` (`test-results.json`, `documentation.json`).
7. **T7 (Commit, Push, PR & CI):** Run `python3 scripts/check-artifact-policy.py --staged` and `git diff --cached --check`, commit (`Refs #3384`), run `--range origin/master..HEAD`, push, create PR to `master`, verify CI checks (`gateway-node16`, `gather-offline`, artifact policy) pass.
8. **T8 (Rounds 1–4 Independent PR Reviews & Corrections — Completed at `6419269b6`):** Resolved all 19 review findings (`CODEX-1`..`9`, `CLAUDE-1`..`4`, `R2-1`..`3`, `CLAUDE-R2-1`..`2`, `R3-1`) and verified `21/21` CI + dual `PASS` in Round 4.
9. **T9 (Rounds 5–6 Extension — 3-Size Native + Fail-Closed Vision LLM Harness & Hardening):**
   - Extracted and verified 2017 historical `820×830` GIFs (`a1bf0a18b:server/image_pm10.gif` and `image_pm25.gif`) into `reports/airkorea-3384/gifs-830/`, added 3-size matching (`608×772`, `820×820`, `820×830`) + explicit `AIRKOREA_KOREA_IMAGE_SIZE_*` lock, pure-JS PNG encoder (`airkoreaPngEncoder.js`), Korean coastline data/calibrator (`airkoreaCoastlineData.js`, `airkoreaCoastlineCalibrator.js`), deterministic refiner (`airkoreaLayoutRefiner.js`), multi-provider Vision LLM calibrator (`airkoreaLlmCalibrator.js`), and hardened LUT parity, coastline transform drift, header ink change, unlocked geometry locks, single-flight waiter validation, callback ordering, and live 24/24 harness parity gates.
10. **T10 (Round-7 Unification — Canonical Seed JSONs, Unified JSON Decoder & S3 Profile Store):**
   - Extended Draft 2020-12 `docs/reference/airkorea-layout-profile.schema.json` (`bandSampling`, per-segment `maxFlatRunLimit`/`curveTolerance`, `bands[].values`, top-level `validation`), authored the three tracked seed JSONs (`server/data/airkorea-layouts/{608x772-ANY,820x820-ANY,820x830-ANY}.json`), and unified `server/lib/airkoreaImageLayout.js` + `airkoreaLayoutRefiner.js` so built-in seeds and dynamic S3/local/LLM profiles execute identically through `validateAndExtractDynamicProfile()` and `stationFromProfile()` (supporting both `continuous` LUT and `discrete` bands with non-seed security guards preventing `profile.validation` gate relaxation).
   - Implemented `server/lib/airkoreaLayoutStore.js` (memory TTL cache + atomic local disk cache + optional lazy `aws-sdk` S3 GET/PUT with SSE `AES256`, `application/json`, no ACL, secret redaction, transient GET fallback, same-size non-builtin S3/cache overrides with `0` LLM calls, and callbacks strictly outside `try/catch`) and CLI tool `server/scripts/airkorea-layout-sync.js`.
   - Verified across Node 16 (`get-pixels` & `aws-sdk` both absent), Node 22 (`run.js` baseline & `+400d`), and Node 24 (`TZ=UTC` / `TZ=America/Los_Angeles`, 60/60 + 9/9 PASS), all 8 real-GIF smokes, 24/24 live 3-provider × 4-format harness runs, live AWS S3 upload & SHA-256/`assert.deepEqual` 6-case readback parity on `tw-server2-141248341265-apne2/airkorea-layouts/v1/`, refreshed docs + Archify diagram, push to PR `#3391`, 21/21 CI green, and Round-7 dual independent PR reviews (`codex/gpt-6.2-sol` high + `claude/claude-opus-5-5` high).
11. **T11 (Pre-Merge Readiness):** Confirm PR `#3391` open/unmerged, `autoMergeRequest == null`, `mergeQueueEntry == null`, all checks + Round-7 reviews green on exact head/base; finalize completion receipt (`merge_authorized: false`); post final merge-ready summary on PR; clean temp dirs and report in Korean to AK.

## User Scenarios Mapping

Canonical scenarios live in [`plans/issue-3384.scenarios.json`](issue-3384.scenarios.json):
- **US1 (`AC1`):** Gather operator decodes all four 608×772 cycles (05/11/17/23) with variable frame counts, exact KST/UTC dates, and valid AQI grades (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US2 (`AC2`, `AC3`):** Station extraction across coastline/island/urban coordinates uses NIER LCC within 2.5 px RMSE and avoids dark-gray wind arrows, coastlines, halos, and legend box (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US3 (`AC2`, `AC4`):** Under default config all three characterized sizes (`608×772`, `820×820`, `820×830`) auto-match cleanly, explicit `AIRKOREA_KOREA_IMAGE_*` coordinate/map overrides remain honored, and explicit `AIRKOREA_KOREA_IMAGE_SIZE_*` (or non-default `size`) locks canvas and rejects mismatches (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US4 (`AC4`):** Malformed/shifted/corrupted legends, out-of-bounds configs, or bad/missing paths fail before any station write and emit structured per-stream consecutive-failure diagnostics (`airkorea-image.test.js`).
- **US5 (`AC5`, `AC6`):** Release operator receives accurate calibration/rollout/rollback/LLM config docs, portable profile schema, `private-inputs.md` `llm-keys` inventory, Archify diagram, verified unmerged PR + CI + independent reviews (`check-artifact-policy.py`, Archify `validate`/`finalize`/`check`, `air-forecast-fallback-smoke.js`).
- **US6 (`AC2`, `AC4`, `AC5`):** New unseen canvas sizes or same-size layout redesigns execute cleanly through unified JSON decoding (`validateAndExtractDynamicProfile` + `stationFromProfile`), S3/local persistence (`airkoreaLayoutStore.js` + `airkorea-layout-sync.js`), and Vision LLM fallback (`gemini -> openai -> anthropic`) gated by deterministic all-frame legend, timestamp, map-coverage, and Korean coastline verification with atomic caching, secret redaction, cooldown, and fail-closed rejection on corruption, tampered validation flags, or all-provider failure (`airkorea-image.test.js`, `airkorea-llm-calibrator.test.js`, `airkorea-llm-harness.js`).

## Risk, Rejected Alternatives & Rollback

- **Riskiest part:** Accepting an unseen or mutated canvas with shifted coastline, corrupted legend, or dark-gray wind-arrow halo misread as darker high-concentration pixels, or allowing non-seed JSON profiles to relax verification gates.
- **Rejected alternatives:** (a) Changing only `SIZE_WIDTH`/`SIZE_HEIGHT` (fails on horizontal legend, LCC shift, and dark overlays); (b) naive strict RGB tolerance per legend column (breaks on real yellow-dust frames where unused red is quantized coarsely or dithered); (c) trusting Vision LLM bounding boxes/ticks without deterministic pixel, all-frame legend, and coastline chamfer verification; (d) sending unsupported `temperature: 0` to `gpt-6.2-astra`/`claude-fable-5-2` or unbounded Gemini thinking budgets; (e) rejecting light-gray municipal borders (`max >= 155`); (f) keeping separate hardcoded JS validators/extractors alongside dynamic JSON profiles instead of unifying both on canonical JSON profiles.
- **Rollback & blast radius:** Scoped to `server/config/config.js`, `server/controllers/airkorea.dust.image.controller.js`, `server/lib/airkorea*.js`, and offline tests/docs; operator can set `AIRKOREA_LLM_AUTO_CALIBRATE=false` and pin `AIRKOREA_KOREA_IMAGE_SIZE_*` to revert cleanly without touching `server2/` or Mongo data.
- **Cleanup & checker:** Remove `/tmp/tw-3384-*` and temporary review worktrees only after final verification/review completion; preserve `reports/airkorea-3384/`, `reports/sdlc/issue-3384/`, and ignored `server/data/airkorea-layout-cache.json` locally; verify staged & outgoing commits with `python3 scripts/check-artifact-policy.py --staged` and `--range origin/master..HEAD`.
