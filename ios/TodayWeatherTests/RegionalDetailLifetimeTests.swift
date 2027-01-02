import Foundation
import SwiftUI
import Testing
import TWData
import TWModel
import TWStorage
@testable import TodayWeather

extension HostedShellTests {
    @MainActor
    struct RegionalDetailLifetimeTests {
        private static let products = ["warnings", "air-forecast", "pollen-forecast"]

        @Test(arguments: [true, false])
        func locationsKeepsTheLatestPendingDetails(releaseWhileAway: Bool) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.shell.select(.search)
            try await f.view.settle()
            #expect(f.shell.selected == .search)
            if releaseWhileAway {
                f.release(0)
                try await f.view.settle()
                #expect(f.shell.selected == .search)
            }
            f.shell.select(.forecast)
            if !releaseWhileAway {
                try await f.view.settle()
                f.release(0)
            }
            try await f.checkManualDetails()
            f.checkRequests(1)
            #expect(f.warningMessage == nil)
        }

        @Test(arguments: ["accepted", "offline", "reconnected"], [false, true])
        func disconnectKeepsMatchingDetails(mode: String, away: Bool) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            if mode == "accepted" {
                f.release(0)
                try await f.checkManualDetails()
                try #require(f.warningMessage != nil)
                print("REGIONAL_DETAIL_POSITIVE accepted before disconnect")
            }
            if away { f.shell.select(.search) }
            try await f.view.settle()
            f.regional.connectionChanged(online: false)
            if mode == "offline" { f.release(0) }
            try await f.view.settle()
            f.regional.connectionChanged(online: true)
            f.regional.connectionChanged(online: true)
            if mode == "reconnected" { f.release(0) }
            try await f.view.settle()
            #expect(f.shell.selected == (away ? .search : .forecast))
            #expect(f.regional.sheet == nil)
            #expect(f.warningMessage == nil)
            if away { f.shell.select(.forecast) }
            try await f.checkManualDetails()
            #expect(f.warningMessage == nil)
            f.checkRequests(1)
        }

        @Test func aRevokedReplacementKeepsItsOwnBulletin() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            #expect(f.warningMessage == original)

            f.release(1, wind: "R2 Independent wind bulletin")
            try #require(await AirLiveTests.wait(2) {
                f.regional.additionalWarnings.map(\.event) == ["R2 Independent wind bulletin"]
            }, "\(f.http.trace)")
            #expect(f.warningMessage == original)
            let presenter = CapturedShare()
            WeatherShare(presenter: presenter).share(from: f.screens)
            #expect(presenter.message?.contains(original) == true)
            #expect(presenter.message?.contains("R2 Independent wind bulletin") == false)
            try await f.open("regional-warning", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Strong wind") })
            #expect(!f.labels.contains { $0.contains("R2 Independent wind bulletin") })
            try await f.closeSheet()
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Strong wind") })
            try #require(await AirLiveTests.wait(3) {
                f.view.element("regional-warning-additional-bulletin") != nil &&
                f.labels.contains { $0.contains("R2 Independent wind bulletin") }
            }, "\(f.labels)")
            try await f.closeSheet()
            f.checkRequests(2)
        }
        @Test(arguments: ["clear", "unavailable", "failure"])
        func latestRevokedResponseClearsOnlyOnAuthority(_ result: String) async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.regional.connectionChanged(online: false)
            f.release(0)
            try await f.checkManualDetails()
            f.regional.connectionChanged(online: true)
            #expect(f.warningMessage == nil)

            f.screens.handle(.resume)
            try await f.calls(2)
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            f.release(1, result: result)
            try await f.view.settle()
            #expect(f.regional.forecast?.hasWarning == (result != "clear"))
            #expect(f.regional.forecast?.pollen != nil)
            #expect(f.regional.forecast?.airHours.count == 1)
            #expect(f.warningMessage == nil)
            f.checkRequests(2)
        }

        @Test func newerAcceptedBulletinSurvivesAnOlderEmptyCompletion() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.screens.handle(.resume)
            try await f.calls(2)
            f.release(1, wind: "Replacement wind")
            try await f.checkManualDetails()
            let accepted = try #require(f.warningMessage)
            f.release(0, result: "clear")
            try await f.view.settle()
            #expect(f.warningMessage == accepted)
            #expect(f.regional.forecast?.warnings.first?.event == "Replacement wind")
            #expect(f.http.count("warnings") == 2)
            #expect(f.http.trace.contains("cancel\twarnings\t0"))
            #expect(f.http.count("weather") == 0)
        }

        @Test func offlineDetailExpiresAtTheOriginalDeadlines() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.regional.connectionChanged(online: false)
            f.release(0)
            try await f.checkManualDetails()
            f.regional.connectionChanged(online: true)
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            let expiry = f.time.addingTimeInterval(2400)
            f.clock.advance(to: expiry.addingTimeInterval(-0.001))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.hasWarning == true)
            f.clock.advance(to: expiry)
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.hasWarning == false)
            #expect(f.regional.sheet == nil)
            #expect(f.regional.forecast?.airHours.count == 1)
            f.clock.advance(to: f.time.addingTimeInterval(3600))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.airHours.isEmpty == true)
            #expect(f.regional.forecast?.pollen != nil)
            f.clock.advance(to: f.time.addingTimeInterval(86400))
            f.regional.synchronize(active: true)
            #expect(f.regional.forecast?.pollen == nil)
            #expect(f.warningMessage == nil)
            f.checkRequests(1)
        }

        @Test func anUnknownCountryCanReadAnOriginalBulletinWithoutAReceipt() async throws {
            let f = try await Fixture(knownCountry: false)
            defer { f.close() }
            try #require(await AirLiveTests.wait(3) { f.http.isHeld("warnings", 0) })
            f.http.release("warnings", 0, RegionalWeatherTests.warning(f.time, expires: 2400))
            try #require(await AirLiveTests.wait(2) { f.regional.forecast?.hasWarning == true })
            f.shell.select(.search)
            try await f.view.settle()
            f.shell.select(.forecast)
            try await f.view.settle()
            #expect(f.regional.forecast?.country == nil)
            #expect(f.regional.forecast?.hasWarning == true)
            #expect(f.warningMessage == nil)
            #expect(!f.regional.showsWarningMarkers)
            #expect(f.http.count("warnings") == 1)
            #expect(f.http.count("weather") == 0)
        }

        @Test func unusableReplacementsCannotOverwriteMatchingDetails() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            let wrong = String(decoding: RegionalWeatherTests.warning(f.time, expires: 2400), as: UTF8.self)
                .replacingOccurrences(of: "\"country\":\"ES\"", with: "\"country\":\"FR\"")
                .replacingOccurrences(of: "Strong wind", with: "Wrong country")
            let wrongPollen = String(decoding: RegionalWeatherTests.pollen(f.time), as: UTF8.self)
                .replacingOccurrences(of: "\"region\":\"ES\"", with: "\"region\":\"FR\"")
            var unusableAir = try #require(JSONSerialization.jsonObject(with: RegionalWeatherTests.air(f.time)) as? [String: Any])
            let rows = try #require(unusableAir["rows"] as? [[String: Any]])
            unusableAir["rows"] = rows.compactMap { row in row["at"].map { ["at": $0] } }
            f.http.release("warnings", 1, Data(wrong.utf8))
            f.http.release("air-forecast", 1, try JSONSerialization.data(withJSONObject: unusableAir))
            f.http.release("pollen-forecast", 1, Data(wrongPollen.utf8))
            try await f.view.settle()
            #expect(f.warningMessage == original)
            #expect(f.regional.additionalWarnings.isEmpty)
            #expect(f.regional.forecast?.warnings.first?.event == "Strong wind")
            #expect(f.regional.forecast?.airHours.count == 1)
            #expect(f.regional.forecast?.pollen?.region == "ES")
            f.checkRequests(2)
        }

        @Test(arguments: [true, false])
        func reusedReadingsKeepTheAcceptedPayload(releaseWhileAway: Bool) async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            try await f.checkAir(credit: "OpenWeather", value: "36", rejectedCredit: "Air revision two")
            try await f.checkPollen(credit: "CAMS", value: "142.5", rejectedCredit: "Pollen revision two")
            let share = CapturedShare()
            WeatherShare(presenter: share).share(from: f.screens)
            let original = try #require(share.message)
            f.screens.handle(.resume)
            try await f.calls(2)
            try await f.visitLocations()
            if releaseWhileAway {
                try f.releaseDifferentReadings()
                try await f.view.settle()
            }
            try await f.returnToForecast()
            if !releaseWhileAway {
                try f.releaseDifferentReadings()
                try await f.view.settle()
            }
            WeatherShare(presenter: share).share(from: f.screens)
            #expect(share.message == original)
            f.checkRequests(2)
            try await f.checkAir(credit: "OpenWeather", value: "36", rejectedCredit: "Air revision two")
            try await f.checkPollen(credit: "CAMS", value: "142.5", rejectedCredit: "Pollen revision two")
            f.regional.connectionChanged(online: false)
            try await f.view.settle()
            try await f.checkAir(credit: "Air revision two", value: "11", rejectedCredit: "OpenWeather")
            try await f.checkPollen(credit: "Pollen revision two", value: "23.5", rejectedCredit: "CAMS")
            f.checkRequests(2)
        }

        @Test func readableReplacementCanStayIneligibleDuringAnActiveVisit() async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0, result: "failure", releaseReadings: false)
            try f.releaseLowAir(0, point: 900, explicitExpiry: nil)
            f.http.release("pollen-forecast", 0, RegionalWeatherTests.pollen(f.time))
            let message = try await f.acceptedPollenMessage()
            let share = CapturedShare()
            WeatherShare(presenter: share).share(from: f.screens)
            #expect(share.message?.contains(message) == true)
            f.screens.handle(.resume)
            try await f.calls(2)
            try f.releaseDifferentReadings(ineligibleUntilLater: true)
            try await f.view.settle()
            #expect(f.regional.forecast?.air?.attribution == "Low air revision one")
            #expect(try await f.acceptedPollenMessage() == message)
            try await f.checkPollen(credit: "CAMS", value: "142.5", rejectedCredit: "Pollen revision two")
            f.regional.connectionChanged(online: false)
            try await f.view.settle()
            #expect(f.regional.forecast?.air?.attribution == "Air revision two")
            try await f.checkPollen(credit: "Pollen revision two", value: "23.5", rejectedCredit: "CAMS")
            WeatherShare(presenter: share).share(from: f.screens)
            #expect(share.message?.contains(message) == false)
            f.checkRequests(2)
        }

        @Test func changingWeatherGenerationRejectsReadingsWithoutResettingTheRequestKey() async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let session = f.screens.session
            let place = try #require(session.selected)
            let previous = try #require(session.repository.regionalEntry(place))
            f.screens.handle(.resume)
            try await f.calls(2)
            await session.refresh()
            try await f.view.settle()
            let current = try #require(session.repository.regionalEntry(place))
            #expect(current.loadedAt == previous.loadedAt, "The frozen clock must preserve the load timestamp")
            #expect(current.selectionEvidence?.generation != previous.selectionEvidence?.generation)
            try f.releaseDifferentReadings()
            try await f.view.settle()
            #expect(f.regional.forecast?.air == nil)
            #expect(f.regional.forecast?.pollen == nil)
            #expect(f.regional.hasWarningDetails)
            f.checkRequests(2, weather: 1)
        }

        @Test(arguments: [false, true])
        func revokedClearKeepsTheOriginalAcceptedReceipt(deliverAfterReturn: Bool) async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            try await f.visitLocations()
            if deliverAfterReturn { try await f.returnToForecast() }
            f.release(1, result: "clear")
            try await f.view.settle()
            if !deliverAfterReturn { try await f.returnToForecast() }
            #expect(f.warningMessage == original)
            #expect(f.regional.additionalWarnings.isEmpty)
            try await f.open("regional-warning", detail: "regional-warning-sheet")
            #expect(f.warningSheetLabels.contains { $0.contains("Strong wind") })
            f.checkRequests(2)
        }

        @Test func authoritativeEmptyAfterDisconnectClosesTheOpenOriginalAction() async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0, expiry: 123)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            try await f.open("regional-warning", detail: "regional-warning-sheet")
            #expect(f.warningSheetLabels.contains { $0 == "Strong wind" })
            let beforeDismiss = f.regional.sheetDismissals
            f.screens.handle(.resume)
            try await f.calls(2)
            f.regional.connectionChanged(online: false)
            try await f.view.settle()
            #expect(f.warningMessage == nil)
            #expect(f.regional.sheet == .warnings)
            #expect(f.warningSheetLabels.contains { $0 == "Strong wind" })

            f.release(1, result: "clear")
            try #require(await AirLiveTests.wait(3) {
                f.regional.sheetDismissals == beforeDismiss + 1 &&
                f.view.element("regional-sheet-close") == nil &&
                f.view.element("regional-warning-sheet") == nil
            }, "The presented sheet and its Close control must leave the active hierarchy")
            try await f.view.settle()
            #expect(f.regional.sheet == nil)
            #expect(!f.regional.hasWarningDetails)
            #expect(f.view.element("regional-warning-list") == nil)
            #expect(f.view.element("regional-warning-source") == nil)
            #expect(!f.labels.contains(original))
            f.regional.connectionChanged(online: true)
            try await f.view.settle()
            #expect(f.view.element("regional-warning") == nil)
            #expect(f.view.element("regional-warning-sheet") == nil)
            f.checkRequests(2)
        }

        @Test(arguments: [true, false], ["a-before", "r2-before", "a-after", "r2-after"])
        func offlineWarningSheetsKeepTheirOriginalBulletins(action: Bool, order: String) async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            let firstIsA = order.hasPrefix("a-")
            let releaseBeforeDisconnect = order.hasSuffix("-before")
            let expiryA: TimeInterval = firstIsA ? 123 : 246
            let expiryR2: TimeInterval = firstIsA ? 246 : 123
            let later = "R2 coastal rain bulletin"
            try await f.calls(1)
            f.release(0, expiry: expiryA)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            f.screens.handle(.resume)
            try await f.calls(2)
            try await f.visitLocations()
            try await f.returnToForecast()
            if releaseBeforeDisconnect {
                f.release(1, wind: later, expiry: expiryR2)
                try #require(await AirLiveTests.wait(2) { f.regional.additionalWarnings.first?.event == later })
            }
            #expect(f.warningMessage == original)
            try await f.open(action ? "regional-warning" : "regional-warning-list", detail: "regional-warning-sheet")
            try await f.view.settle()
            #expect(f.labels.contains { $0.contains("Strong wind") })
            #expect(f.labels.contains { $0.contains(later) } == (!action && releaseBeforeDisconnect))
            f.regional.connectionChanged(online: false)
            if !releaseBeforeDisconnect { f.release(1, wind: later, expiry: expiryR2) }
            try await f.view.settle()
            f.checkRequests(2)
            #expect(f.warningMessage == nil)
            #expect(!f.regional.showsWarningMarkers)
            #expect(f.labels.contains { $0.contains("Strong wind") }, "The still-valid original bulletin must remain readable")
            #expect(f.labels.contains { $0.contains(later) } != action, "An open accepted action may not display R2")
            let share = CapturedShare()
            WeatherShare(presenter: share).share(from: f.screens)
            #expect(share.message?.contains(original) == false)
            #expect(share.message?.contains(later) == false)
            await f.advance(by: 122.999)
            #expect(f.regional.sheet == (action ? .warnings : .warningList))
            await f.advance(by: 123)
            if action && firstIsA {
                #expect(f.regional.sheet == nil)
                try #require(await AirLiveTests.wait(3) { f.view.element("regional-sheet-close") == nil })
                try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            }
            #expect(f.labels.contains { $0.contains(firstIsA ? later : "Strong wind") })
            #expect(!f.labels.contains { $0.contains(firstIsA ? "Strong wind" : later) })
            await f.advance(by: 246)
            #expect(f.regional.sheet == nil)
            #expect(!f.regional.hasWarningDetails)
            f.checkRequests(2)
        }

        @Test(arguments: ["reissue", "different", "clear", "revoked"])
        func resumeUpdatesAnOpenActionOnlyWithAcceptedAuthority(_ outcome: String) async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0, expiry: 123)
            try await f.checkManualDetails()
            let original = try #require(f.warningMessage)
            var links: [URL] = []
            f.screens.openURL = { links.append($0) }
            try await f.open("regional-warning", detail: "regional-warning-sheet")
            try f.view.tap("regional-warning-source")
            #expect(links.count == 1)
            #expect(links.last?.query == nil)
            let dismissals = f.regional.sheetDismissals
            f.screens.handle(.resume)
            try await f.calls(2)
            if outcome == "revoked" {
                f.regional.connectionChanged(online: false)
                try await f.view.settle()
            }
            let replacement = "R2 coastal rain bulletin"
            try f.releaseWarningRevision(1, event: replacement, outcome: outcome)
            try await f.view.settle()
            let share = CapturedShare()
            WeatherShare(presenter: share).share(from: f.screens)
            if outcome == "clear" {
                #expect(f.regional.sheet == nil)
                #expect(!f.regional.hasWarningDetails)
                #expect(f.warningMessage == nil)
                #expect(share.message?.contains(original) == false)
                try #require(await AirLiveTests.wait(3) { f.regional.sheetDismissals == dismissals + 1 })
            } else {
                let accepted = outcome != "revoked"
                #expect(f.regional.sheet == .warnings)
                #expect(f.regional.sheetDismissals == dismissals)
                #expect(f.warningSheetLabels.contains { $0.contains(replacement) } == accepted, "\(f.labels)")
                #expect(f.warningSheetLabels.contains { $0.contains("Strong wind") } != accepted, "\(f.labels)")
                try f.view.tap("regional-warning-source")
                #expect(links.count == 2)
                #expect(links.last?.query == (accepted ? "edition=2" : nil))
                #expect(f.regional.showsWarningMarkers == accepted)
                #expect(share.message?.contains(replacement) == accepted)
            }
            f.checkRequests(2)
        }

        @Test(arguments: [true, false])
        func lowAirSwitchesAtScheduledAuthorityBoundary(earlyExpiry: Bool) async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            let point: TimeInterval = 123
            let authority: TimeInterval = earlyExpiry ? 113 : point
            try await f.calls(1)
            f.release(0, releaseReadings: false)
            try f.releaseLowAir(0, point: point, explicitExpiry: earlyExpiry ? authority : nil)
            f.http.release("pollen-forecast", 0, RegionalWeatherTests.pollen(f.time))
            try await f.checkManualDetails()
            #expect(f.regional.presentation?.messages.contains { $0.action == "air" } == false)
            f.screens.handle(.resume)
            try await f.calls(2)
            try await f.visitLocations()
            try await f.returnToForecast()
            try f.releaseDifferentReadings()
            try await f.view.settle()
            try #require(await AirLiveTests.wait(1) {
                f.clock.nextWake == f.time.addingTimeInterval(authority)
            }, "A needs an independent scheduled wake for its detail and selection boundary")
            await f.advance(by: authority - 0.001)
            #expect(f.regional.forecast?.air?.attribution == "Low air revision one")
            #expect(f.regional.forecast?.airHours.first?.at == f.time.addingTimeInterval(point))
            #expect(f.view.element("forecast-compact-air")?.accessibilityLabel?.contains("Low air revision one") == true)
            await f.advance(by: authority)
            #expect(f.regional.forecast?.air?.attribution == (earlyExpiry ? "Air revision two" : "Low air revision one"))
            if !earlyExpiry {
                #expect(f.regional.forecast?.airHours.isEmpty == true)
                #expect(f.view.element("forecast-compact-air") == nil)
                try #require(await AirLiveTests.wait(1) {
                    f.clock.nextWake == f.time.addingTimeInterval(point + 0.001)
                }, "The future-row and inclusive fact rules change at different instants")
            }
            await f.advance(by: authority + 0.001)
            #expect(f.regional.forecast?.air?.attribution == "Air revision two")
            #expect(f.view.element("forecast-compact-air")?.accessibilityLabel?.contains("Air revision two") == true)
            f.checkRequests(2)
        }


        @Test(arguments: ["en-US", "en-KR"], [false, true])
        func explicitAirAdvertisesOnlyItsMatchingOperation(language: String, leaveEarly: Bool) async throws {
            let f = try await Fixture(language: language)
            defer { f.close() }
            try await f.calls(1)
            f.screens.openLinkTab(.air, pollutant: "pm25")
            let fourthTab = language == "en-KR"
            #expect(f.screens.session.selected?.name == "Madrid")
            #expect(f.screens.regional.hasExplicitAir)
            try #require(await AirLiveTests.wait(3) { f.view.element("regional-air-loading") != nil })
            #expect(f.view.element("regional-air-unavailable") == nil)
            #expect(f.regional.sheet == (fourthTab ? nil : .air))
            if leaveEarly {
                if fourthTab { f.screens.airWeatherTapped() }
                else { try await f.closeSheet() }
            }
            f.http.release("air-forecast", 0, Data())
            if leaveEarly {
                try await f.view.settle()
                #expect(!f.regional.hasExplicitAir)
                #expect(f.view.element("regional-air-unavailable") == nil)
                #expect(f.regional.sheet == nil)
            } else {
                try #require(await AirLiveTests.wait(3) { f.view.element("regional-air-unavailable") != nil })
                #expect(f.view.element("regional-air-unavailable")?.accessibilityLabel?.contains("PM2.5") == true)
            }
            f.release(0, releaseReadings: false)
            f.http.release("pollen-forecast", 0, RegionalWeatherTests.pollen(f.time))
            f.checkRequests(1)
        }

        @Test
        func latestManualEnvelopeCannotHideStillFutureOriginalAir() async throws {
            let f = try await Fixture(language: "en-US")
            defer { f.close() }
            try await f.calls(1)
            f.release(0, releaseReadings: false)
            try f.releaseLowAir(0, point: 600, explicitExpiry: 900)
            f.http.release("pollen-forecast", 0, RegionalWeatherTests.pollen(f.time))
            try await f.checkManualDetails()
            f.screens.handle(.resume)
            try await f.calls(2)
            try await f.visitLocations()
            try await f.returnToForecast()
            f.release(1, releaseReadings: false)
            try f.releaseLowAir(1, point: 120, explicitExpiry: 800)
            f.http.release("pollen-forecast", 1, RegionalWeatherTests.pollen(f.time))
            // Withdrawal of promotion exposes the newer, successfully decoded manual response.
            f.regional.connectionChanged(online: false)
            try #require(await AirLiveTests.wait(3) {
                f.regional.forecast?.airHours.first?.at == f.time.addingTimeInterval(120)
            }, "R2 must be readable before its last future point expires")
            f.regional.openAir(pollutant: "pm25")
            await f.advance(by: 120.001)
            #expect(f.regional.forecast?.airHours.first?.at == f.time.addingTimeInterval(600))
            #expect(f.view.element("regional-air-sheet") != nil)
            f.checkRequests(2)
        }

        @Test(arguments: ["foreign", "mixed", "mixed-clear"])
        func frenchManualDetailRequiresTheOriginalIssuer(_ variant: String) async throws {
            let f = try await Fixture(language: "en-US", country: "FR")
            defer { f.close() }
            try await f.calls(1)
            let french = try f.frenchWarnings(variant)
            f.http.release("warnings", 0, french)
            f.http.release("air-forecast", 0, Data())
            f.http.release("pollen-forecast", 0, Data())
            try await f.view.settle()
            #expect(!f.regional.hasWarningDetails)
            #expect(f.warningMessage == nil)
            f.screens.handle(.resume)
            try await f.calls(2)
            f.http.release("warnings", 1, try f.frenchWarnings("valid"))
            f.http.release("air-forecast", 1, Data())
            f.http.release("pollen-forecast", 1, Data())
            try #require(await AirLiveTests.wait(2) { f.regional.hasWarningDetails })
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Paris original hazard") })
            try await f.closeSheet()
            f.screens.handle(.resume)
            try await f.calls(3)
            f.http.release("warnings", 2, french)
            f.http.release("air-forecast", 2, Data())
            f.http.release("pollen-forecast", 2, Data())
            try await f.view.settle()
            #expect(f.regional.forecast?.warnings.map(\.event) == ["Paris original hazard"])
            #expect(f.regional.additionalWarnings.isEmpty)
            f.checkRequests(3)
        }

        @Test func countrylessSpanishBulletinIsManualOnly() async throws {
            let f = try await Fixture()
            defer { f.close() }
            try await f.calls(1)
            var body = try #require(JSONSerialization.jsonObject(
                with: RegionalWeatherTests.warning(f.time, expires: 2400)) as? [String: Any])
            var place = try #require(body["location"] as? [String: Any])
            place["country"] = nil
            body["location"] = place
            f.http.release("warnings", 0, try JSONSerialization.data(withJSONObject: body))
            f.http.release("air-forecast", 0, Data())
            f.http.release("pollen-forecast", 0, Data())
            try #require(await AirLiveTests.wait(2) { f.regional.hasWarningDetails })
            try await f.open("regional-warning-list", detail: "regional-warning-sheet")
            #expect(f.labels.contains { $0.contains("Strong wind") })
            #expect(f.warningMessage == nil)
            #expect(!f.regional.showsWarningMarkers)
            f.checkRequests(1)
        }

        @MainActor
        private final class CapturedShare: SharePresenting {
            var message: String?
            func present(_ message: String) { self.message = message }
        }

        @MainActor
        private struct Fixture {
            let time = Date(timeIntervalSince1970: 1_790_521_201)
            let http: HeldRegionalHTTP
            let clock: DetailClock
            let shell: ShellModel
            let screens: WeatherScreens
            let view: HostedView
            var regional: RegionalWeatherState { screens.regional }
            var labels: [String] { view.elements().compactMap(\.accessibilityLabel) }
            var warningSheetLabels: [String] {
                let close = view.element("regional-sheet-close")?.accessibilityLabel
                return Array(labels.prefix { $0 != close })
            }

            var warningMessage: String? { regional.presentation?.messages.first { $0.action == "warnings" }?.text }

            init(knownCountry: Bool = true, language: String = "es-ES", country: String = "ES") async throws {
                let name = country == "FR" ? "Paris" : "Madrid"
                let location = country == "FR" ? Location(lat: 48.86, long: 2.35) : Location(lat: 40.42, long: -3.70)
                let place = Place(currentPosition: false, disable: false, name: name, address: name,
                                  country: knownCountry ? country : nil, location: location)
                let holder = AppStateHolder(store: MemoryStore())
                let units = UnitSettings.defaults(region: "ES")
                holder.load(AppState(places: [.currentPositionPlaceholder, place], placeIndex: 1,
                                     units: units, settings: Settings(refreshInterval: "0"),
                                     cordovaExtras: JSONObject([("startVersion", 1)])))
                let size = CGSize(width: 393, height: 852)
                let shell = ShellModel(holder: holder, locale: ShellLocale(preferredLanguages: [language]), version: "test")
                let weather = RegionalWeatherTests.weather(time, country: country, air: true, dailyTemperatures: false)
                let localized = String(decoding: weather, as: UTF8.self)
                    .replacingOccurrences(of: "Europe\\/Madrid", with: country == "FR" ? "Europe\\/Paris" : "Europe\\/Madrid")
                let http = HeldRegionalHTTP(weather: Data(localized.utf8))
                let clock = DetailClock(time)
                let repository = WeatherRepository(baseURL: "https://offline-fixture.test", cacheDirectory: nil, http: http, clock: clock)
                if knownCountry {
                    _ = await repository.load(place, units: units, acceptLanguage: language, force: true)
                    let entry = try #require(repository.regionalEntry(place))
                    try #require(entry.isLive && entry.coordinateAirForecastAvailable && entry.coordinatePollenForecastAvailable)
                }
                http.resetTrace()
                let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { language }, clock: clock)
                let screens = WeatherScreens(session: session, shell: shell, screenSize: size)
                screens.openURL = { _ in }
                self.http = http
                self.clock = clock
                self.shell = shell
                self.screens = screens
                view = try HostedView(ShellView(model: shell, content: screens.content)
                    .modifier(RegionalWeatherSheet(screens: screens)), size: size)
            }

            func calls(_ count: Int) async throws {
                try #require(await AirLiveTests.wait(4) {
                    products.allSatisfy { http.isHeld($0, count - 1) }
                }, "\(http.trace)")
            }

            func release(_ ordinal: Int, wind: String = "Strong wind", result: String = "valid",
                         expiry: TimeInterval = 2400, releaseReadings: Bool = true) {
                let warning = String(decoding: RegionalWeatherTests.warning(time, expires: expiry), as: UTF8.self)
                    .replacingOccurrences(of: "Strong wind", with: wind)
                let data: Data
                if result == "clear" || result == "unavailable", var body = (try? JSONSerialization.jsonObject(with: Data(warning.utf8))) as? [String: Any] {
                    body["warnings"] = []
                    if result == "unavailable", var sources = body["sources"] as? [[String: Any]] {
                        sources[0]["state"] = "unavailable"
                        body["sources"] = sources
                    }
                    data = (try? JSONSerialization.data(withJSONObject: body)) ?? Data()
                } else {
                    data = Data(warning.utf8)
                }
                http.release("warnings", ordinal, result == "failure" ? Data() : data)
                if releaseReadings {
                    http.release("air-forecast", ordinal, result == "valid" ? RegionalWeatherTests.air(time) : Data())
                    http.release("pollen-forecast", ordinal, result == "valid" ? RegionalWeatherTests.pollen(time) : Data())
                }
            }

            func releaseDifferentReadings(ineligibleUntilLater: Bool = false) throws {
                release(1, wind: "R2 Independent wind bulletin", releaseReadings: false)
                let retrieval = time.addingTimeInterval(ineligibleUntilLater ? 15 : -15)
                var air = try #require(JSONSerialization.jsonObject(
                    with: RegionalWeatherTests.air(retrieval, offsets: [1300])) as? [String: Any])
                air["attribution"] = "Air revision two"
                var rows = try #require(air["rows"] as? [[String: Any]])
                rows[0]["pollutants"] = ["pm25": 11]
                rows[0]["indexes"] = ["owm": 2]
                air["rows"] = rows
                http.release("air-forecast", 1, try JSONSerialization.data(withJSONObject: air))
                let pollen = String(decoding: RegionalWeatherTests.pollen(retrieval), as: UTF8.self)
                    .replacingOccurrences(of: "CAMS · CC BY 4.0", with: "Pollen revision two")
                    .replacingOccurrences(of: "BIRCH", with: "GRASS")
                    .replacingOccurrences(of: "142.5", with: "23.5")
                http.release("pollen-forecast", 1, Data(pollen.utf8))
            }

            func acceptedPollenMessage() async throws -> String {
                try #require(await AirLiveTests.wait(2) {
                    regional.presentation?.messages.contains { $0.id.hasPrefix("pollen:") } == true
                })
                return try #require(regional.presentation?.messages.first { $0.id.hasPrefix("pollen:") }?.text)
            }

            func releaseWarningRevision(_ ordinal: Int, event: String, outcome: String) throws {
                http.release("air-forecast", ordinal, Data())
                http.release("pollen-forecast", ordinal, Data())
                var body = try #require(JSONSerialization.jsonObject(
                    with: RegionalWeatherTests.warning(time, expires: 246)) as? [String: Any])
                var rows = try #require(body["warnings"] as? [[String: Any]])
                var sources = try #require(body["sources"] as? [[String: Any]])
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions.insert(.withFractionalSeconds)
                sources[0]["asOf"] = formatter.string(from: time.addingTimeInterval(-1200))
                body["sources"] = sources
                rows[0]["event"] = event
                rows[0]["description"] = "Coastal rain expected in the replacement bulletin."
                rows[0]["sourceUrl"] = "https://www.aemet.es/es/eltiempo/prediccion/avisos?edition=2"
                if outcome == "different" { rows[0]["id"] = "replacement" }
                body["warnings"] = outcome == "clear" ? [] : rows
                http.release("warnings", ordinal, try JSONSerialization.data(withJSONObject: body))
            }

            func releaseLowAir(_ ordinal: Int, point: TimeInterval, explicitExpiry: TimeInterval?) throws {
                var air = try #require(JSONSerialization.jsonObject(
                    with: RegionalWeatherTests.air(time, offsets: [point])) as? [String: Any])
                air["attribution"] = "Low air revision one"
                var rows = try #require(air["rows"] as? [[String: Any]])
                rows[0]["indexes"] = ["owm": 1]
                air["rows"] = rows
                if let explicitExpiry {
                    let formatter = ISO8601DateFormatter()
                    formatter.formatOptions.insert(.withFractionalSeconds)
                    air["expiresAt"] = formatter.string(from: time.addingTimeInterval(explicitExpiry))
                }
                http.release("air-forecast", ordinal, try JSONSerialization.data(withJSONObject: air))
            }

            func frenchWarnings(_ variant: String) throws -> Data {
                var body = try #require(JSONSerialization.jsonObject(
                    with: RegionalWeatherTests.warning(time, expires: 2400)) as? [String: Any])
                let sources = try #require(body["sources"] as? [[String: Any]])
                let warnings = try #require(body["warnings"] as? [[String: Any]])
                var source = try #require(sources.first)
                var warning = try #require(warnings.first)
                source["issuer"] = "meteo-france"
                warning["issuer"] = "meteo-france"
                warning["issuerLabel"] = "Météo-France"
                warning["event"] = "Paris original hazard"
                warning["severity"] = "Orange"
                warning["eventCode"] = "1"
                warning["area"] = ["type": "department", "code": "75"]
                warning["sourceUrl"] = "https://vigilance.meteofrance.fr/fr?bulletin=original"
                warning["onsetAt"] = warning["effectiveAt"]
                warning["endsAt"] = warning["expiresAt"]
                body["location"] = ["lat": 48.86, "lon": 2.35, "country": "FR"]
                body["sources"] = variant == "valid" ? [source] : variant == "foreign" ? sources : [source] + sources
                body["warnings"] = variant == "valid" ? [warning] : variant == "foreign" ? warnings :
                    variant == "mixed-clear" ? [] : [warning] + warnings
                return try JSONSerialization.data(withJSONObject: body)
            }

            func visitLocations() async throws {
                try view.tap("shell-tab-search")
                try await view.settle()
                try #require(shell.selected == .search)
            }

            func returnToForecast() async throws {
                try view.tap("shell-tab-forecast")
                try await view.settle()
                try #require(shell.selected == .forecast)
            }

            func checkAir(credit: String, value: String, rejectedCredit: String) async throws {
                let message = regional.presentation?.messages.first { $0.action == "air" && !$0.isRanked }
                try await open(message.map { "forecast-message-\($0.id)" } ?? "regional-inline-air",
                               detail: "regional-air-sheet")
                try await view.settle()
                #expect(labels.contains { $0.contains(credit) }, "\(labels)")
                #expect(!labels.contains { $0.contains(rejectedCredit) }, "\(labels)")
                #expect(view.element("regional-coordinate-air-row")?.accessibilityLabel?
                    .contains("PM2.5 · \(value) µg/m³") == true)
                try await closeSheet()
            }

            func checkPollen(credit: String, value: String, rejectedCredit: String) async throws {
                try view.tap("shell-tab-dailyforecast")
                _ = try await view.visibleElement("forecast-date-list")
                try view.tap("forecast-date-list")
                let forecast = try #require(regional.forecast)
                let day = try #require(forecast.weather.dayTable.first)
                let date = try #require(RegionalForecast.pointDate(day, zone: forecast.zone))
                try await open("forecast-date-choice-\(date.timeIntervalSince1970)", detail: "forecast-reading-sheet")
                try view.tap("regional-daily-pollen")
                try await view.settle()
                #expect(labels.contains { $0.contains(credit) }, "\(labels)")
                #expect(!labels.contains { $0.contains(rejectedCredit) }, "\(labels)")
                #expect(labels.contains { $0.contains(value) }, "\(labels)")
                try await closeSheet()
                try await returnToForecast()
            }

            func advance(by seconds: TimeInterval) async {
                clock.advance(to: time.addingTimeInterval(seconds))
                try? await view.settle()
            }

            func checkManualDetails() async throws {
                try #require(await AirLiveTests.wait(2) {
                    regional.forecast?.hasWarning == true &&
                    regional.forecast?.airHours.count == 1 && regional.forecast?.pollen != nil
                }, "warning=\(regional.forecast?.hasWarning as Any) air=\(regional.forecast?.airHours.count as Any) pollen=\(regional.forecast?.pollen != nil) \(http.trace)")
                try await open("regional-warning-list", detail: "regional-warning-sheet")
                try await closeSheet()
            }

            func open(_ id: String, detail: String) async throws {
                _ = try await view.visibleElement(id)
                try view.tap(id)
                try #require(await AirLiveTests.wait(3) { view.element(detail) != nil }, "\(id): \(labels)")
            }

            func closeSheet() async throws {
                try view.tap("regional-sheet-close")
                try #require(await AirLiveTests.wait(3) { view.element("regional-sheet-close") == nil })
            }

            func checkRequests(_ count: Int, weather: Int = 0) {
                Attachment.record(Data(http.trace.joined(separator: "\n").utf8), named: "regional-request-trace.tsv")
                #expect(products.allSatisfy { http.count($0) == count }, "\(http.trace)")
                #expect(http.count("weather") == weather, "\(http.trace)")
                #expect(!http.trace.contains { $0.hasPrefix("cancel\t") }, "\(http.trace)")
            }

            func close() {
                print("REGIONAL_DETAIL_TRACE\n" + http.trace.joined(separator: "\n"))
                view.close()
                http.finish()
            }
        }
    }
}

