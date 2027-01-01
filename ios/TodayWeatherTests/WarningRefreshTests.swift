import Foundation
import SwiftUI
import Testing
import TWData
import TWDomain
import TWStorage
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct WarningRefreshTests {
        private static let nationalPath = "/v000903/kma/special"
        private static let weatherPath = "/weather/v000903/coord/40.42,-3.7"
        private static let regionalPath = weatherPath + "/warnings"
        private static let madrid = Place(currentPosition: false, disable: false, name: "Madrid", country: "ES",
                                          location: .init(lat: 40.42, long: -3.7))
        private static let base = "https://offline-fixture.test"

        enum Surface: CaseIterable, Sendable {
            case nationwide, regional
        }

        enum CompletionOrder: CaseIterable, Sendable {
            case supersededFirst, currentFirst, currentFailsFirst
        }

        @Test func separateLanguageAndUnitChangesEachRequestOnce() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.menuRow(.specialWeather)
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            let initial = try await settleInitialRequests(app, hosted, http)
            let original = UnitSettings.defaults(region: "KR")
            expectPersonalizedWarningRequest(initial.national.request, language: "en-KR", units: original)
            expectPersonalizedWarningRequest(initial.regional.request, language: "en-KR", units: original)

            let previousWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            let language = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 2,
                regional: initial.regionalCount + 1, language: "fr-KR", units: original, afterWeather: previousWeather)
            try finish(language.national, through: http, with: Self.nationalBody("localized"))
            try finish(language.regional, through: http, with: Self.regionalBody("localized"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["localized"] })

            let languageWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            let session = try #require(app.weather?.session)
            let actions = SettingsActions(holder: shell.holder, session: session, push: nil)
            actions.choose("temperatureUnit", value: "F")
            var changed = original
            changed.temperatureUnit = "F"
            let units = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 3,
                regional: initial.regionalCount + 2, language: "fr-KR", units: changed, afterWeather: languageWeather)
            try finish(units.national, through: http, with: Self.nationalBody("converted"))
            try finish(units.regional, through: http, with: Self.regionalBody("converted"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["converted"] })

            // The acceptance guard compares the full UnitSettings even when the five wire values stay the same.
            let unitWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            actions.choose("airUnit", value: "airnow")
            changed.airUnit = "airnow"
            let air = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 4,
                regional: initial.regionalCount + 3, language: "fr-KR", units: changed, afterWeather: unitWeather)
            try finish(air.national, through: http, with: Self.nationalBody("same physical units"))
            try finish(air.regional, through: http, with: Self.regionalBody("same physical units"))
            try #require(await AirLiveTests.wait(4) { nation.cards.flatMap(\.comment) == ["same physical units"] })

            nation.back()
            nation.menuRow(.specialWeather)
            try #require(await AirLiveTests.wait(4) { http.requests(to: Self.nationalPath).count >= 5 })
            try await hosted.settle()
            #expect(http.requests(to: Self.nationalPath).count == 5)
            #expect(http.requests(to: Self.regionalPath).count == initial.regionalCount + 3)
            let reopening = try #require(http.requests(to: Self.nationalPath).last)
            expectPersonalizedWarningRequest(reopening.request, language: "fr-KR", units: changed)
        }

        @Test(arguments: [false, true])
        func combinedLocaleAndAutomaticUnitsRequestOncePerSurface(warningsFinishFirst: Bool) async throws {
            let weather = RegionalWeatherTests.weather(Date(), country: "ES")
            let http = ReleasedWarningsHTTP(heldWeatherPath: Self.weatherPath)
            defer { http.finishPending() }
            let app = launch(http, automatic: true)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.menuRow(.specialWeather)
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            let firstWeather = try await request(to: Self.weatherPath, number: 1, through: http)
            try finish(firstWeather, through: http, with: weather)
            let initial = try await settleInitialRequests(app, hosted, http)
            let american = UnitSettings.defaults(region: "US")
            #expect(shell.locale.deviceRegion == "KR")
            #expect(shell.holder.state?.units == american)
            expectPersonalizedWarningRequest(initial.national.request, language: "en-US", units: american)
            expectPersonalizedWarningRequest(initial.regional.request, language: "en-US", units: american)

            let previousWeather = app.repository.regionalEntry(Self.madrid)?.loadedAt
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"], region: "KR"))
            let korean = UnitSettings.defaults(region: "KR")
            #expect(shell.holder.state?.units == korean)
            #expect(nation.page == .warnings)
            let regional = try #require(app.weather?.regional)
            let followingWeather = try await request(to: Self.weatherPath, number: 2, through: http)
            let preferenceWarning = try await request(to: Self.regionalPath, number: initial.regionalCount + 1, through: http)
            if warningsFinishFirst {
                try finish(preferenceWarning, through: http, with: Self.regionalBody("final"))
                try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["final"] })
                #expect(app.repository.regionalEntry(Self.madrid)?.loadedAt == previousWeather)
            }
            try finish(followingWeather, through: http, with: weather)
            let final = try await expectAdditionalRequests(http, app: app, hosted: hosted, national: 2,
                regional: initial.regionalCount + 1, language: "fr-KR", units: korean, afterWeather: previousWeather)
            try finish(final.national, through: http, with: Self.nationalBody("final"))
            if !warningsFinishFirst {
                try finish(final.regional, through: http, with: Self.regionalBody("final"))
            }
            try #require(await AirLiveTests.wait(4) {
                nation.cards.flatMap(\.comment) == ["final"] && regional.forecast?.warnings.map(\.id) == ["final"]
            })
        }

        @Test func coordinateWarningsRecoverAfterPreferenceAndWeatherFailures() async throws {
            let weather = RegionalWeatherTests.weather(Date(), country: "ES")
            let http = ReleasedWarningsHTTP(heldWeatherPath: Self.weatherPath)
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let session = try #require(app.weather?.session)
            let regional = try #require(app.weather?.regional)
            let initialWeather = try await request(to: Self.weatherPath, number: 1, through: http)
            try finish(initialWeather, through: http, with: weather)
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid) != nil && !http.requests(to: Self.regionalPath).isEmpty
            })
            // The first weather answer can supersede an initial warnings request made before the entry was loaded.
            try await Task.sleep(for: .milliseconds(300))
            let initialWarnings = http.requests(to: Self.regionalPath)
            for call in initialWarnings { try finish(call, through: http, with: Self.regionalBody("initial")) }
            try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["initial"] })
            let previousWeather = try #require(app.repository.regionalEntry(Self.madrid)?.loadedAt)

            SettingsActions(holder: shell.holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            let failedWeather = try await request(to: Self.weatherPath, number: 2, through: http)
            let failedWarning = try await request(to: Self.regionalPath, number: initialWarnings.count + 1, through: http)
            let unavailable = URLSessionGet.StatusError(status: 503)
            try #require(http.finish(failedWarning, .failure(unavailable)))
            try #require(http.finish(failedWeather, .failure(unavailable)))
            try #require(await AirLiveTests.wait(4) { session.retry })
            try await Task.sleep(for: .milliseconds(200))
            #expect(app.repository.regionalEntry(Self.madrid)?.loadedAt == previousWeather)
            #expect(regional.forecast?.warnings.isEmpty == true)
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 1)

            session.closeRetry()
            session.reload(.retry)
            let retriedWeather = try await request(to: Self.weatherPath, number: 3, through: http)
            // Only a new weather answer should trigger the warnings retry.
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 1)
            try finish(retriedWeather, through: http, with: weather)
            let recovered = try await request(to: Self.regionalPath, number: initialWarnings.count + 2, through: http)
            var units = UnitSettings.defaults(region: "KR")
            units.temperatureUnit = "F"
            expectPersonalizedWarningRequest(recovered.request, language: "en-KR", units: units)
            try finish(recovered, through: http, with: Self.regionalBody("recovered"))
            try #require(await AirLiveTests.wait(4) { regional.forecast?.warnings.map(\.id) == ["recovered"] })
            #expect(http.requests(to: Self.regionalPath).count == initialWarnings.count + 2)
        }

        @Test(arguments: Surface.allCases, CompletionOrder.allCases)
        func neverShowsASupersededWarning(_ surface: Surface, _ order: CompletionOrder) async throws {
            let http = ReleasedWarningsHTTP()
            defer { http.finishPending() }
            let scope = makeScope(surface, http)
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 1 })
            let old = try #require(http.requests(to: scope.path).first)
            // The transport remains pending after this change and its older body is released below in each order.
            scope.shell.updateLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            scope.shell.holder.change { $0.selectUnit("temperatureUnit", value: "F") }
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 2 })
            let current = try #require(http.requests(to: scope.path).last)
            var newUnits = UnitSettings.defaults(region: "KR")
            newUnits.temperatureUnit = "F"
            expectPersonalizedWarningRequest(old.request, language: "en-KR", units: .defaults(region: "KR"))
            expectPersonalizedWarningRequest(current.request, language: "fr-KR", units: newUnits)
            #expect(scope.visible().isEmpty)

            if order == .supersededFirst {
                try finish(old, through: http, with: scope.body("obsolete"))
                try await Task.sleep(for: .milliseconds(200))
                #expect(scope.visible().isEmpty)
            }
            if order == .currentFailsFirst {
                try #require(http.finish(current, .failure(URLSessionGet.StatusError(status: 503))))
                try await Task.sleep(for: .milliseconds(200))
                #expect(scope.visible().isEmpty)
            } else {
                try finish(current, through: http, with: scope.body("current"))
                try #require(await AirLiveTests.wait(4) { scope.visible() == ["current"] })
            }
            if order != .supersededFirst {
                try finish(old, through: http, with: scope.body("obsolete"))
                try await Task.sleep(for: .milliseconds(200))
            }
            #expect(scope.visible() == (order == .currentFailsFirst ? [] : ["current"]))
            #expect(http.requests(to: scope.path).count == 2)
        }

        @Test(arguments: Surface.allCases)
        func rejectsAWarningWhenEffectiveUnitsChangeBeforeAnyReopen(_ surface: Surface) async throws {
            let http = ReleasedWarningsHTTP()
            defer { http.finishPending() }
            let scope = makeScope(surface, http)
            scope.request()
            try #require(await AirLiveTests.wait(4) { http.requests(to: scope.path).count == 1 })
            let pending = try #require(http.requests(to: scope.path).first)
            // A superseded visit normally cancels the timeout group, which can discard the answer before the state
            // guard sees a decoded response. With no reopen here, an uncancelled response reaches that guard.
            scope.shell.holder.change { $0.selectUnit("airUnit", value: "airnow") }
            try finish(pending, through: http, with: scope.body("obsolete"))
            try await Task.sleep(for: .milliseconds(200))
            #expect(scope.visible().isEmpty)
            // Restoring the matching key would reveal a stale payload if RegionalWeatherState had retained it.
            scope.shell.holder.change { $0.selectUnit("airUnit", value: "airkorea") }
            #expect(scope.visible().isEmpty)
            #expect(http.requests(to: scope.path).count == 1)
        }

        // MARK: A reader's selection through a new answer (issue 2613, A1)

        private struct Notice {
            var announcement = "2026-11-07T15:00:00.000Z"
            var level = 1
            var title = ("Dry conditions", " advisory")
            var comment = "first"
            var rows = [("Nov 6", "강원도"), ("Nov 7", "경상북도")]
            /// Without codes: an answer that does not prove which notice a row is.
            var coded = true
            /// A second section of the same bulletin with the same codes (issue 2613, A1 correction 3).
            var twin: (title: (String, String), rows: [(String, String)])?
        }

        private static let other = Notice(announcement: "2026-11-06T03:00:00.000Z", level: 3, title: ("High seas", " watch"),
                                          comment: "other", rows: [("Nov 6 night", "동해남부앞바다")])
        private static let unavailableInFrench = "L’alerte sélectionnée est introuvable dans la dernière liste."

        private static func answer(_ notices: [Notice]) throws -> Data {
            try JSONSerialization.data(withJSONObject: notices.map { notice -> [String: Any] in
                var section: [String: Any] = ["weatherStr": notice.title.0, "levelStr": notice.title.1,
                                              "info": notice.rows.map { ["timeStr": $0.0, "location": $0.1] }]
                var bulletin: [String: Any] = ["name": "KMA", "announcement": notice.announcement, "comment": notice.comment]
                if notice.coded {
                    section["weather"] = 5
                    section["level"] = notice.level
                    bulletin["type"] = 1
                }
                var sections = [section]
                if let twin = notice.twin {
                    var other = section
                    other["weatherStr"] = twin.title.0
                    other["levelStr"] = twin.title.1
                    other["info"] = twin.rows.map { ["timeStr": $0.0, "location": $0.1] }
                    sections.append(other)
                }
                bulletin["situationList"] = sections
                return bulletin
            })
        }

        private func shown(_ hosted: HostedView, _ condition: () -> Bool) async throws -> Bool {
            for _ in 0..<40 {
                try await hosted.settle(100)
                if condition() { return true }
            }
            return condition()
        }

        private func label(_ hosted: HostedView, _ identifier: String) -> String? {
            hosted.element(identifier)?.accessibilityLabel
        }

        /// Whether anything on screen reads one of `words`.
        private func reads(_ hosted: HostedView, _ words: String...) -> Bool {
            hosted.elements().contains { element in
                guard let label = element.accessibilityLabel else { return false }
                return words.contains { label.contains($0) }
            }
        }

        /// Trace the mounted window's two traversal paths. SwiftUI may expose one element through
        /// both UIKit containment and an accessibility container, so retain both incoming edges.
        private func warningAccessibilityTrace(_ hosted: HostedView, matching terms: [String]) -> [String] {
            var visited = Set<ObjectIdentifier>()
            var found: [String] = []
            func visit(_ element: NSObject, path: String) {
                let id = HostedView.identifier(element) ?? "-"
                let node = "\(type(of: element))[\(id)]"
                let route = path + node
                if let label = element.accessibilityLabel,
                   id == "warning-detail-loading" || terms.contains(where: label.contains) {
                    let container = (element as? UIAccessibilityElement)?.accessibilityContainer
                        .map { String(describing: type(of: $0)) } ?? "-"
                    found.append("\(route) label=\(label) frame=\(element.accessibilityFrame) " +
                        "element=\(element.isAccessibilityElement) hidden=\(element.accessibilityElementsHidden) " +
                        "traits=\(element.accessibilityTraits.rawValue) container=\(container)")
                }
                guard visited.insert(ObjectIdentifier(element)).inserted else { return }
                if let children = element.accessibilityElements as? [NSObject] {
                    for child in children { visit(child, path: route + "/ax[]/") }
                } else {
                    let count = element.accessibilityElementCount()
                    if count > 0, count != NSNotFound {
                        for index in 0..<count {
                            if let child = element.accessibilityElement(at: index) as? NSObject {
                                visit(child, path: route + "/ax[\(index)]/")
                            }
                        }
                    }
                }
                if let view = element as? UIView {
                    for child in view.subviews { visit(child, path: route + "/view/") }
                }
            }
            visit(hosted.window, path: "")
            return found
        }

        private func includesImageSubview(_ view: UIView) -> Bool {
            view is UIImageView || view.subviews.contains { includesImageSubview($0) }
        }

        /// The warnings page with `first` as its answer and the line `line` chosen in it.
        private func choose(_ line: String, in first: [Notice], through http: ReleasedWarningsHTTP,
                            hint: String? = nil) async throws -> (app: AppLaunch, nation: NationScreens, hosted: HostedView) {
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            if let hint { nation.open(.warnings, warningArea: hint) } else { nation.menuRow(.specialWeather) }
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            let call = try await request(to: Self.nationalPath, number: 1, through: http)
            try finish(call, through: http, with: try Self.answer(first))
            try #require(await shown(hosted) { nation.cards.count == first.count && hosted.element("warning-target-\(line)") != nil })
            if hint != nil { #expect(nation.warningSelection == nil, "an ambiguous hint opens nothing") }
            try hosted.tap("warning-target-\(line)")
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            return (app, nation, hosted)
        }

        @Test func aChosenLineFollowsItsNoticeIntoAnotherLanguageAndUnits() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            // The tap stays in the answer it was made in: no request of its own.
            try await hosted.settle()
            #expect(http.requests(to: Self.nationalPath).count == 1)
            #expect(nation.warningSelection?.area == "Nov 7 경상북도")
            #expect(label(hosted, "warning-affected-area") == "Affected area: Nov 7 경상북도")

            let oldTerms = ["Dry conditions", "first", "경상북도"]
            print("Warning AX before refresh: \(warningAccessibilityTrace(hosted, matching: oldTerms))")
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            expectPersonalizedWarningRequest(french.request, language: "fr-KR", units: .defaults(region: "KR"))
            // Capture before the held French reply and before more snapshots/layout passes.
            #expect(nation.warningSelection == nil)
            #expect(label(hosted, "warning-detail-loading") == Catalog(locale: ShellLocale(preferredLanguages: ["fr-KR"]))("LOC_NATIVE_LOADING"))
            let warningScroll = try #require(hosted.element("nation-scroll") as? UIView)
            #expect(!includesImageSubview(warningScroll), "The pending indicator must not host a UIKit image whose text can be inferred.")
            print("Warning AX first pending: \(warningAccessibilityTrace(hosted, matching: oldTerms))")
            #expect(!reads(hosted, "Dry conditions", "first", "경상북도"))
            try await hosted.settle()
            // Nothing of the earlier answer shows while the new one loads.
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-detail-loading") != nil)
            let oldLabels = hosted.elements().compactMap { element -> String? in
                guard let label = element.accessibilityLabel,
                      oldTerms.contains(where: label.contains) else { return nil }
                return "\(HostedView.identifier(element) ?? "unidentified") \(label) at \(element.accessibilityFrame)"
            }
            let pending = warningAccessibilityTrace(hosted, matching: oldTerms)
            print("Warning AX settled pending: \(pending)")
            #expect(oldLabels.isEmpty, "Content retained during locale refresh: \(oldLabels). Tree: \(pending)")

            // The same notice in French, behind a newer bulletin, with its lines the other way round.
            var translated = Notice()
            translated.title = ("Sécheresse", " vigilance")
            translated.comment = "traduit"
            translated.rows = [("7 nov.", "경상북도"), ("6 nov.", "강원도")]
            var newer = Notice()
            newer.announcement = "2026-11-08T01:00:00.000Z"
            newer.level = 2
            newer.comment = "newer"
            try finish(french, through: http, with: try Self.answer([newer, Self.other, translated]))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.card.comment == ["traduit"])
            #expect(nation.warningSelection?.section.title == "Sécheresse vigilance")
            #expect(nation.warningSelection?.area == "7 nov. 경상북도")
            #expect(label(hosted, "warning-affected-area") == RegionalNavigationTexts.of("fr").affectedArea("7 nov. 경상북도"))
            #expect(hosted.element("warning-selection-unavailable") == nil)

            let session = try #require(app.weather?.session)
            SettingsActions(holder: try #require(app.shell).holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 3 })
            let converted = try await request(to: Self.nationalPath, number: 3, through: http)
            try await hosted.settle()
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-detail-loading") != nil)
            #expect(!reads(hosted, "Sécheresse", "traduit"))
            translated.comment = "converti"
            try finish(converted, through: http, with: try Self.answer([translated, Self.other]))
            try #require(await shown(hosted) { nation.warningSelection?.card.comment == ["converti"] })
            #expect(nation.warningSelection?.area == "7 nov. 경상북도")
            #expect(http.requests(to: Self.nationalPath).count == 3)
        }

        @Test func aChosenSectionStaysASection() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Dry conditions advisory", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            #expect(nation.warningSelection?.area == nil)
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            var one = Notice()
            one.title = ("Sécheresse", " vigilance")
            one.rows = [("6 nov.", "강원도")]
            try finish(french, through: http, with: try Self.answer([Self.other, one]))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.section.title == "Sécheresse vigilance")
            #expect(nation.warningSelection?.area == nil, "one remaining line does not become the selection")
            #expect(hosted.element("warning-affected-area") == nil)
            #expect(reads(hosted, "6 nov. 강원도"))
        }

        @Test(arguments: ["replaced", "removed", "another level", "area no longer named"])
        func aChosenLineThatIsGoneReturnsToTheListAndSaysSo(_ change: String) async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            // The words and the position are the same; the notice is not.
            var next = Notice()
            next.comment = "suivant"
            switch change {
            case "replaced": next.announcement = "2026-11-07T16:00:00.000Z"
            case "another level": next.level = 2
            case "area no longer named": next.rows[1].1 = "경상북도(울진평지)"
            default: break
            }
            let list = change == "removed" ? [Self.other] : [next, Self.other]
            try finish(french, through: http, with: try Self.answer(list))
            try #require(await shown(hosted) { nation.cards.count == list.count })
            try await hosted.settle()
            #expect(nation.warningSelection == nil, "never another notice")
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("nation-warnings") != nil)
            #expect(label(hosted, "warning-selection-unavailable") == Self.unavailableInFrench)

            // Choosing again clears the message, and going back on purpose shows none.
            let line = try #require(nation.cards.first?.situations.first?.lines.first)
            try hosted.tap("warning-target-\(line)")
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(hosted.element("warning-selection-unavailable") == nil)
            nation.back()
            try await hosted.settle()
            #expect(nation.page == .warnings)
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("nation-warnings") != nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
            #expect(http.requests(to: Self.nationalPath).count == 2)
        }

        @Test func aNoticeWithoutCodesOpensOnTapAndIsNotCarriedIntoAnotherAnswer() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            var legacy = Notice()
            legacy.coded = false
            var others = Self.other
            others.coded = false
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [legacy, others], through: http)
            defer { hosted.close() }
            // It stays readable in the answer it was tapped in.
            try await hosted.settle(600)
            #expect(hosted.element("warning-detail") != nil)
            #expect(nation.warningSelection?.area == "Nov 7 경상북도")
            #expect(nation.warningSelection?.origin == .list(nil))
            #expect(http.requests(to: Self.nationalPath).count == 1)

            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            // The same words at the same place, this time with codes: neither proves it is the same notice.
            try finish(french, through: http, with: try Self.answer([Notice(), Self.other]))
            try #require(await shown(hosted) { nation.cards.count == 2 })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(label(hosted, "warning-selection-unavailable") == Self.unavailableInFrench)
        }

        @Test func backBeforeALateAnswerKeepsTheDetailClosed() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            try await hosted.settle()
            nation.back()
            try await hosted.settle()
            #expect(nation.page == .warnings, "Back leaves the detail, not the page")
            #expect(hosted.element("warning-detail-loading") == nil)
            try finish(french, through: http, with: try Self.answer([Notice(), Self.other]))
            try #require(await shown(hosted) { nation.cards.count == 2 })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil, "the reader left; nothing was lost")
            #expect(http.requests(to: Self.nationalPath).count == 2)
        }

        @Test func onlyTheNewestAnswerOpensTheDetail() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            let session = try #require(app.weather?.session)
            SettingsActions(holder: try #require(app.shell).holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 3 })
            let fahrenheit = try await request(to: Self.nationalPath, number: 3, through: http)
            var obsolete = Notice()
            obsolete.comment = "obsolete"
            try finish(french, through: http, with: try Self.answer([obsolete, Self.other]))
            try await hosted.settle(300)
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-detail-loading") != nil)
            var current = Notice()
            current.comment = "current"
            try finish(fahrenheit, through: http, with: try Self.answer([current, Self.other]))
            try #require(await shown(hosted) { nation.warningSelection?.card.comment == ["current"] })
            #expect(nation.warningSelection?.area == "Nov 7 경상북도")
            #expect(http.requests(to: Self.nationalPath).count == 3)
        }

        @Test func aFailedAnswerShowsNothingOfTheEarlierOne() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
            defer { hosted.close() }
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            try #require(http.finish(french, .failure(URLSessionGet.StatusError(status: 503))))
            try await hosted.settle(500)
            // The page's own failed state: no card. A failure is not a newer list, so nothing is reported gone.
            #expect(nation.page == .warnings)
            #expect(nation.cards.isEmpty)
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-detail-loading") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
            #expect(!reads(hosted, "Dry conditions", "first", "경상북도"))
        }

        @Test func theSummaryHintNeverStandsInForAReadersOwnChoice() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            // Two bulletins name 서울특별시: the hint opens nothing and the reader chooses a line.
            var seoul = Notice()
            seoul.rows = [("Nov 6", "서울특별시")]
            var again = Self.other
            again.rows = [("Nov 6 night", "서울특별시")]
            let (app, nation, hosted) = try await choose("Nov 6 night 서울특별시", in: [seoul, again], through: http, hint: "서울")
            defer { hosted.close() }
            #expect(nation.warningSelection?.card.comment == ["other"])
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            // The reader's notice is gone, and the hint's area is now named exactly once.
            try finish(french, through: http, with: try Self.answer([seoul]))
            try #require(await shown(hosted) { nation.cards.count == 1 })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(label(hosted, "warning-selection-unavailable") == Self.unavailableInFrench)
        }

        @Test func theSummaryHintIsLookedUpAgainAndBackClearsIt() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.open(.warnings, warningArea: "서울")
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            var seoul = Notice()
            seoul.rows = [("Nov 6", "서울특별시")]
            let first = try await request(to: Self.nationalPath, number: 1, through: http)
            try finish(first, through: http, with: try Self.answer([seoul, Self.other]))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.origin == .summary)
            #expect(nation.warningSelection?.area == "Nov 6 서울특별시")

            // A new language looks the area up again in its own answer.
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            try await hosted.settle()
            #expect(hosted.element("warning-detail") == nil)
            var translated = seoul
            translated.rows = [("6 nov.", "서울특별시")]
            try finish(french, through: http, with: try Self.answer([Self.other, translated]))
            try #require(await shown(hosted) { nation.warningSelection?.area == "6 nov. 서울특별시" })

            // Back from a hinted detail clears the hint: a later answer does not reopen it.
            nation.back()
            try await hosted.settle()
            #expect(nation.page == .warnings && nation.warningSelection == nil)
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["de-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 3 })
            let german = try await request(to: Self.nationalPath, number: 3, through: http)
            try finish(german, through: http, with: try Self.answer([translated, Self.other]))
            try #require(await shown(hosted) { nation.cards.count == 2 })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
        }

        @Test func aHintThatNoLongerFindsOneAreaShowsTheListWithoutAMessage() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let app = launch(http, automatic: false)
            let shell = try #require(app.shell)
            let nation = try #require(app.nation)
            nation.open(.warnings, warningArea: "서울")
            let hosted = try HostedView(ShellView(model: shell, page: app.pageView), size: CGSize(width: 375, height: 667))
            defer { hosted.close() }
            var seoul = Notice()
            seoul.rows = [("Nov 6", "서울특별시")]
            let first = try await request(to: Self.nationalPath, number: 1, through: http)
            try finish(first, through: http, with: try Self.answer([seoul, Self.other]))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            // The area is named twice now: a hint that finds no single area is not a lost choice.
            var again = Self.other
            again.rows = [("Nov 6 night", "서울특별시")]
            try finish(french, through: http, with: try Self.answer([seoul, again]))
            try #require(await shown(hosted) { nation.cards.count == 2 })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("nation-warnings") != nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
        }

        // MARK: Two notices that share every raw field (issue 2613, A1 correction 3, S15)

        /// Busan at 10:00 and at 11:00 under one set of codes: two lines of one section, two sections of one bulletin
        /// or two bulletins of one answer, opened by a line or by a section title.
        enum Twins: CaseIterable, Sendable {
            case lines, sectionsByLine, sectionsByTitle, bulletinsByLine, bulletinsByTitle

            var byTitle: Bool { self == .sectionsByTitle || self == .bulletinsByTitle }
        }

        /// Busan at each of `times`. Section titles differ in words only, so that each can be tapped; a key is made of
        /// the codes, which are the same.
        private static func busan(_ twins: Twins, _ times: [String]) -> [Notice] {
            func title(_ time: String) -> (String, String) { ("Wind " + time, " advisory") }
            switch twins {
            case .lines:
                return [Notice(title: ("Wind", " advisory"), comment: "busan", rows: times.map { ($0, "부산") })]
            case .sectionsByLine, .sectionsByTitle:
                var notice = Notice(title: title(times[0]), comment: "busan", rows: [(times[0], "부산")])
                if times.count > 1 { notice.twin = (title(times[1]), [(times[1], "부산")]) }
                return [notice]
            case .bulletinsByLine, .bulletinsByTitle:
                return times.map { Notice(title: title($0), comment: "busan " + $0, rows: [($0, "부산")]) }
            }
        }

        /// What the reader taps to open Busan at `time`.
        private static func target(_ twins: Twins, _ time: String) -> String {
            twins.byTitle ? "Wind \(time) advisory" : "\(time) 부산"
        }

        @Test(arguments: Twins.allCases)
        func aTwinThatIsWithdrawnIsNotReplacedByTheOther(_ twins: Twins) async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let both = Self.busan(twins, ["10:00", "11:00"]) + [Self.other]
            let (app, nation, hosted) = try await choose(Self.target(twins, "10:00"), in: both, through: http)
            defer { hosted.close() }
            // The tap opens what was tapped, from the answer on screen.
            #expect(nation.warningSelection?.area == (twins.byTitle ? nil : "10:00 부산"))
            #expect(nation.warningSelection?.section.lines == (twins == .lines ? ["10:00 부산", "11:00 부산"] : ["10:00 부산"]))
            #expect(nation.warningSelection?.origin == .list(nil), "nothing in the answer tells it from its twin")

            // The same answer again, asked for in other units: still the one that was opened.
            let session = try #require(app.weather?.session)
            SettingsActions(holder: try #require(app.shell).holder, session: session, push: nil).choose("temperatureUnit", value: "F")
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let again = try await request(to: Self.nationalPath, number: 2, through: http)
            try finish(again, through: http, with: try Self.answer(both))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.section.lines.first == "10:00 부산")
            #expect(hosted.element("warning-selection-unavailable") == nil)

            // 10:00 is withdrawn. 11:00 has its codes and its area, and is another notice.
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 3 })
            let french = try await request(to: Self.nationalPath, number: 3, through: http)
            let left = Self.busan(twins, ["11:00"]) + [Self.other]
            try finish(french, through: http, with: try Self.answer(left))
            try #require(await shown(hosted) { nation.cards.count == left.count && !nation.warningAwaited })
            try await hosted.settle()
            #expect(nation.warningSelection == nil, "never its twin")
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("nation-warnings") != nil)
            #expect(label(hosted, "warning-selection-unavailable") == Self.unavailableInFrench)

            // What is left is one of a kind now. It opens with its key, and Back during a further refresh keeps it closed.
            try hosted.tap("warning-target-11:00 부산")
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(hosted.element("warning-selection-unavailable") == nil)
            #expect(nation.warningSelection?.origin != .list(nil))
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["de-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 4 })
            let german = try await request(to: Self.nationalPath, number: 4, through: http)
            try await hosted.settle()
            nation.back()
            try await hosted.settle()
            try finish(german, through: http, with: try Self.answer(left))
            try #require(await shown(hosted) { nation.cards.count == left.count })
            try await hosted.settle()
            #expect(nation.page == .warnings)
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
            #expect(http.requests(to: Self.nationalPath).count == 4)
        }

        @Test(arguments: Twins.allCases)
        func theTwinThatIsLeftIsNotTakenForTheOneThatWasOpened(_ twins: Twins) async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let both = Self.busan(twins, ["10:00", "11:00"]) + [Self.other]
            let (app, nation, hosted) = try await choose(Self.target(twins, "11:00"), in: both, through: http)
            defer { hosted.close() }
            #expect(nation.warningSelection?.section.lines.last == "11:00 부산")
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            // Its twin is withdrawn. Being the last one left does not prove it is the one that was opened.
            let left = Self.busan(twins, ["11:00"]) + [Self.other]
            try finish(french, through: http, with: try Self.answer(left))
            try #require(await shown(hosted) { nation.cards.count == left.count && !nation.warningAwaited })
            try await hosted.settle()
            #expect(nation.warningSelection == nil)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("nation-warnings") != nil)
            #expect(label(hosted, "warning-selection-unavailable") == Self.unavailableInFrench)
        }

        @Test func aSectionOfTwoIdenticalLinesIsFollowedAsASection() async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            let both = Self.busan(.lines, ["10:00", "11:00"]) + [Self.other]
            let (app, nation, hosted) = try await choose("Wind advisory", in: both, through: http)
            defer { hosted.close() }
            #expect(nation.warningSelection?.area == nil)
            if case .list(let key?) = nation.warningSelection?.origin {
                #expect(key.location == nil)
            } else {
                Issue.record("a section that is one of a kind carries its key")
            }
            app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
            try #require(await shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
            let french = try await request(to: Self.nationalPath, number: 2, through: http)
            try finish(french, through: http, with: try Self.answer([Self.other] + Self.busan(.lines, ["11:00"])))
            try #require(await shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.section.lines == ["11:00 부산"])
            #expect(nation.warningSelection?.area == nil, "the section, not the line that is left")
            #expect(hosted.element("warning-affected-area") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
        }

        // MARK: Closing the page (issue 2613, A1 correction 3, S18)

        /// What the page holds when it is closed: a choice on screen, a choice whose answer is on its way, a summary's
        /// hint, the note of a lost choice or a delivered notice.
        enum Shown: CaseIterable, Sendable { case choice, refreshing, hint, lostNote, delivered }

        /// The page model's warning state that has no screen of its own, read by name.
        private func kept(_ nation: NationScreens) -> [String: String] {
            var values: [String: String] = [:]
            for child in Mirror(reflecting: nation).children {
                guard let name = child.label, ["warningArea", "carried", "selectionAnswer", "request"].contains(name) else { continue }
                values[name] = String(describing: child.value)
            }
            return values
        }

        private static let cleared = ["warningArea": "nil", "carried": "nil", "selectionAnswer": "[]", "request": "nil"]

        @Test(arguments: Shown.allCases, [false, true])
        func closingThePageLeavesNoWarningStateBehind(_ shown: Shown, leavingKorea: Bool) async throws {
            let http = ReleasedWarningsHTTP(weather: RegionalWeatherTests.weather(Date(), country: "ES"))
            defer { http.finishPending() }
            var seoul = Notice()
            seoul.rows = [("Nov 6", "서울특별시")]
            let end = Date(timeIntervalSince1970: 4_100_000_000)
            let app: AppLaunch, nation: NationScreens, hosted: HostedView
            var pending: ReleasedWarningsHTTP.Call?
            var requests = 1
            switch shown {
            case .choice, .refreshing, .lostNote:
                (app, nation, hosted) = try await choose("Nov 7 경상북도", in: [Notice(), Self.other], through: http)
                if shown != .choice {
                    app.setDeviceLocale(ShellLocale(preferredLanguages: ["fr-KR"]))
                    try #require(await self.shown(hosted) { http.requests(to: Self.nationalPath).count >= 2 })
                    let french = try await request(to: Self.nationalPath, number: 2, through: http)
                    requests = 2
                    if shown == .refreshing {
                        pending = french
                        try await hosted.settle()
                        #expect(nation.warningAwaited)
                    } else {
                        try finish(french, through: http, with: try Self.answer([Self.other]))
                        try #require(await self.shown(hosted) { hosted.element("warning-selection-unavailable") != nil })
                        #expect(nation.warningSelectionLost)
                    }
                }
            case .hint, .delivered:
                app = launch(http, automatic: false)
                nation = try #require(app.nation)
                if shown == .hint {
                    nation.open(.warnings, warningArea: "서울")
                } else {
                    let section = WarningSituation(title: "Delivered", lines: ["대구광역시 동구"])
                    let card = WarningCard(heading: "Delivered", imageUrl: nil, situations: [section], note: false, comment: [])
                    nation.showWarning(WarningSelection(card: card, section: section, area: "대구광역시 동구",
                        issuedAt: "2099-11-07 09:00 KST", origin: .notification(reference: "KR2/209911070900/7/2/0/1", end: end)))
                }
                hosted = try HostedView(ShellView(model: try #require(app.shell), page: app.pageView), size: CGSize(width: 375, height: 667))
                let first = try await request(to: Self.nationalPath, number: 1, through: http)
                try finish(first, through: http, with: try Self.answer([seoul, Self.other]))
                try #require(await self.shown(hosted) { nation.cards.count == 2 && hosted.element("warning-detail") != nil })
                #expect(nation.warningSelection?.origin == (shown == .hint ? .summary : .notification(reference: "KR2/209911070900/7/2/0/1", end: end)))
            }
            defer { hosted.close() }
            // The reflection reads the live fields: all four are there, and this state fills at least one of them.
            let before = kept(nation)
            #expect(Set(before.keys) == Set(Self.cleared.keys))
            #expect(before["request"] != "nil")
            switch shown {
            case .choice: #expect(before["selectionAnswer"] != "[]")
            // A delivered notice was chosen in no answer: what it leaves is the notice itself.
            case .delivered: #expect(nation.warningSelection != nil)
            case .refreshing: #expect(before["carried"] != "nil")
            case .hint: #expect(before["warningArea"] == "Optional(\"서울\")")
            case .lostNote: #expect(nation.warningSelectionLost)
            }

            if leavingKorea {
                app.setDeviceLocale(ShellLocale(preferredLanguages: ["en-US"], region: "US"))
            } else {
                nation.closePage()
            }
            try await hosted.settle()
            #expect(nation.page == nil)
            #expect(nation.warningSelection == nil, "no choice, hint or delivered notice outlives its page")
            #expect(!nation.warningAwaited)
            #expect(!nation.warningSelectionLost, "no note outlives its page")
            #expect(kept(nation) == Self.cleared)

            // A late answer and a return to the app find nothing to act on.
            if let pending { _ = http.finish(pending, .success(try Self.answer([Notice(), Self.other]))) }
            nation.now = { end.addingTimeInterval(60) }
            app.entries.submit(.resume)
            try await hosted.settle(400)
            #expect(nation.page == nil)
            #expect(nation.warningSelection == nil)
            #expect(!nation.warningSelectionLost)
            #expect(kept(nation) == Self.cleared)
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
            #expect(http.requests(to: Self.nationalPath).count == requests)

            // Another entry drives the page on its own: the list from the menu, then a notice of its own.
            guard !leavingKorea else { return }
            nation.menuRow(.specialWeather)
            let reopened = try await request(to: Self.nationalPath, number: requests + 1, through: http)
            try finish(reopened, through: http, with: try Self.answer([seoul, Self.other]))
            try #require(await self.shown(hosted) { nation.cards.count == 2 && hosted.element("nation-warnings") != nil })
            try await hosted.settle()
            #expect(nation.warningSelection == nil, "the earlier hint or choice does not open anything")
            #expect(hosted.element("warning-detail") == nil)
            #expect(hosted.element("warning-selection-unavailable") == nil)
            try hosted.tap("warning-target-Nov 6 night 동해남부앞바다")
            try #require(await self.shown(hosted) { hosted.element("warning-detail") != nil })
            #expect(nation.warningSelection?.card.comment == ["other"])
            #expect(http.requests(to: Self.nationalPath).count == requests + 1)
        }

        private func launch(_ http: ReleasedWarningsHTTP, automatic: Bool) -> AppLaunch {
            let app = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["en-KR"], photosURL: nil,
                version: "test", serverURL: Self.base, deviceRegion: automatic ? "US" : "KR"),
                weatherHTTP: http, weatherCache: nil, placeSearch: { nil })
            var state = ShellFixture.state()
            state.places[1] = Self.madrid
            state.units = .defaults(region: "KR")
            if automatic { state.automaticUnitKeys = Set(UnitSettings.keys) }
            app.migrationFinished(state)
            return app
        }

        private func settleInitialRequests(_ app: AppLaunch, _ hosted: HostedView, _ http: ReleasedWarningsHTTP) async throws
            -> (national: ReleasedWarningsHTTP.Call, regional: ReleasedWarningsHTTP.Call, regionalCount: Int) {
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid) != nil &&
                    !http.requests(to: Self.regionalPath).isEmpty && !http.requests(to: Self.nationalPath).isEmpty
            })
            try await hosted.settle()
            #expect(hosted.element("nation-page-kma-special") != nil)
            #expect(http.requests(to: Self.nationalPath).count == 1)
            let national = try #require(http.requests(to: Self.nationalPath).last)
            let regional = http.requests(to: Self.regionalPath)
            let selected = try #require(regional.last)
            try finish(national, through: http, with: Self.nationalBody("initial"))
            for call in regional { try finish(call, through: http, with: Self.regionalBody("initial")) }
            try #require(await AirLiveTests.wait(4) {
                app.nation?.cards.flatMap(\.comment) == ["initial"] && app.weather?.regional.forecast?.warnings.map(\.id) == ["initial"]
            })
            return (national, selected, regional.count)
        }

        private func expectAdditionalRequests(_ http: ReleasedWarningsHTTP, app: AppLaunch, hosted: HostedView,
                                               national: Int, regional: Int, language: String, units: UnitSettings,
                                               afterWeather: Date?) async throws
            -> (national: ReleasedWarningsHTTP.Call, regional: ReleasedWarningsHTTP.Call) {
            try #require(await AirLiveTests.wait(4) {
                app.repository.regionalEntry(Self.madrid)?.loadedAt != afterWeather &&
                    http.requests(to: Self.nationalPath).count >= national && http.requests(to: Self.regionalPath).count >= regional
            })
            try await hosted.settle()
            let nationwideCalls = http.requests(to: Self.nationalPath)
            let regionalCalls = http.requests(to: Self.regionalPath)
            try #require(nationwideCalls.count == national)
            try #require(regionalCalls.count == regional)
            let nationwide = try #require(nationwideCalls.last)
            let coordinate = try #require(regionalCalls.last)
            expectPersonalizedWarningRequest(nationwide.request, language: language, units: units)
            expectPersonalizedWarningRequest(coordinate.request, language: language, units: units)
            return (nationwide, coordinate)
        }

        private struct Scope {
            let shell: ShellModel
            let path: String
            let request: @MainActor () -> Void
            let visible: @MainActor () -> [String]
            let body: (String) -> Data
        }

        private func makeScope(_ surface: Surface, _ http: ReleasedWarningsHTTP) -> Scope {
            var state = ShellFixture.state()
            state.units = .defaults(region: "KR")
            if surface == .regional { state.places[1] = Self.madrid }
            let shell = ShellFixture.shell(state, languages: ["en-KR"])
            let clock = NationTests.StoppedClock()
            switch surface {
            case .nationwide:
                let screens = NationScreens(shell: shell, source: NationSource(baseURL: Self.base, http: http, clock: clock))
                return Scope(shell: shell, path: Self.nationalPath, request: { screens.open(.warnings) },
                             visible: { screens.cards.flatMap(\.comment) }, body: Self.nationalBody)
            case .regional:
                let repository = WeatherRepository(baseURL: Self.base, cacheDirectory: nil, http: http, clock: clock)
                let session = WeatherSession(repository: repository, holder: shell.holder, acceptLanguage: { "en-KR" })
                let regional = RegionalWeatherState(session: session, shell: shell)
                return Scope(shell: shell, path: Self.regionalPath, request: { regional.synchronize(active: true) },
                             visible: { regional.forecast?.warnings.map(\.id) ?? [] }, body: Self.regionalBody)
            }
        }

        private func finish(_ call: ReleasedWarningsHTTP.Call, through http: ReleasedWarningsHTTP, with body: Data) throws {
            try #require(http.finish(call, .success(body)))
        }

        private func request(to path: String, number: Int, through http: ReleasedWarningsHTTP) async throws -> ReleasedWarningsHTTP.Call {
            try #require(await AirLiveTests.wait(4) { http.requests(to: path).count >= number },
                         "expected request \(number) to \(path)")
            let calls = http.requests(to: path)
            try #require(calls.count == number)
            return calls[number - 1]
        }

        nonisolated private static func nationalBody(_ marker: String) -> Data {
            Data("""
                [{"name":"KMA","announcement":"2026-12-04T00:00:00Z","comment":"\(marker)"}]
                """.utf8)
        }

        nonisolated private static func regionalBody(_ marker: String) -> Data {
            let iso = ISO8601DateFormatter()
            let now = Date()
            let from = iso.string(from: now.addingTimeInterval(-120))
            let until = iso.string(from: now.addingTimeInterval(3600))
            return Data("""
                {"location":{"lat":40.42,"lon":-3.7},"checkedAt":"\(iso.string(from: now))",
                "sources":[{"issuer":"AEMET","state":"current","asOf":"\(from)","freshUntil":"\(until)"}],
                "warnings":[{"id":"\(marker)","issuer":"AEMET","event":"\(marker)",
                "effectiveAt":"\(from)","expiresAt":"\(until)"}]}
                """.utf8)
        }
    }
}

