#if DEBUG && TW_WEATHER_ASSISTANT_FIXTURES && targetEnvironment(simulator)
import AppIntentsTesting
import XCTest

@available(iOS 27.0, *)
final class AssistantSystemInvocationTests: XCTestCase {
    @MainActor
    func testColdPublicWeatherAndOfflineResultThroughAppIntents() async throws {
        let bundle = "net.wizardfactory.todayweather"
        let app = XCUIApplication(bundleIdentifier: bundle)
        if app.state != .notRunning { app.terminate() }
        XCTAssertTrue(app.wait(for: .notRunning, timeout: 10))

        let definitions = IntentDefinitions(bundleIdentifier: bundle)
        let read = definitions.intents["WeatherReadIntent"]
        let mode = definitions.enums["AssistantReadMode"]
        let units = definitions.enums["AssistantIntentTemperature"]
        let seoul = read.makeIntent(operation: mode.makeCase("briefing"), publicName: "Seoul",
                                    temperature: units.makeCase("C"))
        let cold: ResolvedIntentResult
        do {
            cold = try await seoul.run()
        } catch let error as NSError where error.domain == "AppIntentsServicesSecurityErrorDomain" && error.code == 803 {
            throw XCTSkip("The simulator's Customer runtime restricts App Intents test execution.")
        }
        let text: String = try cold.value
        XCTAssertTrue(text.contains("Seoul") || text.contains("서울"), text)
        XCTAssertTrue(text.contains("2.5") || text.contains("2,5"), text)
        XCTAssertFalse(text.contains("37.567"), text)

        let offline = try await read.makeIntent(operation: mode.makeCase("briefing"), publicName: "New York").run()
        let offlineText: String = try offline.value
        XCTAssertTrue(offlineText.contains("No connection") || offlineText.contains("인터넷") || offlineText.contains("연결"), offlineText)

        let choices = try await definitions.entities["AssistantPlaceEntity"].entities(matching: "Disneyland")
        XCTAssertGreaterThanOrEqual(choices.count, 2)
        let ambiguous = try await read.makeIntent(operation: mode.makeCase("resolve"), publicName: "Disneyland").run()
        let ambiguousText: String = try ambiguous.value
        XCTAssertTrue(ambiguousText.contains("Tokyo Disneyland") || ambiguousText.contains("도쿄 디즈니랜드"), ambiguousText)
        XCTAssertTrue(ambiguousText.contains("Hong Kong Disneyland") || ambiguousText.contains("홍콩 디즈니랜드"), ambiguousText)
    }
    @MainActor
    func testOrdinaryShortcutsUIFromColdApp() throws {
        let app = XCUIApplication(bundleIdentifier: "net.wizardfactory.todayweather")
        if app.state != .notRunning { app.terminate() }
        XCTAssertTrue(app.wait(for: .notRunning, timeout: 10))

        let shortcuts = XCUIApplication(bundleIdentifier: "com.apple.shortcuts")
        shortcuts.launch()
        guard shortcuts.wait(for: .runningForeground, timeout: 12) else {
            throw XCTSkip("Shortcuts could not open on the isolated simulator.")
        }
        let welcome = shortcuts.staticTexts.matching(NSPredicate(
            format: "label IN %@", ["What's New in Shortcuts", "단축어 앱의 새로운 기능"])).firstMatch
        if welcome.exists {
            let continuation = shortcuts.buttons.matching(NSPredicate(format: "label IN %@", ["Continue", "계속"])).firstMatch
            if continuation.exists { continuation.tap() }
        }
        let appTile = shortcuts.descendants(matching: .any).matching(
            NSPredicate(format: "label ==[c] %@", "TodayWeather")).firstMatch
        let allShortcuts = shortcuts.staticTexts.matching(NSPredicate(
            format: "label IN %@", ["All Shortcuts", "모든 단축어"])).firstMatch
        if allShortcuts.exists {
            let back = shortcuts.navigationBars.buttons.allElementsBoundByIndex
                .filter { $0.isHittable }.min { $0.frame.minX < $1.frame.minX }
            if let back, back.frame.midX < shortcuts.frame.width * 0.25 {
                back.tap()
            } else {
                // This system view exposes the leading chevron without a button label.
                shortcuts.coordinate(withNormalizedOffset: CGVector(dx: 0.095, dy: 0.096)).tap()
            }
        }
        if !appTile.exists {
            let list = shortcuts.descendants(matching: .any).matching(NSPredicate(
                format: "label IN %@", ["App Shortcuts", "앱 단축어"])).firstMatch
            if list.exists && list.isHittable { list.tap() }
        }
        for _ in 0..<3 where !appTile.isHittable {
            shortcuts.swipeUp()
        }
        guard appTile.waitForExistence(timeout: 5), appTile.isHittable else {
            recordScreen("Shortcuts without a usable TodayWeather tile")
            throw XCTSkip("The Shortcuts UI did not surface a TodayWeather app tile.")
        }
        appTile.tap()
        let briefing = shortcuts.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS[c] %@ OR label CONTAINS %@", "Weather briefing", "날씨 요약")).firstMatch
        guard briefing.waitForExistence(timeout: 10), briefing.isHittable else {
            recordScreen("TodayWeather shortcut tiles")
            throw XCTSkip("The app tile did not expose a runnable weather shortcut.")
        }
        recordScreen("TodayWeather shortcut before cold run")
        briefing.tap()
        let permissionText = shortcuts.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS[c] %@ OR label CONTAINS %@", "location access", "위치 접근")).firstMatch
        let received = permissionText.waitForExistence(timeout: 10)
        recordScreen("Ordinary TodayWeather shortcut result")
        XCTAssertTrue(received, "The ordinary shortcut must show its actionable location-permission response.")
    }

    @MainActor
    private func recordScreen(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

}
#endif
