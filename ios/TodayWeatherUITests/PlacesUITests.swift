import XCTest

/// UI tests of the saved places (IN-11, #2960) that need real touches: the app is launched as a user opens it and driven
/// through its accessibility elements with XCUITest's taps, typing, drags and swipes. They run from
/// ios/tools/places-ui/run-places-ui.sh, which builds the app ad hoc signed (its App Group entitlement is needed to finish
/// the start), installs it fresh, answers the tracking question in the simulator's settings (no UMP explainer over the
/// page) and passes the mode in `TEST_RUNNER_TW_PLACES_UI`; without it (CI, the scheme's own test action) they skip.
///
/// - `fixture` (#2960 AC3): a build whose server is the script's local fixture server (no Places key): 서울 from S01, 부산
///   from S02's town search; on Hourly a drag across the chart scrolls the chart and keeps the place, and a swipe on the
///   header block changes it.
/// - `bottom` (#3261 BA-12): the same fixture build; Saved Places' last row lies above the rounded menu and a coordinate
///   tap at its name opens that place.
/// - `favorites` (#3435): the same fixture build; after adding a second saved place, cancelling weather-header search
///   (`취소`) or switching tabs while S02's search input is focused still lets a real coordinate tap on a saved place
///   row open that place on Hourly.
/// - `production` (#2960 AC2): a build with the private server URL and Places key: 부산 and London searched with the
///   Places SDK and added, the header swiped between them, London deleted. No alarm is set, so no deletion reaches the
///   push server.
@MainActor
final class PlacesUITests: XCTestCase {
    let mode = ProcessInfo.processInfo.environment["TW_PLACES_UI"]
    var app: XCUIApplication!

