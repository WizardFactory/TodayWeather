import Foundation
import SwiftUI
import TWData
import TWDomain
import TWModel
import TWStorage
import Testing
import UIKit
@testable import TodayWeather

@MainActor
@Suite(.serialized)
struct WeatherDisplayTests {
    enum ModalAction: CaseIterable { case dismiss, nested, leaveTab, deny }

    @Test(arguments: ModalAction.allCases)
    func modalDismissalRechecksOnlyTheCurrentVisit(action: ModalAction) async throws {
        let f = WeatherTabTests.Fixture(WeatherTabTests.byPlace())
        var displays = 0
        f.screens.trackWeatherDisplay = { displays += 1; return true }
        f.shell.analyticsAllowed = true
        let host = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) }),
                                  size: CGSize(width: 393, height: 852))
        defer { host.close() }
        host.window.makeKey()
        let root = try #require(host.window.rootViewController)
        let modal = UIViewController()
        modal.modalPresentationStyle = .overFullScreen
        root.present(modal, animated: false)
        try await settle(host) { root.presentedViewController === modal && !modal.isBeingPresented }
        f.screens.handle(.launch)
        try await settle(host) { f.screens.displayVisit(for: .forecast, showChart: true) != nil }
        try await host.settle(350)
        #expect(f.screens.pageContent?.page.showChart == true)
        #expect(host.window.isKeyWindow)
        #expect(host.window.windowScene?.activationState == .foregroundActive)
        #expect(root.presentedViewController === modal)
        #expect(displays == 0)

        switch action {
        case .dismiss: break
        case .leaveTab: f.shell.select(.air)
        case .deny: f.shell.analyticsAllowed = false
        case .nested:
            let next = UIViewController()
            next.modalPresentationStyle = .overFullScreen
            modal.present(next, animated: false)
            try await settle(host) { modal.presentedViewController === next }
            next.dismiss(animated: false)
            try await host.settle(300)
            #expect(root.presentedViewController === modal)
            #expect(displays == 0)
        }
        // Dismissal is the only change for the qualifying case. No SwiftUI invalidation is required.
        modal.dismiss(animated: false)
        try await settle(host) { root.presentedViewController == nil }
        let expected = action == .leaveTab || action == .deny ? 0 : 1
        if expected == 1 { try await settle(host) { displays == 1 } }
        try await host.settle(400)
        #expect(displays == expected)
    }

    @Observable final class Cover { var showing = true }

    @Test func externalCoverAndInactiveSceneBlockUntilReveal() async throws {
        let cover = Cover()
        let f = WeatherTabTests.Fixture(WeatherTabTests.byPlace())
        var displays = 0
        f.screens.trackWeatherDisplay = { displays += 1; return true }
        f.shell.analyticsAllowed = true
        let host = try HostedView(ShellView(model: f.shell, content: { f.screens.content($0) })
            .environment(\.weatherExternalCover, { cover.showing }), size: CGSize(width: 393, height: 852))
        defer { host.close() }
        host.window.makeKey()
        let scene = try #require(host.window.windowScene)
        f.screens.handle(.launch)
        try await settle(host) { f.screens.displayVisit(for: .forecast, showChart: true) != nil }
        try await host.settle()
        #expect(displays == 0)
        cover.showing = false
        try await settle(host) { displays == 1 }
        // Keep the same mounted host. Posting a notification does not change UIKit's actual
        // activationState, which a newly attached host reads when it joins the window.
        NotificationCenter.default.post(name: UIScene.willDeactivateNotification, object: scene)
        try await host.settle()
        cover.showing = true
        try await host.settle()
        cover.showing = false
        try await host.settle()
        #expect(displays == 1)
        NotificationCenter.default.post(name: UIScene.didActivateNotification, object: scene)
        try await settle(host) { displays == 2 }
        try await host.settle()
        #expect(displays == 2)
    }

    @Test func currentPositionNeedsMatchingLiveProofAfterNormalizationAndReopen() async throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let body = try #require(try JSONValue.parse(WeatherTabTests.body("kma-seoul")).objectValue)
        let coordinates = try JSONValue.parse(#"{"lat":37.57,"long":126.99}"#)
        let data = Data(JSONValue.object(body.setting("location", coordinates)).jsonText.utf8)
        let normalized = Location(lat: 37.57, long: 126.99)
        var state = ShellFixture.state()
        state.places[0] = state.places[1]
        state.places[0].currentPosition = true
        state.placeIndex = 0
        let size = CGSize(width: 393, height: 852)
        for reopened in [false, true] {
            let shell = ShellFixture.shell(state)
            let server = WeatherTabTests.Server { _ in .answer(0.01, data) }
            let repository = WeatherRepository(baseURL: "https://server.test.invalid", cacheDirectory: dir, http: server)
            let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { "ko-KR" })
            let screens = WeatherScreens(session: session, shell: shell, screenSize: size)
            var displays = 0
            screens.trackWeatherDisplay = { displays += 1; return true }
            let host = try HostedView(ShellView(model: shell, content: { screens.content($0) }), size: size)
            defer { host.close() }
            host.window.makeKey()
            if !reopened { await session.refresh() }
            try await settle(host) { screens.scope?.currentWeather != nil }
            let entry = try #require(repository.weather["current"])
            #expect(entry.currentPositionLocation == (reopened ? nil : normalized))
            #expect(session.selected?.location == normalized)
            #expect(server.requests.count == (reopened ? 0 : 1))
            if !reopened {
                state = try #require(shell.holder.state)
                shell.holder.change { $0.places[0].location = Location(lat: 36, long: 127) }
            }
            shell.analyticsAllowed = true
            try await host.settle()
            #expect(host.element("forecast-header") != nil)
            #expect(displays == 0)
            if !reopened {
                shell.holder.change { $0.places[0].location = normalized }
                try await settle(host) { displays == 1 }
            }
        }
    }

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
