#!/bin/bash
# Retry the exact hosted capture once after a CoreSimulator install or gallery AX timeout.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)

if TW_STORE_HOSTED_ATTEMPT=1 bash "$HERE/run-hosted-store-capture.sh"; then exit 0; else status=$?; fi

setup="$RUNNER_TEMP/ios-setup.log"
test_log="$RUNNER_TEMP/capture/xcodebuild.log"
if grep -Eq '^phase=(template-delete|cleanup-delete) status=[1-9]|[Cc]ould not verify template cleanup|cleanup: could not confirm' "$setup"; then
  exit "$status"
fi
reason=
if [[ "$status" == 124 ]] && grep -Eq '^phase=app-install status=124([[:space:]]|$)' "$setup"; then
  reason=app-install
elif [[ "$status" == 65 || "$status" == 124 ]] && [[ -f "$test_log" ]] && awk '
  /Test Case .* started\./ { springboard = 0; previous = "" }
  /com\.apple\.springboard/ { springboard = 1 }
  /: error:/ {
    retry = springboard && previous ~ /SearchField/ &&
      /kAXErrorIPCTimeout|Failed to get matching snapshots: Timed out while evaluating UI query/
    exit
  }
  /[^[:space:]]/ { previous = $0 }
  END { exit !retry }
' "$test_log"; then
  reason=gallery-accessibility
fi
[[ -n "$reason" ]] || exit "$status"

preserved="$RUNNER_TEMP/capture-attempts/attempt-1"
mkdir -p "$preserved"
mv "$setup" "$preserved/"
mv "$RUNNER_TEMP/capture" "$preserved/capture"
if [[ -n "${TW_STORE_LAYOUT_EVIDENCE_DIR:-}" && -d "$TW_STORE_LAYOUT_EVIDENCE_DIR" ]]; then
  mv "$TW_STORE_LAYOUT_EVIDENCE_DIR" "$preserved/layout"
fi
printf 'reason=%s\nstatus=%s\n' "$reason" "$status" | tee "$preserved/retry.log"
TW_STORE_HOSTED_ATTEMPT=2 bash "$HERE/run-hosted-store-capture.sh"
