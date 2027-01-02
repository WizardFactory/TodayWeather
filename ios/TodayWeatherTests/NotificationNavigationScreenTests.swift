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
        /// The answer of `/kma/special`, which a test can change.
        private final class SpecialAnswer: @unchecked Sendable {
            private let lock = NSLock()
            private var behavior: NationTests.Server.Behavior
            init(_ behavior: NationTests.Server.Behavior) { self.behavior = behavior }
            var value: NationTests.Server.Behavior { lock.withLock { behavior } }
            func set(_ behavior: NationTests.Server.Behavior) { lock.withLock { self.behavior = behavior } }
        }

        @MainActor private struct Fixture {
            let launch: AppLaunch
            var state: AppState
            let payload: JSONObject
            let special: SpecialAnswer
            let server: NationTests.Server

            init(kind: String = "weather", event: String = "fixture-1", started: Bool = true,
                 languages: [String] = ["ko-KR"], weatherDelay: Double = 0, weatherBody: Data? = nil,
                 location: @escaping @MainActor () -> any AppLocation = { CoreLocationAccess() }) throws {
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
                let city = try weatherBody ?? NationFixtures.body("kma-seoul")
                let special = SpecialAnswer(.answer(0, try NationFixtures.body("special")))
                self.special = special
                let server = NationTests.Server { url in
                    if url.path.contains("/weather/") { return .answer(weatherDelay, city) }
                    if url.path.hasSuffix("/kma/special") { return special.value }
                    return .fail(0, 404)
                }
                self.server = server
                launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: languages, photosURL: nil,
                    version: "fixture", serverURL: "https://notification.test.invalid"), weatherHTTP: server,
                    weatherCache: nil, location: location, placeSearch: { nil })
            }

            func tap(_ data: JSONObject? = nil, id: String = "fixture-request") {
                NotificationEvents.tap(data ?? payload, requestID: id, in: launch)
            }

            func host(regionalSheet: Bool = false) throws -> HostedView {
                let shell = try #require(launch.shell)
                let view = ShellView(model: shell, content: { launch.tabContent($0) }, page: launch.pageView)
                let size = CGSize(width: 393, height: 852)
                if regionalSheet {
                    let screens = try #require(launch.weather)
                    return try HostedView(view.modifier(RegionalWeatherSheet(screens: screens))
                        .environment(\.locale, shell.locale.resolved.formatLocale), size: size)
                }
                return try HostedView(view, size: size)
            }

            var selected: String? {
                guard let current = launch.holder.state, current.places.indices.contains(current.placeIndex) else { return nil }
                return current.places[current.placeIndex].name
            }
        }

        private func wait(_ hosted: HostedView, _ phase: String = "", _ condition: () -> Bool) async throws {
            for _ in 0..<60 {
                try await hosted.settle(100)
                if condition() { return }
            }
            try #require(condition(), "\(phase)")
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

        /// GEM-2 (issue 2613): the link, widget, regional and notification texts have every label in each of the seven
        /// languages, with the English placeholders. A label is the English one only where the word is the same.
        @Test(arguments: ["en", "ko", "de", "ja", "es", "fr", "pt"])
        func linkRegionalAndPushTextsAreCompleteInEachLanguage(_ code: String) throws {
            func fields(_ texts: Any) -> [(name: String, text: String)] {
                let children = Mirror(reflecting: texts).children
                let named = children.compactMap { child -> (name: String, text: String)? in
                    guard let name = child.label, let text = child.value as? String else { return nil }
                    return (name, text)
                }
                #expect(named.count == children.count, "every label is a text")
                return named
            }
            let groups: [(String, Any, Any)] = [
                ("LinkTexts", LinkTexts.of(code), LinkTexts.of("en")),
                ("RegionalNavigationTexts", RegionalNavigationTexts.of(code), RegionalNavigationTexts.of("en")),
                ("PushEntryTexts", PushEntryTexts.of(code), PushEntryTexts.of("en")),
            ]
            // Labels that read the same in English: none today.
            let sameAsEnglish: [String: Set<String>] = [:]
            var checked = 0
            for (group, localized, english) in groups {
                let here = fields(localized), there = fields(english)
                #expect(here.map(\.name) == there.map(\.name))
                #expect(here.count >= 3)
                for (label, base) in zip(here, there) {
                    let name = "\(code) \(group).\(label.name)"
                    #expect(!label.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, "\(name) is empty")
                    #expect(label.text.components(separatedBy: "%@").count == base.text.components(separatedBy: "%@").count,
                            "\(name): the English placeholders")
                    #expect(label.text.replacingOccurrences(of: "%@", with: "").contains("%") == false, "\(name): only %@")
                    if code != "en" {
                        let allowed = sameAsEnglish[code]?.contains("\(group).\(label.name)") == true
                        #expect((label.text == base.text) == allowed, "\(name) is the English text")
                    }
                    checked += 1
                }
            }
            // The three widget labels are among them.
            let link = fields(LinkTexts.of(code)).map(\.name)
            #expect(Set(["widgetTitle", "widgetPlaceGone", "widgetNoPlaceFormat"]).isSubset(of: link))
            #expect(checked >= 21)

            // A formatted label holds its argument and no placeholder.
            let regional = RegionalNavigationTexts.of(code)
            for (text, argument) in [(regional.dateUnavailable("2026-12-31"), "2026-12-31"),
                                     (regional.affectedArea("대구광역시 동구"), "대구광역시 동구"),
                                     (LinkTexts.of(code).widgetNoPlace("Locations"), "Locations")] {
                #expect(!text.contains("%@"))
                #expect(text.contains(argument) && text != argument)
            }
        }

        /// Chinese has no catalog since #2613 and an unknown language never had one: both read English.
        @Test(arguments: ["zh-CN", "zh-TW", "zh-Hant-TW", "it-IT", "xx"])
        func aLanguageWithoutACatalogReadsEnglish(_ tag: String) {
            let catalog = ShellLocale(preferredLanguages: [tag]).catalog
            #expect(LinkTexts.of(catalog) == LinkTexts.of("en"))
            #expect(RegionalNavigationTexts.of(catalog) == RegionalNavigationTexts.of("en"))
            #expect(PushEntryTexts.of(catalog) == PushEntryTexts.of("en"))
            #expect(LinkTexts.of(tag) == LinkTexts.of("en"))
            #expect(RegionalNavigationTexts.of(tag) == RegionalNavigationTexts.of("en"))
            #expect(PushEntryTexts.of(tag) == PushEntryTexts.of("en"))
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

        @Test(arguments: [true, false])
        func aCurrentPositionAirPushRequiresTheMovementVersionAndWeather(matchingVersion: Bool) async throws {
            let fix = Location(lat: 37.56, long: 126.98)
            let location = TestLocation(system: .authorizedWhenInUse, fixes: [fix])
            var f = try Fixture(kind: "air", languages: ["en-ES"], weatherDelay: 2, location: { location })
            f.state.places[0] = Place(currentPosition: true, disable: false, name: "Current position",
                                      address: "Seoul", country: "KR", location: fix)
            f.state.restorePushPlaces()
            let bound = f.state.bindPushSlot(for: 0)
            let slot = try #require(bound)
            let identity = try #require(f.state.pushPlaces?.first)
            let version = try #require(identity.movingVersion)
            let payload = f.payload.setting("eventId", .string("fixture-current-air"))
                .setting("placeKey", .string(identity.key))
                .setting("cityIndex", .string(String(slot)))
                .setting("navMetric", .string("pm25"))
                .setting("currentLocationVersion", .string(matchingVersion ? version : String(repeating: "0", count: 32)))
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            f.tap(payload)
            let screens = try #require(f.launch.weather)
            if matchingVersion {
                try await wait(hosted) { location.positions == 1 && screens.session.hasPendingWeatherOperation }
                #expect(screens.session.selected?.currentPosition == true)
                #expect(screens.regional.sheet == nil)
                #expect(screens.regional.preferredPollutant == "pm25")
                try await wait(hosted) { screens.regional.sheet == .air }
                #expect(!screens.session.hasPendingWeatherOperation)
            } else {
                try await hosted.settle(250)
                #expect(screens.session.selected?.currentPosition != true)
                #expect(location.positions == 0)
                #expect(!screens.regional.hasExplicitAir)
            }
        }

        @Test(arguments: ["en-ES", "en-KR"], ["airkorea", "airkorea_who", "airnow", "aqicn", "invalid"])
        func explicitAQIShowsTheActiveCatalogGrade(language: String, scale: String) async throws {
            let raw = try NationFixtures.body("kma-seoul")
            var body = try #require(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            let date = Date(timeIntervalSince1970: Date().timeIntervalSince1970.rounded(.down) - 120)
            let invalid = scale == "invalid"
            let six = scale == "airnow" || scale == "aqicn"
            let standard = invalid ? "airnow" : scale
            let station = "Fixture grade station"
            let source: [String: Any] = [
                "stationName": station, "dataTime": ISO8601DateFormatter().string(from: date),
                "source": standard, "aqiGrade": invalid ? 7 : (six ? 6 : 3),
                "aqiValue": -100, "aqiStr": invalid ? "Unsupported label" : "—"
            ]
            body["airInfoList"] = [["last": source]]
            var f = try Fixture(kind: "air", languages: [language], weatherBody: JSONSerialization.data(withJSONObject: body))
            f.state.units.airUnit = standard
            f.launch.migrationFinished(f.state)
            let shell = try #require(f.launch.shell)
            let catalog = Catalog(locale: shell.locale)
            let view = try f.host(regionalSheet: true)
            defer { view.close() }
            try DeepLinkLaunchTests.open(f.launch,
                "https://link.todayweather.ai/loc?lat=35.871&lon=128.601&view=air&pollutant=aqi")
            let label = catalog(six ? "LOC_HAZARDOUS" : "LOC_UNHEALTHY")
            try await wait(view, "Visible explicit grade or terminal status") {
                if invalid { return view.element("regional-air-unavailable") != nil }
                if language == "en-ES" { return view.element("regional-air-aqi-grade")?.accessibilityLabel == label }
                guard let header = view.element("air-header") else { return false }
                let frame = header.accessibilityFrame
                return view.elements().contains {
                    $0.accessibilityLabel == label && !$0.accessibilityFrame.isEmpty && frame.intersects($0.accessibilityFrame)
                }
            }
            let labels = view.elements().compactMap(\.accessibilityLabel)
            #expect(!labels.contains { $0.contains("Unsupported label") })
            if !invalid {
                #expect(view.element("regional-air-unavailable") == nil)
                if language == "en-ES" {
                    let forecast = try #require(f.launch.weather?.regional.forecast)
                    let time = catalog.localization.timestamp(date, zone: forecast.zone, style: .dateTime)
                    #expect(labels.contains { $0.contains(station) })
                    #expect(labels.contains { $0.contains(time) })
                }
            }
            print("C8 Air grade \(language) \(standard) \(invalid ? "invalid" : "valid") :: \(labels)")
            try capture(view, "grade-\(language)-\(scale)")
        }

        @Test(arguments: ["en-ES", "en-KR"], [true, false])
        func currentAirEndsOnMovementAndSettlesAfterASkippedLookup(language: String, moved: Bool) async throws {
            let saved = Location(lat: 37.56, long: 126.98)
            let next = Location(lat: 37.58, long: 126.92)
            let location = TestLocation(system: moved ? .authorizedWhenInUse : .denied, fixes: [next])
            var held: CheckedContinuation<Void, Never>?
            if moved { location.beforeFix = { await withCheckedContinuation { held = $0 } } }
            defer { held?.resume() }
            let fixtureBody = try NationFixtures.body("kma-seoul")
            var weather = try #require(JSONSerialization.jsonObject(with: fixtureBody) as? [String: Any])
            // This fixture's reply omits the city center. The repository keeps the coordinates of each request.
            weather.removeValue(forKey: "location")
            var f = try Fixture(kind: "air", languages: [language],
                                weatherBody: JSONSerialization.data(withJSONObject: weather), location: { location })
            f.state.places[0] = Place(currentPosition: true, disable: false, name: "Current position",
                                      address: "Seoul", country: "KR", location: saved)
            f.state.restorePushPlaces()
            let bound = f.state.bindPushSlot(for: 0)
            let slot = try #require(bound)
            let identity = try #require(f.state.pushPlaces?.first)
            let version = try #require(identity.movingVersion)
            f.launch.migrationFinished(f.state)
            let hosted = try f.host(regionalSheet: true)
            defer { hosted.close() }
            let payload = f.payload.setting("eventId", .string("fixture-current-move-\(language)-\(moved)"))
                .setting("placeKey", .string(identity.key))
                .setting("cityIndex", .string(String(slot)))
                .setting("navMetric", .string("pm25"))
                .setting("currentLocationVersion", .string(version))
            f.tap(payload)
            let screens = try #require(f.launch.weather)

            if moved {
                try await wait(hosted, "Held position request for the registered current place") {
                    held != nil && screens.regional.hasExplicitAir && screens.regional.hasUsableWeather
                }
                #expect(screens.session.selected?.location == saved)
                #expect(screens.regional.airLinkLoading)
                if language == "en-ES" { #expect(hosted.element("regional-sheet-close") == nil) }
                held?.resume()
                held = nil
                try await wait(hosted, "Changed location retires the old Air target") {
                    screens.session.selected?.location == next && !screens.regional.hasExplicitAir
                }
                #expect(hosted.element("regional-air-loading") == nil)
                #expect(hosted.element("regional-air-unavailable") == nil)
                #expect(hosted.element("regional-sheet-close") == nil)
                #expect(location.positions == 1)
            } else {
                try await wait(hosted, "Saved-weather Air result after permission-skipped lookup") {
                    screens.regional.hasUsableWeather && screens.regional.hasExplicitAir &&
                        !screens.session.hasPendingWeatherOperation && !screens.session.hasPendingPositionOperation
                }
                #expect(screens.session.selected?.location == saved)
                #expect(screens.session.positionRetry == nil)
                #expect(hosted.element("regional-air-loading") == nil)
                #expect(location.positions == 0)
                if language == "en-ES" {
                    try await wait(hosted, "Settled regional sheet") { hosted.element("regional-sheet-close") != nil }
                } else {
                    #expect(hosted.element("air-header") != nil)
                    #expect(screens.airScope?.aqiCode == "pm25")
                }
            }
            try capture(hosted, "current-air-\(language)-moved-\(moved)")
        }

        @Test(arguments: ["pm25", "aqi"])
        func threeTabExplicitAirShowsTheSameSourceThatAnswers(_ code: String) async throws {
            let raw = try NationFixtures.body("kma-seoul")
            var body = try #require(JSONSerialization.jsonObject(with: raw) as? [String: Any])
            let observedAt = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-60))
            var source: [String: Any] = ["stationName": "Fixture station B", "dataTime": observedAt, "source": "airkorea"]
            if code == "aqi" {
                source["aqiGrade"] = 3
                source["aqiValue"] = -100
                source["aqiStr"] = "—"
            } else {
                source["pm25Value"] = 0
            }
            body["airInfoList"] = [[:], ["last": source]]
            var f = try Fixture(kind: "air", languages: ["en-ES"], weatherBody: JSONSerialization.data(withJSONObject: body))
            f.state.units.airUnit = "airkorea"
            f.launch.migrationFinished(f.state)
            let hosted = try f.host(regionalSheet: true)
            defer { hosted.close() }
            try DeepLinkLaunchTests.open(f.launch,
                "https://link.todayweather.ai/loc?lat=35.871&lon=128.601&view=air&pollutant=\(code)")
            try await wait(hosted, "Selected source on the presented Air sheet") {
                hosted.elements().contains { $0.accessibilityLabel?.contains("Fixture station B") == true }
            }
            #expect(hosted.element("shell-tab-air") == nil)
            #expect(hosted.element("regional-air-unavailable") == nil)
            let forecast = try #require(f.launch.weather?.regional.forecast)
            #expect(forecast.stationAir(at: 1)?.observedAt == ISO8601DateFormatter().date(from: observedAt))
            if code == "aqi" {
                let shell = try #require(f.launch.shell)
                #expect(hosted.element("regional-air-aqi-grade")?.accessibilityLabel == Catalog(locale: shell.locale)("LOC_UNHEALTHY"))
            }
            try hosted.tap("regional-sheet-close")
        }

        @Test func aPositionConfirmationOverAirUsesItsOwnButtons() async throws {
            let fix = Location(lat: 37.56, long: 126.98)
            let location = TestLocation(system: .authorizedWhenInUse, fixes: [fix, nil, nil])
            var f = try Fixture(kind: "air", languages: ["en-ES"], location: { location })
            f.state.places[0] = Place(currentPosition: true, disable: false, name: "Current position",
                                      address: "Seoul", country: "KR", location: fix)
            f.state.restorePushPlaces()
            let bound = f.state.bindPushSlot(for: 0)
            let slot = try #require(bound)
            let identity = try #require(f.state.pushPlaces?.first)
            let movement = try #require(identity.movingVersion)
            let payload = f.payload.setting("eventId", .string("fixture-current-air-popup"))
                .setting("placeKey", .string(identity.key))
                .setting("cityIndex", .string(String(slot)))
                .setting("navMetric", .string("pm25"))
                .setting("currentLocationVersion", .string(movement))
            f.launch.migrationFinished(f.state)
            let hosted = try f.host(regionalSheet: true)
            defer { hosted.close() }
            f.tap(payload)
            let screens = try #require(f.launch.weather)
            screens.session.recorded = location.status()
            let shell = try #require(f.launch.shell)
            try await wait(hosted, "Open and accessible Air sheet") { hosted.element("regional-sheet-close") != nil }
            var unrelatedTapped = false
            let unrelated = Popup(title: "Unrelated prompt", lines: [], buttons: [Popup.Button(text: "Close") {
                unrelatedTapped = true
            }])
            shell.show(unrelated)
            screens.session.reload(.retry)
            try await wait(hosted, "Position confirmation in the presented sheet") { hosted.element("regional-air-confirmation-0") != nil }
            #expect(hosted.element("regional-sheet-close") == nil)
            let position = try #require(shell.popups.first { $0.retryOwner == .position })
            let catalog = Catalog(locale: shell.locale)
            let ok = try #require(position.buttons.firstIndex { $0.text == catalog("LOC_OK") })
            try hosted.tap("regional-air-confirmation-\(ok)")
            try await wait(hosted, "Retry replacement confirmation") {
                location.positions == 3 && shell.popups.contains { $0.retryOwner == .position && $0.id != position.id }
            }
            let repeated = try #require(shell.popups.first { $0.retryOwner == .position })
            let close = try #require(repeated.buttons.firstIndex { $0.text == catalog("LOC_CLOSE") })
            let closeButton = "regional-air-confirmation-\(close)"
            try await wait(hosted, "Replacement confirmation's Close button in the sheet") {
                hosted.element(closeButton) != nil && shell.popups.contains { $0.id == repeated.id }
            }
            try hosted.tap(closeButton)
            try await wait(hosted, "Open and accessible Air sheet") { hosted.element("regional-sheet-close") != nil }
            #expect(!unrelatedTapped)
            #expect(shell.popups.first?.id == unrelated.id)
            #expect(screens.regional.preferredPollutant == "pm25")
            #expect(location.positions == 3)
            try capture(hosted, "current-air-return-after-repeated-position-confirmation")
        }

        @Test func aVisibleAirTabSurvivesItsFirstPositionConfirmation() async throws {
            let fix = Location(lat: 37.56, long: 126.98)
            let location = TestLocation(system: .authorizedWhenInUse, fixes: [nil])
            var held: CheckedContinuation<Void, Never>?
            location.beforeFix = { await withCheckedContinuation { held = $0 } }
            defer { held?.resume() }
            var f = try Fixture(kind: "air", languages: ["ko-KR"], location: { location })
            f.state.places[0] = Place(currentPosition: true, disable: false, name: "Current position",
                                      address: "Seoul", country: "KR", location: fix)
            f.state.restorePushPlaces()
            let bound = f.state.bindPushSlot(for: 0)
            let slot = try #require(bound)
            let identity = try #require(f.state.pushPlaces?.first)
            let movement = try #require(identity.movingVersion)
            f.launch.migrationFinished(f.state)
            let hosted = try f.host(regionalSheet: true)
            defer { hosted.close() }
            f.tap(f.payload.setting("eventId", .string("fixture-current-first-position"))
                .setting("placeKey", .string(identity.key))
                .setting("cityIndex", .string(String(slot)))
                .setting("navMetric", .string("pm25"))
                .setting("currentLocationVersion", .string(movement)))
            let screens = try #require(f.launch.weather)
            screens.session.recorded = location.status()
            let shell = try #require(f.launch.shell)
            try await wait(hosted, "Real Air tab during first pending lookup") {
                held != nil && screens.regional.hasUsableWeather && hosted.element("air-header") != nil
            }
            #expect(shell.selected == .air)
            #expect(screens.regional.airLinkLoading)
            held?.resume()
            held = nil
            try await wait(hosted, "First position confirmation over Air tab") {
                shell.popups.first?.retryOwner == .position && hosted.element("popup-button-0") != nil
            }
            try hosted.tap("popup-button-0")
            try await wait(hosted) { screens.session.positionRetry == nil }
            #expect(shell.selected == .air)
            #expect(screens.regional.hasExplicitAir)
            #expect(screens.airScope?.aqiCode == "pm25")
            #expect(location.positions == 1)
            try capture(hosted, "current-air-first-confirmation-tab")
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

        /// A delivered warning is its own snapshot (issue 2613, A1): a new language, new units, a list that fails, is
        /// empty or names the same area leave its delivered words, issuance and status; only its known end ends it,
        /// when the page loads again or the app returns to the foreground.
        @Test(arguments: [true, false])
        func aDeliveredWarningKeepsItsSnapshotUntilItsKnownEnd(endsOnResume: Bool) async throws {
            let f = try Fixture(kind: "warning")
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            let nation = try #require(f.launch.nation)
            func requests() -> Int { f.server.requests.filter { $0.0.path.hasSuffix("/kma/special") }.count }
            func label(_ identifier: String) -> String? { hosted.element(identifier)?.accessibilityLabel }
            var row = f.payload
            for (field, value) in [("issuer", "KMA"), ("areaCode", "KR2"), ("tmFc", "209911070900"), ("endTime", "209911071000"),
                ("tmSeq", "7"), ("warnVar", "2"), ("warnStress", "0"), ("command", "1")] { row[field] = .string(value) }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = try #require(TimeZone(secondsFromGMT: 9 * 3600))
            let end = try #require(calendar.date(from: DateComponents(year: 2099, month: 11, day: 7, hour: 10)))

            // The tap comes before the list has loaded.
            f.special.set(.answer(0.6, try NationFixtures.body("special")))
            f.tap(row)
            try await wait(hosted) { hosted.element("warning-affected-area") != nil && hosted.element("warning-issued-at") != nil }
            #expect(nation.cards.isEmpty)
            let delivered = try #require(nation.warningSelection)
            #expect(delivered.origin == .notification(reference: "KR2/209911070900/7/2/0/1", end: end))
            #expect(delivered.status == .unverified)
            try await wait(hosted) { !nation.cards.isEmpty }
            #expect(nation.warningSelection == delivered)
            #expect(label("warning-status") == RegionalNavigationTexts.of("ko").warningUnverified)

            // Another language with region KR: the list names the same title and area, and is not the delivered notice.
            f.special.set(.answer(0, Data("""
                [{"name":"대구 가상 알림","type":1,"announcement":"2099-11-07T00:00:00.000Z","comment":"list",
                  "situationList":[{"weather":2,"level":1,"weatherStr":"대구 가상 알림","levelStr":"",
                    "info":[{"timeStr":"","location":"대구광역시 동구"}]}]}]
                """.utf8)))
            var count = requests()
            f.launch.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try await wait(hosted) { requests() == count + 1 && nation.cards.count == 1 }
            #expect(nation.warningSelection == delivered)
            #expect(label("warning-status") == RegionalNavigationTexts.of("fr").warningUnverified)
            #expect(label("warning-affected-area") == RegionalNavigationTexts.of("fr").affectedArea("대구광역시 동구"))
            #expect(label("warning-issued-at") == "2099-11-07 09:00 KST")
            #expect(!hosted.elements().contains { $0.accessibilityLabel == "list" }, "no list comment under a delivered notice")

            // Other units, then an empty list and a failed one: none of them cancels a delivered notice.
            count = requests()
            let session = try #require(f.launch.weather?.session)
            SettingsActions(holder: f.launch.holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            try await wait(hosted) { requests() == count + 1 }
            #expect(nation.warningSelection == delivered)
            nation.now = { end.addingTimeInterval(-1) }
            f.special.set(.answer(0, Data("[]".utf8)))
            count = requests()
            f.launch.setDeviceLocale(ShellLocale(preferredLanguages: ["de-KR"]))
            try await wait(hosted) { requests() == count + 1 && nation.cards.isEmpty }
            try await hosted.settle(300)
            #expect(nation.warningSelection == delivered)
            f.special.set(.fail(0, 503))
            count = requests()
            f.launch.setDeviceLocale(ShellLocale(preferredLanguages: ["ja-KR"]))
            try await wait(hosted) { requests() == count + 1 }
            try await hosted.settle(300)
            #expect(nation.warningSelection == delivered)
            #expect(label("warning-status") == RegionalNavigationTexts.of("ja").warningUnverified)
            f.launch.entries.submit(.resume)
            try await hosted.settle(300)
            #expect(nation.warningSelection == delivered, "one second before its end it is not ended")

            // At its end it is ended.
            nation.now = { end }
            let language: String
            if endsOnResume {
                f.launch.entries.submit(.resume)
                language = "ja"
            } else {
                count = requests()
                f.launch.setDeviceLocale(ShellLocale(preferredLanguages: ["es-KR"]))
                try await wait(hosted) { requests() == count + 1 }
                language = "es"
            }
            try await wait(hosted) { nation.warningSelection?.status == .ended }
            #expect(label("warning-status") == RegionalNavigationTexts.of(language).warningEnded)
            #expect(label("warning-affected-area") == RegionalNavigationTexts.of(language).affectedArea("대구광역시 동구"))
            #expect(label("warning-issued-at") == "2099-11-07 09:00 KST")
            #expect(nation.warningSelection?.card == delivered.card)

            // It stays ended, whatever a later list or clock says.
            nation.now = { end.addingTimeInterval(-3600) }
            f.special.set(.answer(0, try NationFixtures.body("special")))
            count = requests()
            f.launch.setDeviceLocale(ShellLocale(preferredLanguages: ["ko-KR"]))
            try await wait(hosted) { requests() == count + 1 && !nation.cards.isEmpty }
            f.launch.entries.submit(.resume)
            try await hosted.settle(300)
            #expect(nation.warningSelection?.status == .ended)
            #expect(nation.warningSelection?.card == delivered.card)
            #expect(label("warning-status") == RegionalNavigationTexts.of("ko").warningEnded)
        }

        /// DR-15 (issue 2613, A1 correction 3): the known end is read when the notice opens, not only when an answer
        /// or a return follows. 09:29 and 09:32 KST on a day the real clock, which the entry also reads, has not reached.
        @Test(arguments: [-1.0, 0.0, 60.0])
        func aDeliveredWarningOpenedAtOrAfterItsEndIsEnded(secondsFromEnd: Double) async throws {
            let f = try Fixture(kind: "warning")
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            let nation = try #require(f.launch.nation)
            var row = f.payload
            for (field, value) in [("issuer", "KMA"), ("areaCode", "KR2"), ("tmFc", "209912310929"), ("endTime", "209912310932"),
                ("tmSeq", "7"), ("warnVar", "2"), ("warnStress", "0"), ("command", "1")] { row[field] = .string(value) }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = try #require(TimeZone(secondsFromGMT: 9 * 3600))
            let end = try #require(calendar.date(from: DateComponents(year: 2099, month: 12, day: 31, hour: 9, minute: 32)))
            let texts = RegionalNavigationTexts.of("ko")
            nation.now = { end.addingTimeInterval(secondsFromEnd) }
            f.tap(row)
            try await wait(hosted) { hosted.element("warning-status") != nil && !nation.cards.isEmpty }
            #expect(nation.warningSelection?.origin == .notification(reference: "KR2/209912310929/7/2/0/1", end: end))
            #expect(nation.warningSelection?.status == (secondsFromEnd < 0 ? .unverified : .ended))
            #expect(hosted.element("warning-status")?.accessibilityLabel == (secondsFromEnd < 0 ? texts.warningUnverified : texts.warningEnded))
            #expect(hosted.element("warning-issued-at")?.accessibilityLabel == "2099-12-31 09:29 KST")
            guard secondsFromEnd < 0 else { return }
            // One second later, on return to the app, it has ended.
            nation.now = { end }
            f.launch.entries.submit(.resume)
            try await wait(hosted) { nation.warningSelection?.status == .ended }
            #expect(hosted.element("warning-status")?.accessibilityLabel == texts.warningEnded)
        }

        @Test func anEndAtTheIssueMinuteEndsAtOnceAndANoticeWithoutAnEndNeverEnds() async throws {
            let f = try Fixture(kind: "warning")
            f.launch.migrationFinished(f.state)
            let hosted = try f.host()
            defer { hosted.close() }
            let nation = try #require(f.launch.nation)
            var open = f.payload
            for (field, value) in [("issuer", "KMA"), ("areaCode", "KR2"), ("tmFc", "209912310929"),
                ("tmSeq", "7"), ("warnVar", "2"), ("warnStress", "0"), ("command", "1")] { open[field] = .string(value) }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = try #require(TimeZone(secondsFromGMT: 9 * 3600))
            let issue = try #require(calendar.date(from: DateComponents(year: 2099, month: 12, day: 31, hour: 9, minute: 29)))

            // No end: no time ends it, on open, on an answer or on return.
            nation.now = { .distantFuture }
            f.tap(open)
            try await wait(hosted) { hosted.element("warning-status") != nil && !nation.cards.isEmpty }
            #expect(nation.warningSelection?.origin == .notification(reference: "KR2/209912310929/7/2/0/1", end: nil))
            #expect(nation.warningSelection?.status == .unverified)
            f.launch.entries.submit(.resume)
            try await hosted.settle(300)
            #expect(nation.warningSelection?.status == .unverified)

            // An end at the issue minute is an end: the notice is over from that minute, not refused.
            nation.now = { issue }
            f.tap(open.setting("eventId", .string("same-minute")).setting("endTime", .string("209912310929")), id: "same-minute")
            try await wait(hosted) { nation.warningSelection?.origin == .notification(reference: "KR2/209912310929/7/2/0/1", end: issue) }
            #expect(nation.warningSelection?.status == .ended)
            #expect(hosted.element("warning-status")?.accessibilityLabel == RegionalNavigationTexts.of("ko").warningEnded)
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
