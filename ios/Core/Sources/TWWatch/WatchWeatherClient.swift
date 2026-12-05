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

/// Coordinates Watch weather refreshes with in-flight deduplication, cross-process lease suppression,
/// and generation-based staleness rejection.
/// Never checks any phone-visit timestamp or 120-hour gate.
public actor WatchRefreshCoordinator {
    private let client: WatchWeatherClient
    private let store: WatchSnapshotStore
    private let now: @Sendable () -> Date

    private struct InFlightRequest {
        let generation: UInt64
        let task: Task<WatchWeatherSnapshot?, Error>
    }

    private var generations: [String: UInt64] = [:]
    private var inFlight: [String: InFlightRequest] = [:]

    public init(
        client: WatchWeatherClient,
        store: WatchSnapshotStore,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.client = client
        self.store = store
        self.now = now
    }

    /// Refreshes weather for `selection` + `units`.
    /// - Returns `nil` when `respectCrossProcessLease` is true and another process already holds an
    ///   active in-flight lease for the same place + identity.
    /// - Coalesces concurrent calls ONLY when `inFlight[identity]` belongs to the current latest
    ///   generation for `placeID` (preventing `A -> B -> A` from joining stale `A1`).
    /// - Returns `nil` when superseded by a newer generation OR when `store.saveSnapshot` rejects the write.
    public func refresh(
        selection: WatchPlaceSelection,
        coordinate: WatchCoordinate?,
        units: WatchUnits,
        respectCrossProcessLease: Bool = false
    ) async throws -> WatchWeatherSnapshot? {
        let placeID = selection.id
        let identity = selection.requestIdentity(resolvedFix: coordinate, units: units)

        // Coalesce ONLY onto an in-flight request belonging to the current latest generation for `placeID`.
        if let existing = inFlight[identity], existing.generation == generations[placeID] {
            return try await existing.task.value
        }

        if respectCrossProcessLease,
           store.hasActiveInFlightLease(for: placeID, identity: identity, now: now()) {
            return nil
        }

        let nextGeneration = (generations[placeID] ?? 0) &+ 1
        generations[placeID] = nextGeneration

        let leaseToken = store.beginInFlightLease(for: placeID, identity: identity, now: now())
        let client = self.client
        let nowProvider = self.now
        let task = Task<WatchWeatherSnapshot?, Error> {
            let fetched = try await client.fetch(
                selection: selection,
                coordinate: coordinate,
                units: units,
                now: nowProvider()
            )
            return self.commitFetchedSnapshot(fetched, placeID: placeID, generation: nextGeneration)
        }
        inFlight[identity] = InFlightRequest(generation: nextGeneration, task: task)

        defer {
            if inFlight[identity]?.generation == nextGeneration {
                inFlight[identity] = nil
            }
            store.endInFlightLease(for: placeID, token: leaseToken)
        }

        return try await task.value
    }

    private func commitFetchedSnapshot(
        _ snapshot: WatchWeatherSnapshot,
        placeID: String,
        generation: UInt64
    ) -> WatchWeatherSnapshot? {
        guard generations[placeID] == generation else {
            return nil
        }
        guard store.saveSnapshot(snapshot) else {
            return nil
        }
        return snapshot
    }
}
