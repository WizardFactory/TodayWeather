import CoreLocation
import Foundation
import TWWatch

/// Watch foreground Core Location adapter bridging `CLLocationManager` to `WatchLocationSession`.
/// Requests when-in-use authorization, coalesces concurrent callers, and requires a fresh fix.
@MainActor
final class WatchLocationAccess: NSObject, WatchLocationDriver {
    private let manager: CLLocationManager
    private lazy var session = WatchLocationSession(driver: self)

    override init() {
        self.manager = CLLocationManager()
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    var authorizationStatus: WatchLocationAuthorization {
        Self.mapAuthorization(manager.authorizationStatus)
    }

    func locationServicesEnabled() async -> Bool {
        await Task.detached { CLLocationManager.locationServicesEnabled() }.value
    }

    func requestWhenInUseAuthorization() {
        manager.requestWhenInUseAuthorization()
    }

    func cachedLocation() -> WatchLocationFixSample? {
        guard let loc = manager.location else { return nil }
        return WatchLocationFixSample(
            coordinate: WatchCoordinate(lat: loc.coordinate.latitude, long: loc.coordinate.longitude),
            timestamp: loc.timestamp,
            horizontalAccuracy: loc.horizontalAccuracy
        )
    }

    func requestLocation() {
        manager.requestLocation()
    }

    var onLateAuthorizationGranted: (@MainActor () -> Void)? {
        get { session.onLateAuthorizationGranted }
        set { session.onLateAuthorizationGranted = newValue }
    }

    func requestCurrentCoordinate() async -> Result<WatchCoordinate, WatchLocationError> {
        await session.requestCurrentCoordinate()
    }

    private static func mapAuthorization(_ status: CLAuthorizationStatus) -> WatchLocationAuthorization {
        switch status {
        case .authorizedWhenInUse, .authorizedAlways: .authorized
        case .denied: .denied
        case .restricted: .restricted
        case .notDetermined: .notDetermined
        @unknown default: .denied
        }
    }
}

extension WatchLocationAccess: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor [weak self] in
            self?.session.handleAuthorizationChange(Self.mapAuthorization(status))
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let samples = locations.map { loc in
            WatchLocationFixSample(
                coordinate: WatchCoordinate(lat: loc.coordinate.latitude, long: loc.coordinate.longitude),
                timestamp: loc.timestamp,
                horizontalAccuracy: loc.horizontalAccuracy
            )
        }
        Task { @MainActor [weak self] in
            self?.session.handleLocations(samples)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        let isDenied = (error as? CLError)?.code == .denied
        Task { @MainActor [weak self] in
            self?.session.handleError(isDenied: isDenied)
        }
    }
}
