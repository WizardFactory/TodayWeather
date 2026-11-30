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
/// operation of its own (`begin`), never a scene's:
/// - `.open`: a real switch to another app (`UIApplication.open` for settings, the store, the browser, mail, also after
///   an asynchronous step). It reports `launched` or `failed` when the system answers.
/// - `.sheet`: UI the app owns that can hand off while it shows (the share sheet, the privacy form). It `end`s when it
///   closes.
/// - An ad click-through (banner or App Open, any number of clicks, `clickedThrough`) is one mark of the app that the
///   next return consumes, whether or not the click left the app and whatever the ad shows or dismisses meanwhile: it
///   errs toward skipping that return's opportunity once (E-10, CODEX-3267-28 … -30).
///
/// The owner has two states (plan "the hand-off snapshot stays open until the next return", CODEX-3267-31): while the
/// app is in the foreground it collects operations in its live list; from a background until the next entry the
/// snapshot is open, and every operation or click-through reported in that interval (a click callback that arrives
/// after the background notification, an open the system answers late) is added to the snapshot and persisted, never
/// to the live list. The entry consumes everything collected.
///
/// When the app enters the background it snapshots every operation alive then (any sheet still showing; any open not
/// failed and not ended, however long ago it started) and persists the snapshot, merged with a snapshot an earlier
/// process persisted and no entry has consumed yet (CODEX-3267-26). The next entry, from any scene and also in a new
/// process, is a hand-off return while the snapshot holds an operation that has not reported failure; a failure marks
/// only its own operation, whenever it arrives, also after the background; a late `launched` changes nothing
/// (CODEX-3267-25). The entry consumes the snapshot. No scene activation clears an operation; an operation that ends
/// before the app went to the background is dropped. Erring this way skips at most one opportunity.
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
        /// A real switch to another app.
        case open
        /// Something shown inside the app that can hand off while it shows.
        case sheet
    }

    private struct Operation {
        let kind: HandoffKind
        var failed = false
        /// A sheet reported closed (`ended`).
        var ended = false
    }

    private let loadMark: () -> String?
    private let saveMark: (String?) -> Void
    /// Where a reported operation goes: the live list while the app is in the foreground, else the open snapshot. The
    /// one record of whether the app is in the foreground (CODEX-3267-36).
    private enum Phase { case collectingLive, snapshotOpen }
    private var phase = Phase.snapshotOpen
    private var firstEntry = true
    private var previousLoaded = false
    private var route = EntryRoute.launcher
    /// Operations reported while the app is in the foreground (and sheets still showing since an earlier return).
    private var live: [UUID: Operation] = [:]
    /// The operations alive at the background or reported since, until an entry consumes them, with their kind.
    private var snapshot: [UUID: Operation] = [:]
    /// The click-through mark while it waits for the next background.
    private var clickOperation: UUID?

    /// `loadMark` and `saveMark` keep the snapshot across the end of the process.
    public init(loadMark: @escaping () -> String? = { nil }, saveMark: @escaping (String?) -> Void = { _ in }) {
        self.loadMark = loadMark
        self.saveMark = saveMark
    }

    /// Every scene is in the background: the operations alive now join the snapshot, persisted.
    public func appEnteredBackground() {
        loadPrevious()
        phase = .snapshotOpen
        route = .launcher
        // Everything alive moves into the snapshot; a sheet still showing returns to the live list at the entry.
        for (id, operation) in live where !operation.failed { snapshot[id] = operation }
        live = [:]
        persist()
    }

    /// The entry comes from a widget, a notification or a link (E-8); a route while the app is in the foreground is no
    /// entry's.
    public func routed(_ route: EntryRoute) {
        guard phase == .snapshotOpen, route != .launcher else { return }
        self.route = route
    }

    /// A scene became foreground-active: the entry, once per transition, or nil. It never clears an operation.
    public func activated() -> Entry? {
        guard phase == .snapshotOpen else { return nil }
        loadPrevious()
        phase = .collectingLive
        let cold = firstEntry
        firstEntry = false
        let handoff = snapshot.values.contains { !$0.failed }
        // A sheet that has not ended keeps counting until it ends (CODEX-3267-34).
        for (id, operation) in snapshot where operation.kind == .sheet && !operation.ended && !operation.failed {
            live[id] = Operation(kind: .sheet)
        }
        snapshot = [:]
        persist()
        return Entry(handoff: handoff, cold: cold, route: route)
    }

    /// A hand-off of `kind` starts.
    @discardableResult
    public func begin(_ kind: HandoffKind) -> UUID {
        let id = UUID()
        switch phase {
        case .collectingLive:
            live[id] = Operation(kind: kind)
        case .snapshotOpen:
            loadPrevious()
            snapshot[id] = Operation(kind: kind)
            persist()
        }
        return id
    }

    /// An ad was clicked through: the next return of the app (after a background, also in a new process) is a hand-off
    /// return. More clicks before it add nothing.
    public func clickedThrough() {
        if let click = clickOperation, live[click] != nil || snapshot[click]?.failed == false { return }
        clickOperation = begin(.open)
    }

    /// The system reports that the open `id` launched: it stays an operation until the background, however late.
    public func launched(_ id: UUID) {}

    /// The open `id` failed: it never makes a hand-off return, whenever this arrives (CODEX-3267-23).
    public func failed(_ id: UUID) {
        live[id]?.failed = true
        if snapshot[id] != nil {
            snapshot[id]?.failed = true
            persist()
        }
    }

    /// The operation `id` ended inside the app: a sheet dismissed (cancelled, completed in the app, never shown) or an
    /// open that showed inside the app. Ended before the app went to the background, it is dropped (E-2); one alive at a
    /// background stays in that snapshot.
    public func ended(_ id: UUID) {
        live[id] = nil
        snapshot[id]?.ended = true
    }

    /// The snapshot a process persisted before it ended, once, before this process's first background or entry: its
    /// operations can no longer report a failure.
    private func loadPrevious() {
        guard !previousLoaded else { return }
        previousLoaded = true
        guard let stored = loadMark(), !stored.isEmpty else { return }
        // The previous process's operations: no sheet of it is still showing.
        for text in stored.split(separator: ",") { snapshot[UUID(uuidString: String(text)) ?? UUID()] = Operation(kind: .open) }
    }

    /// The persisted snapshot: the operations that have not failed, or nil.
    private func persist() {
        let alive = snapshot.filter { !$0.value.failed }.keys.map(\.uuidString).sorted()
        saveMark(alive.isEmpty ? nil : alive.joined(separator: ","))
    }
}
