import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

/// IN-18 AC4 (#2967): on iPad windows nothing is cut, in both orientations, after a window resize and at the largest
/// decided text size (`xxxLarge`, Dynamic Type as decided on #2948). The app is composed as it launches (`AppLaunch`,
/// `RootView`) over a server double with the captured answers, and walked through every screen and the main dialogs it
/// reaches without the SDKs: O01 over S01, S01, S03 (and its expanded chart), S04, S05, S02 and its edit mode, S09 with
/// O14 and O12, the menu S06, S07, S08, About O10, and for region KR S10, S11 and S12.
///
/// The window gets `xxxLarge` both in SwiftUI's environment and as the hosting controller's trait, so UIKit's metrics
/// see it too. In each state every accessibility element with an identifier that shows in the window must lie inside it:
/// across its whole width (rows that scroll sideways, as the Cordova tables did, are exempt: the air detail and station
/// cells, S11's pollutant tabs, S03's regional metric picker and S04's day cells), and from its top; popups and the time
/// picker also above the window's bottom (the pages scroll, so their content may continue below). The bottom menu's
/// container frame is not checked (its tabs are; see `containers`). Each state's window is drawn to the app's
/// `tmp/ipad-fit/<language>-<window>-<state>.png` for a visual check.
///
/// iPadOS 26.5 rejects a programmatic orientation change of the test host's scene (`UISceneErrorDomain` 101, see
/// `ShellFitTests`), so a rotation here is a change of the window's frame; `tools/ipad/run-ipad-check.sh` turns the
/// iPad simulator itself (`IPadUITests`).
extension HostedShellTests {
@MainActor
struct IPadFitTests {
    /// The iPad Pro 13-inch's screen in both orientations, Split View's third and half, and a small Stage Manager window.
    static let sizes: [(String, CGSize)] = [
        ("portrait", CGSize(width: 1032, height: 1376)), ("landscape", CGSize(width: 1376, height: 1032)),
        ("third", CGSize(width: 320, height: 1032)), ("half", CGSize(width: 678, height: 1032)),
        ("stage", CGSize(width: 500, height: 600)),
    ]

    /// Identifier prefixes of rows that scroll sideways. S04's day row (`DayCells`, identifiers since #3486) scrolls
    /// sideways when the window is narrower than its cells.
    static let sideways = ["air-code-", "air-station-", "nation-tab-", "regional-pill-", "forecast-day-"]
    /// Identifiers of dialogs, which must fit the window whole.
    static let dialogs = ["popup", "picker"]
    /// Identifiers of containers whose own frame is not checked; the elements inside them are. After the window shrinks
    /// from a wide size, SwiftUI can keep the frame of the bottom menu's container node (not an accessibility element
    /// itself) stale, as (0, y, 616, 77) in a 320 or 500 pt window, while its `shell-tab-*` tabs and the drawn menu fit
    /// (#3494). `FoldableContentColumnTests` ignores it too.
    static let containers = ["shell-bottom-menu"]

    /// What is wrong with the frame of the identified element `id` in a window of `size`; empty when nothing is. Content
    /// scrolled above or below the window is not checked (the pages scroll), nor the frame of one of `containers`;
    /// content beside it is cut, unless its row scrolls sideways; a dialog is checked wherever it is (CODEX-IN18P1-1: an
    /// element wholly outside the window was skipped before, so a dialog pushed off the window passed).
    static func problems(id: String, frame: CGRect, size: CGSize) -> [String] {
        guard frame.width > 0, frame.height > 0, !containers.contains(id) else { return [] }
        let dialog = dialogs.contains(where: { id == $0 || id.hasPrefix($0 + "-") })
        if !dialog && (frame.maxY <= 0 || frame.minY >= size.height) { return [] }
        var found: [String] = []
        if !sideways.contains(where: id.hasPrefix) && !(frame.minX >= -0.5 && frame.maxX <= size.width + 0.5) {
            found.append("across the window")
        }
        if frame.minY < -0.5 { found.append("below the window's top") }
        if dialog && frame.maxY > size.height + 0.5 {
            found.append("above the window's bottom")
        }
        return found
    }