private final class DetailClock: AppClock, @unchecked Sendable {
    private let lock = NSLock()
    private var value: Date
    private var waiters: [UUID: (deadline: Date, continuation: CheckedContinuation<Void, any Error>)] = [:]

    init(_ now: Date) { value = now }
    var now: Date { lock.withLock { value } }
    var nextWake: Date? { lock.withLock { waiters.values.map(\.deadline).min() } }

    func advance(to date: Date) {
        let ready = lock.withLock {
            value = date
            let due = waiters.filter { $0.value.deadline.timeIntervalSince(date) < 0.000_001 }
            for id in due.keys { waiters[id] = nil }
            return due.values.map(\.continuation)
        }
        for waiter in ready { waiter.resume() }
    }

    func sleep(for duration: Duration) async throws {
        let id = UUID()
        let parts = duration.components
        let seconds = Double(parts.seconds) + Double(parts.attoseconds) / 1e18
        let deadline = now.addingTimeInterval(seconds)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                let cancelled = lock.withLock {
                    guard !Task.isCancelled else { return true }
                    waiters[id] = (deadline, continuation)
                    return false
                }
                if cancelled { continuation.resume(throwing: CancellationError()) }
            }
        } onCancel: {
            let waiter = self.lock.withLock { self.waiters.removeValue(forKey: id) }
            waiter?.continuation.resume(throwing: CancellationError())
        }
    }
}

