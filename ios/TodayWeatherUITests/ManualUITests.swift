import XCTest
import Vision
import UIKit

/// The screenshots of the native user manual (IN-18 part 3, #2967; `docs/user/ios-app/`): the app launched as a user
/// opens it on a fresh install, in Korean, and walked through the journeys of the Cordova manual with real taps,
/// typing and swipes, a named screenshot at each step (`NN-name`). Run by ios/tools/manual/run-manual-capture.sh, which
/// builds the app ad hoc signed with the private server URL and Places key (read-only weather, geocode, nationwide and
/// warning GETs; no Firebase configuration, so no push token and no push request), grants location while in use at
/// Seoul City Hall, answers the tracking question and passes `TEST_RUNNER_TW_MANUAL_UI=1`; without it the test skips.
/// `TEST_RUNNER_TW_MANUAL_ADS=off` marks a build without ad units (the script's `--no-ads`).
/// The journey edits alarms only to discard them, and returns units and theme to °C and light.
@MainActor
final class ManualUITests: XCTestCase {
    let enabled = ProcessInfo.processInfo.environment["TW_MANUAL_UI"] == "1"
    /// An ad-free capture (`--no-ads`, #3122): the app was built without ad units, so no screenshot may show an ad.
    let adsOff = ProcessInfo.processInfo.environment["TW_MANUAL_ADS"] == "off"
    var app: XCUIApplication!
    var storeLanguage = "ko"