    func element(_ identifier: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: identifier).firstMatch
    }

    /// The title of the header bar.
    var title: String {
        let bar = element("shell-title")
        guard bar.exists else { return "" }
        let texts = bar.staticTexts.allElementsBoundByIndex.map { $0.label }.filter { !$0.isEmpty }
        return texts.first ?? bar.label
    }

    func waitForTitle(_ matches: (String) -> Bool, _ seconds: TimeInterval = 60) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if element("shell-title").exists && matches(title) { return true }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return false
    }

    func tap(_ identifier: String, _ seconds: TimeInterval = 60) {
        let e = element(identifier)
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "\(identifier)")
        e.tap()
    }

    /// A result tapped as a user does: with the keyboard or search focus active the first tap only dismisses it
    /// (`OnSelectResult`), so the result is tapped again once focus/keyboard is gone.
    func tapResult(_ identifier: String) {
        let keyboard = app.keyboards.firstMatch
        let focusedInput = [element("places-input"), element("start-input")]
            .first { $0.exists && ($0.value(forKey: "hasKeyboardFocus") as? Bool) == true }
        if keyboard.exists || focusedInput != nil {
            tap(identifier, 30)
            let end = Date().addingTimeInterval(5)
            while (keyboard.exists || (focusedInput?.exists == true && (focusedInput?.value(forKey: "hasKeyboardFocus") as? Bool) == true))
                    && Date() < end {
                Thread.sleep(forTimeInterval: 0.2)
            }
        }
        tap(identifier, 30)
    }

    func shot(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    /// O01 over S01 on a fresh install.
    func closeNotice() {
        tap("popup-button-0", 120)
    }

    /// S02: the word typed into the search field.
    func search(_ word: String) {
        tap("shell-tab-search")
        let input = element("places-input")
        XCTAssertTrue(input.waitForExistence(timeout: 30))
        input.tap()
        input.typeText(word)
    }

    // MARK: #2960 AC3

    func testDraggingAChartScrollsOnlyTheChart() throws {
        try XCTSkipUnless(mode == "fixture", "run by ios/tools/places-ui/run-places-ui.sh fixture")
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"]
        app.launch()
        closeNotice()
        tap("start-shortcut-0")
        XCTAssertTrue(waitForTitle { $0 == "서울" }, "Hourly for 서울: \(title)")
        // Walk the main tabs with a saved place and capture the selection shown on each page.
        let tabs = ["search", "forecast", "dailyforecast", "air"]
        for tab in tabs {
            tap("shell-tab-\(tab)")
            for item in tabs {
                XCTAssertEqual(element("shell-tab-\(item)").isSelected, item == tab)
            }
            shot("selected-\(tab)")
        }
        search("부산")
        tapResult("places-town-0")
        tap("places-row-2")
        XCTAssertTrue(waitForTitle { $0 == "부산광역시" }, "Hourly for 부산광역시: \(title)")
        let chart = element("forecast-chart")
        XCTAssertTrue(chart.waitForExistence(timeout: 30), "the hourly chart")
        Thread.sleep(forTimeInterval: 1.5)
        // Pull from the top of the active page. One new weather request and the same place in the
        // header distinguish refresh from both ordinary scrolling and a swipe to the next place.
        let counter = try XCTUnwrap(ProcessInfo.processInfo.environment["TW_FIXTURE_COUNTER"].flatMap(URL.init(string:)))
        func weatherRequests() throws -> Int {
            let data = try Data(contentsOf: counter)
            return try JSONDecoder().decode(Int.self, from: data)
        }
        let beforePull = try weatherRequests()
        let header = element("forecast-header")
        let start = header.coordinate(withNormalizedOffset: CGVector(dx: 0.26, dy: 0.45))
        start.press(forDuration: 0.1, thenDragTo: start.withOffset(CGVector(dx: 0, dy: 420)),
                    withVelocity: .slow, thenHoldForDuration: 1)
        shot("pull-refresh-hourly")
        let afterPull = try weatherRequests()
        XCTAssertEqual(afterPull, beforePull + 1, "pulling started one weather request")
        XCTAssertEqual(title, "부산광역시", "a vertical pull keeps the selected place")

        shot("before-drag")
        let before = chart.screenshot().pngRepresentation

        // A slow drag across the chart, right to left: the chart scrolls, the place stays.
        chart.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5))
            .press(forDuration: 0.1, thenDragTo: chart.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)),
                   withVelocity: .slow, thenHoldForDuration: 0.1)
        Thread.sleep(forTimeInterval: 1.5)
        shot("after-drag")
        XCTAssertEqual(title, "부산광역시", "a drag on the chart keeps the place")
        XCTAssertNotEqual(chart.screenshot().pngRepresentation, before, "the chart scrolled")
        // A fast swipe on the chart, both ways: still the same place.
        chart.swipeLeft()
        chart.swipeRight()
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertEqual(title, "부산광역시", "a swipe on the chart keeps the place")

        // A swipe on the header block switches the place (`onSwipeLeft`: the next one, 서울 after the last).
        element("forecast-header").swipeLeft()
        XCTAssertTrue(waitForTitle({ $0 == "서울" }, 15), "the header's swipe: \(title)")
        shot("after-header-swipe")
    }

    // MARK: #3261 BA-12

    /// BA-12 with a real touch (CODEX-3269-7): Saved Places' last row lies above the rounded menu, and a tap at its
    /// name's centre (a coordinate, not an element's accessibility action) opens that place on Hourly. 서울 from S01,
    /// 부산 from the town search; another place is selected before the tap, so only the row's own tap gesture can open the
    /// last row's place. The build has no banner (no Firebase, so the in-app default `tw_app_banner_enabled` false).
    func testTheLastSavedPlaceOpensFromATapAboveTheMenu() throws {
        try XCTSkipUnless(mode == "bottom", "run by ios/tools/places-ui/run-places-ui.sh bottom")
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR"]
        app.launch()
        closeNotice()
        tap("start-shortcut-0")
        XCTAssertTrue(waitForTitle { $0 == "서울" }, "Hourly for 서울: \(title)")
        // The search field, focused once S02 has settled (the keyboard shows).
        tap("shell-tab-search")
        let input = element("places-input")
        XCTAssertTrue(input.waitForExistence(timeout: 30))
        Thread.sleep(forTimeInterval: 1.5)
        for _ in 0..<3 where !app.keyboards.firstMatch.exists {
            input.tap()
            _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        }
        input.typeText("부산")
        tapResult("places-town-0")
        tap("places-row-2")
        XCTAssertTrue(waitForTitle { $0 == "부산광역시" }, "Hourly for 부산광역시: \(title)")
        var selected = title
        // The last row of the list, and the place it opens.
        func lastRow() throws -> Int {
            tap("shell-tab-search")
            XCTAssertTrue(element("places-row-1").waitForExistence(timeout: 30), "the saved places")
            return try XCTUnwrap((0..<10).last { element("places-row-\($0)").exists }, "a last row")
        }
        var last = try lastRow()
        let target = element("places-name-\(last)").label.contains("부산") ? "부산광역시" : "서울"
        if target == selected {
            // Another place selected first, so only the row's tap can open the target.
            tap("shell-tab-forecast")
            element("forecast-header").swipeLeft()
            XCTAssertTrue(waitForTitle({ $0 != target && !$0.isEmpty }, 15), "another place selected: \(title)")
            selected = title
            last = try lastRow()
        }
        let row = element("places-row-\(last)").frame
        let name = element("places-name-\(last)")
        // The top of the floating stack: the banner's strip when one is reserved, else the menu's surface (the tabs
        // with the surface's 4 pt inset).
        let strip = element("shell-banner-strip")
        let top = strip.exists ? strip.frame.minY : element("shell-tab-search").frame.minY - 4
        XCTAssertLessThanOrEqual(row.maxY, top + 0.5, "the last row \(row) lies above the banner and menu, from \(top)")
        shot("bottom-places-last-row")
        // A tap at the name's centre, by coordinate.
        let center = CGVector(dx: name.frame.midX, dy: name.frame.midY)
        app.coordinate(withNormalizedOffset: .zero).withOffset(center).tap()
        XCTAssertTrue(waitForTitle({ $0 == target }, 15), "the last row's tap opens \(target) (was \(selected)): \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "on Hourly")
        shot("bottom-opened-from-row")
    }

    // MARK: #3435 AC3

    /// #3435 with real touches: after cancelling weather-header search (`취소`), after cancelling in-tab search while
    /// focused, and after leaving S02 while the search input still holds focus, a real coordinate tap on a saved place
    /// row opens that place on Hourly.
    func testSavedPlaceOpensAfterHeaderSearchCancelAndTabSwitch() throws {
        try XCTSkipUnless(mode == "favorites", "run by ios/tools/places-ui/run-places-ui.sh favorites")
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments += ["-AppleLanguages", "(ko-KR)", "-AppleLocale", "ko_KR", "-tw-ui-test-hardware-keyboard"]
        app.launch()
        closeNotice()
        tap("start-shortcut-0")
        XCTAssertTrue(waitForTitle { $0 == "서울" }, "Hourly for 서울: \(title)")

        func hasFocus(_ field: XCUIElement) -> Bool {
            (field.value(forKey: "hasKeyboardFocus") as? Bool) == true
        }
        func waitForFocus(_ field: XCUIElement, _ seconds: TimeInterval = 10) -> Bool {
            let end = Date().addingTimeInterval(seconds)
            while Date() < end {
                if field.exists && hasFocus(field) { return true }
                Thread.sleep(forTimeInterval: 0.2)
            }
            return field.exists && hasFocus(field)
        }
        func focusSearchInput(_ field: XCUIElement) {
            XCTAssertTrue(field.waitForExistence(timeout: 30))
            Thread.sleep(forTimeInterval: 1.0)
            for _ in 0..<3 where !hasFocus(field) {
                field.tap()
                if waitForFocus(field, 5) { break }
            }
            XCTAssertTrue(hasFocus(field), "places-input has keyboard focus")
        }

        // Preview Busan from the header, then save it with the star.
        tap("forecast-search")
        let input = element("places-input")
        focusSearchInput(input)
        input.typeText("부산")
        tapResult("places-town-0")
        XCTAssertTrue(waitForTitle { $0 == "부산광역시" }, "Hourly for 부산광역시: \(title)")
        XCTAssertTrue(element("forecast-star").waitForExistence(timeout: 15), "unsaved place shows star")
        tap("forecast-star")
        XCTAssertTrue(element("forecast-bell").waitForExistence(timeout: 15), "star saved 부산광역시")

        // 1. Weather header search -> 취소 while input still holds focus -> Saved Places -> coordinate tap on 서울.
        tap("forecast-search")
        let headerInput = element("places-input")
        XCTAssertTrue(headerInput.waitForExistence(timeout: 30), "header search opened S02")
        XCTAssertTrue(element("places-find").waitForExistence(timeout: 15), "S02 opened in search mode")
        XCTAssertTrue(waitForFocus(headerInput, 10), "header search focused places-input")
        XCTAssertTrue(hasFocus(headerInput), "places-input still holds focus right before 취소")
        tap("places-mode")
        XCTAssertTrue(waitForTitle({ $0 == "부산광역시" }, 15), "취소 returns to 부산광역시: \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "취소 returns to Hourly")

        tap("shell-tab-search")
        let seoul = element("places-name-1")
        XCTAssertTrue(seoul.waitForExistence(timeout: 30), "saved place 서울 row")
        XCTAssertTrue(element("places-name-2").waitForExistence(timeout: 15), "saved place 부산광역시 row")
        shot("favorites-after-header-cancel")
        let seoulCenter = CGVector(dx: seoul.frame.midX, dy: seoul.frame.midY)
        app.coordinate(withNormalizedOffset: .zero).withOffset(seoulCenter).tap()
        XCTAssertTrue(waitForTitle({ $0 == "서울" }, 15), "saved row tap opens 서울: \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "on Hourly after selecting 서울")
        shot("favorites-opened-seoul")

        // 2. S02 -> focus places-input -> 취소 while input still holds focus -> coordinate tap on 부산광역시.
        tap("shell-tab-search")
        let searchInput = element("places-input")
        focusSearchInput(searchInput)
        XCTAssertTrue(element("places-find").waitForExistence(timeout: 15), "focused input enters search mode")
        XCTAssertTrue(hasFocus(searchInput), "places-input still holds focus right before in-tab 취소")
        tap("places-mode")
        let busan = element("places-name-2")
        XCTAssertTrue(busan.waitForExistence(timeout: 30), "취소 returns to saved places list")
        shot("favorites-after-intab-cancel")
        let busanCenter = CGVector(dx: busan.frame.midX, dy: busan.frame.midY)
        app.coordinate(withNormalizedOffset: .zero).withOffset(busanCenter).tap()
        XCTAssertTrue(waitForTitle({ $0 == "부산광역시" }, 15), "saved row tap after 취소 opens 부산광역시: \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "on Hourly after selecting 부산광역시")
        shot("favorites-opened-busan")

        // 3. S02 -> focus places-input -> directly tap shell-tab-forecast while places-input STILL holds focus
        // (same app process, real bottom tab tap, no Return, no Cancel, no URL, no fallback, no relaunch) -> return
        // to S02 -> single real coordinate tap on 서울 opens Hourly for 서울.
        tap("shell-tab-search")
        let searchInput2 = element("places-input")
        focusSearchInput(searchInput2)
        XCTAssertTrue(element("places-find").waitForExistence(timeout: 15), "focused input enters search mode")
        let hourlyTab = element("shell-tab-forecast")
        let waitHittable = Date().addingTimeInterval(5)
        while !hourlyTab.isHittable && Date() < waitHittable { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(hasFocus(searchInput2), "places-input still holds focus right before tapping shell-tab-forecast")
        XCTAssertTrue(hourlyTab.isHittable, "shell-tab-forecast is directly hittable while places-input holds focus")
        hourlyTab.tap()
        XCTAssertTrue(waitForTitle({ $0 == "부산광역시" }, 15), "switched to Hourly for 부산광역시: \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "on Hourly after direct tap from focused S02")
        tap("shell-tab-search")
        let seoulAgain = element("places-name-1")
        XCTAssertTrue(seoulAgain.waitForExistence(timeout: 30), "saved place 서울 row after focused leave")
        shot("favorites-after-tab-switch")
        let seoulAgainCenter = CGVector(dx: seoulAgain.frame.midX, dy: seoulAgain.frame.midY)
        app.coordinate(withNormalizedOffset: .zero).withOffset(seoulAgainCenter).tap()
        XCTAssertTrue(waitForTitle({ $0 == "서울" }, 15), "saved row tap after focused leave opens 서울: \(title)")
        XCTAssertTrue(element("shell-tab-forecast").isSelected, "on Hourly after selecting 서울")
        shot("favorites-opened-seoul-after-tab-switch")
    }

    // MARK: #2960 AC2

    func testSearchAddSwipeAndDeleteAgainstProduction() throws {
        try XCTSkipUnless(mode == "production", "run by ios/tools/places-ui/run-places-ui.sh production")
        continueAfterFailure = false
        app = XCUIApplication()
        app.launch()
        closeNotice()
        // 부산 from S01's search with the Places SDK.
        let start = element("start-input")
        XCTAssertTrue(start.waitForExistence(timeout: 30))
        start.tap()
        start.typeText("부산")
        tapResult("start-result-0")
        XCTAssertTrue(waitForTitle { $0.contains("부산") }, "Hourly for 부산: \(title)")
        let busan = title
        shot("busan-hourly")

        // London from S02's search with the Places SDK: it opens unsaved, and its star saves it (#3180, #3097).
        tap("forecast-search")
        let input = element("places-input")
        XCTAssertTrue(input.waitForExistence(timeout: 30))
        input.tap()
        input.typeText("London")
        tapResult("places-prediction-0")
        XCTAssertTrue(waitForTitle { $0 == "London" }, "Hourly for London: \(title)")
        XCTAssertTrue(element("forecast-star").waitForExistence(timeout: 10), "an unsaved place has the star")
        shot("london-hourly")
        tap("forecast-star")
        XCTAssertTrue(element("forecast-bell").waitForExistence(timeout: 10), "the star saved London")

        // The header block swiped between them.
        element("forecast-header").swipeRight()
        XCTAssertTrue(waitForTitle({ $0 == busan }, 30), "swiped back to \(busan): \(title)")
        shot("swiped-to-busan")
        element("forecast-header").swipeLeft()
        XCTAssertTrue(waitForTitle({ $0 == "London" }, 30), "swiped on to London: \(title)")

        // S02: no alarm on either place, so the delete sends nothing to the push server; London deleted in edit mode.
        tap("shell-tab-search")
        XCTAssertTrue(element("places-bell-1").waitForExistence(timeout: 30))
        XCTAssertEqual(element("places-bell-1").label, "alarm off")
        XCTAssertEqual(element("places-bell-2").label, "alarm off")
        shot("places-list")
        tap("places-mode")
        tap("places-delete-2")
        tap("places-mode")
        XCTAssertTrue(element("places-name-1").waitForExistence(timeout: 10))
        XCTAssertFalse(element("places-name-2").exists, "London is gone")
        XCTAssertEqual(element("places-name-1").label, busan)
        shot("after-delete")
    }
}
