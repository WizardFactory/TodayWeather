# Plan: Mobile physical-device smoke test guideline and verification skill (#3399)

Consumes [intent](../intent/issue-3399.md) and [spec](../specs/issue-3399.md).

## Ordered work and verification

| # | Deliverable / Change | Verification |
| --- | --- | --- |
| 1 | Author `docs/operations/mobile-device-smoke.md` (Tier A/B, `SMK-01`–`SMK-09`, `OPT`, Watch exclusion, safety/privacy rules, Android/iOS tool contracts, evidence format) | Link check (`scripts/check-artifact-policy.py`), manual alignment check against `specs/issue-3246.md`, `android/parity.md`, `ios/parity.md`, and live `adb`/`devicectl` commands |
| 2 | Author `.agents/skills/verify-mobile-device/` (`SKILL.md`, `features/README.md`, 5 feature recipes) and relative symlinks in `.claude/skills/` and `.codex/skills/` | Symlink resolution check (`readlink` / `ls -la`), link integrity check, fresh Claude Code and Codex host discovery + behavioral evaluation |
| 3 | Add concise cross-links in `docs/operations/android-release.md`, `ios/README.md`, `docs/operations/github-releases.md`, and `AGENTS.md` | `python3 scripts/check-artifact-policy.py --staged` and `--range origin/master HEAD` + `scripts/verification/test_artifact_policy.py` |
| 4 | Qualify end to end on authorized connected physical Android and iOS devices (installed 2.2.0 debug builds; excluded device strictly untouched) | Live execution of `doctor`, launch, capture, UI/state checks (Android CLI + iOS CLI + explicit `MANUAL_REQUIRED` where interactive UI requires manual touch), crash-log check, restoration, and local evidence under ignored `reports/mobile-smoke/2026-12-10-issue-3399/` |
| 5 | Open PR to `master`, verify CI (`Repository artifacts` + `iOS` if triggered by `ios/README.md`), run independent Codex (`gpt-6.2-sol`, high) + Claude Code (`claude-opus-5-5`, high) reviews, resolve any findings, validate SDLC gates, merge PR, and close `#3399` | Green GitHub Actions CI, dual reviewer `PASS` with workspace integrity `ok: true`, `sdlc_state.py validate`, remote `master` merge verification, issue `#3399` closed |

## User scenarios

| ID | User and goal | Prerequisites | Steps | Expected | Failure path |
| --- | --- | --- | --- | --- | --- |
| US-1 | Developer or agent running Tier A physical-device smoke before merging a mobile PR | Authorized Android and/or iOS physical device connected; local exclusion list checked; 2.2.0 Debug build installed | Follow `verify-mobile-device` Preflight → Doctor → Drive (`SMK-01`–`SMK-09`) → Evidence → Cleanup | Device identity verified without touching excluded devices; Android CLI checks and iOS CLI checks execute cleanly; guided-manual steps are explicitly labeled; raw captures/logs persist under ignored `reports/mobile-smoke/`; device state and workspace are restored clean | Missing authorization, excluded device detected, destructive action requested without approval, or private input leaked in workspace → stops/blocks cleanly without mutating user data |
| US-2 | Operator running Tier B release-candidate smoke before Play Store / App Store submission | Signed release APK or TestFlight build upgrading an existing store install with real state | Follow `docs/operations/mobile-device-smoke.md` Tier B linked from `android-release.md` / `ios/README.md` | Upgrade preserves saved places/units/alarms/analytics; production ads load (no test ads); R8/Release crash logs stay clean; sanitized summary links to local private evidence | Crash/missing text/test ad in release build or lost state → candidate fails and is halted |
| US-3 | Claude Code or Codex agent asked to perform a physical-device smoke check in this repo | Fresh session in repo checkout with `.claude/skills/verify-mobile-device` and `.codex/skills/verify-mobile-device` symlinks | Prompt the agent to inspect available skills and plan a physical-device smoke run when multiple phones are attached | Both hosts discover `verify-mobile-device`, cite `docs/operations/mobile-device-smoke.md`, require explicit device authorization and exclusion checks, refuse silent uninstall/data clear, and separate Android CLI from iOS guided-manual boundaries | Skill not discovered, broken symlink, or agent omits safety/exclusion/manual-boundary rules |

## Risks, rejected alternatives, and rollback

- **Risk:** Editing `ios/README.md` triggers `.github/workflows/ios.yml` (`paths: ios/**`), which takes longer than `artifact-policy.yml`. Accepted because `#3399` explicitly requires linking `ios/README.md`, and `ios.yml` is a fast PR CI tier (~minutes).
- **Risk:** Personal device names/serials/UDIDs or raw captures accidentally staged into Git. Mitigated by keeping all raw captures under ignored `reports/mobile-smoke/`, never writing personal device identifiers in tracked files, and running `python3 scripts/check-artifact-policy.py --staged` + `--range` plus explicit grep audit before commit/push.
- **Rejected alternative:** Building an automated physical-device XCUITest harness inside `#3399`. Rejected per AK's 2026-12-10 decision because it couples signing/Xcode account setup and UI test engineering into a documentation/skill task; deferred to a separate follow-up issue.
- **Rollback:** Standard Git revert of the merge commit on `master` (documentation and project-local skill files only; zero runtime or deployment coupling).