    /// The oracle catches what it is for (CODEX-IN18P1-1): a dialog or an element pushed out of the window sideways,
    /// wholly or in part, fails; content scrolled above or below the window does not; rows that scroll sideways may
    /// leave it at the sides; a dialog must also end above the window's bottom; the bottom menu's container frame is not
    /// checked, its tabs are.
    @Test func theOracleCatchesWhatLeavesTheWindow() {
        let size = CGSize(width: 320, height: 1032)
        #expect(!Self.problems(id: "popup", frame: CGRect(x: 330, y: 400, width: 270, height: 200), size: size).isEmpty,
                "a popup wholly beside the window")
        #expect(!Self.problems(id: "popup-button-0", frame: CGRect(x: 340, y: 500, width: 100, height: 40), size: size).isEmpty)
        #expect(!Self.problems(id: "places-bell-1", frame: CGRect(x: 321, y: 200, width: 44, height: 44), size: size).isEmpty,
                "a row's bell wholly beside the window")
        #expect(!Self.problems(id: "places-bell-1", frame: CGRect(x: 300, y: 200, width: 44, height: 44), size: size).isEmpty,
                "a bell cut at the side")
        #expect(!Self.problems(id: "picker", frame: CGRect(x: 20, y: 900, width: 280, height: 300), size: size).isEmpty,
                "a dialog below the window's bottom")
        #expect(Self.problems(id: "places-row-9", frame: CGRect(x: 0, y: 1100, width: 320, height: 60), size: size).isEmpty,
                "a row scrolled below the window")
        #expect(Self.problems(id: "places-row-0", frame: CGRect(x: 0, y: -80, width: 320, height: 60), size: size).isEmpty,
                "a row scrolled above the window")
        #expect(Self.problems(id: "air-code-pm25", frame: CGRect(x: 300, y: 300, width: 81, height: 54), size: size).isEmpty,
                "a sideways row may leave at the side")
        #expect(Self.problems(id: "regional-pill-feels", frame: CGRect(x: 278, y: 435, width: 213, height: 48), size: size).isEmpty,
                "the metric picker scrolls horizontally")
        #expect(!Self.problems(id: "regional-warning", frame: CGRect(x: 278, y: 435, width: 213, height: 48), size: size).isEmpty,
                "the fixed regional warning still has to fit")
        #expect(Self.problems(id: "forecast-day-20261109", frame: CGRect(x: 330, y: 600, width: 69, height: 180),
                              size: size).isEmpty,
                "S04's day row scrolls sideways")
        #expect(Self.problems(id: "shell-bottom-menu", frame: CGRect(x: 0, y: 955, width: 616, height: 77), size: size).isEmpty,
                "the bottom menu's container frame is not checked")
        #expect(!Self.problems(id: "shell-tab-air", frame: CGRect(x: 330, y: 959, width: 68, height: 48), size: size).isEmpty,
                "a tab wholly beside the window")
        #expect(!Self.problems(id: "shell-tab-air", frame: CGRect(x: 280, y: 959, width: 68, height: 48), size: size).isEmpty,
                "a tab cut at the side")
        #expect(Self.problems(id: "places-row-1", frame: CGRect(x: 0, y: 100, width: 320, height: 60), size: size).isEmpty)
    }

    /// The legacy server: the captured weather (kma-seoul), the geocode of 회현동, the nationwide answer and warnings.
    static func server() throws -> NationTests.Server {
        let seoul = try References.data("forecast-kma-seoul.input.json")
        let nation = try NationFixtures.body("nation"), special = try NationFixtures.body("special")
        return NationTests.Server { url in
            let path = url.path
            if path.hasPrefix("/geocode/") { return .answer(0, Data(StartServer.geocodeSeoul.utf8)) }
            if path.contains("/kma/special") { return .answer(0.05, special) }
            if path.contains("/nation/") { return .answer(0.2, nation) }
            return .answer(0.05, seoul)
        }
    }

    /// The app as it launches, in a window of `size` at `xxxLarge`, with the migration finished on a first launch (S01).
    @MainActor
    final class App {
        let launch: AppLaunch
        let server: NationTests.Server
        let hosted: HostedView
        let language: String
        var size: CGSize
        var window: String
        var checked: [String] = []

        init(language: String, size: (String, CGSize)) throws {
            let server = try IPadFitTests.server()
            self.server = server
            launch = AppLaunch(store: MemoryStore(),
                               environment: .init(preferredLanguages: [language], photosURL: nil, version: "2.0.0",
                                                  serverURL: "https://server.test.invalid"),
                               weatherHTTP: server, weatherCache: nil,
                               location: { TestLocation(system: .authorizedWhenInUse) }, placeSearch: { nil })
            hosted = try HostedView(RootView(launch: launch), size: size.1, dynamicType: .xxxLarge)
            hosted.host.traitOverrides.preferredContentSizeCategory = .extraExtraExtraLarge
            self.language = language
            self.size = size.1
            window = size.0
            launch.migrationFinished(AppState(units: .defaults(region: AppLanguage.detectRegion([language]))))
        }

        /// Resizes the window and waits (up to 5 s) until the layout has followed: the pages start their visits again
        /// with the new sizes after the layout pass that reported them.
        func resize(_ to: (String, CGSize)) async throws {
            hosted.window.frame = CGRect(origin: .zero, size: to.1)
            size = to.1
            window = to.0
            try await hosted.settle(400)
            for _ in 0..<25 where !inside() { try await hosted.settle(200) }
            #expect(hosted.window.bounds.size == to.1)
        }

        /// Whether every identified element that shows lies across the window (the first part of `check`).
        private func inside() -> Bool {
            hosted.elements().allSatisfy { element in
                guard let id = HostedView.identifier(element), !id.isEmpty else { return true }
                return !IPadFitTests.problems(id: id, frame: element.accessibilityFrame, size: size).contains("across the window")
            }
        }

        /// Waits (up to `seconds` of real time; 30 s, as a loaded machine stretched 10 s past a screen's first layout).
        func wait(_ identifier: String, _ seconds: Double = 30) async throws -> Bool {
            let found = await HostedShellTests.AirLiveTests.wait(seconds) { self.hosted.element(identifier) != nil }
            try await hosted.settle(300)
            return found
        }

        func tap(_ identifier: String) async throws {
            try hosted.tap(identifier)
            try await hosted.settle(300)
        }

        /// Every element with an identifier that shows in the window is inside it (see the suite's note and `problems`).
        func check(_ state: String) throws {
            let name = "\(language) \(window) \(state)"
            var seen = 0
            for element in hosted.elements() {
                guard let id = HostedView.identifier(element), !id.isEmpty else { continue }
                let frame = element.accessibilityFrame
                guard frame.width > 0, frame.height > 0, frame.maxY > 0, frame.minY < size.height else {
                    // Scrolled out (or empty): only a dialog is checked there.
                    for problem in IPadFitTests.problems(id: id, frame: frame, size: size) {
                        Issue.record("\(name): \(id) \(frame) \(problem)")
                    }
                    continue
                }
                seen += 1
                for problem in IPadFitTests.problems(id: id, frame: frame, size: size) {
                    Issue.record("\(name): \(id) \(frame) \(problem)")
                }
            }
            #expect(seen > 0, "\(name): elements")
            checked.append(state)
            try snapshot(state)
        }

        private func snapshot(_ state: String) throws {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds, format: format).pngData { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent("ipad-fit")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let file = "\(language)-\(window)-\(state)".replacingOccurrences(of: " ", with: "_")
            try image.write(to: directory.appendingPathComponent("\(file).png"))
        }

        func close() { hosted.close() }
    }

    /// Walks the app through every screen and main dialog, checking each in the current window. Ends on Hourly.
    static func walk(_ app: App, check: (String) async throws -> Void) async throws {
        // O01 over S01, then S01.
        #expect(try await app.wait("start-page"), "S01")
        try await check("O01")
        try await app.tap("popup-button-0")
        try await check("S01")
        // A shortcut adds 서울 and opens Hourly (S03).
        try await app.tap("start-shortcut-0")
        #expect(try await app.wait("forecast-header"), "\(app.window) S03")
        try await check("S03")
        // The expander row (a tap gesture, as the Cordova `ng-click` row): its action.
        app.launch.weather?.toggleExpanded()
        try await app.hosted.settle(400)
        try await check("S03-expanded")
        app.launch.weather?.toggleExpanded()
        try await app.hosted.settle(300)
        try await app.tap("shell-tab-dailyforecast")
        #expect(try await app.wait("forecast-header"), "\(app.window) S04")
        try await check("S04")
        if app.launch.shell?.capabilities.hasAirTab == true {
            try await app.tap("shell-tab-air")
            #expect(try await app.wait("air-header"), "\(app.window) S05")
            try await check("S05")
        } else {
            #expect(app.hosted.element("shell-tab-air") == nil)
        }
        try await app.tap("shell-tab-search")
        #expect(try await app.wait("places-row-1"), "\(app.window) S02")
        try await check("S02")
        try await app.tap("places-mode")
        try await check("S02-edit")
        try await app.tap("places-mode")
        // S09 from Hourly's bell, the picker O14 on the add row, and O12 for the unsaved defaults.
        try await app.tap("shell-tab-forecast")
        #expect(try await app.wait("forecast-bell"), "\(app.window) S03 bell")
        try await app.tap("forecast-bell")
        #expect(try await app.wait("alarms-page"), "\(app.window) S09")
        try await check("S09")
        if app.hosted.element("alarms-add") != nil {
            try await app.tap("alarms-add")
            #expect(try await app.wait("picker"), "\(app.window) O14")
            try await check("O14")
            try await app.tap("picker-close")
        }
        try await app.tap("alarms-back")
        #expect(try await app.wait("popup"), "\(app.window) O12")
        try await check("O12")
        // Save leaves S09 with the defaults stored (no Firebase here: nothing is asked or posted).
        try await app.tap("popup-button-1")
        #expect(await HostedShellTests.AirLiveTests.wait(5) { app.hosted.element("alarms-page") == nil }, "\(app.window) back from S09")
        try await app.hosted.settle(300)
        // The menu, S07, S08 and About.
        try await openMenu(app)
        try await check("S06")
        try await app.tap("shell-menu-units")
        #expect(try await app.wait("settings-row-temperatureUnit"), "\(app.window) S07")
        try await check("S07")
        try await app.tap("settings-row-temperatureUnit")
        try await check("S08")
        try await app.tap("settings-back")
        try await app.tap("settings-back")
        try await openMenu(app)
        try await app.tap("shell-menu-about")
        #expect(try await app.wait("popup"), "\(app.window) O10")
        try await check("O10")
        try await app.tap("popup-button-0")
        // S10, S11 and S12 for region KR.
        if app.launch.shell?.menuRows.contains(.nationalWeather) == true {
            for (row, state) in [("nationalWeather", "S10"), ("nationalAir", "S11"), ("specialWeather", "S12")] {
                try await openMenu(app)
                try await app.tap("shell-menu-\(row)")
                #expect(await HostedShellTests.AirLiveTests.wait(10) {
                    app.hosted.element("nation-back") != nil && app.hosted.element("nation-loading") == nil
                }, "\(app.window) \(state)")
                try await app.hosted.settle(400)
                try await check(state)
                try await app.tap("nation-back")
            }
        }
        try await app.tap("shell-tab-forecast")
    }

    static func openMenu(_ app: App) async throws {
        try await app.tap("shell-menu-button")
        #expect(try await app.hosted.menuInPlace(), "\(app.window) menu")
    }

    /// A page drawn above its area (as a scrolled page's content can be) stays under the status bar, which keeps the
    /// tab's color (the manual's captures of S03 and S05 scrolled down showed the page over it).
    @Test func aPageDoesNotDrawOverTheStatusBar() async throws {
        let shell = ShellFixture.shell(ShellFixture.state())
        let page = TabContent(title: "회현동", page: AnyView(Color.red.frame(height: 3000).offset(y: -1000)))
        let size = CGSize(width: 393, height: 852)
        let live = try HostedView(ShellView(model: shell, content: { _ in page }), size: size)
        defer { live.close() }
        try await live.settle(300)
        let hosted: HostedView
        let sampleHeight: CGFloat
        if live.window.safeAreaInsets.top > 2 {
            hosted = live
            sampleHeight = live.window.safeAreaInsets.top
        } else {
            // A Duo with a side status strip needs a simulated top bar for this pixel check.
            sampleHeight = 54
            let insets = ShellInsets(statusBar: sampleHeight, top: 0, bottom: 34, leading: 0, trailing: 0)
            hosted = try HostedView(ShellFrame(model: shell, insets: insets, content: { _ in page })
                .ignoresSafeArea(), size: size)
            try await hosted.settle(300)
        }
        defer { if hosted !== live { hosted.close() } }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds, format: format).image { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        #expect(sampleHeight > 2)
        var pixel = [UInt8](repeating: 0, count: 4)
        let context = try #require(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                             space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(try #require(image.cgImage), in: CGRect(x: -200, y: -(hosted.window.bounds.height - sampleHeight / 2), width: hosted.window.bounds.width,
                                                             height: hosted.window.bounds.height))
        let expected = ShellColors.of(.light, tab: .forecast).statusBar
        let rgb = [expected.red, expected.green, expected.blue].map { UInt8(($0 * 255).rounded()) }
        #expect(Array(pixel[0..<3]) == rgb, "the status bar's color at its middle: \(pixel)")
    }

    @Test func thirdWidthHourlyPickerScrollsAndSelectsItsLastControl() async throws {
        let third = try #require(Self.sizes.first { $0.0 == "third" })
        let app = try App(language: "en-US", size: third)
        defer { app.close() }
        try #require(try await app.wait("start-page"))
        try await app.tap("popup-button-0")
        try await app.tap("start-shortcut-0")
        let last = "regional-pill-airPollen"
        try #require(try await app.wait(last))
        #expect(app.launch.shell?.selected == .forecast)
        #expect(app.hosted.window.bounds.size == third.1)
        try app.check("S03")
        let first = try #require(app.hosted.element("regional-pill-weather"))
        let before = try #require(app.hosted.element(last))
        #expect(first.accessibilityTraits.contains(.selected))
        #expect(before.accessibilityFrame.maxX > third.1.width)

        // Locate the actual horizontal scroll view around the visible first pill, independently of the weather chart.
        let firstCenter = CGPoint(x: first.accessibilityFrame.midX, y: first.accessibilityFrame.midY)
        var descendants = [app.hosted.host.view!]
        var picker: UIScrollView?
        while let view = descendants.popLast() {
            if let scroll = view as? UIScrollView, scroll.contentSize.width > scroll.bounds.width + 1,
               scroll.convert(scroll.bounds, to: nil).contains(firstCenter) {
                picker = scroll
                break
            }
            descendants.append(contentsOf: view.subviews)
        }
        let scroll = try #require(picker)
        let viewport = scroll.convert(scroll.bounds, to: nil)
        #expect(app.hosted.window.bounds.insetBy(dx: -0.5, dy: -0.5).contains(viewport))
        let requests = app.server.requests.count
        let end = scroll.contentSize.width - scroll.bounds.width + scroll.adjustedContentInset.right
        scroll.setContentOffset(CGPoint(x: end, y: scroll.contentOffset.y), animated: false)
        try await app.hosted.settle()

        let reachable = try #require(app.hosted.element(last))
        let frame = reachable.accessibilityFrame
        #expect(frame.width >= 44 && frame.height >= 44)
        #expect(app.hosted.window.bounds.insetBy(dx: -0.5, dy: -0.5).contains(frame))
        #expect(viewport.insetBy(dx: -0.5, dy: -0.5).contains(frame))
        let hit = try #require(app.hosted.window.hitTest(CGPoint(x: frame.midX, y: frame.midY), with: nil))
        #expect(hit === scroll || hit.isDescendant(of: scroll))
        try await app.tap(last)
        #expect(app.hosted.element(last)?.accessibilityTraits.contains(.selected) == true)
        let regional = try #require(app.launch.weather?.regional)
        let forecast = try #require(regional.forecast)
        #expect(regional.pill(in: forecast.policy) == .airPollen)
        #expect(app.server.requests.count == requests)
        let image = UIGraphicsImageRenderer(bounds: app.hosted.window.bounds).image { _ in
            app.hosted.window.drawHierarchy(in: app.hosted.window.bounds, afterScreenUpdates: true)
        }
        Attachment.record(try #require(image.pngData()), named: "three-tabs-narrow-hourly-picker.png")
    }

    /// Each window size on its own, from the first launch through every screen, in Korean (with the Korea-only pages),
    /// English and German (the longest labels).
    @Test(arguments: ["ko-KR", "en-US", "de-DE"])
    func everyScreenFitsEachIPadWindow(language: String) async throws {
        for size in Self.sizes {
            let app = try App(language: language, size: size)
            defer { app.close() }
            try await Self.walk(app) { try app.check($0) }
            let expected = language == "ko-KR" ? 18 : 14
            #expect(app.checked.count == expected, "\(language) \(size.0): \(app.checked)")
        }
    }

    /// One app whose window turns and resizes on every screen, as a rotation and a Split View or Stage Manager resize
    /// change an iPad window: each state is checked in portrait, landscape, a third, a half and a small window, and back
    /// in portrait.
    @Test func everyScreenFollowsRotationAndResizing() async throws {
        let app = try App(language: "ko-KR", size: Self.sizes[0])
        defer { app.close() }
        try await Self.walk(app) { state in
            for size in Self.sizes + [Self.sizes[0]] {
                try await app.resize(size)
                try app.check("\(state)-live")
            }
        }
        #expect(app.checked.count == 18 * (Self.sizes.count + 1))
    }
}
}
