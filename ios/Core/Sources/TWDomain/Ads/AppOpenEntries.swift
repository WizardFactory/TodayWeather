import Foundation

/// App-level entries for App Open (#3260, specs/issue-3246.md "Opportunities"), on the main actor. iOS reports when
/// the app as a whole enters the background (every scene backgrounded, `appEnteredBackground`) and each time a scene
/// becomes foreground-active (`activated`). An entry is the first activation after the app was in the background, or
/// the process's first (E-1, E-2); an inactive→active cycle without a background (Control Center, Notification Center, a
/// system alert or permission prompt), another scene activating while one is in the foreground, and the second of two
/// activations of one transition are none (E-3, E-5, E-11). The ported rules are the Android `AppEntries` (#3258).
///
/// The route of the entry (a widget, a notification, a link, a URL, a user activity or a shortcut, E-8) is reported
/// with `routed` as UIKit delivers it, at the scene's connection or before its activation; the owner also lets a route
/// that arrives within its settle period after the activation skip the entry (`AppOpenService.routeSettleMs`).
///
/// Hand-offs the app starts (settings, store, browser, mail, the share sheet, the privacy form, an ad click-through:
/// E-9, E-10) mark the next entry `handoff` when the app enters the background while one is open (`beginHandoff` …
/// `endHandoff`) or within `handoffLeaveMs` of `expectReturn`. Each operation keeps the session of the scene that started
/// it (CODEX-3267-8). An activation without a background, a start that failed (`cancelReturn`) or a sheet or form that
/// closed without the app leaving (`endHandoff`) leaves no mark (CODEX-3267-9). A mark that left the app is also kept
/// (`saveMark`, with that operation's scene session), so the return to that scene after the process ended (iOS ends the
/// app when a privacy setting changes) is marked too, once; a new session (the app was removed from the app switcher)
/// is an ordinary launch.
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

    /// A hand-off moves the app out at once: a background later than this after `expectReturn` is not that hand-off.
    public static let handoffLeaveMs: Int64 = 5000

    private let clock: () -> Int64
    private let loadMark: () -> String?
    private let saveMark: (String?) -> Void
    private var inForeground = false
    private var firstEntry = true
    private var route = EntryRoute.launcher
    /// Announced hand-offs, each its own operation: when, and from which scene session (CODEX-3267-18).
    private var timed: [(id: UUID, at: Int64, session: String?)] = []
    /// Sheets and forms open now, in the order they opened, each with its scene session.
    private var open: [(id: UUID, session: String?)] = []
    private var left = false

    /// `loadMark` and `saveMark` keep the session of a hand-off that left the app across the end of the process.
    public init(clock: @escaping () -> Int64, loadMark: @escaping () -> String? = { nil },
                saveMark: @escaping (String?) -> Void = { _ in }) {
        self.clock = clock
        self.loadMark = loadMark
        self.saveMark = saveMark
    }

    /// Every scene is in the background. `fallback`: the scene that was foreground-active last, for a hand-off whose
    /// operation named none.
    public func appEnteredBackground(session fallback: String?) {
        inForeground = false
        route = .launcher
        let now = clock()
        let announced = timed.last { now - $0.at <= Self.handoffLeaveMs }
        timed = []
        guard announced != nil || !open.isEmpty else { return clearHandoff() }
        // The operation that left the app: the announced one, else the sheet or form opened last.
        let session = announced.map { $0.session } ?? open.last?.session
        if !left {
            left = true
            saveMark(session ?? fallback ?? "")
        }
    }

    /// The entry comes from a widget, a notification or a link (E-8); a route while the app is in the foreground is no
    /// entry's.
    public func routed(_ route: EntryRoute) {
        guard !inForeground, route != .launcher else { return }
        self.route = route
    }

    /// The scene of `session` became foreground-active: the entry, once per transition, or nil.
    public func activated(session: String) -> Entry? {
        guard !inForeground else {
            // An activation without a background: a hand-off announced before it never left the app.
            timed = []
            return nil
        }
        inForeground = true
        let cold = firstEntry
        var handoff = left
        if firstEntry {
            firstEntry = false
            if let previous = loadMark() {
                if previous == session { handoff = true }
                if !left { saveMark(nil) }
            }
        }
        let entry = Entry(handoff: handoff, cold: cold, route: route)
        route = .launcher
        clearHandoff()
        return entry
    }

    /// The app is about to hand off to the system (`UIApplication.open`) or an ad was clicked through, from the scene of
    /// `session`: an operation of its own, which `cancelReturn` with its id withdraws.
    @discardableResult
    public func expectReturn(session: String?) -> UUID {
        let id = UUID()
        timed.append((id, clock(), session))
        return id
    }

    /// The hand-off announced as `id` did not start: nothing left the app for it (CODEX-3265-8); other operations
    /// keep their marks (CODEX-3267-18).
    public func cancelReturn(_ id: UUID) {
        timed.removeAll { $0.id == id }
    }

    /// A sheet or form of the app that can hand off while it shows (the share sheet, the privacy form) opened in the
    /// scene of `session`; `endHandoff` with the answer when it closes.
    @discardableResult
    public func beginHandoff(session: String?) -> UUID {
        let id = UUID()
        open.append((id, session))
        return id
    }

    /// The sheet or form closed. An app it handed off to left the app while it showed and is marked then; closing
    /// without leaving (cancelled, completed in the app, never shown) marks nothing.
    public func endHandoff(_ id: UUID) {
        open.removeAll { $0.id == id }
    }

    private func clearHandoff() {
        timed = []
        if left {
            left = false
            saveMark(nil)
        }
    }
}
