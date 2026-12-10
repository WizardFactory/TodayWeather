# Intent: Mobile physical-device smoke test guideline and verification skill (#3399)

## Problem and outcome

TodayWeather lacks a shared physical-device smoke test guideline and repeatable verification skill covering both native Android (`android/`) and native iOS (`ios/`) builds. Release-candidate notes in `docs/operations/android-release.md` and `ios/README.md` address store-upgrade checks separately without a unified scenario checklist, PR/Debug smoke tier, or repeatable CLI/manual verification procedure.

Outcome: establish one canonical cross-platform physical-device smoke guideline (`docs/operations/mobile-device-smoke.md`), one canonical project-local verification skill (`.agents/skills/verify-mobile-device/`) backed by a deterministic, unit-tested stdlib Python CLI helper (`.agents/skills/verify-mobile-device/scripts/mobile_smoke.py`) and symlinked into both Claude Code and Codex skill directories, clean cross-links from existing operational docs and `AGENTS.md`, and live end-to-end qualification on authorized physical Android and iOS devices.

## Source and authority

- Linked issue: [#3399](https://github.com/WizardFactory/TodayWeather/issues/3399) (opened 2026-12-10; independent `master`-targeted task).
- AK decisions (2026-12-10):
  - Proceed with `#3399` using two verification tiers (Tier A PR/Debug split into **Tier A-Core / No-Firebase** and **Tier A-Ads/Firebase**; Tier B Release Candidate), nine core scenarios (`SMK-01`–`SMK-09`), deep links/share as optional (`OPT`) scenarios, Apple Watch explicitly out of scope until Watch development provisioning profiles exist, and iOS physical-device verification modeled as CLI-automated checks (`xcrun devicectl`) plus guided manual UI steps (with an automated XCUITest physical-device runner deferred to a future issue).
  - Honor local operator device-exclusion rules (`~/.agents/device-testing.md`, unmodified) using strict exclusion-line parsing and canonical device-alias resolution without committing personal device names, UDIDs, serials, or private inputs to Git.
  - Redesign before continuing PR `#3400` implementation (AK decision, 2026-12-10): extract deterministic CLI/artifact/push-state/crash/hygiene logic out of inline markdown shell blocks into a unit-tested Python 3.9+ CLI helper (`.agents/skills/verify-mobile-device/scripts/mobile_smoke.py` + `scripts/verification/test_mobile_smoke.py` in PR CI), enforce strict SSOT boundaries, align `docs/operations/android-release.md` Step 4 so the two temporary private input files are removed from `$BUILD` after `check-apk.sh` while `$BUILD` itself stays until release close, pass independent design review first, and continue on PR `#3400` through dual PR review, live re-qualification against the currently installed `#3396`/`#3397` 2.2.0 Debug builds (preserving existing installs untouched), merge into `master`, and close `#3399`.

## Scope and exclusions

- **In scope:**
  - `docs/operations/mobile-device-smoke.md` (canonical policy/contract authority for tiers, scenarios, safety/push/privacy rules, tool boundaries, status vocabulary, and local evidence layout).
  - `.agents/skills/verify-mobile-device/`: thin agent playbook (`SKILL.md`, `features/README.md`, 5 feature recipes) plus deterministic stdlib-only Python 3.9+ CLI (`scripts/mobile_smoke.py`), symlinked via relative paths into `.claude/skills/verify-mobile-device` and `.codex/skills/verify-mobile-device`.
  - Offline unit/contract test suite `scripts/verification/test_mobile_smoke.py` wired into PR CI (`.github/workflows/artifact-policy.yml`).
  - Cross-links in `docs/operations/android-release.md` (including Step 4 `$BUILD` private-file cleanup alignment and explicit `-s "$ANDROID_SERIAL"` in Step 5), `ios/README.md`, `docs/operations/github-releases.md`, and `AGENTS.md`.
  - Canonical `intent/issue-3399.md`, `specs/issue-3399.md`, `plans/issue-3399.md`.
  - End-to-end qualification on authorized connected physical Android and iOS devices using the finalized `mobile_smoke.py` CLI and skill (preserving installed `#3396`/`#3397` Debug builds untouched), with raw captures/logs kept locally under ignored `reports/mobile-smoke/`.
- **Out of scope:**
  - Modifying native Android or iOS app source code, Gradle/Xcode build configs, or release binaries.
  - Building an automated XCUITest runner for physical iOS devices.
  - Apple Watch (`TodayWeatherWatch`, `TodayWeatherWatchWidget`) physical-device smoke.
  - Modifying `~/.agents/device-testing.md` or recording personal device serials/UDIDs/names or private inputs in Git.
  - Merging or modifying `#3396` or `#3397` (handled separately).

## Acceptance criteria

- **AC1:** `docs/operations/mobile-device-smoke.md` defines Tier A (**Tier A-Core / No-Firebase** and **Tier A-Ads/Firebase**) / Tier B, `SMK-01`–`SMK-09`, optional `OPT` scenarios, Apple Watch and physical-XCUITest exclusions, data-safety/private-input/push-safety/device-exclusion rules, Android (`adb`) and iOS (`xcrun devicectl`) execution boundaries, status vocabulary, and local evidence layout.
- **AC2:** `.agents/skills/verify-mobile-device/` provides a thin playbook (`SKILL.md`, `features/README.md`, 5 recipes — zero multi-line inline POSIX shell programming or duplicated policy tables) backed by a deterministic Python 3.9+ CLI (`scripts/mobile_smoke.py`) and offline PR CI unit/contract suite (`scripts/verification/test_mobile_smoke.py`), symlinked via relative paths into `.claude/skills/verify-mobile-device` and `.codex/skills/verify-mobile-device`, with host discovery and behavioral adherence verified in both Codex and Claude Code.
- **AC3:** `docs/operations/android-release.md`, `ios/README.md`, `docs/operations/github-releases.md`, and `AGENTS.md` link cleanly to `docs/operations/mobile-device-smoke.md` (and `verify-mobile-device` where applicable) with clear ownership boundaries and zero broken links.
- **AC4:** `python3 scripts/check-artifact-policy.py --staged` and `--range origin/master HEAD` pass, plus `scripts/verification/test_mobile_smoke.py` (including Python 3.9 AST syntax check and skill/doc link & symlink checks) and existing artifact policy suites pass locally and in PR CI, with zero private inputs, personal device identifiers, or raw captures tracked in Git.
- **AC5:** End-to-end qualification executes on authorized connected physical Android and iOS devices using the finalized `mobile_smoke.py` CLI and skill, retaining raw evidence under ignored `reports/mobile-smoke/` and recording honest sanitized outcomes (distinguishing verified CLI checks from `MANUAL_REQUIRED`, `NOT_RUN`, `BLOCKED`, or `N/A`) in PR `#3400`.
