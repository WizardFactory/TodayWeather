# Implementation and Pre-Merge Plan: Issue #3384

| Field | Recorded value |
| --- | --- |
| Task / stage / owner | `issue-3384` / `plan` / main coordinator (`antigravity`) |
| Date / revision | 2026-12-09 / rev 1 (`e5bd3486d27bcd5f29fc4757375eae8e03bb892f`) |
| Source / authority | `intent/issue-3384.md` (rev 1), `specs/issue-3384.md` (rev 1) |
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

## Ordered Slices (Critical Path: T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9)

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
8. **T8 (Independent PR Reviews & Corrections):** Dispatch BOTH `codex/gpt-6.2-sol` (high) and `claude/claude-opus-5-5` (high) in isolated review contexts using `review_workspace.py`, verify checkout integrity, publish concise Required/Recommended findings on PR, resolve all Required & selected Recommended findings via TDD until BOTH reviewers return `PASS`.
9. **T9 (Pre-Merge Readiness):** Confirm PR unmerged, `autoMergeRequest == null`, `mergeQueueEntry == null`, all checks + reviews green on exact head/base; finalize `pre-merge` completion receipt (`merge_authorized: false`); post final merge-ready summary on PR; clean disposable temp files and report in Korean to AK.

## User Scenarios Mapping

Canonical scenarios live in [`plans/issue-3384.scenarios.json`](issue-3384.scenarios.json):
- **US1 (`AC1`):** Gather operator decodes all four 608×772 cycles (05/11/17/23) with variable frame counts, exact KST/UTC dates, and valid AQI grades (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US2 (`AC2`, `AC3`):** Station extraction across coastline/island/urban coordinates uses NIER LCC within 2.5 px RMSE and avoids dark-gray wind arrows, coastlines, halos, and legend box (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US3 (`AC2`, `AC4`):** Explicit `AIRKOREA_KOREA_IMAGE_*` calibration and explicit `820×820` profile remain honored while mismatched or legacy 820×820 inputs fail closed under default config (`airkorea-image.test.js`, `airkorea-image-smoke.js`).
- **US4 (`AC4`):** Malformed/shifted/corrupted legends, out-of-bounds configs, or bad/missing paths fail before any station write and emit structured consecutive-failure diagnostics (`airkorea-image.test.js`).
- **US5 (`AC5`, `AC6`):** Release operator receives accurate calibration/rollout/rollback docs, `private-inputs.md` `llm-keys` inventory, Archify diagram, verified unmerged PR + CI + independent reviews (`check-artifact-policy.py`, Archify `validate`/`deliver`/`visual-check`, `air-forecast-fallback-smoke.js`).

## Risk, Rejected Alternatives & Rollback

- **Riskiest part:** Accepting an image or pixel with shifted geography, corrupted legend, or dark-gray wind-arrow halo misread as darker high-concentration green/yellow/red.
- **Rejected alternatives:** (a) Changing only `SIZE_WIDTH`/`SIZE_HEIGHT` (fails on horizontal legend, LCC shift, and dark overlays); (b) naive strict RGB tolerance per legend column (breaks on real yellow-dust frames where unused red is quantized coarsely or dithered); (c) letting LLM vision outputs dynamically override production config without deterministic validation; (d) rejecting all non-8-neighbor-clean pixels for faint light-gray municipal borders (`max > 200`), which breaks Seoul sampling.
- **Rollback & blast radius:** Scoped to `server/lib/airkoreaImageLayout.js`, `server/lib/airkorea.finedust.image.parser.js`, and `server/config/config.js` defaults; operator can revert PR or pin `AIRKOREA_KOREA_IMAGE_*` to `820×820` if AirKorea ever reverts layout.
- **Cleanup & checker:** Remove `/tmp/tw-3384-offline` and temporary review worktrees only after final verification/review completion; preserve `reports/airkorea-3384/` and `reports/sdlc/issue-3384/` locally; verify staged & outgoing commits with `python3 scripts/check-artifact-policy.py --staged` and `--range origin/master..HEAD`.
