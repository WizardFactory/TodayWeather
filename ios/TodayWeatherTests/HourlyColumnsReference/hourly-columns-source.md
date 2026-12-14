# 440 pt hourly chart references (whole columns)

These two native reference PNGs are the `-native.png` renders of `MatrixScreenshotTests.weatherPages` from [the Xcode 26.6 iOS release verification artifact](https://github.com/WizardFactory/TodayWeather/actions/runs/47576452289/artifacts/15958208929). That run checked out integration head fd1e43005c00964edb6b8a8feab2ebe2b1e09900 and used the iPhone 17 / iOS 26.5 simulator. The screenshot test renders a fixed 440 × 956 pt viewport with fixtures.

Since IOS-HOURLY-KO-05 (#3360), the 440 pt hourly chart shows whole visible columns: 440 / 7 = 62.86 pt instead of the Cordova 60 pt, so its block no longer matches the Cordova capture. Comparison with the Cordova app ended on 2026-11-24 (#3180), so these two cases now compare with the native render. The Cordova references and the tolerances stay in `MatrixReference/`. `ios/provenance/hourly-columns-captures.json` records the hashes.
