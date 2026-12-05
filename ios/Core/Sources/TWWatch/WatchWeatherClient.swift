import Foundation
import TWDomain
import TWModel

public protocol WatchHTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, URLResponse)
}

public struct URLSessionWatchTransport: WatchHTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await session.data(for: request)
    }
}

public enum WatchWeatherClientError: Error, Equatable, Sendable {
    case missingServerURL
    case invalidRequest
    case httpStatus(Int)
    case invalidJSON
    case projectionFailed(WatchProjectionError)
}

public struct WatchWeatherClient: Sendable {
    public let baseURL: String?
    public let transport: any WatchHTTPTransport
    public let preferredLanguages: [String]
    public let timeout: TimeInterval

    public init(
        baseURL: String?,
        transport: any WatchHTTPTransport = URLSessionWatchTransport(),
        preferredLanguages: [String] = Locale.preferredLanguages,
        timeout: TimeInterval = 10
    ) {
        self.baseURL = baseURL
        self.transport = transport
        self.preferredLanguages = preferredLanguages
        self.timeout = timeout
    }

    /// Reads `TWServerURL` from a bundle's Info.plist, returning `nil` if empty or malformed.
    public static func serverURL(in bundle: Bundle = .main) -> String? {
        guard let raw = bundle.object(forInfoDictionaryKey: "TWServerURL") as? String else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = url.host, !host.isEmpty else {
            return nil
        }
        return trimmed.hasSuffix("/") ? String(trimmed.dropLast()) : trimmed
    }

    public func makeRequest(
        for selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits
    ) throws -> URLRequest {
        guard let rawBase = baseURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !rawBase.isEmpty else {
            throw WatchWeatherClientError.missingServerURL
        }
        let base = rawBase.hasSuffix("/") ? String(rawBase.dropLast()) : rawBase

        let effectiveCoordinate: WatchCoordinate?
        let address: String?
        switch selection {
        case .currentLocation:
            effectiveCoordinate = coordinate?.normalized
            address = nil
        case .saved(_, _, let lat, let long, let savedAddress):
            if let lat, let long {
                effectiveCoordinate = WatchCoordinate(lat: lat, long: long)
            } else {
                effectiveCoordinate = coordinate
            }
            address = savedAddress
        }

        guard let rawURLString = WeatherRequests.url(
            base: base,
            lat: effectiveCoordinate?.lat,
            long: effectiveCoordinate?.long,
            address: address,
            units: units.queryPairs
        ),
              let url = WeatherRequests.requestURL(rawURLString) else {
            throw WatchWeatherClientError.invalidRequest
        }

        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = "GET"
        request.setValue(AppLanguage.acceptLanguage(preferredLanguages), forHTTPHeaderField: "Accept-Language")
        return request
    }

    public func fetch(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        now: Date = Date()
    ) async throws -> WatchWeatherSnapshot {
        let request = try makeRequest(for: selection, coordinate: coordinate, units: units)
        let (data, response) = try await transport.send(request)
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            throw WatchWeatherClientError.httpStatus(http.statusCode)
        }
        let raw: JSONValue
        do {
            raw = try JSONValue.parse(data)
        } catch {
            throw WatchWeatherClientError.invalidJSON
        }
        let identity = selection.requestIdentity(resolvedFix: coordinate, units: units)
        do {
            return try WatchSnapshotProjector.project(
                raw: raw,
                selection: selection,
                requestedUnits: units,
                requestIdentity: identity,
                fetchedAt: now
            )
        } catch let error as WatchProjectionError {
            throw WatchWeatherClientError.projectionFailed(error)
        }
    }
}

