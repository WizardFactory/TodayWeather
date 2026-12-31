import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
import UserNotifications
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct NotificationNavigationScreenTests {
        @MainActor private struct Fixture {
            let launch: AppLaunch
            var state: AppState
            let payload: JSONObject

            init(kind: String = "weather", event: String = "fixture-1", started: Bool = true,
                 languages: [String] = ["ko-KR"]) throws {
                var state = WidgetNavigationTests.state(startupPage: "1")
                if !started { state.cordovaExtras["startVersion"] = nil }
                state.restorePushPlaces()
                let bound = state.bindPushSlot(for: 2)
                let slot = try #require(bound)
                let key = try #require(state.pushPlaces?[2].key)
                self.state = state
                payload = JSONObject([
                    ("aps", .object(JSONObject([("alert", .object(JSONObject([
                        ("title", .string("대구 가상 알림")), ("body", .string("대구광역시 동구"))
                    ])))]))),
                    ("cityIndex", .string(String(slot))), ("eventId", .string(event)), ("navVersion", .string("1")),
                    ("placeKey", .string(key)), ("navKind", .string(kind))
                ])
                let city = try NationFixtures.body("kma-seoul")
                let special = try NationFixtures.body("special")
                let server = NationTests.Server { url in
                    if url.path.contains("/weather/") { return .answer(0, city) }
                    if url.path.hasSuffix("/kma/special") { return .answer(0, special) }
                    return .fail(0, 404)
                }
                launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: languages, photosURL: nil,
                    version: "fixture", serverURL: "https://notification.test.invalid"), weatherHTTP: server,
                    weatherCache: nil, placeSearch: { nil })
            }

            func tap(_ data: JSONObject? = nil, id: String = "fixture-request") {
                NotificationEvents.tap(data ?? payload, requestID: id, in: launch)
            }

            func host() throws -> HostedView {
                let shell = try #require(launch.shell)
                return try HostedView(ShellView(model: shell, content: { launch.tabContent($0) }, page: launch.pageView),
                                      size: CGSize(width: 393, height: 852))
            }

            var selected: String? {
                guard let current = launch.holder.state, current.places.indices.contains(current.placeIndex) else { return nil }
                return current.places[current.placeIndex].name
            }
        }

        private func wait(_ hosted: HostedView, _ condition: () -> Bool) async throws {
            for _ in 0..<60 {
                try await hosted.settle(100)
                if condition() { return }
            }
            try #require(condition())
        }

        private func capture(_ hosted: HostedView, _ name: String) throws {
            let size = CGSize(width: 393, height: 852)
            let image = UIGraphicsImageRenderer(size: size).image { _ in
                hosted.window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true)
            }
            Attachment.record(try #require(image.pngData()), named: "3488-ios-\(name).png")
        }

        @Test func ordinaryVisibleForegroundPushRequestsSystemPresentation() {
            let content = UNMutableNotificationContent()
            content.title = "서울"
            content.body = "맑음"
            content.userInfo = ["aps": ["alert": ["title": content.title, "body": content.body]]]
            #expect(NotificationEvents.foregroundPresentation(for: content) == [.list, .banner])
        }

        @Test func coldTapOpensTheSavedTargetOnce() async throws {
            var f = try Fixture()
            f.state.places.swapAt(2, 3)
            f.state.pushPlaces?.swapAt(2, 3)
            f.tap()
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            try await wait(hosted) { f.selected == "대구" && hosted.element("shell-title") != nil }
            #expect(f.launch.shell?.selected == .dailyforecast)
            f.launch.weather?.session.openPlace(1)
            f.tap(id: "duplicate-os-request")
            try await hosted.settle()
            #expect(f.launch.holder.state?.placeIndex == 1)
            f.tap(f.payload.setting("eventId", .string("fresh-event")))
            try await wait(hosted) { f.selected == "대구" }
        }

        @Test func backgroundTapWaitsForReadiness() async throws {
            let f = try Fixture(started: false)
            f.launch.migrationFinished(f.state)
            f.tap()
            f.tap(f.payload.setting("eventId", .string("newer")).setting("navKind", .string("air"))
                .setting("navMetric", .string("pm25")))
            #expect(f.launch.holder.state?.placeIndex == 1)
            let start = try #require(f.launch.startPage)
            start.addShortcut(CityShortcut("수원", "KR", "대한민국 수원시", 37.2636, 127.0286))
            let hosted = try f.host()
            defer { hosted.close() }
            try await wait(hosted) { f.selected == "대구" && f.launch.weather?.airScope?.aqiCode == "pm25" }
        }

        @Test func staleTargetsOfferChoiceOrGuidance() async throws {
            let f = try Fixture()
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            f.launch.holder.change { $0.places[2] = WidgetNavigationTests.daejeon }
            f.tap()
            try await wait(hosted) { hosted.element("widget-place-choice-1") != nil }
            #expect(f.launch.holder.state?.placeIndex == 1)
            try capture(hosted, "stale-picker")
            try hosted.tap("popup-button-0")
            f.launch.holder.change { for index in $0.places.indices { $0.places[index].disable = true } }
            f.tap(JSONObject([("cityIndex", .string("2")), ("eventId", .string("legacy-unbound"))]))
            try await wait(hosted) { f.launch.shell?.selected == .search && hosted.element("popup-button-0") != nil }
            try capture(hosted, "empty-guidance")
            try hosted.tap("popup-button-0")
            f.launch.holder.change { $0.places[1].disable = false }
            try await hosted.settle()
            #expect(f.launch.shell?.selected == .search)
        }

        @Test func foregroundCompletionRunsOnMainOnceWithTheSameOptions() async {
            let content = UNMutableNotificationContent()
            content.subtitle = "Resolved localized alert"
            content.userInfo = ["notification_foreground": "true", "aps": ["alert": ["loc-key": "ALERT"]]]
            content.sound = .default
            content.badge = 0
            let options: UNNotificationPresentationOptions = await withCheckedContinuation { continuation in
                NotificationEvents.presentInForeground(content) { options in
                    #expect(Thread.isMainThread)
                    continuation.resume(returning: options)
                }
            }
            #expect(options == [.list, .banner, .sound, .badge])
        }

        @Test func silentAndEmptyAlertsRequestNoPresentation() {
            let content = UNMutableNotificationContent()
            content.userInfo = ["aps": ["content-available": 1]]
            #expect(NotificationEvents.foregroundPresentation(for: content).isEmpty)
            content.userInfo = ["notification_foreground": "true",
                                "aps": ["alert": NSNull(), "sound": NSNull(), "badge": NSNull()]]
            #expect(NotificationEvents.foregroundPresentation(for: content).isEmpty)
            content.title = "  "
            content.body = ""
            content.userInfo = ["aps": ["alert": ["title": "  ", "body": ""], "sound": ""]]
            #expect(NotificationEvents.foregroundPresentation(for: content).isEmpty)
        }

        @Test func soundAndBadgeDoNotAddAnAlert() {
            let content = UNMutableNotificationContent()
            content.badge = 0
            #expect(NotificationEvents.foregroundPresentation(for: content) == [.badge])
            content.badge = nil
            content.sound = UNNotificationSound(named: UNNotificationSoundName("fixture.caf"))
            #expect(NotificationEvents.foregroundPresentation(for: content) == [.sound])
        }

        @Test func tapOpensTheTriggeredMetricOnce() async throws {
            let f = try Fixture(kind: "air")
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            let air = f.payload.setting("navMetric", .string("pm25"))
            f.tap(air)
            try await wait(hosted) { f.selected == "대구" && f.launch.weather?.airScope?.aqiCode == "pm25" }
            try capture(hosted, "daegu-pm25")
            f.launch.weather?.session.openPlace(1)
            f.tap(air)
            try await hosted.settle()
            #expect(f.launch.holder.state?.placeIndex == 1)
        }

        @Test(arguments: ["en", "ko", "de", "ja", "es", "fr", "pt", "zh-CN", "zh-TW"])
        func pushTextsLocalizeGuidance(_ code: String) {
            let texts = PushEntryTexts.of(code)
            let matchesEnglish = texts.placeGone == PushEntryTexts.of("en").placeGone ||
                texts.noPlace == PushEntryTexts.of("en").noPlace ||
                texts.deletePending == PushEntryTexts.of("en").deletePending ||
                texts.repairCurrent == PushEntryTexts.of("en").repairCurrent ||
                texts.placeUnavailable == PushEntryTexts.of("en").placeUnavailable
            // Chinese has no catalog and reads English (#2613).
            #expect(matchesEnglish == (code == "en" || code.hasPrefix("zh")))
        }

        /// Without an Air tab (#2613) the triggered pollutant opens as the forecast's air detail at the saved place.
        @Test func threeTabRegionsOpenTheTriggeredMetricOverTheForecast() async throws {
            let f = try Fixture(kind: "air", languages: ["fr-FR"])
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            #expect(f.launch.shell?.capabilities.hasAirTab == false)
            f.tap(f.payload.setting("navMetric", .string("pm25")))
            try await wait(hosted) { f.selected == "대구" && f.launch.weather?.regional.sheet == .air }
            #expect(f.launch.shell?.selected == .forecast)
            #expect(f.launch.weather?.regional.preferredPollutant == "pm25")
        }

        @Test func rainOnlyOpensWeather() async throws {
            let f = try Fixture()
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            f.tap(f.payload.setting("navMetric", .string("pm25")))
            try await wait(hosted) { f.selected == "대구" && hosted.element("shell-tab-dailyforecast") != nil }
            #expect(f.launch.shell?.selected == .dailyforecast)
            try capture(hosted, "daegu-weather")
        }

        @Test func warningUsesTheMatchedSnapshot() async throws {
            let f = try Fixture(kind: "warning")
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            var row = f.payload
            for (field, value) in [("issuer", "KMA"), ("areaCode", "KR2"), ("tmFc", "200011070900"),
                ("tmSeq", "7"), ("warnVar", "2"), ("warnStress", "0"), ("command", "1")] { row[field] = .string(value) }
            f.tap(row)
            try await wait(hosted) { hosted.element("warning-affected-area") != nil && hosted.element("warning-issued-at") != nil }
            #expect(f.launch.nation?.warningSelection?.area == "대구광역시 동구")
            #expect(f.launch.nation?.warningSelection?.status == .unverified)
            try capture(hosted, "matched-warning")
            f.tap(row.setting("eventId", .string("ended")).setting("endTime", .string("200011070945")))
            try await wait(hosted) { f.launch.nation?.warningSelection?.status == .ended }
            try capture(hosted, "warning-ended")
        }

        @Test func newerEntriesReplaceOldPromptsAndDetails() async throws {
            let f = try Fixture()
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            let stale = WidgetNavigationTests.link(WidgetNavigationTests.daejeon, .daily)
            try DeepLinkLaunchTests.open(f.launch, stale)
            try await wait(hosted) { hosted.element("widget-place-choice-1") != nil }
            try DeepLinkLaunchTests.open(f.launch, "https://link.todayweather.ai/place/daegu?view=hourly")
            try await wait(hosted) { hosted.element("widget-place-choice-1") == nil && f.launch.shell?.selected == .forecast }
            try DeepLinkLaunchTests.open(f.launch, stale)
            try await wait(hosted) { hosted.element("widget-place-choice-1") != nil }
            f.tap()
            try await wait(hosted) { hosted.element("widget-place-choice-1") == nil && f.launch.shell?.selected == .dailyforecast }
        }
    }
}