private final class HeldRegionalHTTP: WeatherHTTP, @unchecked Sendable {
    private let lock = NSLock()
    private let weather: Data
    private var counts: [String: Int] = [:]
    private var events: [String] = []
    private var pending: [String: CheckedContinuation<Data, any Error>] = [:]
    private var finished = false

    init(weather: Data) { self.weather = weather }
    var trace: [String] { lock.withLock { events } }
    func count(_ product: String) -> Int { lock.withLock { counts[product, default: 0] } }

    func isHeld(_ product: String, _ ordinal: Int) -> Bool {
        lock.withLock { pending["\(product)\t\(ordinal)"] != nil }
    }

    func resetTrace() {
        lock.withLock {
            counts.removeAll()
            events.removeAll()
        }
    }

    func get(_ url: URL, headers: [String: String]) async throws -> Data {
        let endpoint = url.lastPathComponent
        let held = ["warnings", "air-forecast", "pollen-forecast"].contains(endpoint)
        let product = held ? endpoint : "weather"
        let id = lock.withLock {
            let id = "\(product)\t\(counts[product, default: 0])"
            counts[product, default: 0] += 1
            events.append("start\t\(id)\t\(url.path)\t\(url.query ?? "")\t\(headers["Accept-Language"] ?? "")")
            return id
        }
        guard held else { return weather }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let waiting = lock.withLock {
                    guard !finished else { return false }
                    pending[id] = continuation
                    return true
                }
                if !waiting { continuation.resume(throwing: CancellationError()) }
            }
        } onCancel: {
            self.lock.withLock { self.events.append("cancel\t\(id)") }
        }
    }

    func release(_ product: String, _ ordinal: Int, _ data: Data) {
        let id = "\(product)\t\(ordinal)"
        let continuation = lock.withLock {
            guard let continuation = pending.removeValue(forKey: id) else { return nil as CheckedContinuation<Data, any Error>? }
            events.append("release\t\(id)")
            return continuation
        }
        continuation?.resume(returning: data)
    }

    func finish() {
        let remaining = lock.withLock {
            finished = true
            let remaining = Array(pending.values)
            pending.removeAll()
            return remaining
        }
        for continuation in remaining { continuation.resume(throwing: CancellationError()) }
    }
}
