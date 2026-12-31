import Foundation
import TWModel
import TWStorage

/// The app state as push registration reads and writes it. In the app this is the `AppStateHolder` (IN-07), the
/// single writer of the state file, so a stored token never overwrites another writer's change.
public protocol PushStateAccess: Sendable {
    /// The state now; nil before the migration has finished.
    func pushState() async -> AppState?
    /// Stores `token` as the push token over the state as it is now; throws when it could not be saved.
    @discardableResult func storePushToken(_ token: String?) async throws -> AppState
    /// The state once every change asked for before has been saved; throws when that save failed.
    func savedPushState() async throws -> AppState
    /// Changes the push state over the state as it is now and returns once saved; throws when it could not be saved.
    func changePush(_ change: @escaping @Sendable (inout PushState) -> Void) async throws
    func acknowledgePushDelete(_ slot: Int) async throws
}

extension AppStateHolder: PushStateAccess {
    public func pushState() async -> AppState? { state }

    @discardableResult public func storePushToken(_ token: String?) async throws -> AppState {
        try await update { $0.push.fcmToken = token }
    }

    public func acknowledgePushDelete(_ slot: Int) async throws {
        try await update { $0.pendingPushDeletes.remove(slot) }
    }

    public func savedPushState() async throws -> AppState {
        try await update { _ in }
    }

    public func changePush(_ change: @escaping @Sendable (inout PushState) -> Void) async throws {
        try await update { change(&$0.push) }
    }
}

