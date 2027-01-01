#!/bin/bash
set -euo pipefail

destination=$1
output=$2
tools=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$output"

status=0
xcodebuild -project TodayWeather.xcodeproj -scheme TodayWeather -destination "$destination" \
  -derivedDataPath "$output/DerivedData" -resultBundlePath "$output/selected.xcresult" \
  CODE_SIGNING_ALLOWED=NO -parallel-testing-enabled NO \
  -only-testing:TodayWeatherTests/HostedShellTests/RegionalWeatherTests \
  -only-testing:TodayWeatherTests/HostedShellTests/NativeLocalizationTests \
  '-only-testing:TodayWeatherTests/HostedShellTests/AlarmsScreenTests/savingTheDefaultsRegistersThemOnce()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/NotificationNavigationScreenTests/coldTapOpensTheSavedTargetOnce()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/NotificationNavigationScreenTests/staleTargetsOfferChoiceOrGuidance()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/PlacesScreenTests/theListShowsThePlacesAndARowOpensTheStartupPage()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/FoldableContentColumnTests/bookPlacesAndOverlaysAvoidTheEightPointCreaseClearance()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/FoldableContentColumnTests/popupsNoticeAndLoadingOverlaysCenterInContentColumn(_:)' \
  '-only-testing:TodayWeatherTests/HostedShellTests/FoldableContentColumnTests/weatherAndAirTabsStayInsideContentColumn(_:)' \
  '-only-testing:TodayWeatherTests/HostedShellTests/NationTests/theRowsOpenTheirPagesWithTheirAnswers()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/ShellTests/menuRowsAndValues()' \
  '-only-testing:TodayWeatherTests/WidgetWeatherIntegrationTests/rendersFutureForecastsFromNativeResponses(_:)' \
  '-only-testing:TodayWeatherTests/AdPrivacyBundleTests/builtAppHasTheLocalizedTrackingPurposeStrings()' \
  '-only-testing:TodayWeatherTests/PushServiceTests/languageChangeRepostsWhileRunningAndAfterReopen()' \
  -only-testing:TWDomainTests/NativeLocaleTests \
  -only-testing:TWStorageTests/LocalizationUnitTests \
  -only-testing:TWDataTests/RegionalForecastTests \
  -only-testing:TodayWeatherTests/ShellLocaleTests \
  -only-testing:TodayWeatherTests/WeatherScreenshotTests \
  '-only-testing:TodayWeatherTests/MatrixScreenshotTests/weatherPages(size:language:)' \
  '-only-testing:TodayWeatherTests/MatrixScreenshotTests/sideMenu(size:language:)' \
  '-only-testing:TodayWeatherTests/MatrixScreenshotTests/settingsPages(size:language:)' \
  '-only-testing:TodayWeatherTests/SettingsScreenshotTests/aboutMatchesTheCordovaPopup(language:)' \
  '-only-testing:TodayWeatherTests/HostedShellTests/IPadFitTests/theOracleCatchesWhatLeavesTheWindow()' \
  '-only-testing:TodayWeatherTests/HostedShellTests/IPadFitTests/thirdWidthHourlyPickerRemainsReachableAndOpensExactTime()' \
  '-only-testing:TodayWeatherTests/WeatherTabTests/rankedSummaryUsesTheWeatherRequestAndKeepsAirAccessible()' \
  '-only-testing:TWDomainTests/ForecastScopeTests/rankedSummaryExpiresAtSeoulMidnight()' \
  '-only-testing:TWDataTests/ClockedDataTests/WeatherRequestTests/datedSummaryKeepsItsRequestWhenReopeningOffline()' \
  '-only-testing:TWDataTests/ClockedDataTests/WeatherSessionTests/theOpeningLoadsAndAResumeWaitsForTheGate()' \
  test > "$output/xcodebuild.log" 2>&1 || status=$?
tail -n 50 "$output/xcodebuild.log"
if [[ -d "$output/selected.xcresult" ]]; then
  xcrun xcresulttool get test-results tests --path "$output/selected.xcresult" > "$output/test-results.json"
fi
if [[ "$status" != 0 ]]; then exit "$status"; fi
python3 "$tools/inventory.py" "$tools/expected.json" "$output/test-results.json" > "$output/inventory.json"
