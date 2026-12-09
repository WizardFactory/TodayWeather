#if DEBUG
import Foundation
import TWWatch

/// Debug builds only: Release and TestFlight builds do not compile this file's contents (#3340).
///
/// Lets ios/tools/watch-manual/run-watch-capture.sh drive the real app on a watchOS Simulator, where
/// `simctl openurl` cannot open the app's URL scheme and no touch input is available. Both inputs enter
/// through the production paths:
///   -TWWatchCaptureCatalog <JSON>   a `WatchSettingsSyncPayload`, applied through `WatchPhoneSyncInbox`
///                                    as a WatchConnectivity delivery from the phone would be
///   -TWWatchCaptureRoute <URL>      a `todayweather-watch://` URL, passed to `WatchAppSession.handleURL`
///                                    as a complication tap would be
///   -TWWatchCaptureComplication <mode>  renders a Debug-only Watch Face complication slot preview
///                                    from real `TWWatch` formatters and local fixture snapshots
enum WatchCaptureComplicationMode: String {
    case f1Departure = "f1-departure"
    case f2Rain = "f2-rain"
    case f3Air = "f3-air"
    case staleExpired = "stale-expired"
    case unknownRemoved = "unknown-removed"
}

enum WatchCaptureLaunch {
    static func catalogMessage(arguments: [String] = ProcessInfo.processInfo.arguments) -> [String: Any]? {
        guard let json = value(after: "-TWWatchCaptureCatalog", in: arguments),
              let payload = try? JSONDecoder().decode(WatchSettingsSyncPayload.self, from: Data(json.utf8)) else {
            return nil
        }
        return try? WatchSyncEnvelope.encode(payload)
    }

    static func route(arguments: [String] = ProcessInfo.processInfo.arguments) -> URL? {
        value(after: "-TWWatchCaptureRoute", in: arguments).flatMap(URL.init(string:))
    }

    static func complicationMode(
        arguments: [String] = ProcessInfo.processInfo.arguments
    ) -> WatchCaptureComplicationMode? {
        value(after: "-TWWatchCaptureComplication", in: arguments)
            .flatMap(WatchCaptureComplicationMode.init(rawValue:))
    }

    private static func value(after flag: String, in arguments: [String]) -> String? {
        guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
        return arguments[index + 1]
    }
}
#endif
