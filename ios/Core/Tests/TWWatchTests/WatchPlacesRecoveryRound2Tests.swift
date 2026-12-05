import Foundation
import Testing
@testable import TWWatch

/// Slice D round-2 to round-4 review regressions (#3339, CODEX-D-1 … CODEX-D-11 except the phone-only
/// D-3/D-6 sender checks, which live in `WatchSharingTests`).
struct WatchPlacesRecoveryRound2Tests {
    private typealias F = WatchRecoveryFixture

    /// A transport that holds send `n` (from 1, up to `held`) until `released` has been signalled `n`
    /// times, and answers each send with `respond(n, request)`.
    private static func heldTransport(
        held: Int = 1,
        started: AsyncSignal,
        released: AsyncSignal,
        respond: @escaping @Sendable (Int, URLRequest) async throws -> (Data, URLResponse)
    ) -> RecordingWatchTransport {
        let counter = AsyncSignal()
        return RecordingWatchTransport { request in
            await counter.signal()
            let index = await counter.value
            await started.signal()
            if index <= held { await released.wait(atLeast: index) }
            return try await respond(index, request)
        }
    }

    /// Waits (bounded) until `signal` reached `target`, so a regression fails instead of hanging.
    private static func reached(_ signal: AsyncSignal, _ target: Int) async -> Bool {
        await TransportGate.waitUntil(limit: .seconds(5)) { await signal.value >= target }
    }

    private static func query(_ request: URLRequest) -> String {
        request.url?.absoluteString ?? ""
    }

    // MARK: CODEX-D-1

