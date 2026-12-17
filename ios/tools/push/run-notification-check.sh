#!/bin/sh
# IN-14 (#2963) notification check on a simulator, without any push server:
#   run-notification-check.sh <tw* simulator udid> <out-dir>
# Builds the app and the UI tests ad hoc signed into ios/build/NotificationDerivedData with TW_SERVER_URL pointing at the local
# fixture server of tools/places-ui (weather and geocode only; any other request, a push request included, fails the run)
# and adds a dummy GoogleService-Info.plist (a Firebase project that does not exist: the push plugin runs, S09 asks for
# the permission, and no FCM token, so no registration, can exist). It uninstalls the app, answers the tracking question
# in the simulator's TCC database, sets Korean with the Korean keyboard, and runs NotificationUITests with a handshake directory: at each step the test writes
# <step>.ready, the script delivers a notification shaped like the production FCM/APNs one with `xcrun simctl push`
# (`aps.alert` title and body, `cityIndex` a string, FCM's `gcm.message_id` and `google.c.*` keys) and writes
# <step>.pushed. Steps: foreground banner dismiss/open and a silent update, warm (banner tap in the background), cold (tap after the app
# ended). Logs, screenshots, payloads and fixture requests stay in <out-dir>. The raw result bundle is removed
# after the required screenshots are exported and verified. A capture failure keeps the bundle for diagnosis.
set -eu
UDID=$1
OUT=$2
BUNDLE=net.wizardfactory.todayweather
PORT=18462
HERE=$(cd "$(dirname "$0")" && pwd)
IOS=$(cd "$HERE/../.." && pwd)
DERIVED="$IOS/build/NotificationDerivedData"
NAME=$(xcrun simctl list devices | grep "$UDID" | sed 's/ (.*//; s/^ *//')
case "$NAME" in tw*) ;; *) echo "refusing simulator '$NAME' ($UDID): only tw* simulators of this project" >&2; exit 2 ;; esac
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
RESULT="$OUT/notifications.xcresult"
if [ -e "$RESULT" ] || [ -L "$RESULT" ]; then
  echo "result bundle already exists; choose a fresh output directory" >&2
  exit 1
fi
HANDSHAKE="$OUT/handshake"
rm -rf "$HANDSHAKE"
mkdir -p "$HANDSHAKE"
TCC="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/TCC/TCC.db"

python3 "$IOS/tools/places-ui/fixture_server.py" "$PORT" "$OUT/fixture-requests.json" &
SERVER_PID=$!
PUSHER_PID=
LOGPID=
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  [ -n "$PUSHER_PID" ] && kill "$PUSHER_PID" 2>/dev/null || true
  [ -n "$LOGPID" ] && kill "$LOGPID" 2>/dev/null || true
  xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
}
trap cleanup EXIT

xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$DERIVED" CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGNING_REQUIRED=YES \
  DEVELOPMENT_TEAM= TW_SERVER_URL=http://127.0.0.1:$PORT TW_PLACES_API_KEY_IOS= TW_WEATHER_PHOTOS_URL= TW_MAIL_TO= \
  build-for-testing > "$OUT/build.log" 2>&1 || { echo "build failed (build.log)" >&2; exit 1; }
APP="$DERIVED/Build/Products/Debug-iphonesimulator/TodayWeather.app"
/usr/libexec/PlistBuddy -c "Print :TWServerURL" "$APP/Info.plist" | grep -q "^http://127.0.0.1:$PORT$" ||
  { echo "the build does not use the local fixture server" >&2; exit 1; }
python3 "$IOS/tools/upgrade/check_upgrade.py" dummy-plist "$APP/GoogleService-Info.plist"
codesign --force --sign - --timestamp=none --preserve-metadata=entitlements "$APP" 2>/dev/null

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
# Korean, with the Korean keyboard (the test types 부산 into S02's search).
xcrun simctl spawn "$UDID" defaults write -g AppleLanguages -array ko-KR
xcrun simctl spawn "$UDID" defaults write -g AppleLocale ko_KR
xcrun simctl spawn "$UDID" defaults write -g AppleKeyboards -array "ko_KR@sw=Korean;hw=Automatic" "en_US@sw=QWERTY;hw=Automatic"
xcrun simctl shutdown "$UDID" 2>/dev/null || true
sqlite3 "$TCC" "DELETE FROM access WHERE service='kTCCServiceUserTracking' AND client='$BUNDLE';
  INSERT INTO access (service, client, client_type, auth_value, auth_reason, auth_version, flags)
  VALUES ('kTCCServiceUserTracking', '$BUNDLE', 0, 0, 2, 1, 0);"
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null

