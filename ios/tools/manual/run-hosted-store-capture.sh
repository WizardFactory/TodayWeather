#!/bin/bash
# Run one exact-candidate iOS store capture in a GitHub Actions job.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$RUNNER_TEMP"
(
  set -e
  phase="$HERE/run-simulator-phase.py"
  template="tw-store-template-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$GITHUB_JOB-$DEVICE-$LOCALE${TW_STORE_HOSTED_ATTEMPT:+-$TW_STORE_HOSTED_ATTEMPT}"
  creating=
  udid=
  cleanup() {
    status=$?
    if [[ -n "$creating" && -z "$udid" ]]; then
      # CoreSimulator can register the device before create returns or times out.
      if inventory=$(python3 "$phase" template-cleanup-lookup 45 --capture xcrun simctl list devices -j) &&
         udid=$(printf '%s\n' "$inventory" | python3 -c '
import json, sys
for devices in json.load(sys.stdin)["devices"].values():
    for device in devices:
        if device["name"] == sys.argv[1]:
            print(device["udid"])
' "$template"); then
        :
      else
        cleanup_status=$?
        echo "Could not verify template cleanup for $template" >&2
        if [[ "$status" == 0 ]]; then status=$cleanup_status; fi
      fi
    fi
    for owned in $udid; do
      python3 "$phase" template-delete 45 xcrun simctl delete "$owned" || {
        cleanup_status=$?
        if [[ "$status" == 0 ]]; then status=$cleanup_status; fi
      }
    done
    echo "iOS capture exit status=$status"
    exit "$status"
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM
  test "$(git rev-parse HEAD)" = "$SHA"
  echo "Source $SHA; device $DEVICE; locale $LOCALE; template runtime iOS 26.5"
  inventory() {
    local stage=$1 kind=$2 status
    if python3 "$phase" "$stage" 60 xcrun simctl list "$kind"; then return; else status=$?; fi
    if [[ "$status" == 124 ]]; then
      echo "Retrying read-only CoreSimulator $kind inventory after timeout"
      if python3 "$phase" "$stage" 60 xcrun simctl list "$kind"; then return; fi
    fi
    return "$status"
  }
  inventory device-types devicetypes
  inventory runtimes runtimes
  creating=1
  udid=$(python3 "$phase" template-create 120 --capture xcrun simctl create "$template" \
    "com.apple.CoreSimulator.SimDeviceType.$DEVICE" com.apple.CoreSimulator.SimRuntime.iOS-26-5)
  echo "Simulator template $udid"
  "$HERE/run-manual-capture.sh" --no-ads --store --locale "$LOCALE" "$RUNNER_TEMP/capture" "$udid"
) 2>&1 | tee "$RUNNER_TEMP/ios-setup.log"
