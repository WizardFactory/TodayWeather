#!/bin/sh
# Build the offline SettingsHandoffTest APKs after the release emulator boots.
set -eu
android=${1:?pass the Android project directory}
out=${2:?pass a separate APK output directory}

serial=${ANDROID_SERIAL:-}
case "$serial" in
    emulator-[0-9]*) port=${serial#emulator-} ;;
    *) port= ;;
esac
case "$port" in
    ''|*[!0-9]*) echo "Select an emulator-<port> in ANDROID_SERIAL" >&2; exit 2 ;;
esac
if ! state=$(adb -s "$serial" get-state) || [ "$state" != device ] ||
   ! boot=$(adb -s "$serial" shell getprop sys.boot_completed) ||
   [ "$(printf '%s' "$boot" | tr -d '\r')" != 1 ]; then
    echo "$serial must be online and booted before building SettingsHandoffTest" >&2
    exit 2
fi
export ANDROID_SERIAL

apk=$android/app/build/outputs/apk
app=debug/app-debug.apk
test=androidTest/debug/app-debug-androidTest.apk
backup=$(mktemp -d)
# The other suites still install the ordinary APKs built before emulator startup.
install -D "$apk/$app" "$backup/$app"
install -D "$apk/$test" "$backup/$test"
restore() {
    status=$?
    trap - EXIT INT TERM
    restored=true
    cp -p "$backup/$app" "$apk/$app" || restored=false
    cp -p "$backup/$test" "$apk/$test" || restored=false
    if [ "$restored" = false ]; then
        echo "Could not restore the ordinary APKs from $backup" >&2
        exit 1
    fi
    rm -f "$backup/$app" "$backup/$test"
    rmdir "$backup/debug" "$backup/androidTest/debug" "$backup/androidTest" "$backup"
    exit "$status"
}
trap restore EXIT
trap 'exit 130' INT TERM

(cd "$android" && TW_SERVER_URL='' TW_MAIL_TO=feedback@example.com ./gradlew :app:assembleDebug :app:assembleDebugAndroidTest)
install -D "$apk/$app" "$out/$app"
install -D "$apk/$test" "$out/$test"