private final class ReleasedWarningsHTTP: WeatherHTTP, @unchecked Sendable {
    struct Call {
        let id: Int
        let request: (URL, [String: String])
    }

    private let lock = NSLock()
    private let weather: Data
    private let heldWeatherPath: String?
    private var calls: [Call] = []
    private var pending: [Int: CheckedContinuation<Data, any Error>] = [:]
    private var finished = false

    init(weather: Data = Data("{}".utf8), heldWeatherPath: String? = nil) {
        self.weather = weather
        self.heldWeatherPath = heldWeatherPath
    }

    func requests(to path: String) -> [Call] {
        lock.withLock { calls.filter { $0.request.0.path == path } }
    }

    func get(_ url: URL, headers: [String: String]) async throws -> Data {
        guard url.path == heldWeatherPath || url.path.hasSuffix("/kma/special") || url.path.hasSuffix("/warnings")
        else { return weather }
        // Intentionally wait for the test even when the caller's task is cancelled.
        return try await withCheckedThrowingContinuation { continuation in
            let waits = lock.withLock {
                guard !finished else { return false }
                let id = calls.count
                calls.append(Call(id: id, request: (url, headers)))
                pending[id] = continuation
                return true
            }
            if !waits { continuation.resume(throwing: CancellationError()) }
        }
    }

    func finish(_ call: Call, _ result: Result<Data, any Error>) -> Bool {
        guard let continuation = lock.withLock({ pending.removeValue(forKey: call.id) }) else { return false }
        continuation.resume(with: result)
        return true
    }

    func finishPending() {
        let continuations = lock.withLock {
            finished = true
            let remaining = Array(pending.values)
            pending.removeAll()
            return remaining
        }
        for continuation in continuations { continuation.resume(throwing: CancellationError()) }
    }
}