    @Test @MainActor func editingTheSelectedPlaceWhileItsRefreshIsInFlightFetchesTheNewRequestOnce() async throws {
        let (defaults, suite, lockURL) = F.isolated("d1-edit")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let started = AsyncSignal()
        let released = AsyncSignal()
        let transport = Self.heldTransport(started: started, released: released) { _, request in F.ok(seoulData, request) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)

        let pending = Task { await session.refresh() }
        await started.wait()
        // The phone moves the selected place while its request is in flight.
        let moved = WatchSavedPlace(id: "hapjeong", name: "합정동", lat: 37.5495, long: 126.9139, address: F.hapjeong.address)
        #expect(store.applyPhoneSync(F.catalog([moved], revision: 2)))
        #expect(session.selection == moved.selection)
        await released.signal()
        await pending.value

        let settled = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.snapshot != nil
        }
        #expect(settled, "a follow-up refresh loads the edited place")
        let requests = await transport.recordedRequests()
        #expect(requests.count == 2, "exactly one replacement request")
        #expect(Self.query(requests[1]).contains("37.5495"))
        #expect(session.snapshot?.selection == moved.selection)
        #expect(session.failure == nil)
        #expect(store.snapshot(for: "hapjeong")?.selection == moved.selection)
    }

    @Test @MainActor func aStandardChangeWhileARefreshIsInFlightFetchesTheNewStandardOnce() async throws {
        let (defaults, suite, lockURL) = F.isolated("d1-units")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let seoulPlace = WatchSavedPlace(id: "seoul", name: "회현동", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([seoulPlace], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let whoData = try WatchTestCorpus.readData("inputs/kma-seoul-who.json")
        let started = AsyncSignal()
        let released = AsyncSignal()
        let transport = Self.heldTransport(started: started, released: released) { _, request in
            F.ok(Self.query(request).contains("airUnit=airkorea_who") ? whoData : seoulData, request)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(seoulPlace.selection)

        let pending = Task { await session.refresh() }
        await started.wait()
        // Units and air standard of the `kma-seoul-who` fixture.
        let whoStandard = WatchUnits(windSpeedUnit: "bft", pressureUnit: "mb", airUnit: "airkorea_who")
        #expect(store.applyPhoneSync(F.catalog([seoulPlace], revision: 2, units: whoStandard)))
        await released.signal()
        await pending.value

        let settled = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.snapshot != nil
        }
        #expect(settled)
        let requests = await transport.recordedRequests()
        #expect(requests.count == 2)
        #expect(Self.query(requests[1]).contains("airUnit=airkorea_who"))
        #expect(session.snapshot?.units == whoStandard, "the airkorea response never applies")
        #expect(session.failure == nil)
    }

    @Test @MainActor func renamingTheSelectedPlaceTwiceWhileItsRequestIsHeldLoadsTheLatestName() async throws {
        let (defaults, suite, lockURL) = F.isolated("d1-names")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        func named(_ name: String) -> WatchSavedPlace {
            WatchSavedPlace(id: "p", name: name, lat: 37.56, long: 126.98, address: nil)
        }
        store.applyPhoneSync(F.catalog([named("Alpha")], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let started = AsyncSignal()
        let released = AsyncSignal()
        let transport = Self.heldTransport(started: started, released: released) { _, request in F.ok(seoulData, request) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(named("Alpha").selection)

        let pending = Task { await session.refresh() }
        await started.wait()
        // Same coordinates, so every request has the same URL; only the stored selection differs.
        #expect(store.applyPhoneSync(F.catalog([named("Beta")], revision: 2)))
        #expect(await Self.reached(started, 2), "Beta does not join Alpha's request")
        #expect(store.applyPhoneSync(F.catalog([named("Gamma")], revision: 3)))
        #expect(await Self.reached(started, 3), "Gamma does not join an older name's request")
        await released.signal()
        await pending.value

        let settled = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.snapshot?.selection == named("Gamma").selection
        }
        #expect(settled)
        #expect(await coordinator.joinedWaiterCount == 0)
        #expect(session.failure == nil)
        #expect(store.snapshot(for: "p")?.selection == named("Gamma").selection)
        #expect(await transport.recordedRequests().count == 3)
    }

    @Test func callerNeverJoinsAnInFlightRequestStoredUnderAnotherSelection() async throws {
        let (defaults, suite, lockURL) = F.isolated("d1-join")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let alpha = WatchSavedPlace(id: "p", name: "Alpha", lat: 37.56, long: 126.98, address: nil)
        let beta = WatchSavedPlace(id: "p", name: "Beta", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([alpha], revision: 1))
        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now }, sleep: gate.peerSleep)
        #expect(alpha.selection.requestIdentity(resolvedFix: nil, units: .mobileDefault)
            == beta.selection.requestIdentity(resolvedFix: nil, units: .mobileDefault))

        let first = Task { try await coordinator.refresh(selection: alpha.selection, coordinate: nil, units: .mobileDefault) }
        await gate.sendStarted.wait()
        #expect(store.applyPhoneSync(F.catalog([beta], revision: 2)))
        let second = Task {
            try await coordinator.refresh(selection: beta.selection, coordinate: nil, units: .mobileDefault, retryAfterPeerFailure: false)
        }
        #expect(await Self.reached(gate.sendStarted, 2), "Beta sends its own request at once")
        #expect(await coordinator.joinedWaiterCount == 0)
        #expect(await gate.peerPolls.value == 0, "it never waits on its own coordinator's lease")
        await gate.release()
        #expect(try await first.value == nil)
        #expect(try await second.value?.selection == beta.selection)
        #expect(store.snapshot(for: "p")?.selection == beta.selection)
    }

    // MARK: CODEX-D-2

    @Test func requestsTheStoreWouldRejectAreNeverSentWithoutAPeerLease() async throws {
        let (defaults, suite, lockURL) = F.isolated("d2-nolease")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let imperialData = try WatchTestCorpus.readData("inputs/kma-seoul-imperial.json")
        let transport = RecordingWatchTransport { F.ok(imperialData, $0) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let renamed = WatchSavedPlace(id: "hapjeong", name: "합정역", lat: F.hapjeong.lat, long: F.hapjeong.long, address: F.hapjeong.address)
        // The phone already removed Busan, renamed Hapjeong and switched units when a widget runs with
        // the state it read before.
        store.applyPhoneSync(F.catalog([renamed], revision: 1, units: F.imperial))

        for lease in [true, false] {
            #expect(try await coordinator.refresh(selection: F.busan.selection, coordinate: nil, units: F.imperial,
                                                  respectCrossProcessLease: lease, retryAfterPeerFailure: false) == nil)
            #expect(try await coordinator.refresh(selection: F.hapjeong.selection, coordinate: nil, units: F.imperial,
                                                  respectCrossProcessLease: lease, retryAfterPeerFailure: false) == nil)
            #expect(try await coordinator.refresh(selection: renamed.selection, coordinate: nil, units: .mobileDefault,
                                                  respectCrossProcessLease: lease, retryAfterPeerFailure: false) == nil)
        }
        #expect(await transport.recordedRequests().isEmpty, "removed, pre-edit and old-unit requests send nothing")
        #expect(!store.hasActiveInFlightLease(for: "busan", identity: F.busan.selection.requestIdentity(resolvedFix: nil, units: F.imperial), now: now))

        // Control: the current request is sent.
        #expect(try await coordinator.refresh(selection: renamed.selection, coordinate: nil, units: F.imperial)?.selection
            == renamed.selection)
        #expect(await transport.recordedRequests().count == 1)
    }

    @Test func peerWaiterNeverRequestsAPlaceDeletedOrSupersededWhileItWaited() async throws {
        let (defaults, suite, lockURL) = F.isolated("d2")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { F.ok(seoulData, $0) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let gate = TransportGate()
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now }, sleep: gate.peerSleep)

        // Deleted on the phone while another process holds the lease (app context 1).
        let hapjeong = F.hapjeong.selection
        let hapjeongIdentity = hapjeong.requestIdentity(resolvedFix: nil, units: .mobileDefault)
        guard case .acquired(let peerLease, _) = store.tryAcquireInFlightLease(for: "hapjeong", identity: hapjeongIdentity, now: now) else {
            Issue.record("peer lease not acquired")
            return
        }
        let deleted = Task {
            try await coordinator.refresh(selection: hapjeong, coordinate: nil, units: .mobileDefault, contextToken: 1)
        }
        await gate.peerPolls.wait(atLeast: 1)
        await coordinator.advanceContext(to: 2)
        #expect(store.applyPhoneSync(F.catalog([F.busan], revision: 2)))
        store.endInFlightLease(for: "hapjeong", token: peerLease)
        #expect(try await deleted.value == nil)
        #expect(await transport.recordedRequests().isEmpty, "no request after the deletion")

        // A context-free caller (widget) waiting on a place deleted meanwhile.
        let busan = F.busan.selection
        let busanIdentity = busan.requestIdentity(resolvedFix: nil, units: .mobileDefault)
        guard case .acquired(let busanLease, _) = store.tryAcquireInFlightLease(for: "busan", identity: busanIdentity, now: now) else {
            Issue.record("peer lease not acquired")
            return
        }
        let polls = await gate.peerPolls.value
        let widget = Task {
            try await coordinator.refresh(selection: busan, coordinate: nil, units: .mobileDefault)
        }
        await gate.peerPolls.wait(atLeast: polls + 1)
        #expect(store.applyPhoneSync(F.catalog([F.jeju], revision: 3)))
        store.endInFlightLease(for: "busan", token: busanLease)
        #expect(try await widget.value == nil)
        #expect(await transport.recordedRequests().isEmpty)

        // A superseded app context waiting on a place that is still listed.
        guard case .acquired(let jejuLease, _) = store.tryAcquireInFlightLease(
            for: "jeju", identity: F.jeju.selection.requestIdentity(resolvedFix: nil, units: .mobileDefault), now: now) else {
            Issue.record("peer lease not acquired")
            return
        }
        let jejuPolls = await gate.peerPolls.value
        let superseded = Task {
            try await coordinator.refresh(selection: F.jeju.selection, coordinate: nil, units: .mobileDefault, contextToken: 3)
        }
        await gate.peerPolls.wait(atLeast: jejuPolls + 1)
        await coordinator.advanceContext(to: 4)
        store.endInFlightLease(for: "jeju", token: jejuLease)
        #expect(try await superseded.value == nil)
        #expect(await transport.recordedRequests().isEmpty)

        // Control: a current waiter whose peer released without a snapshot still fetches once.
        guard case .acquired(let retryLease, _) = store.tryAcquireInFlightLease(
            for: "jeju", identity: F.jeju.selection.requestIdentity(resolvedFix: nil, units: .mobileDefault), now: now) else {
            Issue.record("peer lease not acquired")
            return
        }
        let retryPolls = await gate.peerPolls.value
        let current = Task {
            try await coordinator.refresh(selection: F.jeju.selection, coordinate: nil, units: .mobileDefault, contextToken: 4)
        }
        await gate.peerPolls.wait(atLeast: retryPolls + 1)
        store.endInFlightLease(for: "jeju", token: retryLease)
        #expect(try await current.value != nil)
        #expect(await transport.recordedRequests().count == 1)
    }

    // MARK: CODEX-D-10

    @Test func aLatePreEditRequestNeverDisturbsTheValidInFlightRequest() async throws {
        let (defaults, suite, lockURL) = F.isolated("d10")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        let alpha = WatchSavedPlace(id: "p", name: "Alpha", lat: 37.56, long: 126.98, address: nil)
        let gamma = WatchSavedPlace(id: "p", name: "Gamma", lat: 37.56, long: 126.98, address: nil)
        store.applyPhoneSync(F.catalog([gamma], revision: 2))
        let gate = TransportGate()
        let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now }, sleep: gate.peerSleep)

        let valid = Task {
            try await coordinator.refresh(selection: gamma.selection, coordinate: nil, units: .mobileDefault, contextToken: 3)
        }
        await gate.sendStarted.wait()
        // A caller that still holds the pre-edit selection (or old units) arrives late.
        #expect(try await coordinator.refresh(selection: alpha.selection, coordinate: nil, units: .mobileDefault,
                                              retryAfterPeerFailure: false) == nil)
        #expect(try await coordinator.refresh(selection: alpha.selection, coordinate: nil, units: .mobileDefault,
                                              contextToken: 4) == nil)
        #expect(try await coordinator.refresh(selection: gamma.selection, coordinate: nil, units: F.imperial) == nil)
        #expect(await coordinator.latestContextToken == 3, "a refused request does not supersede the valid context")
        #expect(await gate.peerPolls.value == 0)
        await gate.release()

        #expect(try await valid.value?.selection == gamma.selection, "the valid request still commits")
        #expect(store.snapshot(for: "p")?.selection == gamma.selection)
        #expect(await transport.recordedRequests().count == 1)
    }

    // MARK: CODEX-D-4

    @Test @MainActor func reconnectionDuringAFailingRequestRetriesOnceForTheSamePlaceAndMetric() async throws {
        let (defaults, suite, lockURL) = F.isolated("d4")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let started = AsyncSignal()
        let released = AsyncSignal()
        // The first request fails for lack of network; the retry succeeds.
        let transport = Self.heldTransport(started: started, released: released) { index, request in
            if index == 1 { throw URLError(.networkConnectionLost) }
            return F.ok(seoulData, request)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)
        session.navigationPath = [.air(primaryPollutant: .pm10)]

        let pending = Task { await session.refresh() }
        await started.wait()
        // The path is satisfied again before the request reports its failure.
        #expect(session.isRefreshing && session.failure == nil)
        #expect(session.handleConnectivityRestored())
        await released.signal()
        await pending.value

        let recovered = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.snapshot != nil
        }
        #expect(recovered)
        #expect(await transport.recordedRequests().count == 2)
        #expect(session.failure == nil)
        #expect(session.selection == F.hapjeong.selection)
        #expect(session.navigationPath == [.air(primaryPollutant: .pm10)])
    }

    @Test @MainActor func reconnectionRetryRunsOnceEvenIfItFailsAgainAndNotAfterASuccess() async throws {
        let (defaults, suite, lockURL) = F.isolated("d4-loop")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let started = AsyncSignal()
        let released = AsyncSignal()
        let online = Connectivity(online: false)
        let transport = Self.heldTransport(held: 4, started: started, released: released) { _, request in
            guard await online.online else { throw URLError(.notConnectedToInternet) }
            return F.ok(seoulData, request)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)

        let pending = Task { await session.refresh() }
        await started.wait()
        #expect(session.handleConnectivityRestored())
        await released.signal()
        await pending.value
        // The automatic retry also fails; reconnection reported during it never chains another retry.
        #expect(await Self.reached(started, 2), "one automatic retry")
        #expect(session.handleConnectivityRestored())
        await released.signal()
        let settled = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.failure == .networkUnavailable
        }
        #expect(settled)
        try await Task.sleep(for: .milliseconds(100))
        #expect(await transport.recordedRequests().count == 2, "one automatic retry only")
        #expect(!session.isRefreshing)

        // A reconnection seen during a request that then succeeds causes no extra request.
        await online.set(true)
        session.selectPlace(F.busan.selection)
        let healthy = Task { await session.refresh() }
        #expect(await Self.reached(started, 3))
        #expect(session.handleConnectivityRestored())
        await released.signal()
        await healthy.value
        try await Task.sleep(for: .milliseconds(100))
        #expect(await transport.recordedRequests().count == 3)
        #expect(session.failure == nil)

        // A request superseded by a place switch is not retried for the old place.
        await online.set(false)
        let stale = Task { await session.refresh() }
        #expect(await Self.reached(started, 4))
        #expect(session.handleConnectivityRestored())
        session.selectPlace(F.hapjeong.selection)
        await released.signal()
        await stale.value
        try await Task.sleep(for: .milliseconds(100))
        #expect(await transport.recordedRequests().count == 4)
        #expect(!session.isRefreshing)
    }

    @Test @MainActor func aRetryDecidedForOnePlaceNeverRequestsThePlaceSelectedBeforeItStarts() async throws {
        let (defaults, suite, lockURL) = F.isolated("d4-switch")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let online = Connectivity(online: false)
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { request in
            guard await online.online else { throw URLError(.notConnectedToInternet) }
            return F.ok(seoulData, request)
        }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)
        await session.refresh()
        #expect(session.failure == .networkUnavailable)
        #expect(await transport.recordedRequests().count == 1)

        // Reconnection schedules a retry for Hapjeong; Busan is selected before it starts.
        await online.set(true)
        #expect(session.handleConnectivityRestored())
        session.selectPlace(F.busan.selection)
        try await Task.sleep(for: .milliseconds(100))
        #expect(await transport.recordedRequests().count == 1, "the Hapjeong retry is dropped, Busan is not requested by it")
        #expect(!session.isRefreshing)
        #expect(session.selection == F.busan.selection)
    }

    @Test @MainActor func aManualRetryTappedForOnePlaceNeverRequestsThePlaceSelectedBeforeItStarts() async throws {
        let (defaults, suite, lockURL) = F.isolated("d4-manual")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let transport = RecordingWatchTransport { _ in throw URLError(.notConnectedToInternet) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)
        await session.refresh()
        #expect(session.failure == .networkUnavailable)

        // W5 다시 시도 (also used by the W1/W2/W3 refresh rows), then Busan before the retry starts.
        session.perform(.retry)
        session.selectPlace(F.busan.selection)
        try await Task.sleep(for: .milliseconds(100))
        #expect(await transport.recordedRequests().count == 1, "the Hapjeong retry never requests Busan")
        #expect(!session.isRefreshing)

        // Control: a retry that is still current runs.
        session.perform(.retry)
        let ran = await TransportGate.waitUntil(limit: .seconds(5)) { await transport.recordedRequests().count == 2 }
        #expect(ran)
        #expect(await transport.recordedRequests().last?.url?.absoluteString.contains("35.179") == true)
    }

    // MARK: CODEX-D-5

    @Test func recoveryCardsUseEachMetricsOwnSourceAndReferenceTime() throws {
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 8, minute: 0)
        let pmObserved = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 9, minute: 0)
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 5, minute: 0)
        let fetched = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 12)
        let now = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 11, minute: 30)
        let snapshot = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: observed,
                                  rain: F.hourlyRain(from: observed, count: 8, issuedAt: issued), air: F.pm25(observedAt: pmObserved))
        func make(_ metric: WatchRecoveryMetric, _ snapshot: WatchWeatherSnapshot = snapshot) -> WatchRecoveryPresentation? {
            WatchRecoveryPlanner.make(selection: F.hapjeong.selection, isSelectionRemoved: false, savedPlaces: [F.hapjeong],
                                      failure: .networkUnavailable, snapshot: snapshot, fromPersistedCache: true,
                                      now: now, metric: metric)
        }

        // W1: the temperature observed at 08:00 is past its 3 h validity at 11:30.
        let departure = try #require(make(.departure))
        #expect(departure.kind == .offlineExpired)
        #expect(departure.placeLine == "저장된 장소 · 합정동")
        #expect(departure.sourceTimeLine == "기상청 · 오전 8시 관측 · 오전 10시 12분 저장")

        // W2: the rain rows stay valid and carry their own issue time, never the temperature's.
        let rain = try #require(make(.rain))
        #expect(rain.kind == .offlineCached)
        #expect(rain.sourceTimeLine == "기상청 · 05시 발표 · 오전 10시 12분 저장")
        #expect(rain.voiceOverText.contains("05시 발표"))
        #expect(rain.sourceTimeLine?.contains("관측") == false)

        // W3: the selected pollutant's source and observation time; a missing pollutant is not valid.
        let pm25 = try #require(make(.air(.pm25)))
        #expect(pm25.kind == .offlineCached)
        #expect(pm25.sourceTimeLine == "에어코리아 · 오전 9시 관측 · 오전 10시 12분 저장")
        // CODEX-D-9: a pollutant the cache never carried is not an expired record.
        let pm10 = try #require(make(.air(.pm10)))
        #expect(pm10.kind == .offlineNoCache)
        #expect(pm10.placeLine == nil && pm10.sourceTimeLine == nil)

        // Rain without issue times, and overseas data named by its provider.
        let unattributed = WatchRainForecast(
            intervals: F.hourlyRain(from: observed, count: 8, issuedAt: issued).intervals.map {
                WatchRainInterval(start: $0.start, cadence: $0.cadence, hasExplicitIntervalBounds: $0.hasExplicitIntervalBounds,
                                  probability: $0.probability, issuedAt: nil, timeZone: TimeZone(identifier: "Asia/Seoul")!)
            },
            issuedAt: nil,
            hasAttributedForecastCycle: false
        )
        let overseas = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: nil,
                                  source: .vc, rain: unattributed)
        #expect(WatchRecoveryPlanner.sourceName(.vc) == "Visual Crossing")
        #expect(make(.departure, overseas)?.sourceTimeLine == "Visual Crossing · 관측 시각 미상 · 오전 10시 12분 저장")
        #expect(WatchRecoveryPlanner.sourceTimeLine(snapshot: overseas, metric: .rain, fromPersistedCache: false, now: fetched)
            == "Visual Crossing · 발표 시각 미상 · 오전 10시 12분 저장")
        #expect(make(.air(.pm25), overseas)?.kind == .offlineNoCache, "the overseas snapshot has no air record")

        // CODEX-D-5: an air record without a source never borrows the weather provider.
        let unnamedAir = WatchAirQualityReading(
            standardID: "airkorea",
            source: nil,
            stationName: nil,
            pm25: WatchPollutantReading(pollutant: .pm25, concentration: 12, unit: "㎍/㎥", grade: 1, gradeText: "좋음", observedAt: pmObserved),
            pm10: nil
        )
        let overseasAir = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: nil,
                                     source: .vc, air: unnamedAir)
        #expect(make(.air(.pm25), overseasAir)?.sourceTimeLine == "출처 미상 · 오전 9시 관측 · 오전 10시 12분 저장")
    }

    @Test func freshSnapshotWithoutRainOrAPollutantIsNoCacheForThoseMetrics() throws {
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let fetched = observed.addingTimeInterval(5 * 60)
        let now = fetched.addingTimeInterval(60)
        // Just stored: temperature and PM2.5 only.
        let snapshot = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: observed,
                                  air: F.pm25(observedAt: observed))
        func make(_ metric: WatchRecoveryMetric) -> WatchRecoveryPresentation? {
            WatchRecoveryPlanner.make(selection: F.hapjeong.selection, isSelectionRemoved: false, savedPlaces: [F.hapjeong],
                                      failure: .networkUnavailable, snapshot: snapshot, fromPersistedCache: true,
                                      now: now, metric: metric)
        }
        #expect(make(.departure)?.kind == .offlineCached)
        #expect(make(.air(.pm25))?.kind == .offlineCached)
        let rain = try #require(make(.rain))
        #expect(rain.kind == .offlineNoCache, "W2 never received rain rows")
        #expect(rain.placeLine == nil && rain.sourceTimeLine == nil)
        #expect(make(.air(.pm10))?.kind == .offlineNoCache, "W3 never received a PM10 record")
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snapshot, metric: .rain, fromPersistedCache: true, now: now) == .none)
        // Records that did exist still expire.
        let late = observed.addingTimeInterval(3 * 3_600 + 1)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snapshot, metric: .departure, fromPersistedCache: true, now: late) == .expired)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snapshot, fromPersistedCache: true, now: late) == .expired)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snapshot, metric: .air(.pm10), fromPersistedCache: true, now: late) == .none)
    }

    @Test @MainActor func sessionRecoveryFollowsTheMetricBeingViewed() async throws {
        let (defaults, suite, lockURL) = F.isolated("d5-session")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 8, minute: 0)
        let pmObserved = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 9, minute: 0)
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 5, minute: 0)
        let fetched = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 12)
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        store.saveSelectedPlace(F.hapjeong.selection)
        #expect(store.saveSnapshot(F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: observed,
                                              rain: F.hourlyRain(from: observed, count: 8, issuedAt: issued),
                                              air: F.pm25(observedAt: pmObserved))))
        let clock = TestClock(WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 11, minute: 30))
        let transport = RecordingWatchTransport { _ in throw URLError(.notConnectedToInternet) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { clock.now })
        let session = WatchAppSession(store: store, now: { clock.now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        await session.refresh()

        #expect(session.failure == .networkUnavailable)
        #expect(session.recovery == session.recovery(for: .departure))
        #expect(session.recovery(for: .departure)?.kind == .offlineExpired)
        #expect(session.recovery(for: .rain)?.sourceTimeLine == "기상청 · 05시 발표 · 오전 10시 12분 저장")
        #expect(session.recovery(for: .air(.pm25))?.sourceTimeLine == "에어코리아 · 오전 9시 관측 · 오전 10시 12분 저장")
    }

    // MARK: CODEX-D-11

    @Test func freshForecastStartingAfterTheWindowIsOutOfCoverageNotExpired() throws {
        let observed = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        let fetched = observed.addingTimeInterval(5 * 60)
        let now = fetched.addingTimeInterval(60)
        let issued = WatchTestCorpus.kstDate(year: 2026, month: 11, day: 8, hour: 10, minute: 0)
        // Just issued; the first row starts 7 h from now.
        let rain = F.hourlyRain(from: now.addingTimeInterval(7 * 3_600), count: 3, issuedAt: issued)
        let snapshot = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched, observedAt: observed, rain: rain)
        #expect(WatchRainFormatter.format(snapshot: snapshot, now: now, fromPersistedCache: true).status == .outOfCoverage)
        func make(_ snapshot: WatchWeatherSnapshot, at now: Date) -> WatchRecoveryPresentation? {
            WatchRecoveryPlanner.make(selection: F.hapjeong.selection, isSelectionRemoved: false, savedPlaces: [F.hapjeong],
                                      failure: .networkUnavailable, snapshot: snapshot, fromPersistedCache: true,
                                      now: now, metric: .rain)
        }

        let card = try #require(make(snapshot, at: now))
        #expect(card.kind == .offlineOutOfCoverage)
        #expect(card.title == "다음 6시간 예보 없음")
        #expect(card.placeLine == "저장된 장소 · 합정동")
        #expect(card.sourceTimeLine == "기상청 · 10시 발표 · 오전 10시 5분 저장", "the future rows keep their issue time")
        #expect(card.primaryAction == .retry && card.secondaryActions == [.choosePlace])

        // Priority across metrics: valid > outOfCoverage > expired > none.
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: snapshot, fromPersistedCache: true, now: now) == .valid)
        let oldTemperature = F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: fetched,
                                        observedAt: now.addingTimeInterval(-4 * 3_600), rain: rain)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: oldTemperature, metric: .departure, fromPersistedCache: true, now: now) == .expired)
        #expect(WatchRecoveryPlanner.cacheValidity(snapshot: oldTemperature, fromPersistedCache: true, now: now) == .outOfCoverage)
        // Once the cycle can no longer be reused, the rows are expired.
        let lapsed = issued.addingTimeInterval(12 * 3_600 + 1)
        #expect(make(snapshot, at: lapsed)?.kind == .offlineExpired)
    }

    // MARK: CODEX-D-6 (Watch side)

    @Test @MainActor func renamedOrReaddressedSelectedPlaceDropsItsCacheAndRefetchesUnderTheSameID() async throws {
        let (defaults, suite, lockURL) = F.isolated("d6-watch")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong, F.busan], revision: 1))
        let seoulData = try WatchTestCorpus.readData("inputs/kma-seoul.json")
        let transport = RecordingWatchTransport { F.ok(seoulData, $0) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now })
        let session = WatchAppSession(store: store, now: { now }, sleep: { _ in try await Task.sleep(for: .seconds(3_600)) },
                                      coordinator: coordinator, serverConfigured: true)
        session.selectPlace(F.hapjeong.selection)
        #expect(store.saveSnapshot(F.snapshot(selection: F.hapjeong.selection, name: "합정동", fetchedAt: now, observedAt: now)))
        session.selectPlace(F.hapjeong.selection)
        #expect(session.snapshot != nil)

        // The phone renames the place and edits its address; the Watch identity is unchanged.
        let renamed = WatchSavedPlace(id: "hapjeong", name: "합정역", lat: F.hapjeong.lat, long: F.hapjeong.long,
                                      address: "서울특별시 마포구 합정동 381")
        let outcome = store.applyPhoneSyncResult(F.catalog([F.busan, renamed], revision: 2))
        guard case .applied(let change) = outcome else {
            Issue.record("expected applied, got \(outcome)")
            return
        }
        #expect(change.selectionUpdated && !change.selectionRemoved)
        #expect(!session.isSelectionRemoved)
        #expect(session.selection == renamed.selection)
        #expect(session.selection.displayName == "합정역")
        #expect(session.snapshot == nil, "the old name's cache is never shown")
        #expect(store.snapshot(for: "hapjeong") == nil)

        let refetched = await TransportGate.waitUntil { @MainActor in
            !session.isRefreshing && session.snapshot != nil
        }
        #expect(refetched)
        #expect(await transport.recordedRequests().count == 1)
        #expect(session.snapshot?.selection == renamed.selection)
        #expect(session.recovery == nil)
    }

    // MARK: CODEX-D-7

    @Test func contextFreeCallerNeverJoinsASupersededFlightAndFetchesItself() async throws {
        for retryAfterPeerFailure in [false, true] {
            let (defaults, suite, lockURL) = F.isolated("d7")
            defer { F.cleanup(defaults, suite, lockURL) }
            let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
            let now = F.seoulKST.addingTimeInterval(300)
            store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
            let gate = TransportGate()
            let transport = gate.transport(try WatchTestCorpus.readData("inputs/kma-seoul.json"))
            let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
            let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now }, sleep: gate.peerSleep)
            let selection = F.hapjeong.selection

            let app = Task {
                try await coordinator.refresh(selection: selection, coordinate: nil, units: .mobileDefault, contextToken: 1)
            }
            await gate.sendStarted.wait()
            await coordinator.advanceContext(to: 2)
            // The widget path does not retry after a peer failure; the superseded flight is this
            // coordinator's own, so its lease neither blocks nor fails the widget.
            let widget = Task {
                try await coordinator.refresh(selection: selection, coordinate: nil, units: .mobileDefault,
                                              retryAfterPeerFailure: retryAfterPeerFailure)
            }
            #expect(await Self.reached(gate.sendStarted, 2), "the widget sends its own request")
            #expect(await coordinator.joinedWaiterCount == 0, "the superseded flight is not joined")
            #expect(await gate.peerPolls.value == 0)
            await gate.release()

            #expect(try await app.value == nil, "the superseded context's result is discarded")
            let fresh = try await widget.value
            #expect(fresh?.selection == selection)
            #expect(await transport.recordedRequests().count == 2)
            #expect(store.snapshot(for: "hapjeong") != nil)
        }
    }

    @Test func aRealPeerLeaseStillBlocksAWidgetThatDoesNotRetry() async throws {
        let (defaults, suite, lockURL) = F.isolated("d7-peer")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let now = F.seoulKST.addingTimeInterval(300)
        store.applyPhoneSync(F.catalog([F.hapjeong], revision: 1))
        let transport = RecordingWatchTransport { F.ok(try WatchTestCorpus.readData("inputs/kma-seoul.json"), $0) }
        let client = WatchWeatherClient(baseURL: "https://weather.example", transport: transport)
        let gate = TransportGate()
        let coordinator = WatchRefreshCoordinator(client: client, store: store, now: { now }, sleep: gate.peerSleep)
        let identity = F.hapjeong.selection.requestIdentity(resolvedFix: nil, units: .mobileDefault)
        // Another process holds the lease and releases it without saving.
        guard case .acquired(let peer, _) = store.tryAcquireInFlightLease(for: "hapjeong", identity: identity, now: now) else {
            Issue.record("peer lease not acquired")
            return
        }
        let widget = Task {
            try await coordinator.refresh(selection: F.hapjeong.selection, coordinate: nil, units: .mobileDefault,
                                          retryAfterPeerFailure: false)
        }
        #expect(await Self.reached(gate.peerPolls, 1))
        store.endInFlightLease(for: "hapjeong", token: peer)
        #expect(try await widget.value == nil)
        #expect(await transport.recordedRequests().isEmpty)
    }

    // MARK: CODEX-D-8

    @Test func legacyPayloadsNeverCarryARevisionAndVersion2RequiresOne() throws {
        func decode(_ json: String) throws -> WatchSettingsSyncPayload {
            try JSONDecoder().decode(WatchSettingsSyncPayload.self, from: Data(json.utf8))
        }
        #expect(try decode(#"{"schemaVersion":1,"revision":99,"updatedAt":800000000,"savedPlaces":[]}"#).revision == 0)
        #expect(try decode(#"{"schemaVersion":1,"updatedAt":800000000,"savedPlaces":[]}"#).revision == 0)
        #expect(try decode(#"{"schemaVersion":2,"revision":7,"updatedAt":800000000,"savedPlaces":[]}"#).revision == 7)
        #expect(throws: DecodingError.self) {
            try decode(#"{"schemaVersion":2,"updatedAt":800000000,"savedPlaces":[]}"#)
        }

        let (defaults, suite, lockURL) = F.isolated("d8")
        defer { F.cleanup(defaults, suite, lockURL) }
        let store = WatchSnapshotStore(defaults: defaults, lockFileURL: lockURL)
        let t0 = Date(timeIntervalSinceReferenceDate: 800_000_000)
        #expect(store.applyPhoneSyncResult(F.catalog([F.hapjeong], revision: 2, at: t0)).isApplied)

        // A version-1 envelope claiming revision 99 never overrides revision 2.
        let legacy: [String: Any] = [
            WatchSyncEnvelope.payloadKey: Data(#"{"schemaVersion":1,"revision":99,"updatedAt":800000600,"savedPlaces":[]}"#.utf8),
            WatchSyncEnvelope.schemaKey: 1,
            WatchSyncEnvelope.revisionKey: NSNumber(value: 99),
        ]
        #expect(WatchPhoneSyncInbox.receive(legacy, store: store) == .processed(.rejectedStale(appliedRevision: 2)))
        // A version-2 envelope without a revision is malformed.
        let missing: [String: Any] = [
            WatchSyncEnvelope.payloadKey: Data(#"{"schemaVersion":2,"updatedAt":800000600,"savedPlaces":[]}"#.utf8),
            WatchSyncEnvelope.schemaKey: 2,
        ]
        #expect(WatchPhoneSyncInbox.receive(missing, store: store) == .decodeFailed(.malformedPayload))
        #expect(store.savedPlaces().map(\.id) == ["hapjeong"])
    }
}

/// Phone-side identity mapping rules (`WatchPlaceIdentityRegistry`), independent of WatchConnectivity.
struct WatchPlaceIdentityRegistryTests {
    private static func place(_ id: String, _ name: String, _ lat: Double, _ long: Double,
                              disabled: Bool = false) -> WatchPhonePlace {
        WatchPhonePlace(id: id, name: name, address: name, lat: lat, long: long, isCurrentPosition: false, isDisabled: disabled)
    }

    @Test func editsKeepTheWatchIdentityWhileDeleteAndAddNeverReuseIt() {
        var registry = WatchPlaceIdentityRegistry()
        var counter = 0
        func next() -> String { counter += 1; return "fresh-\(counter)" }
        let first = registry.assign([Self.place("p-hap", "합정동", 37.549, 126.913), Self.place("p-busan", "부산", 35.179, 129.075)],
                                    makeID: next)
        #expect(first.map(\.id) == ["p-hap", "p-busan"], "first sync keeps the phone identities")

        // Name/address edit: new phone identity, same coordinates.
        let renamed = registry.assign([Self.place("p-busan", "부산", 35.179, 129.075), Self.place("p-hap2", "합정역", 37.549, 126.913)],
                                      makeID: next)
        #expect(renamed.map(\.id) == ["p-busan", "p-hap"])
        // Then a coordinate edit under the new phone identity.
        let moved = registry.assign([Self.place("p-busan", "부산", 35.179, 129.075), Self.place("p-hap2", "합정역", 37.5495, 126.9139)],
                                    makeID: next)
        #expect(moved.map(\.id) == ["p-busan", "p-hap"])

        // Delete 합정역 and add 제주 elsewhere: a new identity; 합정 is gone.
        let replaced = registry.assign([Self.place("p-busan", "부산", 35.179, 129.075), Self.place("p-jeju", "제주", 33.5, 126.53)],
                                       makeID: next)
        #expect(replaced.map(\.id) == ["p-busan", "p-jeju"])
        #expect(!replaced.contains { $0.id == "p-hap" })

        // A new place whose phone identity equals an edited place's Watch identity gets a fresh one.
        _ = registry.assign([Self.place("p-busan2", "부산역", 35.179, 129.075), Self.place("p-jeju", "제주", 33.5, 126.53)], makeID: next)
        let collision = registry.assign([Self.place("p-busan2", "부산역", 35.179, 129.075), Self.place("p-jeju", "제주", 33.5, 126.53),
                                         Self.place("p-busan", "부산", 35.1, 129.0)], makeID: next)
        #expect(collision.map(\.id) == ["p-busan", "p-jeju", "fresh-1"])

        // Two new places at the deleted place's coordinates are ambiguous: neither inherits it.
        var ambiguous = WatchPlaceIdentityRegistry()
        _ = ambiguous.assign([Self.place("a", "가", 37, 127)], makeID: next)
        let split = ambiguous.assign([Self.place("b", "나", 37, 127), Self.place("c", "다", 37.000001, 127)], makeID: next)
        #expect(split.map(\.id) == ["b", "c"])
        // Disabled, current-position and coordinate-less places are not synced.
        let filtered = ambiguous.assign([Self.place("d", "라", 37, 127, disabled: true),
                                         WatchPhonePlace(id: "e", name: "마", address: nil, lat: nil, long: nil, isCurrentPosition: false, isDisabled: false)],
                                        makeID: next)
        #expect(filtered.isEmpty)
        #expect(ambiguous.entries.isEmpty)
    }

    @Test func aRetiredWatchIdentityIsNeverIssuedAgain() throws {
        var registry = WatchPlaceIdentityRegistry()
        var counter = 0
        func next() -> String { counter += 1; return "fresh-\(counter)" }
        #expect(registry.assign([Self.place("hashA", "합정동", 37.549, 126.913)], makeID: next).map(\.id) == ["hashA"])
        // Deleted: an empty catalog is stored.
        #expect(registry.assign([], makeID: next).isEmpty)
        #expect(registry.retiredIDs == ["hashA"])

        // Later a new place with the same name and address (same phone identity) elsewhere, then again
        // at the original coordinates: neither gets the retired identity.
        let elsewhere = registry.assign([Self.place("hashA", "합정동", 35.0, 129.0)], makeID: next)
        #expect(elsewhere.map(\.id) == ["fresh-1"])
        _ = registry.assign([], makeID: next)
        let same = registry.assign([Self.place("hashA", "합정동", 37.549, 126.913)], makeID: next)
        #expect(same.map(\.id) == ["fresh-2"])
        #expect(registry.retiredIDs == ["hashA", "fresh-1"])

        // Persisted with the entries; a registry stored before retired identities existed still decodes.
        let decoded = try JSONDecoder().decode(WatchPlaceIdentityRegistry.self, from: JSONEncoder().encode(registry))
        #expect(decoded == registry)
        let legacy = try JSONDecoder().decode(WatchPlaceIdentityRegistry.self, from: Data(#"{"entries":[]}"#.utf8))
        #expect(legacy.retiredIDs.isEmpty)
    }
}
