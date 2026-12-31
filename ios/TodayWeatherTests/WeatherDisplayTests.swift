import Foundation
import SwiftUI
import TWDomain
import Testing
@testable import TodayWeather

@MainActor
@Suite(.serialized)
struct WeatherDisplayTests {
    @Test func visibleForecastReachesTheRecorder() async throws {
        let f = WeatherTabTests.Fixture(WeatherTabTests.byPlace())
        var displays = 0
        f.screens.trackWeatherDisplay = { displays += 1; return true }
        f.shell.analyticsAllowed = true
        let window = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }),
                                    size: CGSize(width: 393, height: 852))
        defer { window.close() }
        window.window.makeKey()
        f.screens.handle(.launch)
        for _ in 0..<25 {
            try await window.settle(80)
            if f.screens.scope?.currentWeather != nil && displays > 0 { break }
        }
        try #require(f.screens.scope?.currentWeather != nil)
        #expect(window.elements().contains { HostedView.identifier($0) == "forecast-header" })
        #expect(window.window.isKeyWindow)
        #expect(window.window.windowScene?.activationState == .foregroundActive)
        #expect(f.screens.displayVisit(for: .forecast, showChart: true) != nil)
        #expect(displays == 1)
    }

    @Test func coveredCacheAndAChangedSelectionDoNotEmit() async throws {
        let requests = FixtureRequests()
        let seoul = WeatherTabTests.body("kma-seoul")
        let london = WeatherTabTests.body("vc-london")
        let f = WeatherTabTests.Fixture { url in
            url.path.contains("37.56,126.98") ? .answer(requests.first() ? 0.05 : 2, seoul) : .answer(2, london)
        }
        var displays = 0
        f.screens.trackWeatherDisplay = { displays += 1; return true }
        f.shell.openMenu()
        let window = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }),
                                    size: CGSize(width: 393, height: 852))
        defer { window.close() }
        window.window.makeKey()
        f.screens.handle(.launch)
        try await settle(window) { f.screens.scope?.currentWeather != nil }
        let refresh = Task { await f.screens.session.refresh() }
        try await settle(window) { f.screens.session.loadingSelected }
        f.shell.analyticsAllowed = true
        try await window.settle()
        #expect(displays == 0)
        f.shell.closeMenu()
        try await settle(window) { displays == 1 }
        #expect(f.screens.session.loadingSelected, "the valid cache rendered before the refresh completed")
        await refresh.value
        f.screens.session.next()
        try await window.settle()
        #expect(displays == 1, "the previous place's chart cannot qualify after a place switch")
        try await settle(window) { displays == 2 }
        f.shell.select(.dailyforecast)
        try await settle(window) { displays == 3 }
        f.shell.select(.air)
        try await window.settle()
        #expect(displays == 3)
    }
}

@MainActor
private func settle(_ window: HostedView, until condition: () -> Bool) async throws {
    for _ in 0..<40 {
        try await window.settle(75)
        if condition() { return }
    }
    try #require(condition())
}

@MainActor
@Suite(.serialized)
struct WeatherDisplaySmokeTests {
    @Test func weatherDisplaySmoke() async throws {
        let attempts = FixtureRequests()
        let body = WeatherTabTests.body("kma-seoul")
        let f = WeatherTabTests.Fixture { _ in
            attempts.first() ? .fail(0.02, 500) : .answer(0.15, body)
        }
        let sink = AnalyticsSink()
        let analytics = UsageAnalytics(sdk: sink, records: sink, trafficType: "development", region: "KR")
        analytics.start()
        f.shell.analyticsAllowed = analytics.choice
        f.screens.trackWeatherDisplay = { analytics.track("weather_display", [:]) }
        let window = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }),
                                    size: CGSize(width: 393, height: 852))
        defer { window.close() }
        window.window.makeKey()
        f.screens.handle(.launch)
        try await settle(window) { f.shell.popups.count == 1 }
        #expect(sink.displays == 0)
        f.shell.tapPopupButton(1)
        f.shell.openMenu()
        try await settle(window) { f.screens.scope?.currentWeather != nil }
        #expect(sink.displays == 0)
        f.shell.closeMenu()
        try await settle(window) { sink.displays == 1 }
        #expect(window.element("forecast-header") != nil)
        let shown = try #require(f.screens.pageContent)
        #expect(!shown.page.title.isEmpty)
        #expect(shown.page.showChart && shown.hourly != nil)
        #expect(window.element("forecast-chart") != nil)
        #expect(f.server.requests.count == 2)
        f.screens.toggleExpanded()
        try await window.settle()
        #expect(sink.displays == 1)
        #expect(sink.fields == ["measurement_version", "traffic_type"])
    }

    @MainActor
    private final class AnalyticsSink: AnalyticsSdk, AnalyticsConsentRecords {
        private var choice: String?
        private var collecting = false
        private(set) var displays = 0
        private(set) var fields: [String] = []

        func setCollectionEnabled(_ enabled: Bool) {}
        func setConsent(_ consent: AnalyticsConsent) {}
        func setUserProperty(_ value: String, forName name: String) {}
        func logEvent(_ name: String, _ parameters: [(String, AnalyticsParameter)]) {
            if name == "weather_display" {
                displays += 1
                fields = parameters.map { $0.0 }
            }
        }
        func readChoice() -> String? { choice }
        func writeChoice(_ value: Bool) -> Bool { choice = String(value); return true }
        func removeChoice() -> Bool { choice = nil; return true }
        func readCollection() -> Bool { collecting }
        func writeCollection(_ enabled: Bool) -> Bool { collecting = enabled; return true }
    }

}

private final class FixtureRequests: @unchecked Sendable {
    private let lock = NSLock()
    private var isFirst = true
    func first() -> Bool {
        lock.withLock {
            defer { isFirst = false }
            return isFirst
        }
    }
}