/// Coordinates Watch weather refreshes with in-flight deduplication, atomic cross-process lease
/// acquisition/consumption, and generation-based staleness rejection.
/// Never checks any phone-visit timestamp or 120-hour gate.
public actor WatchRefreshCoordinator {
    public static let defaultPeerPollInterval: Duration = .milliseconds(50)
    /// 320 * 50ms = 16s, covering both the 10s HTTP timeout and the 15s cross-process lease TTL.
    public static let defaultMaxPeerWaitAttempts: Int = 320

    private let client: WatchWeatherClient
    private let store: WatchSnapshotStore
    private let now: @Sendable () -> Date
    private let sleep: @Sendable (Duration) async throws -> Void
    private let peerPollInterval: Duration
    private let maxPeerWaitAttempts: Int

    private struct InFlightRequest {
        let generation: UInt64
        let task: Task<WatchWeatherSnapshot?, Error>
        /// What the result is stored as: a caller with another selection (e.g. a renamed place with the
        /// same URL) or other units never joins, because the store would reject the result for it.
        let selection: WatchPlaceSelection
        let units: WatchUnits
        /// Newest app context that wants this result (`nil` for context-free callers such as widgets).
        var contextToken: UInt64?
    }

    private var generations: [String: UInt64] = [:]
    private var inFlight: [String: InFlightRequest] = [:]
    /// Cross-process leases this coordinator holds. A new request never waits on one of them: any
    /// older request of this coordinator for the place is superseded by the new generation.
    private var ownedLeaseTokens: Set<String> = []
    /// Highest caller context token seen (see `advanceContext(to:)`).
    private(set) var latestContextToken: UInt64 = 0
    /// Callers currently awaiting an in-flight request they joined. Lets tests confirm a join
    /// deterministically before releasing a held response.
    private(set) var joinedWaiterCount = 0

    public init(
        client: WatchWeatherClient,
        store: WatchSnapshotStore,
        now: @escaping @Sendable () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        peerPollInterval: Duration = WatchRefreshCoordinator.defaultPeerPollInterval,
        maxPeerWaitAttempts: Int = WatchRefreshCoordinator.defaultMaxPeerWaitAttempts
    ) {
        self.client = client
        self.store = store
        self.now = now
        self.sleep = sleep
        self.peerPollInterval = peerPollInterval
        self.maxPeerWaitAttempts = max(0, maxPeerWaitAttempts)
    }

    /// Records a caller context change (place switch, units/standard change, catalog deletion).
    ///
    /// In-flight requests started under an older context are superseded: their late responses are not
    /// committed to the shared cache unless a caller of the newer context joined them (same identity).
    /// Older tokens are ignored.
    public func advanceContext(to token: UInt64) {
        guard token > latestContextToken else { return }
        latestContextToken = token
    }

    /// Refreshes weather for `selection` + `units`.
    /// - Coalesces concurrent same-process calls ONLY when `inFlight[identity]` belongs to the
    ///   current latest generation for `placeID` (preventing `A -> B -> A` from joining stale `A1`).
    /// - When `respectCrossProcessLease` is true, atomically acquires a shared store lease or waits
    ///   for the peer process to commit a newer snapshot sequence without issuing a duplicate HTTP call.
    /// - Fails closed (`nil`, 0 HTTP requests) if the shared store lock is unavailable.
    /// - Returns `nil` when superseded by a newer generation OR when `store.saveSnapshot` rejects the write.
    /// - `contextToken` (app callers): a token older than one already seen returns `nil` without any
    ///   request; a newer one supersedes in-flight work from older contexts (see `advanceContext(to:)`).
    /// - A request `store.acceptsRequest` refuses returns `nil` before touching any coordinator state.
    public func refresh(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        respectCrossProcessLease: Bool = true,
        retryAfterPeerFailure: Bool = true,
        contextToken: UInt64? = nil
    ) async throws -> WatchWeatherSnapshot? {
        // Refused before any state changes: a stale app context, or a request the store would not keep
        // (removed or edited place, old units) never bumps the generation, joins, takes over a lease or
        // supersedes a valid in-flight request. `executeFetch` checks again right before sending.
        if let contextToken, contextToken < latestContextToken { return nil }
        guard store.acceptsRequest(for: selection, units: units) else { return nil }
        if let contextToken {
            advanceContext(to: contextToken)
        }
        let placeID = selection.id
        let identity = selection.requestIdentity(resolvedFix: coordinate, units: units)

        // Coalesce ONLY onto an in-flight request belonging to the current latest generation for `placeID`
        // whose result the store would keep for this caller (same selection and units). A context-free
        // caller never joins a flight whose app context was superseded (its result will be discarded);
        // it starts a fresh request instead. A current app context may join it: the same identity makes
        // the result valid for that context, which keeps it committable.
        if let existing = inFlight[identity], existing.generation == generations[placeID],
           existing.selection == selection, existing.units == units,
           contextToken != nil || !isSuperseded(existing.contextToken) {
            if let contextToken, (existing.contextToken ?? 0) < contextToken {
                inFlight[identity]?.contextToken = contextToken
            }
            joinedWaiterCount += 1
            defer { joinedWaiterCount -= 1 }
            return try await existing.task.value
        }

        let nextGeneration = (generations[placeID] ?? 0) &+ 1
        generations[placeID] = nextGeneration

        if respectCrossProcessLease {
            switch acquireLease(placeID: placeID, identity: identity) {
            case .lockUnavailable:
                return nil
            case .acquired(let leaseToken, _):
                return try await runFetchTask(
                    selection: selection,
                    coordinate: coordinate,
                    units: units,
                    placeID: placeID,
                    identity: identity,
                    generation: nextGeneration,
                    leaseToken: leaseToken,
                    contextToken: contextToken
                )
            case .heldByOther(let priorSequence, _):
                let task = Task<WatchWeatherSnapshot?, Error> {
                    try await self.waitForPeerAndMaybeRetry(
                        selection: selection,
                        coordinate: coordinate,
                        units: units,
                        placeID: placeID,
                        identity: identity,
                        generation: nextGeneration,
                        priorSequence: priorSequence,
                        retryAfterPeerFailure: retryAfterPeerFailure,
                        contextToken: contextToken
                    )
                }
                inFlight[identity] = InFlightRequest(
                    generation: nextGeneration, task: task, selection: selection, units: units, contextToken: contextToken
                )
                defer {
                    if inFlight[identity]?.generation == nextGeneration {
                        inFlight[identity] = nil
                    }
                }
                return try await task.value
            }
        } else {
            let leaseToken: String?
            switch acquireLease(placeID: placeID, identity: identity) {
            case .lockUnavailable:
                return nil
            case .acquired(let token, _):
                leaseToken = token
            case .heldByOther:
                leaseToken = nil
            }
            return try await runFetchTask(
                selection: selection,
                coordinate: coordinate,
                units: units,
                placeID: placeID,
                identity: identity,
                generation: nextGeneration,
                leaseToken: leaseToken,
                contextToken: contextToken
            )
        }
    }

    private func runFetchTask(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        placeID: String,
        identity: String,
        generation: UInt64,
        leaseToken: String?,
        contextToken: UInt64?
    ) async throws -> WatchWeatherSnapshot? {
        let task = Task<WatchWeatherSnapshot?, Error> {
            try await self.executeFetch(
                selection: selection,
                coordinate: coordinate,
                units: units,
                placeID: placeID,
                identity: identity,
                generation: generation,
                leaseToken: leaseToken,
                contextToken: contextToken
            )
        }
        inFlight[identity] = InFlightRequest(
            generation: generation, task: task, selection: selection, units: units, contextToken: contextToken
        )
        defer {
            if inFlight[identity]?.generation == generation {
                inFlight[identity] = nil
            }
        }
        return try await task.value
    }

    private func executeFetch(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        placeID: String,
        identity: String,
        generation: UInt64,
        leaseToken: String?,
        contextToken: UInt64?
    ) async throws -> WatchWeatherSnapshot? {
        defer {
            if let leaseToken {
                releaseLease(placeID: placeID, token: leaseToken)
            }
        }
        // The single check before every request: a superseded generation or app context, or a request
        // the store would no longer accept (removed or edited place, changed units), sends nothing.
        guard generations[placeID] == generation,
              !isSuperseded(currentContextToken(identity: identity, generation: generation, fallback: contextToken)),
              store.acceptsRequest(for: selection, units: units) else {
            return nil
        }
        let fetched = try await client.fetch(
            selection: selection,
            coordinate: coordinate,
            units: units,
            now: now()
        )
        return commitFetchedSnapshot(fetched, placeID: placeID, identity: identity, generation: generation)
    }

    private func waitForPeerAndMaybeRetry(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        placeID: String,
        identity: String,
        generation: UInt64,
        priorSequence: UInt64,
        retryAfterPeerFailure: Bool,
        contextToken: UInt64?
    ) async throws -> WatchWeatherSnapshot? {
        var peerReleasedWithoutSnapshot = false
        // The waiter is still wanted: same generation, an app context not superseded, and a request the
        // store would still accept (the saved place is listed with the same data, units unchanged).
        func stillWanted() -> Bool {
            guard generations[placeID] == generation else { return false }
            return !isSuperseded(currentContextToken(identity: identity, generation: generation, fallback: contextToken))
        }

        for _ in 0..<maxPeerWaitAttempts {
            guard stillWanted() else { return nil }
            try? await sleep(peerPollInterval)
            if Task.isCancelled { return nil }
            guard stillWanted(), store.acceptsRequest(for: selection, units: units) else { return nil }

            guard let pollState = store.peerPollState(
                for: placeID,
                identity: identity,
                units: units,
                now: now()
            ) else {
                return nil
            }

            if let stored = pollState.snapshot,
               stored.requestIdentity == identity,
               pollState.sequence > priorSequence {
                return stored
            }

            if !pollState.hasActiveLease {
                peerReleasedWithoutSnapshot = true
                break
            }
        }

        guard stillWanted() else { return nil }
        if let pollState = store.peerPollState(
            for: placeID,
            identity: identity,
            units: units,
            now: now()
        ),
           let stored = pollState.snapshot,
           stored.requestIdentity == identity,
           pollState.sequence > priorSequence {
            return stored
        }

        guard peerReleasedWithoutSnapshot, retryAfterPeerFailure else {
            return nil
        }

        switch acquireLease(placeID: placeID, identity: identity) {
        case .acquired(let leaseToken, let latestPriorSeq):
            if latestPriorSeq > priorSequence,
               let stored = store.snapshot(for: placeID),
               stored.requestIdentity == identity,
               stored.units == units {
                releaseLease(placeID: placeID, token: leaseToken)
                return stored
            }
            return try await executeFetch(
                selection: selection,
                coordinate: coordinate,
                units: units,
                placeID: placeID,
                identity: identity,
                generation: generation,
                leaseToken: leaseToken,
                contextToken: contextToken
            )
        case .heldByOther, .lockUnavailable:
            return nil
        }
    }

    /// Acquires the shared lease for `placeID`, taking over one this coordinator already holds.
    private func acquireLease(placeID: String, identity: String) -> WatchInFlightLeaseAcquisition {
        let result = store.tryAcquireInFlightLease(for: placeID, identity: identity, now: now(), ownTokens: ownedLeaseTokens)
        if case .acquired(let token, _) = result {
            ownedLeaseTokens.insert(token)
        }
        return result
    }

    private func releaseLease(placeID: String, token: String) {
        store.endInFlightLease(for: placeID, token: token)
        ownedLeaseTokens.remove(token)
    }

    /// `true` when `token` belongs to an app context older than the newest one seen.
    private func isSuperseded(_ token: UInt64?) -> Bool {
        guard let token else { return false }
        return token < latestContextToken
    }

    /// The newest context that wants the flight `identity`/`generation` (a joiner may have raised it).
    private func currentContextToken(identity: String, generation: UInt64, fallback: UInt64?) -> UInt64? {
        if let request = inFlight[identity], request.generation == generation {
            return request.contextToken
        }
        return fallback
    }

    private func commitFetchedSnapshot(
        _ snapshot: WatchWeatherSnapshot,
        placeID: String,
        identity: String,
        generation: UInt64
    ) -> WatchWeatherSnapshot? {
        guard generations[placeID] == generation else {
            return nil
        }
        // Superseded app context: a late response never overwrites newer state.
        if let request = inFlight[identity], request.generation == generation,
           let token = request.contextToken, token < latestContextToken {
            return nil
        }
        guard store.saveSnapshot(snapshot) else {
            return nil
        }
        return snapshot
    }
}
