#!/bin/sh
# Checks run-production-weather.sh with an adb test double:
# - passes `-e weather production -e ads off` to both ProductionWeatherTest,ProductionAirTest and (on API >= 33)
#   ProductionNationTest, using raw instrumentation output (`-w -r`) checked by instrumentation_passed;
# - rejects assumption-skipped tests, wrong test counts, non-zero adb exits, and failed screenshot pulls (both first
#   and second pulls);
# - skips ProductionNationTest cleanly on API < 33;
# - verifies both packages are uninstalled after instrumentation on every exit. Needs no device.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/bin"
cat > "$TMP/bin/adb" <<'ADB'
#!/bin/sh
echo "$*" >> "$FAKE_ADB_LOG"
case "$*" in
    "get-state") echo device ;;
    "shell dumpsys connectivity") echo "Active default network: 100" ;;
    "shell getprop ro.build.version.sdk") echo "${FAKE_ADB_SDK:-36}" ;;
    "install "*) exit 0 ;;
    "uninstall "*) exit 0 ;;
    "shell pm list packages"*)
        printf 'package:android\r\npackage:com.android.settings\r\n' ;;
    "shell cmd locale set-app-locales "*) exit 0 ;;
    "pull "*)
        out_dir=$3
        count_file="$FAKE_ADB_PULL_COUNT"
        n=0
        [ -f "$count_file" ] && n=$(cat "$count_file")
        n=$((n + 1))
        printf '%d\n' "$n" > "$count_file"
        if [ "${FAKE_ADB_PULL_FAIL:-0}" = "$n" ]; then exit 1; fi
        mkdir -p "$out_dir"
        printf 'png' > "$out_dir/seoul-hourly.png"
        exit 0 ;;
    "shell am instrument "*)
        case "$*" in
            *ProductionNationTest*) count=1; mode=${FAKE_ADB_NATION_CASE:-passed}; st=${FAKE_ADB_NATION_STATUS:-0} ;;
            *) count=2; mode=${FAKE_ADB_WEATHER_CASE:-passed}; st=${FAKE_ADB_WEATHER_STATUS:-0} ;;
        esac
        unit=tests
        [ "$count" = 1 ] && unit=test
        case "$mode" in
            passed)
                i=0
                while [ "$i" -lt "$count" ]; do
                    printf 'INSTRUMENTATION_STATUS_CODE: 1\r\nINSTRUMENTATION_STATUS_CODE: 0\r\n'
                    i=$((i + 1))
                done
                printf 'OK (%d %s)\r\nINSTRUMENTATION_CODE: -1\r\n' "$count" "$unit" ;;
            skipped)
                if [ "$count" = 2 ]; then
                    printf 'INSTRUMENTATION_STATUS_CODE: 1\r\nINSTRUMENTATION_STATUS_CODE: 0\r\n'
                fi
                printf 'INSTRUMENTATION_STATUS_CODE: 1\r\nINSTRUMENTATION_STATUS_CODE: -4\r\n'
                printf 'OK (%d %s)\r\nINSTRUMENTATION_CODE: -1\r\n' "$count" "$unit" ;;
            short)
                printf 'INSTRUMENTATION_STATUS_CODE: 1\r\nINSTRUMENTATION_STATUS_CODE: 0\r\n'
                printf 'OK (1 test)\r\nINSTRUMENTATION_CODE: -1\r\n' ;;
        esac
        exit "$st" ;;
esac
exit 0
ADB
chmod +x "$TMP/bin/adb"

failed=0
run_case() {
    name=$1; want=$2; sdk=$3; w_case=$4; w_st=$5; n_case=$6; n_st=$7; pull_fail=$8
    out="$TMP/out-$name"
    log="$TMP/log-$name"
    pull_count="$TMP/pull-$name"
    : > "$log"
    rm -f "$pull_count"
    status=0
    PATH="$TMP/bin:$PATH" ANDROID_SERIAL=emulator-5554 \
        FAKE_ADB_LOG="$log" FAKE_ADB_SDK="$sdk" FAKE_ADB_PULL_COUNT="$pull_count" \
        FAKE_ADB_WEATHER_CASE="$w_case" FAKE_ADB_WEATHER_STATUS="$w_st" \
        FAKE_ADB_NATION_CASE="$n_case" FAKE_ADB_NATION_STATUS="$n_st" \
        FAKE_ADB_PULL_FAIL="$pull_fail" \
        sh "$HERE/run-production-weather.sh" "$out" > "$TMP/stdout-$name" 2>&1 || status=$?
    if [ "$status" != "$want" ]; then
        echo "FAIL $name: exit $status (want $want)"
        tail -n 15 "$TMP/stdout-$name"
        failed=1
        return
    fi
    # Every run that reaches instrumentation must uninstall both packages afterward.
    after_inst=$(awk '/^shell am instrument /{buf=""; seen=1; next} seen{buf = buf $0 "\n"} END{printf "%s", buf}' "$log")
    if ! printf '%s' "$after_inst" | grep -qx "uninstall net.wizardfactory.todayweather.test" ||
       ! printf '%s' "$after_inst" | grep -qx "uninstall net.wizardfactory.todayweather"; then
        echo "FAIL $name: missing post-instrumentation uninstall of both packages"
        cat "$log"
        failed=1
        return
    fi
    if [ "$want" = 0 ]; then
        if ! grep -q "shell am instrument -w -r -e weather production -e ads off -e class net.wizardfactory.todayweather.ProductionWeatherTest,net.wizardfactory.todayweather.ProductionAirTest " "$log"; then
            echo "FAIL $name: missing -w -r -e weather production -e ads off on Weather/Air run"
            cat "$log"
            failed=1
            return
        fi
        if [ "$sdk" -ge 33 ]; then
            if ! grep -q "shell am instrument -w -r -e weather production -e ads off -e class net.wizardfactory.todayweather.ProductionNationTest " "$log"; then
                echo "FAIL $name: missing -w -r -e weather production -e ads off on Nation run"
                cat "$log"
                failed=1
                return
            fi
        elif grep -q "ProductionNationTest" "$log"; then
            echo "FAIL $name: ProductionNationTest ran on API $sdk"
            failed=1
            return
        fi
    fi
    echo "ok   $name (exit $status)"
}

run_case api36-pass 0 36 passed 0 passed 0 0
run_case api24-pass 0 24 passed 0 passed 0 0
run_case weather-skipped 1 36 skipped 0 passed 0 0
run_case weather-short 1 36 short 0 passed 0 0
run_case weather-adb-fail 1 36 passed 7 passed 0 0
run_case nation-skipped 1 36 passed 0 skipped 0 0
run_case nation-adb-fail 1 36 passed 0 passed 7 0
run_case weather-pull-failed 1 36 passed 0 passed 0 1
run_case nation-pull-failed 1 36 passed 0 passed 0 2
exit $failed
