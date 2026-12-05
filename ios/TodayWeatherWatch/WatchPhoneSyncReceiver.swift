import Foundation
import TWWatch
import WatchConnectivity

/// Watch end of the optional, versioned phone settings sync (#3339).
///
/// Activates `WCSession` at launch, then validates every delivery path (the retained application
/// context after activation, `didReceiveApplicationContext`, `didReceiveUserInfo` and
/// `didReceiveMessage`) through `WatchPhoneSyncInbox`. Accepted catalogs are stored atomically in the
/// shared Watch store, whose catalog/units notifications update the open `WatchAppSession`;
/// `onApplied` then reloads the complications. The Watch works without any sync.
final class WatchPhoneSyncReceiver: NSObject, WCSessionDelegate, @unchecked Sendable {
    private let store: WatchSnapshotStore
    private let session: WCSession?
    private let onApplied: @Sendable () -> Void

    init(store: WatchSnapshotStore, onApplied: @escaping @Sendable () -> Void) {
        self.store = store
        self.session = WCSession.isSupported() ? WCSession.default : nil
        self.onApplied = onApplied
        super.init()
    }

    func activate() {
        guard let session else { return }
        session.delegate = self
        if session.activationState == .activated {
            process(session.receivedApplicationContext)
        } else {
            session.activate()
        }
    }

    func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: (any Error)?
    ) {
        guard activationState == .activated else { return }
        // The latest context the phone sent while this app was not running.
        process(session.receivedApplicationContext)
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        process(applicationContext)
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        process(userInfo)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        process(message)
    }

    func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        let applied = process(message)
        replyHandler(["applied": applied])
    }

    @discardableResult
    private func process(_ message: [String: Any]) -> Bool {
        guard !message.isEmpty else { return false }
        let result = WatchPhoneSyncInbox.receive(message, store: store)
        if result.applied {
            onApplied()
        }
        return result.applied
    }
}
