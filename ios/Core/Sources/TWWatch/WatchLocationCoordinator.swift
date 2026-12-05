import Foundation

public enum WatchLocationAuthorization: Equatable, Sendable {
    case notDetermined
    case denied
    case restricted
    case authorized
}

/// Distinct Watch foreground location error states (no silent fallback to phone city or default coordinates).
public enum WatchLocationError: Error, Equatable, Sendable {
    case servicesDisabled
    case denied
    case restricted
    case authorizationTimedOut
    case noFix
}

public struct WatchLocationFixSample: Equatable, Sendable {
    public let coordinate: WatchCoordinate
    public let timestamp: Date
    public let horizontalAccuracy: Double

    public init(coordinate: WatchCoordinate, timestamp: Date, horizontalAccuracy: Double) {
        self.coordinate = coordinate
        self.timestamp = timestamp
        self.horizontalAccuracy = horizontalAccuracy
    }
}

@MainActor
public protocol WatchLocationDriver: AnyObject {
    var authorizationStatus: WatchLocationAuthorization { get }
    func locationServicesEnabled() async -> Bool
    func requestWhenInUseAuthorization()
    func cachedLocation() -> WatchLocationFixSample?
    func requestLocation()
}

/// Coordinates foreground Watch location authorization and fresh-fix acquisition.
///
/// - Coalesces concurrent authorization and fix callers on a single in-flight request.
/// - Guards timeout sleeps against cancellation and binds each timeout to a unique request token
///   so a cancelled timeout can never resume a subsequent request's continuations.
/// - Keeps `.notDetermined` timeout distinct (`.authorizationTimedOut`) from `.denied`.
@MainActor
public final class WatchLocationSession {
    public static let defaultMaximumFixAge: TimeInterval = 60
    public static let defaultFixTimeout: Duration = .seconds(20)
    public static let defaultAuthorizationTimeout: Duration = .seconds(30)

    private weak var driver: (any WatchLocationDriver)?
    private let now: @Sendable () -> Date
    private let sleep: @Sendable (Duration) async throws -> Void
    private let maximumFixAge: TimeInterval
    private let fixTimeout: Duration
    private let authorizationTimeout: Duration

    private var authWaiters: [CheckedContinuation<WatchLocationAuthorization, Never>] = []
    private var authToken: UUID?
    private var authTimeoutTask: Task<Void, Never>?

    private var fixWaiters: [CheckedContinuation<Result<WatchCoordinate, WatchLocationError>, Never>] = []
    private var fixToken: UUID?
    private var fixTimeoutTask: Task<Void, Never>?

    public var onLateAuthorizationGranted: (@MainActor () -> Void)?

    public init(
        driver: any WatchLocationDriver,
        now: @escaping @Sendable () -> Date = { Date() },
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        maximumFixAge: TimeInterval = WatchLocationSession.defaultMaximumFixAge,
        fixTimeout: Duration = WatchLocationSession.defaultFixTimeout,
        authorizationTimeout: Duration = WatchLocationSession.defaultAuthorizationTimeout
    ) {
        self.driver = driver
        self.now = now
        self.sleep = sleep
        self.maximumFixAge = maximumFixAge
        self.fixTimeout = fixTimeout
        self.authorizationTimeout = authorizationTimeout
    }

    public func requestCurrentCoordinate() async -> Result<WatchCoordinate, WatchLocationError> {
        guard let driver else { return .failure(.noFix) }
        let servicesEnabled = await driver.locationServicesEnabled()
        guard servicesEnabled else {
            return .failure(.servicesDisabled)
        }

        let status = await resolveAuthorizationStatus(driver: driver)
        switch status {
        case .authorized:
            return await acquireFreshFix(driver: driver)
        case .denied:
            return .failure(.denied)
        case .restricted:
            return .failure(.restricted)
        case .notDetermined:
            return .failure(.authorizationTimedOut)
        }
    }

    private func resolveAuthorizationStatus(driver: any WatchLocationDriver) async -> WatchLocationAuthorization {
        let current = driver.authorizationStatus
        if current != .notDetermined {
            return current
        }
        return await withCheckedContinuation { continuation in
            let shouldStart = authWaiters.isEmpty
            authWaiters.append(continuation)
            guard shouldStart else { return }

            let token = UUID()
            authToken = token
            authTimeoutTask?.cancel()
            let timeout = authorizationTimeout
            let sleepFn = sleep
            authTimeoutTask = Task { @MainActor [weak self] in
                guard (try? await sleepFn(timeout)) != nil, !Task.isCancelled else { return }
                self?.finishAuthorization(.notDetermined, expectedToken: token)
            }
            driver.requestWhenInUseAuthorization()
        }
    }

    private func acquireFreshFix(driver: any WatchLocationDriver) async -> Result<WatchCoordinate, WatchLocationError> {
        if let cached = driver.cachedLocation(), isFresh(cached) {
            return .success(cached.coordinate)
        }

        return await withCheckedContinuation { continuation in
            let shouldStart = fixWaiters.isEmpty
            fixWaiters.append(continuation)
            guard shouldStart else { return }

            let token = UUID()
            fixToken = token
            fixTimeoutTask?.cancel()
            let timeout = fixTimeout
            let sleepFn = sleep
            fixTimeoutTask = Task { @MainActor [weak self] in
                guard (try? await sleepFn(timeout)) != nil, !Task.isCancelled else { return }
                self?.finishFix(.failure(.noFix), expectedToken: token)
            }
            driver.requestLocation()
        }
    }

    public func isFresh(_ sample: WatchLocationFixSample) -> Bool {
        let age = now().timeIntervalSince(sample.timestamp)
        return age >= -maximumFixAge && age <= maximumFixAge
            && sample.horizontalAccuracy >= 0
            && sample.coordinate.lat.isFinite
            && sample.coordinate.long.isFinite
    }

    public func handleAuthorizationChange(_ status: WatchLocationAuthorization) {
        guard status != .notDetermined else { return }
        if let token = authToken {
            finishAuthorization(status, expectedToken: token)
        } else if status == .authorized {
            onLateAuthorizationGranted?()
        }
    }

    public func handleLocations(_ samples: [WatchLocationFixSample]) {
        guard let token = fixToken,
              let fresh = samples.reversed().first(where: { isFresh($0) }) else {
            return
        }
        finishFix(.success(fresh.coordinate), expectedToken: token)
    }

    public func handleError(isDenied: Bool) {
        guard let token = fixToken else { return }
        finishFix(.failure(isDenied ? .denied : .noFix), expectedToken: token)
    }

    private func finishAuthorization(_ status: WatchLocationAuthorization, expectedToken: UUID) {
        guard authToken == expectedToken else { return }
        authToken = nil
        authTimeoutTask?.cancel()
        authTimeoutTask = nil
        let waiters = authWaiters
        authWaiters.removeAll()
        for waiter in waiters {
            waiter.resume(returning: status)
        }
    }

    private func finishFix(_ result: Result<WatchCoordinate, WatchLocationError>, expectedToken: UUID) {
        guard fixToken == expectedToken else { return }
        fixToken = nil
        fixTimeoutTask?.cancel()
        fixTimeoutTask = nil
        let waiters = fixWaiters
        fixWaiters.removeAll()
        for waiter in waiters {
            waiter.resume(returning: result)
        }
    }
}
