#!/bin/sh
# Checks the release CI suites' runners with an adb test double (test/adb): a suite passes only when every test
# passed and adb itself succeeded. An instrumentation that prints a passing result while adb exits with an error,
# and a test skipped by an assumption, must fail the runner and run-suites.sh. Needs no device.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/bin" "$TMP/empty"
cp "$HERE/test/adb" "$TMP/bin/adb"
# The runners wait for the device between steps; the double answers at once.
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/sleep"
chmod +x "$TMP/bin/adb" "$TMP/bin/sleep"
failed=0
check() { # suite, case, adb status, expected status of run-suites.sh
    status=0
    FAKE_ADB_CASE=$2 FAKE_ADB_STATUS=$3 FAKE_ADB_LOCALE="$TMP/locale" FAKE_ADB_EMPTY="$TMP/empty" FAKE_ADB_SOURCES="$HERE/../../app/src/androidTest/java/net/wizardfactory/todayweather" PATH="$TMP/bin:$PATH" ANDROID_SERIAL=emulator-5554 \
        sh "$HERE/run-suites.sh" "$TMP/out-$1-$2-$3" "$1" > "$TMP/log" 2>&1 || status=$?
    if [ "$status" = "$4" ]; then
        echo "ok   $1: $2 output, adb status $3 -> exit $status"
    else
        echo "FAIL $1: $2 output, adb status $3 -> exit $status (want $4)"; tail -n 15 "$TMP/log"; failed=1
    fi
}
for suite in device-tests parity shell-fit window-fit; do
    check "$suite" passed 0 0
    check "$suite" passed 7 1
    check "$suite" skipped 0 1
done
check settings-handoffs passed 0 0
check settings-handoffs passed 7 1
check settings-handoffs missing-nullschool 0 1
check settings-handoffs missing-english 0 1
# Exercise the release build on a stand-in Android project. No build may start until adb confirms boot.
android=$TMP/android
apk=$android/app/build/outputs/apk
mkdir -p "$apk/debug" "$apk/androidTest/debug"
printf 'ordinary app\n' > "$apk/debug/app-debug.apk"
printf 'ordinary test\n' > "$apk/androidTest/debug/app-debug-androidTest.apk"
cat > "$android/gradlew" <<'GRADLE'
#!/bin/sh
set -eu
[ "$ANDROID_SERIAL" = emulator-5554 ]
[ "${TW_SERVER_URL?}" = '' ]
[ "$TW_MAIL_TO" = feedback@example.com ]
[ "$*" = ':app:assembleDebug :app:assembleDebugAndroidTest' ]
[ "$(cat "$FAKE_ADB_COMMANDS")" = "$(printf 'get-state\nshell getprop sys.boot_completed')" ]
echo gradle >> "$FAKE_ADB_COMMANDS"
printf 'handoff app\n' > app/build/outputs/apk/debug/app-debug.apk
printf 'handoff test\n' > app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
exit "${FAKE_GRADLE_STATUS:-0}"
GRADLE
chmod +x "$android/gradlew"

check_build() {
    label=$1 serial=$2 state=$3 boot=$4 gradle_status=$5 expected=$6
    commands=$TMP/build-$label.log
    out=$TMP/apks-$label
    : > "$commands"
    status=0
    PATH="$TMP/bin:$PATH" ANDROID_SERIAL="$serial" FAKE_ADB_STATE="$state" FAKE_ADB_BOOT="$boot" \
        FAKE_ADB_COMMANDS="$commands" FAKE_GRADLE_STATUS="$gradle_status" \
        sh "$HERE/build-settings-handoff-apks.sh" "$android" "$out" > "$TMP/log" 2>&1 || status=$?
    if [ "$status" != "$expected" ] ||
       [ "$(cat "$apk/debug/app-debug.apk")" != 'ordinary app' ] ||
       [ "$(cat "$apk/androidTest/debug/app-debug-androidTest.apk")" != 'ordinary test' ]; then
        echo "FAIL settings build $label: exit $status (want $expected) or ordinary APK changed"
        cat "$TMP/log"
        failed=1
    elif [ "$expected" = 0 ]; then
        [ "$(cat "$out/debug/app-debug.apk")" = 'handoff app' ] &&
            [ "$(cat "$out/androidTest/debug/app-debug-androidTest.apk")" = 'handoff test' ] || failed=1
    elif [ "$gradle_status" = 0 ] && grep -qx gradle "$commands"; then
        echo "FAIL settings build $label: Gradle ran before device validation"
        failed=1
    fi
}
check_build ready emulator-5554 device 1 0 0
check_build malformed emulator-5554x device 1 0 2
check_build physical physical-serial device 1 0 2
check_build offline emulator-5554 offline 1 0 2
check_build booting emulator-5554 device 0 0 2
check_build build-failed emulator-5554 device 1 7 7

python3 "$HERE/test/adb-deadlines.py" || failed=1
exit $failed