# The notifications: the production server's FCM message (controllerPush.js `sendFcmNotification`: notification title
# and body, data cityIndex as a string) as FCM hands it to APNs.
payload() { # <file> <title> <body> <cityIndex> [extra JSON fields]
  cat > "$1" <<JSON
{"Simulator Target Bundle": "$BUNDLE", "aps": {"alert": {"title": "$2", "body": "$3"}},
 "cityIndex": "$4", "gcm.message_id": "3502-$(basename "$1" .json)", "google.c.a.e": "1", "google.c.sender.id": "000000000000",
 "google.c.fid": "notification-check"${5:-}}
JSON
}
payload "$OUT/foreground.json" "부산 맑음 3˚" "내일 아침 -1˚, 낮 9˚" 2
cat > "$OUT/silent.json" <<JSON
{"Simulator Target Bundle": "$BUNDLE", "aps": {"content-available": 1}, "gcm.message_id": "3502-silent", "cityIndex": "2"}
JSON
payload "$OUT/flagged.json" "부산 맑음 6˚" "오늘 낮 14˚" 2 ', "notification_foreground": "true"'
payload "$OUT/warm.json" "부산 맑음 5˚" "오늘 낮 12˚" 2
payload "$OUT/cold.json" "서울 맑음 4˚" "내일 아침 0˚, 낮 10˚" 1
(
  for STEP in foreground silent flagged warm cold; do
    while [ ! -e "$HANDSHAKE/$STEP.ready" ]; do sleep 0.3; done
    sleep 1
    xcrun simctl push "$UDID" "$BUNDLE" "$OUT/$STEP.json" >> "$OUT/push.log" 2>&1
    echo "$(date -u +%H:%M:%S) pushed $STEP" >> "$OUT/push.log"
    : > "$HANDSHAKE/$STEP.pushed"
  done
) &
PUSHER_PID=$!

xcrun simctl spawn "$UDID" log stream --level info --predicate 'subsystem == "net.wizardfactory.todayweather"' \
  > "$OUT/unified.log" 2>&1 &
LOGPID=$!
STATUS=0
TEST_RUNNER_TW_NOTIFY_DIR="$HANDSHAKE" xcodebuild -project "$IOS/TodayWeather.xcodeproj" -scheme TodayWeatherUITests \
  -destination "platform=iOS Simulator,id=$UDID" -derivedDataPath "$DERIVED" \
  -resultBundlePath "$RESULT" test-without-building \
  -only-testing:TodayWeatherUITests/NotificationUITests/testPermissionForegroundMessageAndTaps > "$OUT/xcodebuild.log" 2>&1 || STATUS=$?
kill "$LOGPID" 2>/dev/null || true
LOGPID=
rm -rf "$OUT/screenshots"
mkdir -p "$OUT/screenshots"
if xcrun xcresulttool export attachments --path "$RESULT" --output-path "$OUT/screenshots" > "$OUT/export.log" 2>&1 &&
   python3 - "$OUT/screenshots" >> "$OUT/export.log" 2>&1 <<'PY'
import json
from pathlib import Path
import sys

d = Path(sys.argv[1])
manifest = json.loads((d / "manifest.json").read_text())
keep = set()
for test in manifest:
    for a in test.get("attachments", []):
        name, file = a.get("suggestedHumanReadableName", ""), a.get("exportedFileName", "")
        if name and file.endswith(".png"):
            target = name.split("_")[0] + ".png"
            (d / file).replace(d / target)
            keep.add(target)

required = {
    "permission-request", "alarms-after-grant", "foreground-system-banner", "flagged-system-banner",
    "foreground-opened", "warm-opened", "cold-opened",
}
for phase in ("warm", "cold"):
    if not any(f"{phase}-{suffix}.png" in keep for suffix in ("banner", "notification-center")):
        sys.exit(f"missing {phase} banner or Notification Center capture")
missing = {f"{name}.png" for name in required} - keep
if missing:
    sys.exit("missing required screenshots: " + ", ".join(sorted(missing)))
for name in keep:
    with (d / name).open("rb") as image:
        if image.read(8) != b"\x89PNG\r\n\x1a\n":
            sys.exit(f"invalid PNG screenshot: {name}")
for path in d.iterdir():
    if path.name not in keep:
        path.unlink()
PY
then
  rm -rf "$RESULT"
else
  echo "required screenshots could not be exported or verified; see export.log (result bundle retained if present)" >&2
  [ "$STATUS" -ne 0 ] || STATUS=1
fi
grep -E "Test Case|passed|failed|skipped|error:" "$OUT/xcodebuild.log" | tail -8
if ! grep -q "Test Case .*testPermissionForegroundMessageAndTaps.* passed" "$OUT/xcodebuild.log"; then
  echo "the notification UI test did not pass (or was skipped)" >&2
  [ "$STATUS" -ne 0 ] || STATUS=1
fi
python3 - "$OUT/fixture-requests.json" <<'PY'
import json, sys
try:
    requests = json.load(open(sys.argv[1]))
except OSError:
    requests = []
bad = [r for r in requests if not r["path"].startswith(("/weather/v000903/coord/", "/geocode/v000903/"))]
print(f"fixture server: {len(requests)} requests, {len(bad)} other (push requests count as other)")
if bad:
    sys.exit(f"unexpected requests: {bad[:5]}")
PY
exit "$STATUS"
