import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct ForecastPresentationTests {
        private struct Clock: AppClock {
            var now = Date(timeIntervalSince1970: 1_790_521_201)
            func sleep(for duration: Duration) async throws { try await Task.sleep(for: duration) }
        }

        @Test func airReturnsToMountedHourlyAndDailyAndReadingCloseKeepsSelection() async throws {
            let city = try NationFixtures.body("kma-seoul")
            let seoul = Place(currentPosition: false, disable: false, name: "Seoul", country: "KR",
                              location: Location(lat: 37.567, long: 126.978))
            let holder = AppStateHolder(store: MemoryStore())
            holder.load(AppState(places: [.currentPositionPlaceholder, seoul], placeIndex: 1,
                                 units: .defaults(region: "KR"), settings: Settings(refreshInterval: "0"),
                                 cordovaExtras: JSONObject([("startVersion", 1)])))
            let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: ["en-KR"]), version: "test")
            let http = WeatherTabTests.Server { _ in .answer(0, city) }
            let instant = try #require(RegionalForecast.instant("2026-11-07T14:59:00Z"))
            let clock = Clock(now: instant)
            let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: http, clock: clock)
            let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { "en-KR" }, clock: clock)
            let size = CGSize(width: 393, height: 852)
            let screens = WeatherScreens(session: session, shell: shell, screenSize: size)
            let hosted = try HostedView(ShellView(model: shell, content: screens.content)
                .modifier(RegionalWeatherSheet(screens: screens)), size: size)
            defer { hosted.close() }
            screens.handle(.launch)
            try #require(await AirLiveTests.wait(8) { screens.regional.forecast?.hasAir == true })
            try await hosted.settle()

            func vertical() throws -> UIScrollView {
                try #require(hosted.elements().compactMap { $0 as? UIScrollView }
                    .filter { $0.contentSize.height > $0.bounds.height && $0.contentSize.width <= $0.bounds.width + 1 }
                    .max { $0.contentSize.height < $1.contentSize.height })
            }

            func offsets() throws -> CGPoint {
                let horizontal = try #require(HostedView.horizontalChart(in: hosted.host.view))
                return CGPoint(x: horizontal.contentOffset.x, y: try vertical().contentOffset.y)
            }

            for tab in [ShellTab.forecast, .dailyforecast] {
                shell.select(tab)
                try await hosted.settle()
                if tab == .forecast {
                    try hosted.tap("chart-expander")
                    try await hosted.settle()
                } else {
                    let choices = hosted.elements().compactMap(HostedView.identifier).filter { $0.hasPrefix("forecast-day-") }
                    do {
                        let choice = try #require(choices.sorted().dropFirst().first)
                        _ = try await hosted.visibleElement(choice)
                        try hosted.tap(choice)
                        try #require(screens.regional.sheet == .reading)
                        try #require(await AirLiveTests.wait(5) {
                            hosted.element("forecast-reading-next") != nil
                        }, "Mounted sheet controls: \(hosted.elements().compactMap(HostedView.identifier).prefix(30))")
                        let first = screens.regional.reading
                        try hosted.tap("forecast-reading-next")
                        let next = screens.regional.reading
                        #expect(next != first)
                        try hosted.tap("forecast-reading-previous")
                        #expect(screens.regional.reading == first)
                        try hosted.tap("forecast-reading-next")
                        hosted.window.frame.size.width = 375
                        try await hosted.settle()
                        #expect(screens.regional.reading == next)
                        try hosted.tap("regional-sheet-close")
                        try await hosted.settle()
                        #expect(screens.regional.reading == next)
                    }
                }
                let page = try vertical()
                page.setContentOffset(CGPoint(x: 0, y: 140), animated: false)
                try await hosted.settle(80)
                _ = try await hosted.visibleElement("regional-inline-air")
                let chart = try #require(HostedView.horizontalChart(in: hosted.host.view))
                chart.setContentOffset(CGPoint(x: 96, y: 0), animated: false)
                try await hosted.settle(80)
                let before = try offsets()
                #expect(before.x > 0 && before.y > 0)
                let reading = screens.regional.reading
                try hosted.tap("regional-inline-air")
                try #require(await AirLiveTests.wait(5) { shell.selected == .air && screens.airScope != nil })
                let token = try #require(screens.forecastReturn)
                #expect(token.origin == tab && token.position.focus == "regional-inline-air")
                _ = try await hosted.visibleElement("air-code-pm25")
                try hosted.tap("air-code-pm25")
                #expect(screens.airScope?.aqiCode == "pm25")
                #expect(screens.forecastReturn?.id == token.id)
                if tab == .forecast { try hosted.tap("shell-tab-forecast") }
                else {
                    _ = try await hosted.visibleElement("air-weather")
                    try hosted.tap("air-weather")
                }
                try #require(await AirLiveTests.wait(5) { shell.selected == tab && screens.forecastReturn == nil })
                try await hosted.settle(80)
                let after = try offsets()
                #expect(abs(before.x - after.x) < 2, "\(tab) chart offset \(before.x) → \(after.x), captured \(token.position.x)")
                #expect(abs(before.y - after.y) < 2, "\(tab) page offset \(before.y) → \(after.y), captured \(token.position.y)")
                #expect(screens.regional.reading == reading)
                #expect(screens.pageContent?.expanded == token.position.expanded)
                #expect(hosted.element(token.position.focus)?.accessibilityFrame.intersects(hosted.window.frame) == true)
                let screenshot = UIGraphicsImageRenderer(size: hosted.window.bounds.size).image { _ in
                    hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
                }
                Attachment.record(try #require(screenshot.pngData()), named: "C7-return-\(tab).png")
            }

            try hosted.tap("regional-inline-air")
            try #require(await AirLiveTests.wait(5) { screens.forecastReturn != nil && shell.selected == .air })
            shell.select(.search)
            try #require(await AirLiveTests.wait(5) { screens.forecastReturn == nil })
        }

        @Test func frenchRangeSharesHighThenLowOnCivilDate() throws {
            let now = try #require(RegionalForecast.instant("2026-12-14T00:20:00Z"))
            let start = try #require(RegionalForecast.instant("2026-12-13T23:00:00Z"))
            var range = ForecastSelectionFact(id: "day-range", topic: "range", kind: "range", canonicalValue: nil,
                                              atMs: ForecastPresentation.milliseconds(start))
            range.lowC = 6.4
            range.highC = 10.4
            range.untilMs = range.atMs + 86_400_000
            let scope = ForecastSelectionScope(placeId: "Paris", country: "FR", generation: "1", language: "fr-FR",
                                               airUnit: "airnow", version: "v000903", status: "live")
            let decision = ForecastSelector.select(scope, ForecastSelectionInput(facts: [range]), at: ForecastPresentation.milliseconds(now))
            let catalog = Catalog(locale: ShellLocale(preferredLanguages: ["fr-FR"]))
            let shown = ForecastPresentation.build(decision, warnings: [], domestic: [], at: now,
                zone: TimeZone(identifier: "Europe/Paris"), units: .defaults(region: "FR"),
                locale: Locale(identifier: "fr-FR"), text: { catalog($0) })
            let text = try #require(shown.messages.first?.text)
            #expect(text.contains("Maximale 10,4°C, minimale 6,4°C"))
            #expect(!text.contains("0:00"))
            let city = try #require(JSONValue.parse(Data(#"{"name":"Paris","location":{"lat":48.86,"long":2.35}}"#.utf8)).objectValue)
            let share = try #require(ShareMessage.build(city, texts: .init({ catalog($0) }), view: .daily,
                now: now, forecastMessages: shown.messages.map(\.text)))
            #expect(share.contains(text))
        }

        @Test func repeatedHoursKeepDistinctOffsetsAndUnprovedWallTimesStayUnavailable() throws {
            let zone = try #require(TimeZone(identifier: "Europe/Paris"))
            let first = try #require(RegionalForecast.instant("2026-10-25T02:00:00+02:00"))
            let second = try #require(RegionalForecast.instant("2026-10-25T02:00:00+01:00"))
            let catalog = Catalog(locale: ShellLocale(preferredLanguages: ["fr-FR"]))
            let labels = forecastHourLabels([first, second], zone: zone, catalog: catalog)
            #expect(labels[first]?.contains("UTC+02:00") == true)
            #expect(labels[second]?.contains("UTC+01:00") == true)
            for wall in ["2026.10.25 02:00", "2026.03.29 02:00"] {
                let point = WeatherPoint(json: JSONObject([("dateObj", .string(wall))]))
                #expect(RegionalForecast.pointDate(point, zone: zone) == nil)
            }
        }

        @Test(arguments: ["b-fr-next-peak", "b-fr-tier", "b-fr-flood"])
        func frenchWarningAndShareUseTheSameWording(_ control: String) async throws {
            let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
            let specs = root.appending(path: "specs")
            let vectors = try JSONValue.parse(Data(contentsOf: specs.appending(path: "issue-3464-selection.golden.json")))
            let vector = try #require(vectors["vectors"]?.arrayValue?.first { $0["id"]?.stringValue == control })
            let warning = try #require(vector["inputs"]?["warnings"])
            let warningBody = Data(warning.jsonText.utf8)
            let weather = try Data(contentsOf: specs.appending(path: "issue-3464-selection-fixtures/paris-neutral.json"))
            let place = Place(currentPosition: false, disable: false, name: "Paris", address: "Paris", country: "FR",
                              location: Location(lat: 48.85, long: 2.35))
            let holder = AppStateHolder(store: MemoryStore())
            holder.load(AppState(places: [.currentPositionPlaceholder, place], placeIndex: 1,
                                 units: .defaults(region: "FR"), settings: Settings(refreshInterval: "0"),
                                 cordovaExtras: JSONObject([("startVersion", 1)])))
            let locale = ShellLocale(preferredLanguages: ["fr-FR"])
            let shell = ShellModel(holder: holder, locale: locale, version: "test")
            let http = WeatherTabTests.Server { url in .answer(0, url.path.hasSuffix("/warnings") ? warningBody : weather) }
            let at = try #require(vector["asOfMs"]?.numberValue?.double)
            let clock = Clock(now: Date(timeIntervalSince1970: at / 1000))
            let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: http, clock: clock)
            let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { "fr-FR" }, clock: clock)
            let screens = WeatherScreens(session: session, shell: shell, screenSize: CGSize(width: 393, height: 852))
            let share = ShareTests.Recorder()
            WeatherShare(presenter: share).attach(screens)
            let hosted = try HostedView(ShellView(model: shell, content: { screens.content($0) }), size: CGSize(width: 393, height: 852))
            defer { hosted.close() }
            screens.handle(.launch)
            try #require(await AirLiveTests.wait(10) {
                screens.regional.presentation?.messages.contains(where: { $0.action == "warnings" }) == true
            })
            try await hosted.settle()
            let label = try #require(hosted.element("regional-warning")?.accessibilityLabel)
            switch control {
            case "b-fr-next-peak": #expect(label.contains("Jaune") && label.contains("Rouge"))
            case "b-fr-tier": #expect(label.contains("Autres phénomènes : 1"))
            default:
                #expect(label.contains("Niveau maximal de la période"))
                #expect(label.range(of: #"\d{1,2}:\d{2}"#, options: .regularExpression) == nil)
                #expect(!label.contains("quotidien"))
            }
            try hosted.tap("forecast-share")
            let message = try #require(share.messages.first)
            #expect(message.contains(label))
        }
    }
}
