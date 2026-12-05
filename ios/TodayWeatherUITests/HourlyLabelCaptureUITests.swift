import XCTest

/// IOS-HOURLY-KO-01/03/05 evidence (#2613 step 2): the Hourly tab of a fresh ko-KR, de-DE or en-US install with Seoul saved, as the running
/// app draws it on the Simulator, so the hour row can be measured in the original screenshot. Run by
/// ios/tools/hourly-labels/run-capture.sh (loopback fixture server, ad-free build, seeded state); without
/// `TEST_RUNNER_TW_HOURLY_LABELS=1` it skips.
@MainActor
final class HourlyLabelCaptureUITests: XCTestCase {
    func testKoreanSeoulHourlyLabels() throws {
        try capture(language: "ko-KR", locale: "ko_KR", prefix: "ko-seoul-hourly")
    }

    /// IOS-HOURLY-KO-03: German labels widen the columns; the opening scroll shows whole columns.
    func testGermanSeoulHourlyLabels() throws {
        try capture(language: "de-DE", locale: "de_DE", prefix: "de-seoul-hourly")
    }

    /// IOS-HOURLY-KO-05: English labels fit the Cordova column; above 420 pt it becomes whole columns too.
    func testEnglishSeoulHourlyLabels() throws {
        try capture(language: "en-US", locale: "en_US", prefix: "en-seoul-hourly")
    }

    private func capture(language: String, locale: String, prefix: String) throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["TW_HOURLY_LABELS"] == "1",
                          "run by ios/tools/hourly-labels/run-capture.sh")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(\(language))", "-AppleLocale", locale]
        app.launch()
        let chart = app.descendants(matching: .any).matching(identifier: "forecast-chart").firstMatch
        XCTAssertTrue(chart.waitForExistence(timeout: 60), "the Hourly chart")
        XCTAssertTrue(app.buttons["shell-tab-forecast"].isSelected)
        Thread.sleep(forTimeInterval: 2)
        let window = app.windows.firstMatch.frame
        // Points; the screenshot's pixel size over the window width gives the scale.
        var frames: [String: Any] = ["window": [window.minX, window.minY, window.width, window.height]]
        func record(_ name: String) {
            let f = chart.frame
            frames[name] = [f.minX, f.minY, f.width, f.height]
            let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            shot.name = name
            shot.lifetime = .keepAlways
            add(shot)
        }
        // The opening scroll, as the app opens the tab.
        record(prefix)
        // A user's sideways drag on the chart shows the following hours.
        chart.swipeLeft(velocity: .slow)
        Thread.sleep(forTimeInterval: 1.5)
        record("\(prefix)-scrolled")
        let data = try JSONSerialization.data(withJSONObject: frames, options: [.sortedKeys, .prettyPrinted])
        let geometry = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        geometry.name = "\(prefix)-geometry"
        geometry.lifetime = .keepAlways
        add(geometry)
    }
}
