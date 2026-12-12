import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage
import UIKit
import WidgetKit
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct NativeLocalizationTests {
        @Test func widgetUsesShippingResourcesAndFrenchDecimalTemperatures() throws {
            let bundle = try Self.shippingWidgetBundle()
            for language in NativeLocale.catalogs {
                let resource = try #require(bundle.url(forResource: "Localizable", withExtension: "strings",
                                                       subdirectory: nil, localization: language))
                let table = try #require(NSDictionary(contentsOf: resource) as? [String: String])
                #expect(table.count == 12)
                #expect(table["Open TodayWeather to check the weather for this place."]?.isEmpty == false)
            }
            let (entry, weather, row, locale) = try Self.frenchWidgetFixture()
            let small = WeatherWidgetView(entry: entry, design: .classic, locale: locale, bundle: bundle, family: .systemSmall)
            let medium = WeatherWidgetView(entry: entry, design: .classic, locale: locale, bundle: bundle, family: .systemMedium)
            let update = small.updateLabel(weather)
            let montreal = try #require(TimeZone(identifier: "America/Montreal"))
            #expect(update == locale.timestamp(weather.date, zone: montreal, style: .shortDate))
            #expect(update != locale.timestamp(weather.date, zone: .gmt, style: .time))
            #expect(small.degreeLabel(weather.temperature) == "12,5°")
            #expect(small.airLabel(weather) == "Qualité de l’air modérée")
            var legacy = weather
            legacy.requestLanguage = nil
            #expect(small.airLabel(legacy) == nil)
            #expect(small.degreeLabel(legacy.temperature) == "12,5°")
            #expect(medium.degreeLabel(row.temperature) == "16,5°/9,2°")
            #expect(medium.forecastItems(weather, mode: .daily).first?.label != row.label)
            try render(small, size: CGSize(width: 158, height: 158), name: "widget-small-fr-CA")
            try render(medium, size: CGSize(width: 338, height: 158), name: "widget-medium-fr-CA")
            let empty = WeatherWidgetEntry(date: entry.date, placeID: nil, content: .unavailable)
            let unavailable = WeatherWidgetView(entry: empty, design: .classic, locale: locale, bundle: bundle, family: .systemSmall)
            try render(unavailable, size: CGSize(width: 158, height: 158), name: "widget-unavailable-fr-CA")
        }

        static func shippingWidgetBundle() throws -> Bundle {
            let extensions = try #require(Bundle.main.builtInPlugInsURL)
            return try #require(Bundle(url: extensions.appendingPathComponent("WeatherWidget.appex")))
        }

        static func frenchWidgetFixture() throws -> (WeatherWidgetEntry, WidgetWeather, WidgetForecast, NativeLocale) {
            let at = try #require(NativeLocale.wallClock(date: "20261204", hour: 5))
            let row = WidgetForecast(label: "12/4", temperature: "16.5°/9.2°", symbol: "sun.max.fill", wallTime: at)
            let weather = WidgetWeather(date: at.addingTimeInterval(-3600), temperature: "12.5°", symbol: "sun.max.fill",
                                        high: "16.5°", low: "9.2°", air: "Qualité de l’air modérée",
                                        daily: Array(repeating: row, count: 6), hourly: [], airGrade: 2,
                                        timeZoneId: "America/Montreal", requestLanguage: "fr-CA")
            let entry = WeatherWidgetEntry(date: at, placeID: nil, content: .weather("Montréal", weather, .daily))
            let locale = NativeLocale(preferredLanguages: ["fr-CA"])
            return (entry, weather, row, locale)
        }

        @Test func unitPickerMakesAutomaticValueExplicitBeforeRegionChange() async throws {
            let launch = AppLaunch(store: MemoryStore(),
                                   environment: .init(preferredLanguages: ["fr-CA"], photosURL: nil, version: "test"),
                                   weatherCache: nil, placeSearch: { nil })
            var state = ShellFixture.state()
            state.automaticUnitKeys = Set(UnitSettings.keys)
            launch.migrationFinished(state)
            let settings = try #require(launch.settings)
            let shell = try #require(launch.shell)
            settings.openUnits()
            settings.openList("windSpeedUnit")
            let page = try #require(settings.pageView(.zero))
            let hosted = try HostedView(page, size: CGSize(width: 375, height: 667), dynamicType: .xxxLarge)
            defer { hosted.close() }
            try await hosted.settle()
            #expect(shell.holder.state?.units.windSpeedUnit == "km/h")
            try hosted.tap("settings-row-km/h")
            launch.setDeviceLocale(ShellLocale(preferredLanguages: ["en-US"]))
            #expect(shell.holder.state?.units.temperatureUnit == "F")
            #expect(shell.holder.state?.units.windSpeedUnit == "km/h")
        }

        @Test func koreanShellAndAmericanDefaultsResolveIndependently() throws {
            let launch = AppLaunch(store: MemoryStore(),
                                   environment: .init(preferredLanguages: ["en-KR"], photosURL: nil,
                                                      version: "test", deviceRegion: "US"),
                                   weatherCache: nil, placeSearch: { nil })
            var state = ShellFixture.state(startupPage: "3")
            state.automaticUnitKeys = Set(UnitSettings.keys)
            launch.migrationFinished(state)
            let shell = try #require(launch.shell)
            #expect(shell.locale.deviceRegion == "KR")
            #expect(shell.locale.unitRegion == "US")
            #expect(shell.locale.acceptLanguage == "en-US")
            #expect(shell.capabilities.visibleTabs.contains(.air) && shell.selected == .air)
            #expect(shell.holder.state?.units == .defaults(region: "US"))
        }

        @Test func frenchPlacesAndWeatherActionsUseCompleteVoiceOverLabels() async throws {
            let launch = AppLaunch(store: MemoryStore(),
                                   environment: .init(preferredLanguages: ["fr-CA"], photosURL: nil, version: "test"),
                                   weatherCache: nil, placeSearch: { nil })
            launch.migrationFinished(ShellFixture.state())
            let shell = try #require(launch.shell)
            let places = try #require(launch.places)
            #expect(places.rows.first?.lines == ["Position actuelle"])
            let hosted = try HostedView(ShellView(model: shell, content: { launch.tabContent($0) }),
                                        size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            try await hosted.settle()
            #expect(hosted.element("forecast-share")?.accessibilityLabel == "Partager")
            #expect(hosted.element("forecast-bell")?.accessibilityLabel == "Rappel météo")
            shell.openMenu()
            #expect(try await hosted.menuInPlace())
            #expect(hosted.element("shell-menu-back")?.accessibilityLabel == "Retour")
        }

        @Test func openNationalWarningsRefetchWithNewLanguage() async throws {
            let http = WeatherTabTests.Server { _ in
                .answer(0.01, Data(#"[{"name":"KMA","announcement":"2026-12-04T00:00:00Z","comment":"Fixture"}]"#.utf8))
            }
            let app = AppLaunch(store: MemoryStore(),
                                environment: .init(preferredLanguages: ["en-KR"], photosURL: nil, version: "test",
                                                   serverURL: "https://offline-fixture.test"),
                                weatherHTTP: http, weatherCache: nil, placeSearch: { nil })
            app.migrationFinished(ShellFixture.state())
            let nation = try #require(app.nation)
            nation.menuRow(.specialWeather)
            try #require(await AirLiveTests.wait(4) { nation.cards.count == 1 })
            let first = nation.cards
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await AirLiveTests.wait(4) { nation.cards.count == 1 })
            #expect(nation.cards != first)
            let changes = http.requests.filter { $0.0.path.hasSuffix("/kma/special") }
            #expect(changes.map { $0.1["Accept-Language"] } == ["en-KR", "fr-KR"])
            let units = try #require(app.shell?.holder.state?.units)
            expectPersonalizedWarningRequest(try #require(changes.first), language: "en-KR", units: units)
            expectPersonalizedWarningRequest(try #require(changes.last), language: "fr-KR", units: units)
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-CA"]))
            #expect(nation.page == nil)
        }

        @Test func openNationalWarningsRefetchWhenOnlyResolvedFormattingChanges() async throws {
            let http = WeatherTabTests.Server { _ in
                .answer(0.01, Data(#"[{"name":"KMA","announcement":"2026-12-04T00:00:00Z","comment":"Fixture"}]"#.utf8))
            }
            let app = AppLaunch(store: MemoryStore(),
                                environment: .init(preferredLanguages: ["en-KR"], photosURL: nil, version: "test",
                                                   serverURL: "https://offline-fixture.test", deviceRegion: "KR"),
                                weatherHTTP: http, weatherCache: nil, placeSearch: { nil })
            app.migrationFinished(ShellFixture.state())
            let nation = try #require(app.nation)
            let original = app.locale
            let updated = ShellLocale(preferredLanguages: ["it-KR"], region: "KR")
            #expect(original.acceptLanguage == "en-KR")
            #expect(updated.acceptLanguage == original.acceptLanguage)
            #expect(updated.deviceRegion == original.deviceRegion)
            #expect(!original.resolved.usesInternationalFormats && updated.resolved.usesInternationalFormats)
            let units = try #require(app.shell?.holder.state?.units)
            nation.menuRow(.specialWeather)
            try #require(await AirLiveTests.wait(4) { nation.cards.count == 1 })
            let oldHeading = try #require(nation.cards.first?.heading)
            #expect(oldHeading != "KMA 2026-12-04 09:00")

            app.setDeviceLocale(updated)
            try #require(await AirLiveTests.wait(4) { nation.cards.first?.heading == "KMA 2026-12-04 09:00" })
            #expect(nation.page == .warnings)
            #expect(app.shell?.holder.state?.units == units)
            let requests = http.requests.filter { $0.0.path == "/v000903/kma/special" }
            #expect(requests.count == 2)
            for request in requests { expectPersonalizedWarningRequest(request, language: "en-KR", units: units) }
        }

        @Test func unsupportedLanguageRetainsSwissHeaderForNativeRequests() async throws {
            let http = WeatherTabTests.Server { _ in .answer(0.01, Data("{}".utf8)) }
            let host = "https://offline-fixture.test"
            let locale = ShellLocale(preferredLanguages: ["it-CH"])
            let base = AppLaunch(store: MemoryStore(),
                                 environment: .init(preferredLanguages: ["it-CH"], photosURL: nil, version: "test", serverURL: host),
                                 weatherHTTP: http, weatherCache: nil, placeSearch: { nil })
            base.migrationFinished(ShellFixture.state())
            let request = GeocodeClient(baseURL: host, http: http)
            _ = await request.byLocation(Location(lat: 46.9, long: 7.4), acceptLanguage: locale.acceptLanguage)
            let nation = NationSource(baseURL: host, http: http)
            _ = await nation.nation(region: locale.deviceRegion, units: .defaults(region: locale.deviceRegion),
                                    acceptLanguage: locale.acceptLanguage)
            #expect(base.shell?.locale.catalog == "en")
            #expect(base.shell?.locale.resolved.usesInternationalFormats == true)
            #expect(http.requests.contains { $0.0.path.contains("/geocode/") })
            #expect(http.requests.contains { $0.0.path.hasSuffix("/nation/CH") })
            #expect(http.requests.allSatisfy { $0.1["Accept-Language"] == "en-CH" })
        }

        @Test(arguments: [
            ("en", "en-US", "Loading", "Air quality chart"),
            ("es", "es-ES", "Cargando", "Gráfico de calidad del aire"),
            ("ja", "ja-JP", "読み込み中", "大気質グラフ"),
            ("de", "de-DE", "Wird geladen", "Luftqualitätsdiagramm"),
            ("pt", "pt-BR", "Carregando", "Gráfico de qualidade do ar"),
            ("fr", "fr-CA", "Chargement", "Graphique de la qualité de l’air"),
            ("ko", "ko-KR", "불러오는 중", "대기질 그래프")
        ])
        func loadingAndAirChartVoiceOverUseAllSevenLanguages(_ language: String, _ tag: String,
                                                            _ loading: String, _ chart: String) async throws {
            let size = CGSize(width: 375, height: 667)
            let weatherHTTP = WeatherTabTests.Server { _ in .answer(2, Data("{}".utf8)) }
            let app = AppLaunch(store: MemoryStore(),
                                environment: .init(preferredLanguages: [tag], photosURL: nil, version: "test",
                                                   serverURL: "https://offline-fixture.test"),
                                weatherHTTP: weatherHTTP, weatherCache: nil, placeSearch: { nil })
            app.migrationFinished(ShellFixture.state())
            let appShell = try #require(app.shell)
            let forecast = try HostedView(ShellView(model: appShell, content: { app.tabContent($0) }), size: size)
            defer { forecast.close() }
            try #require(await AirLiveTests.wait(1.5) { forecast.element("forecast-spinner") != nil })
            #expect(forecast.element("forecast-spinner")?.accessibilityLabel == loading)
            if language == "fr" { try renderWindow(forecast, name: "localized-loading-fr-CA") }
            forecast.close()

            try await checkAirChart(language: language, label: chart, size: size, forecast: false)
            try await checkAirChart(language: language, label: chart, size: size, forecast: true)
        }

        private func checkAirChart(language: String, label: String, size: CGSize, forecast: Bool) async throws {
            var response = try #require(try References.json("air-kma-seoul.input.json").objectValue)
            let stations = try #require(response["airInfoList"]?.arrayValue)
            response["airInfoList"] = .array(try stations.map { station in
                var station = try #require(station.objectValue)
                let observedAt = try #require(station["last"]?["dataTime"]?.stringValue)
                var pollutants = try #require(station["pollutants"]?.objectValue)
                var aqi = try #require(pollutants["aqi"]?.objectValue)
                let hours = try #require(aqi["hourly"]?.arrayValue)
                let selected = try hours.filter {
                    let at = try #require($0["date"]?.stringValue)
                    return forecast ? at > observedAt : at <= observedAt
                }
                try #require(!selected.isEmpty)
                aqi["hourly"] = .array(selected)
                pollutants["aqi"] = .object(aqi)
                station["pollutants"] = .object(pollutants)
                return .object(station)
            })
            let body = Data(JSONValue.object(response).jsonText.utf8)
            let airHTTP = WeatherTabTests.Server { _ in .answer(0.05, body) }
            let (shell, screens) = AirLiveTests.shell(airHTTP, baseURL: "https://offline-fixture.test",
                                                    preferredLanguages: ["\(language)-KR"])
            let air = try HostedView(ShellView(model: shell, content: screens.content), size: size)
            defer { air.close() }
            screens.handle(.launch)
            try #require(await AirLiveTests.wait(4) { screens.airContent?.series != nil })
            try await air.settle()
            let accessibilityChart = try await air.visibleElement("air-chart")
            let titleKey = forecast ? "LOC_HOURLY_AQI_FORECAST" : "LOC_HOURLY_AQI_INFORMATION"
            let title = Catalog(code: language)(titleKey) + " (beta)"
            #expect(accessibilityChart.accessibilityLabel == label)
            #expect(accessibilityChart.accessibilityValue == title)
            if language == "fr" {
                let state = forecast ? "forecast" : "observed"
                try renderWindow(air, name: "localized-air-chart-\(state)-fr-KR")
            }
        }

        @Test func startupLocationAndSearchFitTheSmallViewport() async throws {
            for tag in ["ko-KR", "en-US", "ja-JP", "fr-FR", "es-ES", "de-DE"] {
                let (app, hosted) = try Self.hostedStartup(tag)
                defer { hosted.close() }
                try await hosted.settle()
                if tag == "ja-JP" || tag == "de-DE" {
                    let heading = tag == "ja-JP" ? "アクセス権限について" : "Benötigte Berechtigungen"
                    #expect(app.shell?.popups.first?.title == heading)
                    #expect(app.shell?.popups.first?.lines.count == 3)
                }
                try renderWindow(hosted, name: "localized-access-\(tag)")
                try hosted.tap("popup-button-0")
                try await hosted.settle()
                let location = try #require(hosted.element("start-location"))
                let input = try #require(hosted.element("start-input"))
                try renderWindow(hosted, name: "localized-start-\(tag)")
                let report = "location\t\(location.accessibilityFrame.width)\t\(location.accessibilityFrame.height)\n"
                    + "search\t\(input.accessibilityFrame.width)\t\(input.accessibilityFrame.height)\n"
                Attachment.record(Data(report.utf8), named: "localized-start-slots-\(tag).tsv")
            }
        }

        static func hostedStartup(_ tag: String,
                                  location: @escaping @MainActor () -> any AppLocation = { CoreLocationAccess() })
            throws -> (AppLaunch, HostedView) {
            let app = AppLaunch(store: MemoryStore(),
                                environment: .init(preferredLanguages: [tag], photosURL: nil, version: "test"),
                                weatherCache: nil, location: location, placeSearch: { nil })
            app.migrationFinished(ShellFixture.state(startVersion: nil))
            let page = try #require(app.startPage)
            let hosted = try HostedView(StartView(page: page),
                                        size: CGSize(width: 375, height: 667), dynamicType: .xxxLarge)
            return (app, hosted)
        }

        private func renderWindow(_ hosted: HostedView, name: String) throws {
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            Attachment.record(try #require(image.pngData()), named: "\(name).png")
        }

        private func render<V: View>(_ view: V, size: CGSize, name: String) throws {
            let renderer = ImageRenderer(content: view.frame(width: size.width, height: size.height))
            renderer.scale = 3
            let image = try #require(renderer.uiImage)
            Attachment.record(try #require(image.pngData()), named: "\(name).png")
        }
    }
}
