import CoreLocation
import Foundation
import TWWatch

/// Distinct Watch foreground location error states (no silent fallback to phone city or default coordinates).
enum WatchLocationError: Error, Equatable, Sendable {
    case servicesDisabled
    case denied
    case restricted
    case noFix
}

/// Foreground Core Location adapter for watchOS.
/// Requests when-in-use authorization and requires a fresh fix (age <= 60 s).
@MainActor
final class WatchLocationAccess: NSObject {
    static let maximumFixAge: TimeInterval = 60
    static let fixTimeout: Duration = .seconds(20)

    private let manager: CLLocationManager
    private var authorizationContinuation: CheckedContinuation<CLAuthorizationStatus, Never>?
    private var fixContinuation: CheckedContinuation<Result<WatchCoordinate, WatchLocationError>, Never>?
    private var timeoutTask: Task<Void, Never>?

    override init() {
        self.manager = CLLocationManager()
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    func requestCurrentCoordinate() async -> Result<WatchCoordinate, WatchLocationError> {
        let servicesEnabled = await Task.detached { CLLocationManager.locationServicesEnabled() }.value
        guard servicesEnabled else {
            return .failure(.servicesDisabled)
        }

        let status = await resolveAuthorizationStatus()
        switch status {
        case .authorizedWhenInUse, .authorizedAlways:
            return await acquireFreshFix()
        case .denied:
            return .failure(.denied)
        case .restricted:
            return .failure(.restricted)
        case .notDetermined:
            return .failure(.denied)
        @unknown default:
            return .failure(.denied)
        }
    }

    private func resolveAuthorizationStatus() async -> CLAuthorizationStatus {
        let current = manager.authorizationStatus
        if current != .notDetermined {
            return current
        }
        return await withCheckedContinuation { continuation in
            if let prior = authorizationContinuation {
                prior.resume(returning: current)
            }
            authorizationContinuation = continuation
            manager.requestWhenInUseAuthorization()
        }
    }

    private func acquireFreshFix() async -> Result<WatchCoordinate, WatchLocationError> {
        if let cached = manager.location, isFresh(cached) {
            return .success(WatchCoordinate(lat: cached.coordinate.latitude, long: cached.coordinate.longitude))
        }

        return await withCheckedContinuation { continuation in
            if let prior = fixContinuation {
                prior.resume(returning: .failure(.noFix))
            }
            fixContinuation = continuation
            timeoutTask?.cancel()
            timeoutTask = Task { @MainActor [weak self] in
                try? await Task.sleep(for: Self.fixTimeout)
                self?.finishFix(.failure(.noFix))
            }
            manager.requestLocation()
        }
    }

    private func isFresh(_ location: CLLocation) -> Bool {
        let age = Date().timeIntervalSince(location.timestamp)
        return age >= -Self.maximumFixAge && age <= Self.maximumFixAge
            && location.horizontalAccuracy >= 0
            && location.coordinate.latitude.isFinite
            && location.coordinate.longitude.isFinite
    }

    private func handleAuthorizationChange(_ status: CLAuthorizationStatus) {
        guard status != .notDetermined, let continuation = authorizationContinuation else { return }
        authorizationContinuation = nil
        continuation.resume(returning: status)
    }

    private func handleLocations(_ locations: [CLLocation]) {
        guard let fresh = locations.reversed().first(where: { isFresh($0) }) else {
            return
        }
        finishFix(.success(WatchCoordinate(lat: fresh.coordinate.latitude, long: fresh.coordinate.longitude)))
    }

    private func handleError(_ error: any Error) {
        if let clError = error as? CLError, clError.code == .denied {
            finishFix(.failure(.denied))
            return
        }
        finishFix(.failure(.noFix))
    }

    private func finishFix(_ result: Result<WatchCoordinate, WatchLocationError>) {
        timeoutTask?.cancel()
        timeoutTask = nil
        guard let continuation = fixContinuation else { return }
        fixContinuation = nil
        continuation.resume(returning: result)
    }
}

extension WatchLocationAccess: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor [weak self] in
            self?.handleAuthorizationChange(status)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        Task { @MainActor [weak self] in
            self?.handleLocations(locations)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        Task { @MainActor [weak self] in
            self?.handleError(error)
        }
    }
}
