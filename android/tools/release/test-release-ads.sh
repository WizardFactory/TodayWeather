#!/bin/sh
# Checks the release ad inputs of app/build.gradle.kts (`checkReleaseAds`, which packageRelease and bundleRelease
# depend on; #3262): a release needs the app ID, the banner unit and the App Open unit, and no longer the native or
# interstitial unit; an absent, malformed or sample app ID, App Open or banner unit is refused, a malformed unit still
# reaches BuildConfig only as an empty string, and a malformed app ID never reaches the release manifest. Each case runs Gradle with made-up IDs in the environment, which
# app/build.gradle.kts reads before android/private.properties, so a local private.properties does not decide a case.
# Needs the Android SDK and Gradle's dependencies, no device and no private input:
#   sh android/tools/release/test-release-ads.sh
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
ANDROID=$(cd "$HERE/../.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
failed=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; failed=1; }

APP_ID=ca-app-pub-1234567890123456~1234567890
BANNER=ca-app-pub-1234567890123456/1111111111
APP_OPEN=ca-app-pub-1234567890123456/2222222222
# The retired units are empty in every case: the release must not need them. app_id is the app ID of the next run.
app_id=$APP_ID
run() { # <banner> <app open> <tasks...>
    banner=$1 open=$2
    shift 2
    (cd "$ANDROID" && env TW_ADMOB_APP_ID_ANDROID="$app_id" TW_ADMOB_BANNER_ANDROID="$banner" TW_ADMOB_APP_OPEN_ANDROID="$open" \
        TW_ADMOB_NATIVE_ANDROID= TW_ADMOB_INTERSTITIAL_ANDROID= ./gradlew -q --console=plain "$@") > "$TMP/out" 2>&1
}
refused() { # <name> <missing variable> <banner> <app open>
    if run "$3" "$4" :app:checkReleaseAds; then bad "$1: accepted"; cat "$TMP/out"
    elif grep -q "a release build needs.*$2" "$TMP/out"; then ok "$1: refused, naming $2"
    else bad "$1: failed without naming $2"; cat "$TMP/out"
    fi
}

if run "$BANNER" "$APP_OPEN" :app:checkReleaseAds; then ok "app ID, banner and App Open without native or interstitial units: accepted"
else bad "app ID, banner and App Open: refused"; cat "$TMP/out"
fi
refused "no App Open unit" TW_ADMOB_APP_OPEN_ANDROID "$BANNER" ""
refused "Google's App Open sample unit" TW_ADMOB_APP_OPEN_ANDROID "$BANNER" ca-app-pub-3940256099942544/9257395921
refused "no banner unit" TW_ADMOB_BANNER_ANDROID "" "$APP_OPEN"

# A malformed App Open value (a quote would end the Java string) is refused, and BuildConfig still compiles from "".
BUILD_CONFIG=$ANDROID/app/build/generated/source/buildConfig/release/net/wizardfactory/todayweather/BuildConfig.java
if run "$BANNER" 'ca-app-pub-1234567890123456/2222222222"; int x = 1; //' --continue :app:generateReleaseBuildConfig :app:checkReleaseAds; then
    bad "malformed App Open unit: accepted"
elif ! grep -q "a release build needs.*TW_ADMOB_APP_OPEN_ANDROID" "$TMP/out"; then bad "malformed App Open unit: not named"; cat "$TMP/out"
elif grep -q 'String APP_OPEN_AD_UNIT = "";' "$BUILD_CONFIG" && grep -q "String BANNER_AD_UNIT = \"$BANNER\";" "$BUILD_CONFIG" &&
    ! grep -q 'NATIVE_AD_UNIT\|INTERSTITIAL_AD_UNIT' "$BUILD_CONFIG"; then
    ok "malformed App Open unit: refused; BuildConfig has it empty, the banner unit, and no native or interstitial unit"
else bad "malformed App Open unit: BuildConfig is not as expected"; grep 'AD_UNIT' "$BUILD_CONFIG" || true
fi

# The app ID goes into the manifest (com.google.android.gms.ads.APPLICATION_ID): one that is not an AdMob app ID
# (ca-app-pub-<16 digits>~<10 digits>) or is Google's sample is refused like a missing one (CODEX-3268-1).
app_id=invalid-app-id
refused "an app ID that is not an AdMob app ID" TW_ADMOB_APP_ID_ANDROID "$BANNER" "$APP_OPEN"
app_id=ca-app-pub-1234567890123456/1234567890
refused "an ad unit ID given as the app ID" TW_ADMOB_APP_ID_ANDROID "$BANNER" "$APP_OPEN"
app_id=ca-app-pub-3940256099942544~3347511713
refused "Google's sample app ID" TW_ADMOB_APP_ID_ANDROID "$BANNER" "$APP_OPEN"
app_id=""
refused "no app ID" TW_ADMOB_APP_ID_ANDROID "$BANNER" "$APP_OPEN"
# A malformed app ID (a quote would end the XML attribute) is refused, and the release manifest gets Google's sample
# app ID instead of it, as a build without the input does.
app_id='ca-app-pub-1234567890123456~1234567890" x="'
MANIFEST=$ANDROID/app/build/intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml
if run "$BANNER" "$APP_OPEN" --continue :app:processReleaseMainManifest :app:checkReleaseAds; then
    bad "malformed app ID: accepted"
elif ! grep -q "a release build needs.*TW_ADMOB_APP_ID_ANDROID" "$TMP/out"; then bad "malformed app ID: not named"; cat "$TMP/out"
elif grep -q 'android:value="ca-app-pub-3940256099942544~3347511713"' "$MANIFEST" && ! grep -q '1234567890123456~1234567890' "$MANIFEST"; then
    ok "malformed app ID: refused; the release manifest has the sample app ID, not the input"
else bad "malformed app ID: the release manifest is not as expected"; grep -n 'APPLICATION_ID' -A1 "$MANIFEST" || cat "$TMP/out"
fi
app_id=$APP_ID
exit $failed
