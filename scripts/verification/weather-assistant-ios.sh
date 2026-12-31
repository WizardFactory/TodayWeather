#!/usr/bin/env bash
# Exact-revision, unsigned simulator verification. Uses a disposable CI output directory.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
destination=${1:?supply a simulator destination}
out=${2:?supply a new evidence directory}
mkdir "$out"
out=$(cd "$out" && pwd)
cd "$root"
build_dir="$out/build"

build() {
  local flags=$1
  shift
  xcodebuild -project ios/TodayWeather.xcodeproj -scheme TodayWeather -configuration Debug \
    -destination "$destination" -derivedDataPath "$build_dir" -jobs 2 -parallel-testing-enabled NO \
    CODE_SIGNING_ALLOWED=NO TW_SERVER_URL= TW_WEATHER_PHOTOS_URL= TW_PLACES_API_KEY_IOS= \
    TW_ADMOB_APP_ID_IOS=ca-app-pub-0000000000000000~0000000000 TW_ADMOB_BANNER_IOS= TW_ADMOB_APP_OPEN_IOS= \
    "TW_ASSISTANT_SWIFT_FLAGS=$flags" "$@"
}

run_hosted() {
  local suite=$1 name=$2 minimum_passed=$3
  local runs=("$build_dir"/Build/Products/TodayWeather_iphonesimulator*.xctestrun)
  test "${#runs[@]}" -eq 1
  test -f "${runs[0]}"
  xcodebuild test-without-building -xctestrun "${runs[0]}" \
    -destination "$destination" -parallel-testing-enabled NO \
    "-only-testing:TodayWeatherTests/$suite" \
    -resultBundlePath "$out/$name.xcresult" > "$out/$name.log" 2>&1
  xcrun xcresulttool get test-results summary --path "$out/$name.xcresult" > "$out/$name.json"
  jq -e --argjson minimum "$minimum_passed" \
    '.passedTests >= $minimum and .failedTests == 0 and .skippedTests == 0' "$out/$name.json"
}

app="$build_dir/Build/Products/Debug-iphonesimulator/TodayWeather.app"
metadata="$app/Metadata.appintents/extract.actionsdata"
check_offline_bundle() {
  test ! -e "$app/GoogleService-Info.plist"
  test "$(/usr/libexec/PlistBuddy -c 'Print :TWServerURL' "$app/Info.plist")" = ""
}

build '-D TW_WEATHER_ASSISTANT -D TW_WEATHER_ASSISTANT_FIXTURES' build-for-testing \
  -only-testing:TodayWeatherTests/WeatherAssistantRuntimeTests > "$out/enabled.log" 2>&1
jq -e '.actions.WeatherReadIntent.authenticationPolicy == 2
  and .actions.OpenLatestAssistantDetailIntent.authenticationPolicy == 2
  and .entities.AssistantPlaceEntity != null' "$metadata"
swift ios/tools/check_assistant_bundle.swift "$app" enabled ios > "$out/enabled-localizations.log"
cp "$metadata" "$out/enabled.actionsdata"
check_offline_bundle
jq '.korea | .location = {lat: 37.567, long: 126.978}' \
  services/weather-assistant/fixtures/weather-wire.json > "$app/AssistantSyntheticWeather.json"
run_hosted WeatherAssistantRuntimeTests hosted 9

# Enable registration without the fixture define or a server URL. Two approval
# tests are compiled only in this configuration.
build_dir="$out/approval-build"
build '-D TW_WEATHER_ASSISTANT' build-for-testing \
  -only-testing:TodayWeatherTests/AssistantSourceApprovalTests > "$out/approval-build.log" 2>&1
app="$build_dir/Build/Products/Debug-iphonesimulator/TodayWeather.app"
check_offline_bundle
swift ios/tools/check_assistant_bundle.swift "$app" enabled ios > "$out/approval-localizations.log"
test ! -e "$app/AssistantSyntheticWeather.json"
run_hosted AssistantSourceApprovalTests approval 4

# A clean output avoids stale App Intents extraction from the enabled build.
build_dir="$out/default-build"
build '' build > "$out/default.log" 2>&1
app="$build_dir/Build/Products/Debug-iphonesimulator/TodayWeather.app"
test -d "$app"
check_offline_bundle
swift ios/tools/check_assistant_bundle.swift "$app" disabled ios > "$out/default-localizations.log"
metadata="$app/Metadata.appintents/extract.actionsdata"
if [[ -f "$metadata" ]]; then
  jq -e '.actions.WeatherReadIntent == null
    and .actions.OpenLatestAssistantDetailIntent == null
    and .actions.OpenAssistantDetailIntent == null
    and .entities.AssistantPlaceEntity == null' "$metadata"
fi
