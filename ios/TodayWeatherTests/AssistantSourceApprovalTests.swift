#if DEBUG && TW_WEATHER_ASSISTANT && targetEnvironment(simulator)
import AppIntents
import XCTest
import TWDomain
@testable import TodayWeather

@MainActor
final class AssistantSourceApprovalTests: XCTestCase {
    private actor Reads {
        private(set) var count = 0
        func record() { count += 1 }
    }

    func testRegistrationAloneNeverStartsWeatherTransport() async {
        let reads = Reads()
        let fixes = Reads()
        let runtime = AssistantRuntime(protected: { true }, active: { false }, restore: { nil },
            zone: { _ in nil }, authorizedLocation: { true }, locate: {
                await fixes.record()
                return nil
            },
            read: { _, _, _, _ in
                await reads.record()
                throw AssistantReason.offline
            }, preferredLanguages: { ["en"] })
        let place = AssistantPlaceInput.publicName("Seoul", country: nil, locality: nil)
        let reply = await runtime.run(.init(.weather), places: [place], time: .now)
        XCTAssertEqual(reply.status, .unavailable)
        XCTAssertTrue(reply.dialog.contains(AssistantPresentation(languages: ["en"]).reason(.approvalMissing)))
        let count = await reads.count
        XCTAssertEqual(count, 0)
        let current = await runtime.run(.init(.weather), places: [.current], time: .now)
        XCTAssertTrue(current.dialog.contains(AssistantPresentation(languages: ["en"]).reason(.approvalMissing)))
        let fixCount = await fixes.count
        XCTAssertEqual(fixCount, 0)
        let resolve = await runtime.run(.init(.resolve), places: [place], time: .now)
        XCTAssertEqual(resolve.status, .ok)
    }

    func testOnlyTheApprovedPrimarySourceReachesTheReader() async {
        let reads = Reads()
        let runtime = AssistantRuntime(protected: { true }, active: { false }, restore: { nil },
            zone: { _ in nil }, authorizedLocation: { false }, locate: { nil },
            read: { _, _, _, approvals in
                XCTAssertEqual(approvals, ["VC"])
                await reads.record()
                throw AssistantReason.offline
            }, preferredLanguages: { ["en"] }, approvedSources: ["VC"])
        let format = AssistantPresentation(languages: ["en"])
        let domestic = await runtime.run(.init(.weather), places: [.publicName("Seoul", country: nil, locality: nil)], time: .now)
        XCTAssertTrue(domestic.dialog.contains(format.reason(.approvalMissing)))
        let overseas = await runtime.run(.init(.weather), places: [.publicName("New York", country: nil, locality: nil)], time: .now)
        XCTAssertTrue(overseas.dialog.contains(format.reason(.offline)))
        let count = await reads.count
        XCTAssertEqual(count, 1)
        XCTAssertFalse(AssistantWeatherTransport.permitsPrimary(country: nil, approvedSources: ["VC"]))
        XCTAssertTrue(AssistantWeatherTransport.permitsPrimary(country: nil, approvedSources: ["VC", "KMA"]))
    }

    #if !TW_WEATHER_ASSISTANT_FIXTURES
    func testRealTransportBuildWithEmptyApprovalsAbstainsBeforeURLValidation() async throws {
        XCTAssertNil(Bundle.main.url(forResource: "AssistantSyntheticWeather", withExtension: "json"))
        let intent = WeatherReadIntent(operation: .briefing)
        intent.publicName = "Seoul"
        let reply = try await intent.perform()
        let text = try XCTUnwrap(reply.value)
        let format = AssistantPresentation(languages: Locale.preferredLanguages)
        XCTAssertTrue(text.contains(format.reason(.approvalMissing)))
        XCTAssertFalse(text.contains(format.reason(.offline)))
    }

    func testDirectWeatherTransportAlsoRequiresApproval() async {
        do {
            _ = try await AssistantWeatherTransport.load(point: .init(lat: 37.567, lon: 126.978, country: "KR"),
                query: .init(.weather), language: "en", approvedSources: [])
            XCTFail("Weather transport started without approval")
        } catch {
            XCTAssertEqual(error as? AssistantReason, .approvalMissing)
        }
    }
    #endif
}
#endif
