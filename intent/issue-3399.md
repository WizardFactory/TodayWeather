# Intent: Mobile physical-device smoke test guideline and verification skill (#3399)

## Problem and outcome

TodayWeather lacks a shared physical-device smoke test guideline and repeatable verification skill covering both native Android (`android/`) and native iOS (`ios/`) builds. Release-candidate notes in `docs/operations/android-release.md` and `ios/README.md` address store-upgrade checks separately without a unified scenario checklist, PR/Debug smoke tier, or repeatable CLI/manual verification procedure.

Outcome: establish one canonical cross-platform physical-device smoke guideline (`docs/operations/mobile-device-smoke.md`), one canonical project-local verification skill (`.agents/skills/verify-mobile-device/`) symlinked into both Claude Code and Codex skill directories, clean cross-links from existing operational docs and `AGENTS.md`, and live end-to-end qualification on authorized physical Android and iOS devices.

## Source and authority

- Linked issue: [#3399](https://github.com/WizardFactory/TodayWeather/issues/3399) (opened 2026-12-10; independent `master`-targeted task).
- AK decisions (2026-12-10):
  - Proceed with `#3399` using the recommended design: two verification tiers (Tier A PR/Debug, Tier B Release Candidate), nine core scenarios (`SMK-01`–`SMK-09`), deep links/share as optional (`OPT`) scenarios, Apple Watch explicitly out of scope until Watch development provisioning profiles exist, and iOS physical-device verification modeled as CLI-automated checks (`xcrun devicectl`) plus guided manual UI steps (with an automated XCUITest physical-device runner deferred to a future issue).
  - Honor local operator device-exclusion rules (`~/.agents/device-testing.md`) without committing personal device names, UDIDs, serials, or private inputs to Git.
  - Authorized endpoint: `main` — proceed through pre-merge verification and independent dual review (Codex `gpt-6.2-sol` + Claude Code `claude-opus-5-5`, both `high`), then merge into `master` and close `#3399` if all gates pass without blocking issues.

## Scope and exclusions

- **In scope:**
  - `docs/operations/mobile-device-smoke.md` (single source of truth for tiers, scenarios, safety/data rules, tool boundaries, and evidence format).
  - `.agents/skills/verify-mobile-device/` (`SKILL.md`, `features/README.md`, and 5 feature recipes) plus relative symlinks `.claude/skills/verify-mobile-device` and `.codex/skills/verify-mobile-device`.
  - Cross-links in `docs/operations/android-release.md`, `ios/README.md`, `docs/operations/github-releases.md`, and `AGENTS.md`.
  - Canonical `intent/issue-3399.md`, `specs/issue-3399.md`, `plans/issue-3399.md`.
  - End-to-end qualification on currently authorized connected physical Android and iOS devices with raw captures/logs kept locally under ignored `reports/mobile-smoke/`.
- **Out of scope:**
  - Modifying native Android or iOS app source code, build configs, or release binaries.
  - Building an automated XCUITest runner for physical iOS devices.
  - Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`) physical-device smoke.
  - Merging or modifying `#3396` or `#3397` (handled separately after `#3399`).
  - Recording personal device serials/UDIDs/names or private inputs in Git.

## Acceptance criteria

- **AC1:** `docs/operations/mobile-device-smoke.md` defines Tier A / Tier B, `SMK-01`–`SMK-09`, optional `OPT` scenarios, Apple Watch exclusion, data-safety/private-input/device-exclusion rules, Android (`adb`) and iOS (`xcrun devicectl`) execution boundaries, and the local evidence format.
- **AC2:** `.agents/skills/verify-mobile-device/SKILL.md` and `features/` (`README.md` + 5 recipes) exist, are symlinked via relative paths into `.claude/skills/verify-mobile-device` and `.codex/skills/verify-mobile-device`, and host discovery + behavioral adherence are verified in both Codex and Claude Code.
- **AC3:** `docs/operations/android-release.md`, `ios/README.md`, `docs/operations/github-releases.md`, and `AGENTS.md` link cleanly to `docs/operations/mobile-device-smoke.md` (and `verify-mobile-device` where applicable) without duplicating scenario lists and with zero broken links.
- **AC4:** `python3 scripts/check-artifact-policy.py --staged` and `--range origin/master HEAD` pass, plus repository artifact policy test suites pass, with zero private inputs, personal device identifiers, or raw captures tracked in Git.
- **AC5:** End-to-end qualification executes on authorized connected physical Android and iOS devices, retaining raw evidence under ignored `reports/mobile-smoke/` and recording sanitized outcomes (distinguishing automated passes from guided-manual or unavailable checks) in the PR.
