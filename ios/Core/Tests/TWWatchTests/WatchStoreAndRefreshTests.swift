import Foundation
import Testing
@testable import TWWatch

struct WatchStoreAndRefreshTests {
    private func makeIsolatedDefaults() -> (UserDefaults, String) {
        let suite = "net.wizardfactory.todayweather.watchtests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return (defaults, suite)
    }

    @Test func watchStoreAndRefreshIgnorePhoneVisitTimestampsCompletely() async throws {
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")

        // Missing visit, 119:59, exactly 120:00, and 6 days (144h) must behave identically.
        let phoneVisits: [Date?] = [
            nil,
            now.addingTimeInterval(-(120 * 3_600 - 60)), // 119:59
            now.addingTimeInterval(-(120 * 3_600)),      // 120:00
            now.addingTimeInterval(-(144 * 3_600)),      // 6 days
        ]

        var results: [WatchWeatherSnapshot] = []
        for visit in phoneVisits {
            let (defaults, suite) = makeIsolatedDefaults()
            defer { defaults.removePersistentDomain(forName: suite) }

            if let visit {
                defaults.set(visit, forKey: "nativeWidget.lastActive")
            }
            defaults.set(Data("phone-catalog".utf8), forKey: "nativeWidget.catalog")

            let store = WatchSnapshotStore(defaults: defaults)
            let transport = RecordingWatchTransport { request in
                let response = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: nil,
                    headerFields: nil
                )!
                return (seoulData, response)
            }
            let client = WatchWeatherClient(
                baseURL: "https://weather.example",
                transport: transport,
                preferredLanguages: ["ko-KR"]
            )
            let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })

            let snapshot = try #require(try await coordinator.refresh(
                selection: .currentLocation,
                coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
                units: .mobileDefault
            ))
            results.append(snapshot)

            // Stored snapshot is readable and matches identically.
            #expect(store.snapshot(for: "current") == snapshot)

            // iPhone widget keys were never altered or deleted.
            #expect(defaults.object(forKey: "nativeWidget.lastActive") as? Date == visit)
            #expect(defaults.data(forKey: "nativeWidget.catalog") == Data("phone-catalog".utf8))

            // Request used v000903, Accept-Language, and 10s timeout.
            let recorded = await transport.recordedRequests()
            #expect(recorded.count == 1)
            #expect(recorded[0].url?.absoluteString == "https://weather.example/weather/v000903/coord/37.56,126.98?temperatureUnit=C&windSpeedUnit=m/s&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airkorea&airForecastSource=kaq")
            #expect(recorded[0].value(forHTTPHeaderField: "Accept-Language") == "ko-KR,ko;q=0.9")
            #expect(recorded[0].timeoutInterval == 10)
        }

        // All four visit scenarios produced identical snapshots.
        #expect(results.count == 4)
        for snapshot in results.dropFirst() {
            #expect(snapshot == results[0])
        }
    }

    @Test func phoneSyncSeedsSavedPlacesAndUnitsWithoutOverridingWatchSelection() {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let busan = WatchPlaceSelection.saved(id: "busan", name: "부산", lat: 35.179, long: 129.075, address: "부산광역시")
        store.saveSelectedPlace(busan)

        let payload = WatchSettingsSyncPayload(
            updatedAt: Date(),
            units: WatchUnits(temperatureUnit: "F"),
            savedPlaces: [
                WatchSavedPlace(id: "seoul", name: "서울", lat: 37.56, long: 126.98, address: "서울특별시"),
                WatchSavedPlace(id: "busan", name: "부산", lat: 35.179, long: 129.075, address: "부산광역시"),
            ]
        )
        store.applyPhoneSync(payload)

        #expect(store.selectedPlace() == busan)
        #expect(store.savedPlaces().map(\.id) == ["seoul", "busan"])
        #expect(store.units().temperatureUnit == "F")
    }

    @Test func coordinatorDiscardsLateResponseAfterSelectionSwitch() async throws {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let imperialData = try WatchTestCorpus.readData("inputs/kma-seoul-imperial.json")

        let imperialUnits = WatchUnits(
            temperatureUnit: "F",
            windSpeedUnit: "mph",
            pressureUnit: "inHg",
            distanceUnit: "mi",
            precipitationUnit: "in",
            airUnit: "airnow"
        )

        let metricStarted = AsyncSignal()
        let metricReleased = AsyncSignal()
        let transport = RecordingWatchTransport { request in
            let url = request.url!
            let isMetric = url.absoluteString.contains("temperatureUnit=C")
            if isMetric {
                // The metric response arrives only after the imperial refresh finished.
                await metricStarted.signal()
                await metricReleased.wait()
            }
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (isMetric ? seoulData : imperialData, response)
        }

        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })

        let slowMetricTask = Task {
            try await coordinator.refresh(
                selection: .currentLocation,
                coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
                units: .mobileDefault
            )
        }
        #expect(await metricStarted.wait(atLeast: 1, within: .seconds(60)), "the metric request is in flight")

        // Switch units to F while metric request is still in flight.
        store.saveUnits(imperialUnits)
        let fastImperial = try #require(try await coordinator.refresh(
            selection: .currentLocation,
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            units: imperialUnits
        ))
        await metricReleased.signal()
        _ = try? await slowMetricTask.value

        // The late metric response must NOT overwrite the newer imperial snapshot in the store.
        let stored = try #require(store.snapshot(for: "current"))
        #expect(stored == fastImperial)
        #expect(stored.units.temperatureUnit == "F")
    }

    @Test func coordinatorCoalescesSimultaneousIdenticalRefreshes() async throws {
        let (defaults, suite) = makeIsolatedDefaults()
        defer { defaults.removePersistentDomain(forName: suite) }

        let store = WatchSnapshotStore(defaults: defaults)
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 0, minute: 45)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")

        let released = AsyncSignal()
        let transport = RecordingWatchTransport { request in
            await released.wait()
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
            return (seoulData, response)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })

        async let first = coordinator.refresh(
            selection: .currentLocation,
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            units: .mobileDefault
        )
        async let second = coordinator.refresh(
            selection: .currentLocation,
            coordinate: WatchCoordinate(lat: 37.56, long: 126.98),
            units: .mobileDefault
        )
        // Answer only once the second caller joined the first one's request.
        #expect(await TransportGate.waitUntil { await coordinator.joinedWaiterCount == 1 })
        await released.signal()
        let (s1, s2) = try await (first, second)
        #expect(s1 != nil)
        #expect(s1 == s2)
        let recorded = await transport.recordedRequests()
        #expect(recorded.count == 1)
    }
}