/// Runs push registrations (`PushRegistration`) one at a time (IN-04, #2953): the Android `PushSync` and
/// `PushTokenWorker` of AN-04. Each reads the state, sends its requests one after the other, waiting for each
/// answer, and then stores the token, so tokens B then C are replaced A→B, then B→C.
///
/// Tokens FCM delivers while the app runs wait in `PushTokenQueue` (stored there before anything is sent; the
/// Android app hands them to WorkManager) and are registered in order of arrival by `drain()`, in this process or,
/// when it ends first, in the next one, in the foreground or in the background. A token leaves the queue only after
/// the state holds it, so the next process sends its replacement again from the token stored then. As in the Cordova
/// and Android apps, failed requests are not retried and the token is stored anyway; the next open posts the list with
/// it. `context` returns nil when no request can be built (no server URL or `Device-Id`): nothing is sent or stored
/// then, and queued tokens wait.
public actor PushSync {
    public struct Outcome: Sendable, Equatable {
        public let requests: [PushRequest]
        /// The HTTP status of each request; nil when it did not complete.
        public let statuses: [Int?]
    }

    private let state: any PushStateAccess
    private let queue: PushTokenQueue
    private let transport: any PushTransport
    private let context: @Sendable (AppState) -> PushRegistration.Context?
    /// The registration that runs last; the next one waits for it (the Android `Mutex`).
    private var tail: Task<Void, Never>?

    public init(state: any PushStateAccess, queue: PushTokenQueue, transport: any PushTransport,
                context: @escaping @Sendable (AppState) -> PushRegistration.Context?) {
        self.state = state
        self.queue = queue
        self.transport = transport
        self.context = context
    }

    /// What the Cordova `Push.init` does when the app is opened: queued tokens first, then the repair, the
    /// replacement of a changed token and the post of the list (when a token exists). `token` (the current FCM token,
    /// if one is known) is read when this registration's turn comes. Nil when no request can be built.
    public func open(token: @escaping @Sendable () async -> String?) async -> Outcome? {
        await serialized { [self] in
            _ = await self.registerQueued()
            guard let shown = await self.state.pushState(), self.context(shown) != nil else { return nil }
            let current = shown.pushPlaces == nil ? shown : try? await self.state.savedPushState()
            guard let current, let ctx = self.context(current) else { return nil }
            let result = PushRegistration.onStart(current.push, places: current.places, token: await token(), context: ctx)
            guard let outcome = await self.send(result, over: current) else { return nil }
            var requests = outcome.requests, statuses = outcome.statuses
            for slot in current.pendingPushDeletes.sorted() {
                if let removed = await self.removeRegistration(slot) {
                    requests += removed.requests
                    statuses += removed.statuses
                }
            }
            return Outcome(requests: requests, statuses: statuses)
        }
    }

    /// Stores `token` in the queue at once, without waiting for a registration in flight (the Android `onNewToken`
    /// hands it to WorkManager at once; CODEX-IN04A-1). A blank token is ignored, as the Cordova token callback ignores
    /// it. False when it could not be queued. `drain()` registers it.
    public nonisolated func enqueue(token: String) -> Bool {
        guard PushRegistration.accepts(token) else { return true }
        do {
            try queue.append(token)
            return true
        } catch {
            return false
        }
    }

    /// `enqueue(token:)`, then the registration of the queued tokens.
    @discardableResult
    public func receive(token: String) async -> Bool {
        guard enqueue(token: token) else { return false }
        _ = await drain()
        return true
    }

    /// `Push.updateUnits()` after a unit change (IN-12; the Android `updateUnits`): the list posted again with the
    /// units saved by then, after the registrations before it. The state is read once the changes asked for before
    /// are saved; when that save fails nothing is sent (the next open posts the list with the units then saved).
    @discardableResult
    public func updateUnits() async -> Outcome? {
        await serialized { [self] in
            guard let current = try? await self.state.savedPushState(), let ctx = self.context(current) else { return nil }
            let result = PushRegistration.onUnitsChanged(current.push, places: current.places, context: ctx)
            return await self.send(result, over: current)
        }
    }

    /// `Push.removePushListByCityIndex(index)` (S02, IN-11; the Android `removeCity` of AN-11), after the registrations
    /// before it. Managed slots are already retired in the saved state and remain reserved until the scoped
    /// deletions are acknowledged. A legacy caller still saves the removal here. Other slots keep their addresses.
    @discardableResult
    public func removeCity(_ index: Int) async -> Outcome? {
        await serialized { [self] in await self.removeRegistration(index) }
    }

    private func removeRegistration(_ slot: Int) async -> Outcome? {
        guard let current = try? await state.savedPushState() else { return nil }
        let managed = current.pushPlaces != nil
        if managed {
            guard current.pendingPushDeletes.contains(slot) else { return nil }
            if !current.push.hasDeletionCredential {
                try? await state.acknowledgePushDelete(slot)
                return Outcome(requests: [], statuses: [])
            }
        }
        guard let ctx = context(current) else { return nil }
        let result = PushRegistration.onCityRemoved(current.push, index: slot, context: ctx)
        var requests = result.requests
        if managed, let token = current.push.fcmToken, !token.isEmpty, let id = current.push.registrationId, !id.isEmpty {
            // Pre-FCM rows may still be under registrationId, even once the first FCM token is saved.
            var legacy = current.push
            legacy.fcmToken = nil
            requests += PushRegistration.onCityRemoved(legacy, index: slot, context: ctx).requests
        }
        if requests.isEmpty { return Outcome(requests: [], statuses: []) }
        if !managed {
            do {
                try await state.changePush { $0 = PushRegistration.onCityRemoved($0, index: slot, context: ctx).state }
            } catch { return nil }
        }
        var statuses: [Int?] = []
        for request in requests { statuses.append(await transport.send(request)) }
        if managed, statuses.allSatisfy({ $0.map { (200..<300).contains($0) } == true }) {
            try? await state.acknowledgePushDelete(slot)
        }
        return Outcome(requests: requests, statuses: statuses)
    }

    /// The post after an S09 save (`_postPushList`, IN-14 #2963; the Android `postPlace` of AN-14). The save itself is a
    /// change of the page (`AlarmPage`), shown and saved at once as the Cordova list changed before S09 went back, so
    /// S02's next visit sees it. When its turn comes this posts `index`'s list as saved then: a later save or the place's
    /// removal in between is what the server gets. When the state cannot be saved nothing is sent and nothing fails, as
    /// for the other writes. Nil when no request can be built.
    @discardableResult
    public func postPlace(_ index: Int) async -> Outcome? {
        await post { PushRegistration.placePost($0.push, index: index, context: $1) }
    }

    /// The post after O06's OK (`enableAlertForOldAlarm`, IN-14; the answer is a change, `AlertIntro.answer`): the whole
    /// list as saved then.
    @discardableResult
    public func postList() async -> Outcome? {
        await post { PushRegistration.listPost($0.push, context: $1) }
    }

    private func post(_ requests: @escaping @Sendable (AppState, PushRegistration.Context) -> [PushRequest]) async -> Outcome? {
        await serialized { [self] in
            guard let current = try? await self.state.savedPushState(), let ctx = self.context(current) else { return nil }
            let built = requests(current, ctx)
            var statuses: [Int?] = []
            for request in built { statuses.append(await self.transport.send(request)) }
            return Outcome(requests: built, statuses: statuses)
        }
    }

    /// Registers the queued tokens in order of arrival (each like the Cordova token callback while the app runs).
    @discardableResult
    public func drain() async -> [Outcome] {
        await serialized { [self] in await self.registerQueued() }
    }

    private func registerQueued() async -> [Outcome] {
        var outcomes: [Outcome] = []
        while let token = try? queue.pending().first {
            guard let current = await state.pushState(), let ctx = context(current) else { break }
            let result = PushRegistration.onTokenRefresh(current.push, places: current.places, token: token,
                                                         context: ctx)
            // The token leaves the queue only after a save holding it succeeded, also when the state shows it
            // already (a change whose save failed stays shown; CODEX-IN04A-2).
            guard let outcome = await send(result, over: current, alwaysStore: true) else { break }
            outcomes.append(outcome)
            guard (try? queue.removeFirst(token)) != nil else { break }
        }
        return outcomes
    }

    /// Sends the requests in order, each after the answer to the one before, then stores a changed token (with
    /// `alwaysStore`, the token in any case) over the state as it is now. Nil when the token cannot be stored (the
    /// queue keeps it for the next process).
    private func send(_ result: PushRegistration.Result, over current: AppState, alwaysStore: Bool = false) async -> Outcome? {
        let token = result.state.fcmToken
        if current.pushPlaces != nil, PushRegistration.isFirst(over: current.push.fcmToken),
           let token, PushRegistration.accepts(token) {
            // Persist the first sending credential before any POST. A racing retirement either removes the row
            // before this snapshot or retains its slot for DELETE after the POST.
            guard let enrolled = try? await state.storePushToken(token) else { return nil }
            let posts = context(enrolled).map {
                PushRegistration.onStart(enrolled.push, places: enrolled.places, token: nil, context: $0).requests
            } ?? []
            let requests = result.requests.flatMap { $0.method == "POST" ? posts : [$0] }
            var statuses: [Int?] = []
            for request in requests { statuses.append(await transport.send(request)) }
            return Outcome(requests: requests, statuses: statuses)
        }
        var statuses: [Int?] = []
        for request in result.requests { statuses.append(await transport.send(request)) }
        if alwaysStore || !JSString.same(token, current.push.fcmToken) {
            do {
                try await state.storePushToken(result.state.fcmToken)
            } catch {
                return nil
            }
        }
        return Outcome(requests: result.requests, statuses: statuses)
    }

    /// Runs `body` after every registration started before it.
    private func serialized<T: Sendable>(_ body: @escaping @Sendable () async -> T) async -> T {
        let previous = tail
        let task = Task<T, Never> {
            await previous?.value
            return await body()
        }
        tail = Task { _ = await task.value }
        return await task.value
    }
}
