import XCTest

/// IOS-HOURLY-KO-01 evidence (#2613 step 2): the Hourly tab of a fresh ko-KR install with Seoul saved, as the running
/// app draws it on the Simulator, so the hour row can be measured in the original screenshot. Run by
/// ios/tools/hourly-labels/run-capture.sh (loopback fixture server, ad-free build, seeded state); without
/// `TEST_RUNNER_TW_HOURLY_LABELS=1` it skips.
@MainActor
final class HourlyLabelCaptureUITests: XCTestCase {
    func testKoreanSeoulHourlyLabels() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["TW_HOURLY_LABELS"] == "1",
                          "run by ios/tools/hourly-labels/run-capture.sh")
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"]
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
        record("ko-seoul-hourly")
        // A user's sideways drag on the chart shows the following hours.
        chart.swipeLeft(velocity: .slow)
        Thread.sleep(forTimeInterval: 1.5)
        record("ko-seoul-hourly-scrolled")
        let data = try JSONSerialization.data(withJSONObject: frames, options: [.sortedKeys, .prettyPrinted])
        let geometry = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
        geometry.name = "ko-seoul-hourly-geometry"
        geometry.lifetime = .keepAlways
        add(geometry)
    }
}