    func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    func tap(_ identifier: String, _ seconds: TimeInterval = 30) {
        let e = element(identifier)
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "\(identifier)")
        e.tap()
        Thread.sleep(forTimeInterval: 1)
    }

    func wait(_ identifier: String, _ seconds: TimeInterval = 60) {
        XCTAssertTrue(element(identifier).waitForExistence(timeout: seconds), "\(identifier)")
        Thread.sleep(forTimeInterval: 1.5)
    }

    func shot(_ name: String, screenshot: XCUIScreenshot? = nil) {
        if screenshot == nil { Thread.sleep(forTimeInterval: 0.8) }
        // Not over the system share sheet (querying the app's tree under it stalls the run) or on the Home Screen.
        if adsOff && !name.contains("share") && !name.contains("widgets") {
            // The anchored banner: the only in-app ad view since #3263 retired the native cards.
            let ad = app.descendants(matching: .any).matching(NSPredicate(format: "identifier IN {'admob-banner', 'shell-banner'}"))
            XCTAssertFalse(ad.firstMatch.exists, "\(name): an ad-free capture shows no banner")
        }
        let attachment = XCTAttachment(screenshot: screenshot ?? XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    var title: String {
        let bar = element("shell-title")
        guard bar.exists else { return "" }
        return bar.staticTexts.allElementsBoundByIndex.map(\.label).first { !$0.isEmpty } ?? bar.label
    }

    func waitForTitle(_ matches: (String) -> Bool, _ seconds: TimeInterval = 60) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if matches(title) { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    /// A result tapped as a user does: with the keyboard up the first tap only closes it.
    func tapResult(_ identifier: String) {
        let keyboard = app.keyboards.firstMatch
        if keyboard.exists {
            tap(identifier)
            let end = Date().addingTimeInterval(5)
            while keyboard.exists && Date() < end { Thread.sleep(forTimeInterval: 0.2) }
        }
        tap(identifier)
    }

    /// Scrolls the page up until `identifier` is hittable (at most 8 swipes).
    func reveal(_ identifier: String) {
        let e = element(identifier)
        XCTAssertTrue(e.waitForExistence(timeout: 30), identifier)
        for _ in 0..<8 where !e.isHittable { app.swipeUp(velocity: .slow) }
        Thread.sleep(forTimeInterval: 1)
    }

    /// UMP's IDFA explainer and the system's tracking prompt, when they show over the first tab (the simulator's
    /// tracking answer is not always taken from its settings): Continue, then "Ask App Not to Track".
    func dismissConsent() {
        let next = app.buttons.matching(identifier: "Continue").firstMatch
        guard next.waitForExistence(timeout: 8) else { return }
        next.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let ask = springboard.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'Not to Track' OR label CONTAINS '추적 금지'")).firstMatch
        if ask.waitForExistence(timeout: 10) { ask.tap() }
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// Taps `identifier` until `done` holds (at most three taps): a tap while a popup still animates can be lost.
    func tap(_ identifier: String, until done: () -> Bool) {
        let e = element(identifier)
        XCTAssertTrue(e.waitForExistence(timeout: 30), "\(identifier)")
        Thread.sleep(forTimeInterval: 0.8)
        for _ in 0..<3 where !done() {
            if e.exists { e.tap() }
            Thread.sleep(forTimeInterval: 1.5)
        }
        XCTAssertTrue(done(), "after tapping \(identifier)")
    }

    func closePopup(_ index: Int) {
        tap("popup-button-\(index)", until: { !element("popup").exists })
    }

    /// Back from the settings pages to the tabs (S08, then S07 when it is under it).
    func settingsBack() {
        for _ in 0..<4 where element("settings-back").exists {
            if element("settings-back").isHittable { element("settings-back").tap() }
            Thread.sleep(forTimeInterval: 1.2)
        }
        XCTAssertFalse(element("settings-back").exists, "back to the tabs")
    }

    func openMenu() {
        tap("shell-menu-button", until: { element("shell-menu-back").isHittable })
        Thread.sleep(forTimeInterval: 0.5)
    }

    func search(_ word: String) {
        tap("shell-tab-search")
        let input = element("places-input")
        XCTAssertTrue(input.waitForExistence(timeout: 30))
        input.tap()
        input.typeText(word)
        Thread.sleep(forTimeInterval: 3)
        // The keyboard's Done closes it, so the results under it can be seen and tapped.
        input.typeText("\n")
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// From the menu: the temperature unit's list, the choice, back to the tabs.
    func temperature(_ value: String, shoot: Bool) {
        openMenu()
        tap("shell-menu-units")
        if shoot { shot("27-units") }
        tap("settings-row-temperatureUnit")
        if shoot { shot("28-temperature") }
        tap("settings-row-\(value)")
        settingsBack()
    }

    func theme(_ value: String, shoot: Bool) {
        openMenu()
        tap("shell-menu-theme")
        if shoot { shot("32-theme") }
        tap("settings-row-\(value)")
        settingsBack()
    }

    /// #3313 SC-1: a ko-KR user viewing saved Tokyo on Hourly's default Weather view scrolls the page with real touches
    /// (XCUITest swipes through the actual scroll view) until the official-warnings footer lies fully in the window
    /// above the bottom menu, then taps its measured center. Run by ios/tools/manual/run-tokyo-footer-check.sh: an
    /// ad-free build on the loopback Tokyo fixture with Tokyo seeded, and a recorder injected into the app process that
    /// writes the handed-off URL to `TW_HANDOFF_RECORD` instead of opening a browser.
    func testKoreanTokyoWeatherFooterCanBeReachedBySwiping() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["TW_SC1_UI"] == "1", "run by ios/tools/manual/run-tokyo-footer-check.sh")
        let record = try XCTUnwrap(env["TW_HANDOFF_RECORD"], "the handoff record path")
        let recorder = try XCTUnwrap(env["TW_HANDOFF_DYLIB"], "the recorder library")
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"]
        app.launchEnvironment["DYLD_INSERT_LIBRARIES"] = recorder
        app.launchEnvironment["TW_HANDOFF_RECORD"] = record
        app.launch()
        XCTAssertTrue(waitForTitle({ $0 == "Tokyo" }), "saved Tokyo opens on Hourly")
        // The browser boundary must be active before any tap can hand a URL to the system.
        XCTAssertTrue(FileManager.default.fileExists(atPath: record + ".loaded"), "the handoff recorder loaded in the app")
        XCTAssertFalse(FileManager.default.fileExists(atPath: record), "nothing handed off before the tap")
        wait("forecast-hero-temperature")
        XCTAssertTrue(element("forecast-hero-temperature").label.contains("24"), element("forecast-hero-temperature").label)
        let weather = element("regional-pill-weather")
        XCTAssertTrue(weather.waitForExistence(timeout: 20))
        XCTAssertTrue(weather.isSelected, "the default Weather view")
        XCTAssertFalse(element("regional-hourly-wind").exists, "not the Wind view")
        XCTAssertFalse(element("regional-warning").exists, "no warning banner")
        XCTAssertFalse(element("shell-banner-strip").exists, "ad-free build: no banner strip")
        for id in ["search", "forecast", "dailyforecast", "air"] {
            XCTAssertTrue(app.buttons["shell-tab-\(id)"].exists, "Korean tab \(id)")
        }
        XCTAssertTrue(app.buttons["shell-tab-forecast"].isSelected)

        let window = app.windows.firstMatch
        let bar = element("shell-bottom-menu")
        let page = element("shell-page-forecast")
        let footer = app.buttons["regional-warning-portal"].firstMatch
        XCTAssertTrue(window.exists && bar.exists && page.exists)
        XCTAssertTrue(footer.waitForExistence(timeout: 10), "the footer is in the page")
        XCTAssertTrue(footer.label.contains("현지 공식 기상특보"), footer.label)
        XCTAssertGreaterThan(bar.frame.minY, window.frame.midY)
        func rect(_ frame: CGRect) -> [CGFloat] { [frame.minX, frame.minY, frame.width, frame.height] }
        var frames: [[String: Any]] = []
        var tapped: [String: Any] = [:]
        func observe(_ swipe: Int) -> Bool {
            let frame = footer.frame
            let menu = bar.frame
            let within = !frame.isEmpty && window.frame.contains(frame) && frame.maxY <= menu.minY
            let hittable = footer.isHittable
            frames.append(["swipes": swipe, "footer": rect(frame), "window": rect(window.frame), "bottomMenu": rect(menu),
                           "page": rect(page.frame), "visibleAboveMenu": within, "hittable": hittable])
            return within && hittable
        }
        defer { addStoreObservation("sc1-tokyo-footer-geometry", ["frames": frames, "tap": tapped]) }
        var reachable = observe(0)
        XCTAssertFalse(reachable, "the footer starts below the visible page, so the swipe is what reveals it")
        shot("sc1-tokyo-weather-before-swipe")
        var swipes = 0
        while !reachable && swipes < 8 {
            swipes += 1
            page.swipeUp(velocity: .slow)
            Thread.sleep(forTimeInterval: 1.2)
            reachable = observe(swipes)
        }
        // Further swipes at the end of the page must leave the footer where it is (the page ends above the menu).
        page.swipeUp(velocity: .slow)
        Thread.sleep(forTimeInterval: 1.2)
        let settled = observe(swipes + 1)
        shot("sc1-tokyo-weather-footer-visible")
        XCTAssertTrue(reachable, "swiping reveals the complete hittable footer above the bottom menu: \(frames)")
        XCTAssertTrue(settled, "at the end of the page the footer stays above the bottom menu: \(frames)")
        XCTAssertTrue(weather.isSelected, "still the Weather view")
        XCTAssertTrue(app.buttons["shell-tab-forecast"].isSelected)

        let target = footer.frame
        let origin = window.frame.origin
        tapped = ["center": [target.midX, target.midY], "footer": rect(target), "bottomMenu": rect(bar.frame)]
        // A coordinate tap at the measured center: the system's hit testing decides what receives the touch.
        window.coordinate(withNormalizedOffset: .zero)
            .withOffset(CGVector(dx: target.midX - origin.x, dy: target.midY - origin.y)).tap()
        let deadline = Date().addingTimeInterval(10)
        var handed = ""
        while Date() < deadline {
            handed = (try? String(contentsOfFile: record, encoding: .utf8)) ?? ""
            if !handed.isEmpty { break }
            Thread.sleep(forTimeInterval: 0.3)
        }
        tapped["handoff"] = handed
        XCTAssertEqual(handed.split(separator: "\n").map(String.init), ["https://www.jma.go.jp/bosai/warning/"])
        XCTAssertEqual(app.state, .runningForeground, "the recorder kept the browser closed")
        XCTAssertTrue(app.buttons["shell-tab-forecast"].isSelected, "the tap did not reach a tab")
        shot("sc1-tokyo-weather-after-footer-tap")
    }

    /// The App Store screens (#3122) with Seoul saved, on the run's iPhone or iPad: hourly weather
    /// with yesterday's comparison, the expanded hourly details, daily forecasts, air quality and the Home Screen with
    /// the app's widgets. Run by
    /// `run-manual-capture.sh --no-ads --store`, which passes `TEST_RUNNER_TW_STORE_UI=1`; only ad-free.
    func testCaptureTheStoreScreens() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["TW_STORE_UI"] == "1" && adsOff,
                          "run by ios/tools/manual/run-manual-capture.sh --no-ads --store")
        continueAfterFailure = false
        app = XCUIApplication()
        let env = ProcessInfo.processInfo.environment
        let locale = env["TW_STORE_LOCALE"] ?? "ko-KR"
        storeLanguage = String(locale.prefix(2))
        let city = env["TW_STORE_CITY"].flatMap { $0.isEmpty ? nil : $0 }
        app.launchArguments += ["-AppleLanguages", "(\(locale))", "-AppleLocale", locale.replacingOccurrences(of: "-", with: "_")]
        // Start the forecast request once XCTest is ready, with the localized state seeded before launch.
        app.launch()
        if city == nil {
            wait("popup-button-0", 120)
            closePopup(0)
            let seoul = element("start-shortcut-0")
            XCTAssertTrue(seoul.waitForExistence(timeout: 30))
            XCTAssertEqual(seoul.label, "서울")
            seoul.tap()
        }
        let expectedCity = city ?? "서울"
        guard waitForTitle({ $0 == expectedCity }, 90) else {
            if city != nil {
                attachStoreDiagnosticImage("app-title-observation-failed", screenshot: XCUIScreen.main.screenshot())
            }
            XCTFail("Expected Hourly title \(expectedCity), observed \(title.debugDescription)")
            return
        }
        wait("forecast-chart")
        if city != nil {
            XCTAssertTrue(element("shell-tab-forecast").isSelected, "the saved place opened on Hourly")
            let ids = ["search", "forecast", "dailyforecast"]
            let raw = Data(try XCTUnwrap(env["TW_STORE_LABELS"]).utf8)
            let labels = try JSONDecoder().decode([String].self, from: raw)
            XCTAssertEqual(labels.count, ids.count)
            for (id, label) in zip(ids, labels) {
                let tab = element("shell-tab-\(id)")
                XCTAssertTrue(tab.exists && (tab.label.contains(label) || tab.staticTexts[label].exists), "\(id): \(label)")
            }
            let showsAir = element("shell-tab-air").exists
            XCTAssertEqual(showsAir, storeLanguage == "ko")
            let observed = (ids + ["air"]).filter { element("shell-tab-\($0)").exists }
            addStoreObservation("store-shell-observation", ["tabs": observed, "city": title])
        }
        Thread.sleep(forTimeInterval: 3)
        shot("store-01-compare")
        if city != nil {
            try expandStoreChart()
        } else {
            tap("chart-expander")
            Thread.sleep(forTimeInterval: 1.5)
        }
        shot("store-02-hourly")
        tap("chart-expander")
        tap("shell-tab-dailyforecast")
        wait("forecast-chart")
        if city != nil {
            XCTAssertTrue(element("shell-tab-dailyforecast").isSelected, "the Daily tab is selected")
        }
        shot("store-03-daily")
        if storeLanguage == "ko" {
            tap("shell-tab-air")
            wait("air-header")
        } else {
            tap("shell-tab-forecast")
            tap("forecast-summary-air")
            wait("regional-air-sheet")
            XCTAssertFalse(element("shell-tab-air").exists)
        }
        Thread.sleep(forTimeInterval: 2)
        shot("store-04-air")

        // Add both medium widgets through SpringBoard's gallery after clearing the first Home Screen page.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 2)
        if city != nil {
            try selectStoreHomePage(springboard)
        } else {
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: 2)
        }
        // Gallery pages: Classic Color, Morning Sky and Temperature Curve, each small then medium. A new widget goes
        // to the top of the page, so the one added last is uppermost.
        try removeOtherWidgets(springboard, localizedStoreLocale: city == nil ? nil : locale)
        if city != nil {
            try selectStoreHomePage(springboard)
        }
        let systemLabel: String?
        if city != nil && storeLanguage != "en" {
            systemLabel = try XCTUnwrap(env["TW_STORE_SPRINGBOARD_ADD"], "expected OS Add Widget label")
        } else {
            systemLabel = nil
        }
        if let city {
            try addStoreWidgetGalleries(systemLabel: systemLabel, beginEditing: {
                try beginStoreHomeEditing(springboard)
            }) { edit, page, label in
                try addWidget(springboard, galleryPage: page, expectedSystemLabel: label, editControl: edit)
            }
            try finishStoreHomeEditing(springboard)
            let temperature = try XCTUnwrap(env["TW_STORE_WIDGET_TEMPERATURE"])
            let (screenshot, observed) = try waitForStoreWidgets(springboard, locale: locale, city: city, temperature: temperature)
            addStoreObservation("store-widget-observation", ["05-widgets": observed])
            shot("store-05-widgets", screenshot: screenshot)
        } else {
            try addWidget(springboard, galleryPage: 1)
            try addWidget(springboard, galleryPage: 5)
            let done = widgetButton(springboard, .done)
            XCTAssertTrue(done.waitForExistence(timeout: 10), "Home Screen editing")
            done.tap()
            Thread.sleep(forTimeInterval: 5)
            shot("store-05-widgets")
        }
    }

    private func addStoreObservation(_ name: String, _ observation: [String: Any]) {
        do {
            let data = try JSONSerialization.data(withJSONObject: observation, options: [.sortedKeys, .prettyPrinted])
            let attachment = XCTAttachment(data: data, uniformTypeIdentifier: "public.json")
            attachment.name = name
            attachment.lifetime = .keepAlways
            add(attachment)
        } catch {
            XCTFail("Could not encode \(name): \(error)")
        }
    }

    private func attachStoreDiagnosticImage(_ name: String, screenshot: XCUIScreenshot) {
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func expandStoreChart() throws {
        let chart = element("forecast-chart")
        let expander = element("chart-expander")
        let collapsedHeight = chart.frame.height
        // The visible chart grows by the height of the weather detail rows when the tap is applied.
        for _ in 0..<2 {
            if chart.frame.height >= collapsedHeight + 20 { return }
            guard collapsedHeight > 0 && expander.isHittable else { break }
            expander.tap()
            let deadline = Date().addingTimeInterval(6)
            while Date() < deadline {
                if chart.frame.height >= collapsedHeight + 20 { return }
                Thread.sleep(forTimeInterval: 0.25)
            }
        }
        attachStoreDiagnosticImage("app-chart-observation-failed", screenshot: XCUIScreen.main.screenshot())
        XCTFail("Hourly chart did not expand: \(collapsedHeight) to \(chart.frame.height) pt")
        throw StoreObservationError.chartDidNotExpand
    }

    private enum StoreObservationError: Error {
        case chartDidNotExpand, missingHomePage, homeEditingUnavailable
        case missingRecognitionLanguage, missingWidgets, missingGalleryConfirmation
        case defaultWidgetsRemain([String])
    }

    private func isStoreHomePage(_ springboard: XCUIApplication) -> Bool {
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let filesNames = ["ko": "파일", "ja": "ファイル", "es": "Archivos", "de": "Dateien", "pt": "Arquivos", "fr": "Fichiers"]
        let photosNames = ["ko": "사진", "ja": "写真", "es": "Fotos", "de": "Fotos", "pt": "Fotos", "fr": "Photos"]
        let name = isPad ? filesNames[storeLanguage] ?? "Files" : photosNames[storeLanguage] ?? "Photos"
        let identifier = isPad ? "com.apple.DocumentsApp" : "com.apple.mobileslideshow"
        let home = springboard.frame
        // Files (iPad) and Photos (iPhone) are on the stock first page. Exclude the iPad's persistent Dock.
        return springboard.icons.matching(NSPredicate(format: "identifier == %@ OR label ==[c] %@", identifier, name))
            .allElementsBoundByIndex.contains { icon in
                icon.isHittable && icon.frame.maxY < home.minY + home.height * 0.85
            }
    }

    private func selectStoreHomePage(_ springboard: XCUIApplication) throws {
        guard restoreStoreSpringBoard(isForeground: { springboard.state == .runningForeground },
                                      pressHome: { XCUIDevice.shared.press(.home) },
                                      waitForForeground: { springboard.wait(for: .runningForeground, timeout: 8) }) else {
            attachStoreDiagnosticImage("springboard-home-observation-failed", screenshot: XCUIScreen.main.screenshot())
            XCTFail("SpringBoard did not return to the foreground: \(springboard.debugDescription)")
            throw StoreObservationError.missingHomePage
        }
        if isStoreHomePage(springboard) { return }
        // XCTest can return to the second of the stock pages, where the test runner was installed.
        springboard.swipeRight()
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if isStoreHomePage(springboard) { return }
            Thread.sleep(forTimeInterval: 0.5)
        }
        attachStoreDiagnosticImage("springboard-home-observation-failed", screenshot: XCUIScreen.main.screenshot())
        XCTFail("The stock first Home Screen page was not visible: \(springboard.debugDescription)")
        throw StoreObservationError.missingHomePage
    }

    private func restoreStoreSpringBoard(isForeground: () -> Bool, pressHome: () -> Void,
                                         waitForForeground: () -> Bool) -> Bool {
        if isForeground() { return true }
        pressHome()
        return waitForForeground()
    }

    func testStoreHomePageRecoversForegroundBeforeNavigation() {
        var actions: [String] = []
        func recover(_ foreground: Bool, restored: Bool) -> Bool {
            restoreStoreSpringBoard(isForeground: { foreground }, pressHome: {
                actions.append("Home")
            }, waitForForeground: {
                actions.append("wait")
                return restored
            })
        }
        XCTAssertTrue(recover(true, restored: true))
        XCTAssertTrue(actions.isEmpty)
        XCTAssertTrue(recover(false, restored: true))
        XCTAssertEqual(actions, ["Home", "wait"])
        actions.removeAll()
        XCTAssertFalse(recover(false, restored: false))
        XCTAssertEqual(actions, ["Home", "wait"])
    }

    private func beginStoreHomeEditing(_ springboard: XCUIApplication) throws -> XCUIElement {
        let edit = widgetButton(springboard, .edit)
        if edit.exists && edit.isHittable { return edit }
        let screen = springboard.frame
        let icons = springboard.icons.allElementsBoundByIndex.map(\.frame).filter { !$0.isEmpty }
        for offset in storeEditingPoints(screen: screen, icons: icons).prefix(2) {
            springboard.coordinate(withNormalizedOffset: offset).press(forDuration: 1.6)
            if edit.waitForExistence(timeout: 8), edit.isHittable { return edit }
        }
        throw storeHomeEditingFailure(springboard, reason: "First Home Screen page did not enter editing")
    }

    private func finishStoreHomeEditing(_ springboard: XCUIApplication) throws {
        let edit = widgetButton(springboard, .edit)
        let done = widgetButton(springboard, .done)
        let homeSettled = waitForStableStoreHome(now: { ProcessInfo.processInfo.systemUptime }, observe: {
            let doneVisible = done.exists
            let editorVisible = doneVisible || edit.exists
            let firstPage = !editorVisible && springboard.state == .runningForeground && isStoreHomePage(springboard)
            return (firstPage, editorVisible, doneVisible && done.isHittable)
        }, finishEditing: { done.tap() }, pause: { Thread.sleep(forTimeInterval: 0.5) })
        guard homeSettled else {
            throw storeHomeEditingFailure(springboard, reason: "First Home Screen page did not leave editing")
        }
    }

    private func waitForStableStoreHome(
        now: () -> TimeInterval, observe: () -> (firstPage: Bool, editorVisible: Bool, doneHittable: Bool),
        finishEditing: () -> Void, pause: () -> Void
    ) -> Bool {
        let start = now()
        let limit = start + 28
        var deadline = start + 10
        var tappedDone = false
        var startedConfirmation = false
        var previousWasPlainHome = false
        while now() < deadline {
            let observation = observe()
            let completedAt = now()
            guard completedAt < limit else { return false }
            if observation.doneHittable && !tappedDone {
                finishEditing()
                tappedDone = true
                deadline = min(now() + 10, limit)
            }
            let plainHome = observation.firstPage && !observation.editorVisible
            if previousWasPlainHome && plainHome { return true }
            if plainHome && !startedConfirmation {
                // A slow AX lookup can spend the transition budget before confirming the first sample.
                deadline = min(max(deadline, completedAt + 8), limit)
                startedConfirmation = true
            }
            previousWasPlainHome = plainHome
            pause()
        }
        return false
    }

    private func storeHomeEditingFailure(_ springboard: XCUIApplication, reason: String) -> StoreObservationError {
        attachStoreDiagnosticImage("springboard-home-observation-failed", screenshot: XCUIScreen.main.screenshot())
        XCTFail("\(reason): \(springboard.debugDescription)")
        return .homeEditingUnavailable
    }

    private func addStoreWidgetGalleries<EditControl>(systemLabel: String?, beginEditing: () throws -> EditControl,
                                                      add: (EditControl, Int, String?) throws -> Void) rethrows {
        try add(try beginEditing(), 1, systemLabel)
        try add(try beginEditing(), 5, nil)
    }

    func testStoreWidgetGalleryReacquiresEditAfterFirstAddition() throws {
        var control: Int?
        var acquisitionCount = 0
        var pages: [Int] = []
        try addStoreWidgetGalleries(systemLabel: "위젯 추가", beginEditing: {
            XCTAssertNil(control)
            acquisitionCount += 1
            control = acquisitionCount
            return try XCTUnwrap(control)
        }) { edit, page, label in
            XCTAssertEqual(edit, pages.count + 1)
            XCTAssertEqual(label, pages.isEmpty ? "위젯 추가" : nil)
            pages.append(page)
            control = nil
        }
        XCTAssertEqual(pages, [1, 5])
        XCTAssertEqual(acquisitionCount, 2)
    }

    func testStoreHomeExitWaitsThroughEditingAndRejectsAnUnsettledPage() {
        func check(_ states: [(Bool, Bool, Bool)], expected: Bool, taps: Int) {
            var samples = states.makeIterator()
            var elapsed: TimeInterval = 0
            var actualTaps = 0
            let result = waitForStableStoreHome(now: { elapsed }, observe: {
                return samples.next() ?? (false, true, false)
            }, finishEditing: { actualTaps += 1 }, pause: { elapsed += 1 })
            XCTAssertEqual(result, expected)
            XCTAssertEqual(actualTaps, taps)
            XCTAssertLessThanOrEqual(elapsed, 28)
        }
        let editing = (true, true, false)
        let done = (true, true, true)
        let plain = (true, false, false)
        let wrongPage = (false, false, false)
        check([editing, done, done, plain, editing, plain, plain], expected: true, taps: 1)
        check([editing, done, plain, done], expected: false, taps: 1)
        check([editing, editing], expected: false, taps: 0)
        check([wrongPage, wrongPage], expected: false, taps: 0)
    }

    func testStoreHomeExitConfirmsAfterSlowAccessibilitySamples() {
        let done = (true, true, true)
        let plain = (true, false, false)
        let wrongPage = (false, false, false)
        func check(_ terminal: (Bool, Bool, Bool), terminalTime: TimeInterval, expected: Bool) {
            var elapsed: TimeInterval = 0
            var samples = [(1.0, done), (11.8, plain), (terminalTime, terminal)].makeIterator()
            var taps = 0
            let settled = waitForStableStoreHome(now: { elapsed }, observe: {
                if let (duration, state) = samples.next() {
                    elapsed = duration
                    return state
                }
                return wrongPage
            }, finishEditing: { elapsed = 2.4; taps += 1 }, pause: { elapsed += 0.5 })
            XCTAssertEqual(settled, expected)
            XCTAssertEqual(taps, 1)
        }
        check(plain, terminalTime: 15.0, expected: true)
        check(wrongPage, terminalTime: 15.0, expected: false)
        check(plain, terminalTime: 28.1, expected: false)
    }

    private func storeEditingPoints(screen: CGRect, icons: [CGRect]) -> [CGVector] {
        guard !screen.isEmpty else { return [] }
        let candidates = [CGVector(dx: 0.5, dy: 0.77), CGVector(dx: 0.5, dy: 0.82), CGVector(dx: 0.5, dy: 0.64),
                          CGVector(dx: 0.15, dy: 0.73), CGVector(dx: 0.85, dy: 0.73)]
        return candidates.filter { offset in
            let point = CGPoint(x: screen.minX + offset.dx * screen.width, y: screen.minY + offset.dy * screen.height)
            return !icons.contains { $0.insetBy(dx: -12, dy: -12).contains(point) }
        }
    }

    func testStoreHomeEditingSkipsOccupiedPressPoints() {
        let screen = CGRect(x: 0, y: 0, width: 1000, height: 1000)
        let icon = CGRect(x: 486, y: 739, width: 36, height: 33)
        XCTAssertEqual(storeEditingPoints(screen: screen, icons: [icon]).first?.dy, 0.82)
        XCTAssertEqual(storeEditingPoints(screen: screen, icons: []).first?.dy, 0.77)
        XCTAssertTrue(storeEditingPoints(screen: .zero, icons: []).isEmpty)
    }

    private func storeTextRequest(locale: String) throws -> VNRecognizeTextRequest {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        request.minimumTextHeight = 0.006
        let supported = try request.supportedRecognitionLanguages()
        let language = String(locale.prefix(2))
        guard let recognitionLanguage = supported.first(where: { $0 == locale || $0 == language || $0.hasPrefix(language + "-") }) else {
            XCTFail("No Vision text recognition language for \(locale)")
            throw StoreObservationError.missingRecognitionLanguage
        }
        request.recognitionLanguages = [recognitionLanguage]
        return request
    }

    private func storeScreenText(_ screenshot: XCUIScreenshot, request: VNRecognizeTextRequest)
        throws -> [(text: String, box: CGRect)] {
        try VNImageRequestHandler(data: screenshot.pngRepresentation).perform([request])
        return (request.results ?? []).compactMap { observation in
            guard let text = observation.topCandidates(1).first?.string else { return nil }
            return (text, observation.boundingBox)
        }
    }

    /// WidgetKit paints into SpringBoard. Check the exact pixels that will become the attachment so
    /// a delayed timeline, a gallery preview or the wrong Home Screen page cannot pass.
    private func waitForStoreWidgets(_ springboard: XCUIApplication, locale: String, city: String, temperature: String)
        throws -> (XCUIScreenshot, [[String: String]]) {
        let request = try storeTextRequest(locale: locale)
        let cityRequest = try storeTextRequest(locale: locale)
        cityRequest.minimumTextHeight = 0.25
        let currentReadingRequest = try storeTextRequest(locale: locale)
        currentReadingRequest.minimumTextHeight = 0.25
        let deadline = Date().addingTimeInterval(60)
        let screen = springboard.frame.size
        var lastText: [String] = []
        var lastReadings: [String?] = []
        var lastHomeScreen: XCUIScreenshot?
        while Date() < deadline {
            if springboard.state == .runningForeground && !widgetButton(springboard, .done).exists {
                let screenshot = XCUIScreen.main.screenshot()
                lastHomeScreen = screenshot
                let words = try storeScreenText(screenshot, request: request)
                lastText = words.map { $0.text }
                lastReadings = []
                if screen.width > 0, screen.height > 0, let image = screenshot.image.cgImage {
                    let cities = try observedStoreWidgetCities(city, in: words, image: image, screen: screen, request: cityRequest)
                    guard cities.count == 2, isStoreHomePage(springboard) else {
                        Thread.sleep(forTimeInterval: 2)
                        continue
                    }
                    let regions = cities.map { currentReadingRegion(city: $0.box, screen: screen, image: image) }
                    if !regions[0].intersects(regions[1]) {
                        lastReadings = try regions.map { try recognizeCurrentReading(image, region: $0, request: currentReadingRequest) }
                    }
                    let readings = lastReadings.compactMap { $0 }
                    if readings.count == 2 && readings.allSatisfy({ $0 == temperature }) {
                        let observed = zip(cities, readings).map { city, reading in
                            ["widget": "weather", "city": city.text.trimmingCharacters(in: .whitespaces), "reading": reading]
                        }
                        return (screenshot, observed)
                    }
                }
            }
            Thread.sleep(forTimeInterval: 2)
        }
        if let lastHomeScreen {
            attachStoreDiagnosticImage("springboard-widget-observation-failed", screenshot: lastHomeScreen)
        }
        XCTFail("Expected two \(city) widgets on the first Home Screen page with \(temperature). Current readings: \(lastReadings); visible text: \(lastText)")
        throw StoreObservationError.missingWidgets
    }

    private func observedStoreWidgetCities(
        _ city: String, in words: [(text: String, box: CGRect)], image: CGImage, screen: CGSize,
        request: VNRecognizeTextRequest
    ) throws -> [(text: String, box: CGRect)] {
        let exact = words.filter { $0.text.trimmingCharacters(in: .whitespaces) == city }
        if exact.count == 2 { return exact }

        // A whole-screen observation may miss an accent. Its text can locate the region,
        // but only the exact text read from each city crop counts as evidence.
        let locator = city.folding(options: .diacriticInsensitive, locale: nil)
        let candidates = words.filter {
            $0.text.trimmingCharacters(in: .whitespaces).folding(options: .diacriticInsensitive, locale: nil) == locator
        }
        guard candidates.count == 2, !candidates[0].box.intersects(candidates[1].box) else { return [] }
        let width = CGFloat(image.width)
        let height = CGFloat(image.height)
        return try candidates.compactMap { candidate in
            let box = candidate.box
            let region = CGRect(x: box.minX * width, y: (1 - box.maxY) * height,
                                width: box.width * width, height: box.height * height)
                .insetBy(dx: -3 * width / screen.width, dy: -4 * height / screen.height).integral
            guard let crop = image.cropping(to: region), let ink = readingInk(crop),
                  let normalized = normalizedReadingImage(ink, width: crop.width, height: crop.height),
                  let text = try readingText(normalized, request: request), text == city else { return nil }
            return (text, box)
        }
    }

    func testStoreSpanishWidgetCitiesFromRetainedHomePixels() throws {
        let env = ProcessInfo.processInfo.environment
        try XCTSkipUnless(env["TW_STORE_SPANISH_WIDGET_REFERENCE"] != nil, "requires the original fixture pixels")
        let supplied = try XCTUnwrap(env["TW_STORE_SPANISH_WIDGET_REFERENCE"])
        let data = try XCTUnwrap(Data(base64Encoded: supplied))
        let image = try XCTUnwrap(UIImage(data: data)?.cgImage)
        XCTAssertEqual(image.width, 318)
        XCTAssertEqual(image.height, 276)
        let width = CGFloat(image.width)
        let height = CGFloat(image.height)
        let screen = CGSize(width: width / 2, height: height / 2)
        // Coordinates in the lossless crop of the two headers from the original iPad screen.
        func box(y: CGFloat) -> CGRect {
            CGRect(x: 6 / width, y: 1 - (y + 27) / height, width: 65 / width, height: 27 / height)
        }
        let words = [(text: "Seúl", box: box(y: 8)), (text: "Seul", box: box(y: 146))]
        XCTAssertEqual(words.filter { $0.text == "Seúl" }.count, 1, "The original whole-screen OCR missed an accent")
        let city = try storeTextRequest(locale: "es-ES")
        city.minimumTextHeight = 0.25
        let fixed = try observedStoreWidgetCities("Seúl", in: words, image: image, screen: screen, request: city)
        XCTAssertEqual(fixed.map { $0.text }, ["Seúl", "Seúl"])
        XCTAssertTrue(try observedStoreWidgetCities("Seul", in: words, image: image, screen: screen, request: city).isEmpty)
        let temperature = try storeTextRequest(locale: "es-ES")
        temperature.minimumTextHeight = 0.25
        let readings = try fixed.map {
            try recognizeCurrentReading(image, region: currentReadingRegion(city: $0.box, screen: screen, image: image),
                                        request: temperature)
        }
        XCTAssertEqual(readings, ["3,3°", "3,3°"])
    }

    /// The large current reading sits below the city and to the right of the weather glyph on both medium designs.
    /// Isolate the same pixels on each widget before recognition, leaving the high/low and forecast rows outside.
    private func currentReadingRegion(city: CGRect, screen: CGSize, image: CGImage) -> CGRect {
        let width = CGFloat(image.width)
        let height = CGFloat(image.height)
        let xScale = width / screen.width
        let yScale = height / screen.height
        return CGRect(x: city.minX * width + 39 * xScale, y: (1 - city.midY) * height + 12 * yScale,
                      width: 116 * xScale, height: 45 * yScale).integral
    }

    private func recognizeCurrentReading(_ image: CGImage, region: CGRect, request: VNRecognizeTextRequest) throws -> String? {
        let bounds = CGRect(x: 0, y: 0, width: CGFloat(image.width), height: CGFloat(image.height))
        guard bounds.contains(region), let crop = image.cropping(to: region),
              let ink = readingInk(crop), let normalized = normalizedReadingImage(ink, width: crop.width, height: crop.height)
        else { return nil }
        let whole = try readingText(normalized, request: request)
        if whole?.hasSuffix("°") == true { return whole }

        // Vision can confuse an elevated degree ring for a trailing digit. Independently verify
        // its position and shape, then recognize the complete numbers to its left at higher scale.
        guard let degree = observedDegreeStart(ink, width: crop.width, height: crop.height),
              let prefix = normalized.cropping(to: CGRect(x: 0, y: 0, width: degree, height: crop.height)),
              let digits = try readingText(prefix, request: request),
              digits.range(of: #"^-?[0-9]+([.,][0-9]+)?$"#, options: .regularExpression) != nil
        else { return whole }
        return digits + "°"
    }

    private func readingInk(_ image: CGImage) -> [UInt8]? {
        let width = image.width
        let height = image.height
        guard let gray = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                   bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(),
                                   bitmapInfo: CGImageAlphaInfo.none.rawValue),
              let data = gray.data else { return nil }
        gray.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        let bytes = UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: gray.bytesPerRow * height)
        let pixels = (0..<height).flatMap { y in bytes[(y * gray.bytesPerRow)..<(y * gray.bytesPerRow + width)] }
        guard let low = pixels.min(), let high = pixels.max(), Int(high) - Int(low) >= 64 else { return nil }
        let threshold = (Int(low) + Int(high)) / 2
        let lightBackground = Int(pixels[0]) >= threshold
        return pixels.map { (Int($0) < threshold) == lightBackground ? 1 : 0 }
    }

    private func observedDegreeStart(_ ink: [UInt8], width: Int, height: Int) -> Int? {
        let occupied = (0..<width).filter { x in (0..<height).contains { y in ink[y * width + x] != 0 } }
        guard let right = occupied.last else { return nil }
        var left = right
        for x in occupied.reversed().dropFirst() {
            guard x == left - 1 else { break }
            left = x
        }
        guard left > occupied[0] else { return nil }
        let end = left...right
        let rows = (0..<height).filter { y in end.contains { x in ink[y * width + x] != 0 } }
        let line = (0..<height).filter { y in occupied.contains { x in ink[y * width + x] != 0 } }
        guard let top = rows.first, let bottom = rows.last, let lineTop = line.first, let lineBottom = line.last else { return nil }
        let lineHeight = lineBottom - lineTop + 1
        let ringHeight = bottom - top + 1
        let ringWidth = right - left + 1
        let middleX = (left + right) / 2
        let middleY = (top + bottom) / 2
        guard ringHeight * 4 >= lineHeight, ringHeight * 5 <= lineHeight * 3,
              ringWidth * 4 >= ringHeight * 3, ringWidth * 3 <= ringHeight * 4,
              (bottom - lineTop) * 3 <= lineHeight * 2,
              ink[middleY * width + middleX] == 0,
              ink[middleY * width + left] != 0, ink[middleY * width + right] != 0,
              ink[top * width + middleX] != 0, ink[bottom * width + middleX] != 0 else { return nil }
        return left
    }

    private func normalizedReadingImage(_ ink: [UInt8], width: Int, height: Int) -> CGImage? {
        let gray = CGColorSpaceCreateDeviceGray()
        guard let provider = CGDataProvider(data: Data(ink.map { $0 == 0 ? 255 : 0 }) as CFData) else { return nil }
        return CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: width,
                       space: gray, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    private func readingText(_ image: CGImage, request: VNRecognizeTextRequest) throws -> String? {
        let width = image.width * 3
        let height = image.height * 3
        let frame = CGRect(x: 0, y: 0, width: width + 24, height: height + 24)
        guard let canvas = CGContext(data: nil, width: Int(frame.width), height: Int(frame.height), bitsPerComponent: 8,
                                     bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(),
                                     bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        canvas.setFillColor(gray: 1, alpha: 1)
        canvas.fill(frame)
        canvas.interpolationQuality = .none
        canvas.draw(image, in: frame.insetBy(dx: 12, dy: 12))
        guard let enlarged = canvas.makeImage() else { return nil }
        try VNImageRequestHandler(cgImage: enlarged, options: [:]).perform([request])
        let lines = (request.results ?? []).compactMap { observation -> (text: String, height: CGFloat)? in
            guard let text = observation.topCandidates(1).first?.string else { return nil }
            return (text, observation.boundingBox.height)
        }
        return primaryWidgetReading(lines)
    }

    private func primaryWidgetReading(_ lines: [(text: String, height: CGFloat)]) -> String? {
        // The current reading is the tallest text in the crop. Preserve its decimal separator and
        // compare the entire line so nearby readings and cropped digit prefixes cannot satisfy the gate.
        lines.max(by: { $0.height < $1.height })?.text.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "º", with: "°")
    }

    func testStoreWidgetOCRPreservesTheCompleteLocalizedCurrentReading() throws {
        let oracle = ["en-US": "37°", "es-ES": "3,3°", "ja-JP": "3.3°", "de-DE": "3,3°",
                      "pt-BR": "3,3°", "fr-FR": "3,3°", "ko-KR": "3.3°"]
        for (locale, expected) in oracle {
            XCTAssertEqual(primaryWidgetReading([(expected, 0.6), ("4°", 0.25)]), expected, locale)
            let wrongSeparator = expected.contains(",") ? expected.replacingOccurrences(of: ",", with: ".")
                : expected.replacingOccurrences(of: ".", with: ",")
            let trailingDigit = expected.replacingOccurrences(of: "°", with: "0")
            for wrong in [locale == "en-US" ? "37,0°" : wrongSeparator, "3°", "1" + expected, expected + "C", trailingDigit] {
                let observed = primaryWidgetReading([(wrong, 0.6), (expected, 0.25)])
                XCTAssertEqual(observed, wrong, locale)
                XCTAssertNotEqual(observed, expected, locale)
            }
        }
        let width = 32
        let height = 32
        var ink = [UInt8](repeating: 0, count: width * height)
        for y in 4..<28 {
            for x in 3..<11 { ink[y * width + x] = 1 }
        }
        XCTAssertNil(observedDegreeStart(ink, width: width, height: height), "a number alone has no degree ring")
        for y in 4...12 {
            for x in 18...26 where x == 18 || x == 26 || y == 4 || y == 12 { ink[y * width + x] = 1 }
        }
        XCTAssertEqual(observedDegreeStart(ink, width: width, height: height), 18)
        ink[8 * width + 22] = 1
        XCTAssertNil(observedDegreeStart(ink, width: width, height: height), "a filled terminal dot is not a degree ring")
        ink[8 * width + 22] = 0
        for y in 13..<28 {
            ink[y * width + 18] = 1
            ink[y * width + 26] = 1
        }
        XCTAssertNil(observedDegreeStart(ink, width: width, height: height), "a baseline zero is not a degree ring")
    }

    private enum WidgetAction: Int { case edit, add, continueTip, done, widget, removeWidget, removeStack, remove }

    // Labels of the OS controls used by the gallery. These belong to SpringBoard, not app catalogs.
    private func widgetNames(_ action: WidgetAction) -> [String] {
        let english = ["Edit", "Add Widget", "Continue", "Done", "Widget", "Remove Widget", "Remove Stack", "Remove"]
        let localized = [
            "ko": ["편집", "위젯 추가", "계속", "완료", "위젯", "위젯 제거", "스택 제거", "제거"],
            "ja": ["編集", "ウィジェットを追加", "続ける", "完了", "ウィジェット", "ウィジェットを削除", "スタックを削除", "削除"],
            "es": ["Editar", "Añadir widget", "Continuar", "OK", "widget", "Eliminar widget", "Eliminar grupo", "Eliminar"],
            "de": ["Bearbeiten", "Widget hinzufügen", "Fortfahren", "Fertig", "Widget", "Widget entfernen", "Stapel entfernen", "Entfernen"],
            "pt": ["Editar", "Adicionar Widget", "Continuar", "OK", "Widget", "Remover Widget", "Remover Conjunto", "Remover"],
            "fr": ["Modifier", "Ajouter un widget", "Continuer", "OK", "widget", "Supprimer le widget", "Supprimer la pile", "Supprimer"],
        ]
        let local = (localized[storeLanguage] ?? english)[action.rawValue]
        return Array(Set([local, english[action.rawValue]]))
    }

    private func widgetButton(_ springboard: XCUIApplication, _ action: WidgetAction, contains: Bool = false) -> XCUIElement {
        let format = contains ? "label CONTAINS[c] %@" : "label ==[c] %@"
        let predicates = widgetNames(action).map { NSPredicate(format: format, $0) }
        return springboard.buttons.matching(NSCompoundPredicate(orPredicateWithSubpredicates: predicates)).firstMatch
    }

    private func frenchStoreGalleryConfirmation() -> NSPredicate {
        // SpringBoard includes a leading space in the accessibility label next to the plus icon.
        NSPredicate(format: "label MATCHES[c] %@", #"\s*Ajouter le widget\s*"#)
    }

    func testStoreFrenchGalleryConfirmationIsDistinctFromTheMenu() {
        let query = frenchStoreGalleryConfirmation()
        XCTAssertTrue(query.evaluate(with: ["label": "Ajouter le widget"]))
        XCTAssertTrue(query.evaluate(with: ["label": " Ajouter le widget"]))
        XCTAssertTrue(query.evaluate(with: ["label": "\u{00A0}Ajouter le widget "]))
        XCTAssertFalse(query.evaluate(with: ["label": "Ajouter un widget"]))
        XCTAssertFalse(query.evaluate(with: ["label": "Add Widget"]))
        XCTAssertFalse(query.evaluate(with: ["label": "Ne pas ajouter le widget"]))
    }

    /// Removes the other apps' widgets (the simulator's default Maps, Calendar, News and Reminders widgets) from the
    /// current Home Screen page through each widget's own menu, so the page shows the app's widgets and app icons.
    func removeOtherWidgets(_ springboard: XCUIApplication, localizedStoreLocale: String? = nil) throws {
        let markers = widgetNames(.widget).map { NSPredicate(format: "value CONTAINS[c] %@", $0) }
        let others = springboard.icons.matching(NSCompoundPredicate(orPredicateWithSubpredicates: markers))
        let current = {
            others.allElementsBoundByIndex.compactMap { widget -> (element: XCUIElement, name: String)? in
                let name = widget.label
                guard widget.frame.width > 0 && !name.contains("TodayWeather") else { return nil }
                return (widget, name)
            }
        }
        let editToRemove = localizedStoreLocale != nil
        var enteredEditing = false
        let leftovers = try remainingDefaultWidgets(current: current) { entry in
            let (widget, name) = entry
            let target = others.matching(NSPredicate(format: "label == %@", name)).firstMatch
            if editToRemove {
                // Edit the Home Screen first, then tap SpringBoard's removal badge at the widget's top-left corner.
                // A context long press on the remote widget can open its source app or leave the widget unresponsive.
                _ = try beginStoreHomeEditing(springboard)
                enteredEditing = true
                guard target.exists else { return }
                target.coordinate(withNormalizedOffset: .zero).tap()
            } else {
                widget.press(forDuration: 0.8)
                let labels = widgetNames(.removeWidget) + widgetNames(.removeStack)
                let remove = springboard.buttons.matching(NSPredicate(
                    format: "identifier == %@ OR label IN[c] %@",
                    "com.apple.springboardhome.application-shortcut-item.remove-widget", labels
                )).firstMatch
                guard remove.waitForExistence(timeout: 5) else {
                    // SpringBoard may complete a previous removal while XCTest holds an older snapshot.
                    if !target.exists { return }
                    throw widgetRemovalFailure(springboard, names: [name], reason: "Remove Widget menu item missing")
                }
                remove.tap()
            }
            if let locale = localizedStoreLocale, UIDevice.current.userInterfaceIdiom == .pad {
                if let screenshot = try confirmStoreIPadWidgetRemoval(springboard, locale: locale) {
                    attachStoreDiagnosticImage("springboard-removal-observation-failed", screenshot: screenshot)
                    if target.exists {
                        throw widgetRemovalFailure(springboard, names: [name], reason: "Remove confirmation not visible")
                    }
                }
            } else {
                let confirm = widgetButton(springboard, .remove)
                if confirm.waitForExistence(timeout: 5) { confirm.tap() }
            }
            let deadline = Date().addingTimeInterval(10)
            while Date() < deadline && target.exists { Thread.sleep(forTimeInterval: 0.5) }
        }
        if !leftovers.isEmpty {
            throw widgetRemovalFailure(springboard, names: leftovers.map { $0.name }, reason: "Removal limit reached")
        }
        if enteredEditing {
            try finishStoreHomeEditing(springboard)
            let remaining = current()
            if !remaining.isEmpty {
                throw widgetRemovalFailure(springboard, names: remaining.map { $0.name }, reason: "Default widgets remain after editing")
            }
        }
    }

    private func confirmStoreIPadWidgetRemoval(_ springboard: XCUIApplication, locale: String) throws -> XCUIScreenshot? {
        // A whole-tree button query can stall on the remote widget while the iPad confirmation is presented.
        // Search the centered native alert for one complete Remove label and tap the position observed on screen.
        let request = try storeTextRequest(locale: locale)
        let deadline = Date().addingTimeInterval(12)
        while true {
            let screenshot = XCUIScreen.main.screenshot()
            let text = try storeScreenText(screenshot, request: request)
            if let offset = removalButtonOffset(in: text, labels: widgetNames(.remove)) {
                attachStoreDiagnosticImage("springboard-removal-confirmation", screenshot: screenshot)
                springboard.coordinate(withNormalizedOffset: offset).tap()
                return nil
            }
            if Date() >= deadline { return screenshot }
            Thread.sleep(forTimeInterval: 0.5)
        }
    }

    private func removalButtonOffset(in text: [(text: String, box: CGRect)], labels: [String]) -> CGVector? {
        let alert = CGRect(x: 0.22, y: 0.30, width: 0.56, height: 0.40)
        let matches = text.filter { word in
            let value = word.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return alert.contains(word.box) && labels.contains { value.caseInsensitiveCompare($0) == .orderedSame }
        }
        guard matches.count == 1, let box = matches.first?.box else { return nil }
        return CGVector(dx: box.midX, dy: 1 - box.midY)
    }

    private func remainingDefaultWidgets<Widget>(current: () -> [Widget], remove: (Widget) throws -> Void) rethrows -> [Widget] {
        for _ in 0..<8 {
            guard let widget = current().first else { return [] }
            try remove(widget)
        }
        return current()
    }

    private func widgetRemovalFailure(_ springboard: XCUIApplication, names: [String], reason: String) -> StoreObservationError {
        let dump = XCTAttachment(string: "\(reason): \(names.joined(separator: ", "))\n\n\(springboard.debugDescription)")
        dump.name = "springboard-no-remove"
        dump.lifetime = .keepAlways
        add(dump)
        return .defaultWidgetsRemain(names)
    }

    func testDefaultWidgetRemovalBudget() {
        var attempts = 0
        let stuck = remainingDefaultWidgets(current: { ["Maps"] }) { _ in attempts += 1 }
        XCTAssertEqual(attempts, 8)
        XCTAssertEqual(stuck, ["Maps"])

        attempts = 0
        var widgets = ["Maps"]
        let removed = remainingDefaultWidgets(current: { widgets }) { _ in
            attempts += 1
            if attempts == 8 { widgets.removeAll() }
        }
        XCTAssertEqual(attempts, 8)
        XCTAssertTrue(removed.isEmpty)
    }

    func testStoreIPadRemovalConfirmationNeedsOneWholeLabel() {
        let labels = ["제거", "Remove"]
        let button = CGRect(x: 0.5, y: 0.375, width: 0.125, height: 0.125)
        let title = CGRect(x: 0.375, y: 0.5, width: 0.25, height: 0.125)
        let pageEdge = CGRect(x: 0.04, y: 0.5, width: 0.1, height: 0.125)
        let words = [("위젯 제거", title), ("제거", button), ("취소", button), ("제거", pageEdge)]
        let offset = removalButtonOffset(in: words, labels: labels)
        XCTAssertEqual(offset?.dx, 0.5625)
        XCTAssertEqual(offset?.dy, 0.5625)
        XCTAssertNil(removalButtonOffset(in: Array(words.prefix(1)), labels: labels))
        XCTAssertNil(removalButtonOffset(in: words + [("Remove", title)], labels: labels))
    }

    /// Adds the TodayWeather widget shown on `galleryPage` of SpringBoard's widget gallery to the current page.
    func addWidget(_ springboard: XCUIApplication, galleryPage: Int, expectedSystemLabel: String? = nil,
                   editControl: XCUIElement? = nil) throws {
        let edit = editControl ?? widgetButton(springboard, .edit)
        if editControl == nil && !edit.exists {
            springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72)).press(forDuration: 1.6)
        }
        XCTAssertTrue(edit.waitForExistence(timeout: 10), "Home Screen editing")
        edit.tap()
        let menuAdd = widgetButton(springboard, .add)
        XCTAssertTrue(menuAdd.waitForExistence(timeout: 10), "the add-widget menu item")
        if let expectedSystemLabel {
            XCTAssertTrue(springboard.state == .runningForeground && menuAdd.isHittable, "SpringBoard's Add Widget menu is visible")
            let observedLabel = menuAdd.label
            XCTAssertEqual(observedLabel.trimmingCharacters(in: .whitespacesAndNewlines).caseInsensitiveCompare(expectedSystemLabel),
                           .orderedSame, "SpringBoard Add Widget label: \(observedLabel)")
            addStoreObservation("store-system-observation", [
                "application": "com.apple.springboard", "control": "add-widget", "label": observedLabel
            ])
        }
        menuAdd.tap()
        // A first keyboard use may show the slide-to-type tip over the gallery.
        let tip = widgetButton(springboard, .continueTip)
        if editControl != nil && UIDevice.current.userInterfaceIdiom == .pad {
            // An absent optional control can make XCTest collect a full SpringBoard snapshot before search.
            if tip.exists && tip.isHittable { tip.tap() }
        } else if tip.waitForExistence(timeout: 3) {
            tip.tap()
        }
        let search = springboard.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10), "the widget search field")
        search.tap()
        search.typeText("TodayWeather")
        let result = springboard.cells.matching(NSPredicate(format: "label CONTAINS 'TodayWeather'")).firstMatch
        if result.waitForExistence(timeout: 10) {
            result.tap()
        } else {
            springboard.staticTexts.matching(NSPredicate(format: "label == 'TodayWeather'")).element(boundBy: 0).tap()
        }
        Thread.sleep(forTimeInterval: 3)
        for _ in 0..<galleryPage {
            springboard.swipeLeft()
            Thread.sleep(forTimeInterval: 1.5)
        }
        let confirm: XCUIElement
        if editControl != nil && storeLanguage == "fr" {
            confirm = springboard.buttons.matching(frenchStoreGalleryConfirmation()).firstMatch
        } else {
            confirm = widgetButton(springboard, .add, contains: true)
        }
        let exists = confirm.waitForExistence(timeout: 10)
        if editControl != nil {
            guard exists && confirm.isHittable && springboard.state == .runningForeground else {
                let reason = "The SpringBoard gallery confirmation for TodayWeather page \(galleryPage) was not visible"
                attachStoreDiagnosticImage("springboard-gallery-observation-failed", screenshot: XCUIScreen.main.screenshot())
                let hierarchy = XCTAttachment(string: "\(reason)\n\n\(springboard.debugDescription)")
                hierarchy.name = "springboard-gallery-hierarchy"
                hierarchy.lifetime = .keepAlways
                add(hierarchy)
                XCTFail(reason)
                throw StoreObservationError.missingGalleryConfirmation
            }
            addStoreObservation("store-gallery-page-\(galleryPage)-observation", [
                "application": "com.apple.springboard", "page": galleryPage, "confirmationLabel": confirm.label
            ])
        } else {
            XCTAssertTrue(exists, "the gallery's add button")
        }
        confirm.tap()
        Thread.sleep(forTimeInterval: 3)
    }

    func testCaptureTheManual() throws {
        try XCTSkipUnless(enabled, "run by ios/tools/manual/run-manual-capture.sh")
        continueAfterFailure = true
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"]
        app.launch()

        // First launch: O01, S01, the current position.
        wait("popup-button-0", 120)
        shot("01-access-notice")
        closePopup(0)
        shot("02-start")
        tap("start-location")
        XCTAssertTrue(waitForTitle({ !$0.isEmpty }, 90), "Hourly for the current position")
        dismissConsent()
        wait("forecast-chart")
        Thread.sleep(forTimeInterval: 3)
        shot("03-current-location")

        // Hourly and its chart.
        app.swipeUp(velocity: .slow)
        shot("04-hourly")
        // Back to the top, so the chart shows with its detail rows.
        app.swipeDown(velocity: .slow)
        app.swipeDown(velocity: .slow)
        Thread.sleep(forTimeInterval: 1)
        tap("chart-expander")
        shot("05-hourly-expanded")
        element("forecast-chart").swipeRight()
        Thread.sleep(forTimeInterval: 1.5)
        shot("06-hourly-past")
        element("forecast-chart").swipeLeft()
        element("forecast-chart").swipeLeft()
        Thread.sleep(forTimeInterval: 1.5)
        shot("07-hourly-future")
        tap("chart-expander")

        // Daily.
        tap("shell-tab-dailyforecast")
        wait("forecast-chart")
        shot("08-daily")
        element("forecast-chart").swipeRight()
        Thread.sleep(forTimeInterval: 1.5)
        shot("09-daily-past")
        element("forecast-chart").swipeLeft()
        element("forecast-chart").swipeLeft()
        Thread.sleep(forTimeInterval: 1.5)
        shot("10-daily-future")

        // Air: the summary, a pollutant, the stations.
        tap("shell-tab-air")
        wait("air-header")
        shot("11-air")
        reveal("air-code-pm25")
        tap("air-code-pm25")
        shot("12-air-pm25")
        reveal("air-stations")
        shot("13-stations")
        // A place near several stations: the second one's values.
        if element("air-station-1").exists {
            element("air-station-1").tap()
            shot("14-station-selected")
        }

        // Saved places: search 부산 and save it with the star (#3180), switch, the same for London, edit and delete.
        tap("shell-tab-search")
        wait("places-row-0")  // only the current position is saved on a fresh install
        shot("15-places")
        search("부산")
        shot("16-place-search")
        tapResult("places-prediction-0")
        XCTAssertTrue(waitForTitle { $0.contains("부산") }, "Hourly for 부산: \(title)")
        tap("forecast-star")
        wait("forecast-bell")
        Thread.sleep(forTimeInterval: 3)
        shot("17-busan")
        let busan = title
        element("forecast-header").swipeRight()
        XCTAssertTrue(waitForTitle({ $0 != busan }, 30), "swiped to the current position")
        Thread.sleep(forTimeInterval: 2)
        shot("18-switch")
        search("London")
        tapResult("places-prediction-0")
        XCTAssertTrue(waitForTitle { $0 == "London" || $0 == "런던" }, "Hourly for London: \(title)")
        tap("forecast-star")
        wait("forecast-bell")
        Thread.sleep(forTimeInterval: 3)
        shot("19-london")
        tap("shell-tab-search")
        wait("places-row-1")
        tap("places-mode")
        shot("20-edit-places")
        tap("places-delete-2")
        Thread.sleep(forTimeInterval: 1)
        shot("21-place-deleted")
        tap("places-mode")

        // Alarms of a place: S09, the picker, leaving without saving.
        tap("places-name-1")
        wait("forecast-bell")
        tap("forecast-bell")
        wait("alarms-page")
        shot("22-alarms")
        tap("alarms-row-0")
        wait("picker")
        shot("23-time-picker")
        tap("picker-close")
        tap("alarms-back")
        wait("popup")
        shot("24-alarm-confirmation")
        closePopup(0)
        if element("alarms-page").exists, element("alarms-back").exists { tap("alarms-back") }
        if element("popup-button-0").exists { tap("popup-button-0") }

        // Menu, units, start screen, refresh, theme.
        openMenu()
        shot("26-menu")
        tap("shell-menu-back")
        temperature("F", shoot: true)
        tap("shell-tab-forecast")
        wait("forecast-header")
        Thread.sleep(forTimeInterval: 3)
        shot("29-fahrenheit")
        temperature("C", shoot: false)
        openMenu()
        tap("shell-menu-startupPage")
        shot("30-startup-page")
        settingsBack()
        openMenu()
        tap("shell-menu-refreshInterval")
        shot("31-refresh")
        settingsBack()
        theme("dark", shoot: true)
        tap("shell-tab-forecast")
        Thread.sleep(forTimeInterval: 3)
        shot("33-dark-weather")
        theme("photo", shoot: false)
        tap("shell-tab-forecast")
        Thread.sleep(forTimeInterval: 4)
        shot("34-photo-theme")
        theme("light", shoot: false)

        // Nationwide pages and warnings.
        openMenu()
        tap("shell-menu-specialWeather")
        wait("nation-back")
        Thread.sleep(forTimeInterval: 3)
        shot("35-warnings")
        tap("nation-back")
        openMenu()
        tap("shell-menu-nationalWeather")
        wait("nation-back")
        let loading = element("nation-loading")
        var end = Date().addingTimeInterval(60)
        while loading.exists && Date() < end { Thread.sleep(forTimeInterval: 0.5) }
        shot("36-national-weather")
        tap("nation-mode-2")
        shot("37-national-wind")
        tap("nation-back")
        openMenu()
        tap("shell-menu-nationalAir")
        wait("nation-back")
        end = Date().addingTimeInterval(60)
        while loading.exists && Date() < end { Thread.sleep(forTimeInterval: 0.5) }
        shot("38-national-air")
        tap("nation-back")

        // About, usage statistics (declined), advertising privacy.
        openMenu()
        app.swipeUp(velocity: .slow)
        tap("shell-menu-about")
        wait("popup")
        shot("39-about")
        closePopup(0)
        openMenu()
        app.swipeUp(velocity: .slow)
        tap("shell-menu-analytics")
        wait("popup")
        shot("40-analytics")
        closePopup(0)
        tap("shell-menu-adPrivacy")
        Thread.sleep(forTimeInterval: 3)
        shot("41-ad-privacy")
        if element("popup-button-0").exists { tap("popup-button-0") }
        if element("shell-menu-back").exists { tap("shell-menu-back") }

        // Share from Hourly: the system share sheet, closed without sending.
        tap("shell-tab-forecast")
        wait("forecast-share")
        tap("forecast-share")
        Thread.sleep(forTimeInterval: 3)
        shot("42-share-sheet")
    }
}
