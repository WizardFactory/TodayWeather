import Foundation

/// App-level entries for App Open (#3260, specs/issue-3246.md "Opportunities"), on the main actor. iOS reports when
/// the app as a whole enters the background (every scene backgrounded, `appEnteredBackground`) and each time a scene
/// becomes foreground-active (`activated`). An entry is the first activation after the app was in the background, or
/// the process's first (E-1, E-2); an inactive→active cycle without a background (Control Center, Notification Center, a
/// system alert or permission prompt), another scene activating while one is in the foreground, and the second of two
/// activations of one transition are none (E-3, E-5, E-11). The ported rules are the Android `AppEntries` (#3258).
///
/// The route of the entry (a widget, a notification, a link, a URL, a user activity or a quick action, E-8) is
/// reported with `routed` as UIKit delivers it, at the scene's connection or before its activation; the owner also lets
/// a route that arrives within its settle period after the activation skip the entry (`AppOpenService.routeSettleMs`).
///
/// Hand-off returns are app-level (E-9, E-10; plan "Hand-off returns are app-level"). Each hand-off the app starts is an
/// operation of its own (`begin`): a system open (settings, the store, the browser, mail; also when it starts after an
/// asynchronous step), an ad click-through, or a sheet or form that can hand off while it shows (the share sheet, the
/// privacy form). An open reports its outcome (`launched`, `failed`); a sheet or form reports its close (`ended`). No
/// operation belongs to a scene, and no scene activation clears one.
///
/// When the app enters the background it snapshots the operations still alive (a sheet or form open now; an open or
/// click-through not failed and started or reported launched within `handoffLeaveMs`) and persists the snapshot. The
/// next entry, from any scene, is a hand-off return while the snapshot holds an operation that has not reported
/// failure; a failure marks only its own operation, whenever it arrives, also after the background. The entry consumes
/// the snapshot, and the process's first entry consumes a snapshot the previous process persisted (iOS ends the app in
/// the background when a privacy setting changes). A sheet or form that closes before the app went to the background
/// is dropped. Erring this way skips at most one opportunity.
@MainActor
public final class AppOpenEntries {
    /// One entry. `cold`: the process's first foreground entry, the cold launch (E-1); every later one is a return (E-2).
    public struct Entry: Equatable, Sendable {
        public var handoff: Bool
        public var cold: Bool
        public var route: EntryRoute

        public init(handoff: Bool, cold: Bool, route: EntryRoute) {
            self.handoff = handoff
            self.cold = cold
            self.route = route
        }
    }

    /// What a hand-off operation is.
    public enum HandoffKind: Sendable {
        /// A system open or an ad click-through: it leaves the app at once, or not at all.
        case open
        /// A sheet or form of the app: it can hand off at any time while it shows.
        case sheet
    }

    /// An open that has not left the app this long after it started (or reported launched) left nothing.
    public static let handoffLeaveMs: Int64 = 5000

    private struct Operation {
        let kind: HandoffKind
        var at: Int64
        var failed = false
    }

    private let clock: () -> Int64
    private let loadMark: () -> String?
    private let saveMark: (String?) -> Void
    private var inForeground = false
    private var firstEntry = true
    private var route = EntryRoute.launcher
    /// Operations started since the last background (and sheets still open).
    private var live: [UUID: Operation] = [:]
    /// The operations alive when the app last went to the background, until an entry consumes them: whether each failed.
    private var snapshot: [UUID: Bool] = [:]

    /// `loadMark` and `saveMark` keep the snapshot across the end of the process.
    public init(clock: @escaping () -> Int64, loadMark: @escaping () -> String? = { nil },
                saveMark: @escaping (String?) -> Void = { _ in }) {
        self.clock = clock
        self.loadMark = loadMark
        self.saveMark = saveMark
    }

    /// Every scene is in the background: the operations alive now become the snapshot, persisted.
    public func appEnteredBackground() {
        inForeground = false
        route = .launcher
        let now = clock()
        for (id, operation) in live where !operation.failed {
            if operation.kind == .sheet || now - operation.at <= Self.handoffLeaveMs { snapshot[id] = false }
        }
        // Opens are spent by the background; sheets still open keep counting.
        live = live.filter { $0.value.kind == .sheet && !$0.value.failed }
        persist()
    }

    /// The entry comes from a widget, a notification or a link (E-8); a route while the app is in the foreground is no
    /// entry's.
    public func routed(_ route: EntryRoute) {
        guard !inForeground, route != .launcher else { return }
        self.route = route
    }

    /// A scene became foreground-active: the entry, once per transition, or nil. It never clears an operation.
    public func activated() -> Entry? {
        guard !inForeground else { return nil }
        inForeground = true
        let cold = firstEntry
        var handoff = snapshot.values.contains(false)
        if firstEntry {
            firstEntry = false
            // The previous process's snapshot: its operations could no longer report a failure.
            if let previous = loadMark(), !previous.isEmpty { handoff = true }
        }
        snapshot = [:]
        persist()
        return Entry(handoff: handoff, cold: cold, route: route)
    }

    /// A hand-off of `kind` starts.
    @discardableResult
    public func begin(_ kind: HandoffKind) -> UUID {
        let id = UUID()
        live[id] = Operation(kind: kind, at: clock())
        return id
    }

    /// The system reports that the open `id` launched.
    public func launched(_ id: UUID) {
        live[id]?.at = clock()
    }

    /// The open `id` failed: it never makes a hand-off return, whenever this arrives (CODEX-3267-23).
    public func failed(_ id: UUID) {
        live[id]?.failed = true
        if snapshot[id] != nil {
            snapshot[id] = true
            persist()
        }
    }

    /// The sheet or form `id` closed. Closed before the app went to the background (cancelled, completed in the app,
    /// never shown), it is dropped (E-2); one that was open at a background stays in that snapshot.
    public func ended(_ id: UUID) {
        live[id] = nil
    }

    /// The persisted snapshot: the operations that have not failed, or nil.
    private func persist() {
        let alive = snapshot.filter { !$0.value }.keys.map(\.uuidString).sorted()
        saveMark(alive.isEmpty ? nil : alive.joined(separator: ","))
    }
}
