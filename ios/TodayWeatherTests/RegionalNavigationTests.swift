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
    struct RegionalNavigationTests {
        @Test func mapThenWarningUseTheDisplayedDestination() async throws {
            let na = try NationFixtures.body("nation")
            let city = try NationFixtures.body("kma-seoul")
            var partial = try #require(try JSONSerialization.jsonObject(with: city) as? [String: Any])
            if let list = partial["airInfoList"] as? [[String: Any]] {
                partial["airInfoList"] = list.map { station in
                    var station = station
                    var last = station["last"] as? [String: Any] ?? [:]
                    var pollutants = station["pollutants"] as? [String: Any] ?? [:]
                    last["pm25Value"] = NSNull()
                    last["pm10Value"] = 40
                    pollutants.removeValue(forKey: "pm25")
                    station["last"] = last
                    station["pollutants"] = pollutants
                    return station
                }
            }
            let partialAir = try JSONSerialization.data(withJSONObject: partial)
            let notices = Data("""
            [
              {"name":"Fixture A","announcement":"2026-12-16T13:00:00Z","type":1,"comment":"First notice",
               "situationList":[{"weatherStr":"Wind","levelStr":"Warning","info":[{"location":"대구광역시 북구"}]}]},
              {"name":"Fixture B","announcement":"2026-12-16T14:00:00Z","type":1,"comment":"Second notice",
               "situationList":[{"weatherStr":"Wind","levelStr":"Warning","info":[{"location":"대구광역시 중구"},{"location":"대구광역시 동구"}]}]}
            ]
            """.utf8)
            let server = NationTests.Server { url in
                if url.path.contains("/nation/") { return .answer(0, na) }
                if url.path.contains("/kma/special") { return .answer(0, notices) }
                if url.path.contains("36.601") { return .answer(0, partialAir) }
                if url.path.contains("/weather/") { return .answer(0, city) }
                return .fail(0, 404)
            }
            let launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil,
                version: "fixture", serverURL: "https://regional.test.invalid"), weatherHTTP: server, weatherCache: nil,
                placeSearch: { nil })
            let state = ShellFixture.state(startupPage: "1")
            launch.migrationFinished(state)
            let shell = try #require(launch.shell)
            let nation = try #require(launch.nation)
            let now = try #require(ISO8601DateFormatter().date(from: "2026-11-07T14:59:00Z"))
            nation.now = { now }
            let size = CGSize(width: 393, height: 852)
            let hosted = try HostedView(ShellView(model: shell, content: { launch.tabContent($0) }, page: launch.pageView), size: size)
            defer { hosted.close() }
            func waitFor(_ description: String = "fixture updates the screen", _ ready: () -> Bool) async throws {
                for _ in 0..<60 {
                    try await hosted.settle(100)
                    if ready() { return }
                }
                let identifiers = hosted.elements().compactMap(HostedView.identifier).filter { !$0.isEmpty }
                try #require(ready(), "\(description), identifiers: \(identifiers.prefix(40))")
            }

            func capture(_ name: String) throws {
                let image = UIGraphicsImageRenderer(size: size).image { _ in
                    hosted.window.drawHierarchy(in: CGRect(origin: .zero, size: size), afterScreenUpdates: true)
                }
                Attachment.record(try #require(image.pngData()), named: "3486-ios-\(name).png")
            }

            nation.open(.nation)
            try await waitFor { nation.response != nil && hosted.element("nation-label-대구") != nil }
            let map = try #require(hosted.element("nation-map")).accessibilityFrame
            let jeju = try #require(hosted.element("nation-label-제주")).accessibilityFrame
            #expect(map.maxY + 1 >= jeju.maxY)
            try hosted.tap("nation-tomorrow")
            try await hosted.settle()
            #expect(nation.tomorrow)
            try capture("nation-weather")
            try hosted.tap("nation-label-대구")
            try await waitFor { shell.selected == .dailyforecast && launch.weather?.pageContent?.regionalColumn != nil }
            #expect(shell.selected == .dailyforecast)
            #expect(launch.unsaved?.unsaved?.place.name == "대구")
            #expect(launch.holder.state?.places.map(\.location) == state.places.map(\.location))
            #expect(launch.holder.state?.places.map(\.name) == state.places.map(\.name))
            #expect(launch.holder.state?.placeIndex == state.placeIndex)
            #expect(nation.page == nil)
            #expect(launch.weather?.pageContent?.targetDate == "20261108")
            #expect(launch.weather?.pageContent?.regionalColumn != nil)
            #expect(launch.weather?.pageContent?.page.dayDetails?.contains { $0.date == "20261108" } == true)
            #expect(hosted.element("regional-chart-column") != nil)
            try capture("daily-preview")

            nation.open(.nationAir)
            try await waitFor { nation.response != nil && hosted.element("nation-label-충남") != nil }
            try hosted.tap("nation-tab-pm10")
            try await waitFor { nation.airType == "pm10" }
            try hosted.tap("nation-tab-pm2.5")
            try await waitFor { nation.airType == "pm2.5" }
            try hosted.tap("nation-label-충남")
            try await waitFor {
                shell.selected == .air && launch.weather?.airScope?.airCodeValue == .string("-")
                    && hosted.element("regional-air-reading") != nil
            }
            #expect(shell.selected == .air)
            #expect(launch.unsaved?.unsaved?.place.location == Location(lat: 36.6012, long: 126.6608))
            #expect(launch.weather?.airScope?.aqiCode == "pm25")
            #expect(launch.weather?.airScope?.airCodeValue == .string("-"))
            #expect(launch.weather?.airScope?.airCodeGrade == nil)
            #expect(launch.weather?.airScope?.airCodeActionGuide == nil)
            #expect(launch.holder.state?.places.map(\.location) == state.places.map(\.location))
            #expect(launch.holder.state?.places.map(\.name) == state.places.map(\.name))
            #expect(launch.holder.state?.placeIndex == state.placeIndex)
            try capture("air-preview")

            nation.open(.warnings)
            try await waitFor("two warning cards load") { nation.cards.count == 2 }
            let card = try #require(nation.cards.last)
            let section = try #require(card.situations.first)
            let area = try #require(section.lines.last)
            try await hosted.settle()
            if hosted.element("warning-target-\(area)") == nil {
                let scroll = hosted.elements().compactMap { $0 as? UIScrollView }
                    .filter { $0.contentSize.height > $0.bounds.height }
                    .max { $0.contentSize.height < $1.contentSize.height }
                if let scroll {
                    scroll.setContentOffset(CGPoint(x: 0, y: scroll.contentSize.height - scroll.bounds.height), animated: false)
                }
            }
            try await waitFor("the second warning's affected area is accessible") {
                hosted.element("warning-target-\(area)") != nil
            }
            try hosted.tap("warning-target-\(area)")
            try await waitFor("the original warning's detail names the chosen area") {
                hosted.elements().contains { $0.accessibilityLabel?.contains("대상 지역: 대구광역시 동구") == true }
            }
            #expect(nation.warningSelection?.card.comment == ["Second notice"])
            #expect(nation.warningSelection?.area == "대구광역시 동구")
            try capture("warning-detail")
        }

        @Test func latestRegionalTapWaitsForRestore() throws {
            let launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil,
                version: "fixture"), weatherCache: nil, placeSearch: { nil })
            launch.openRegional(.forecast(region: "부산"))
            launch.openRegional(.forecast(region: "대구", view: .daily, date: "20261217"))
            launch.migrationFinished(ShellFixture.state())
            #expect(launch.shell?.selected == .dailyforecast)
            #expect(launch.unsaved?.unsaved?.place.name == "대구")
            #expect(launch.weather?.pageContent?.targetDate == "20261217")
        }
    }
}
