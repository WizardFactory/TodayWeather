import Foundation
import Testing
import TWData
import TWDomain
import TWModel
import TWStorage

@MainActor
struct PushNavigationTests {
    private let daegu = Place(currentPosition: false, disable: false, name: "Daegu", address: "Daegu KR",
                              location: Location(lat: 35.871, long: 128.601))
    private let busan = Place(currentPosition: false, disable: false, name: "Busan", address: "Busan KR",
                              location: Location(lat: 35.179, long: 129.075))

    private func row(_ slot: Int, _ place: Place, category: String = "alarm") -> JSONObject {
        var value = JSONObject([("cityIndex", .number(slot)), ("id", .number(1)), ("enable", .bool(true)),
                                ("name", .string(place.name!)), ("category", .string(category))])
        value["location"] = .object(JSONObject([("lat", .number(place.location!.lat)), ("long", .number(place.location!.long))]))
        return value
    }

    private nonisolated static func context(_ state: AppState) -> PushRegistration.Context {
        var context = PushRegistration.Context(deviceId: "fixture", language: "ko-KR", appVersion: "1", units: state.units,
                                               now: Date(timeIntervalSince1970: 0), zone: .gmt)
        context.navigation = state
        return context
    }

    @Test func legacyAgreementBeforeRepairReservesSurvivingSlots() throws {
        let indexOnly = JSONObject([("cityIndex", .number(2)), ("category", .string("alarm"))])
        let conflict = row(4, daegu).setting("name", .string("Busan"))
        var state = AppState(places: [.currentPositionPlaceholder, busan, daegu], placeIndex: 1,
            push: PushState(fcmToken: "fixture", records: [row(1, daegu), row(1, daegu, category: "alert"), indexOnly, conflict]))
        state.restorePushPlaces()
        #expect(state.pushSlot(for: 2) == 1)
        #expect(state.pushSlot(for: 1) == nil)
        let slot = state.bindPushSlot(for: 1)
        #expect(slot == 3)
        let result = PushRegistration.onStart(state.push, places: state.places, token: nil, context: Self.context(state))
        let posted = try #require(result.requests.first?.body.arrayValue)
        #expect(posted[0]["placeKey"] == posted[1]["placeKey"])
        #expect(posted[0]["placeKey"]?.stringValue == state.pushPlaces?[2].key)
        #expect(posted[2]["placeKey"] == nil)
        #expect(posted[3]["placeKey"] == nil && posted[3]["name"]?.stringValue == "Busan")
    }

    @Test func movingIdentitySurvivesTokenChangesAndRejectsOldPoint() throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving, busan], push: PushState(fcmToken: "old", records: [row(0, moving)]))
        state.restorePushPlaces()
        let original = try #require(state.pushPlaces?.first)
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        var fields = ["navVersion": "1", "placeKey": original.key, "navKind": "weather", "cityIndex": "0",
                      "currentLocationVersion": try #require(original.movingVersion)]
        let tap = try #require(PushEntry(data: fields, title: nil, body: nil, platformID: "move"))
        #expect(tap.index(in: state) == 0)
        holder.change { $0.push.fcmToken = "new" }
        #expect(holder.state?.pushPlaces?.first == original)
        holder.change { $0.places[0].location = busan.location }
        let newest = try #require(holder.state)
        #expect(tap.index(in: newest) == nil)
        fields["currentLocationVersion"] = newest.pushPlaces?.first?.movingVersion
        #expect(PushEntry(data: fields, title: nil, body: nil, platformID: "new")?.index(in: newest) == 0)
        fields["currentLocationVersion"] = nil
        #expect(PushEntry(data: fields, title: nil, body: nil, platformID: "bad")?.index(in: newest) == nil)
    }

    @Test(arguments: [false, true])
    func pendingDeleteRetriesThenReleasesSlotZero(legacyCredential: Bool) async throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], push: PushState(registrationId: legacyCredential ? "legacy" : nil,
            fcmToken: "fixture", records: [row(0, moving).setting("enable", .bool(false))]))
        state.restorePushPlaces()
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AppStateStore(url: dir.appendingPathComponent("state.json"))
        let holder = AppStateHolder(store: store)
        holder.load(state)
        holder.change { $0.places[0].disable = true }
        let queue = PushTokenQueue(url: dir.appendingPathComponent("tokens.json"))
        let failed = PushSync(state: holder, queue: queue, transport: HeldTransport(status: nil)) { Self.context($0) }
        let first = await failed.removeCity(0)
        #expect(first?.requests.first?.method == "DELETE")
        var persisted = try #require(try store.load())
        #expect(persisted.pendingPushDeletes == [0])
        #expect(persisted.bindPushSlot(for: 0) == nil)
        let restored = AppStateHolder(store: store)
        restored.load(persisted)
        let transport = HeldTransport()
        let sync = PushSync(state: restored, queue: queue, transport: transport) { Self.context($0) }
        let reopened = await sync.open { nil }
        #expect(reopened?.requests.map(\.method) == (legacyCredential ? ["DELETE", "DELETE"] : ["DELETE"]))
        #expect(reopened?.requests.first?.body["fcmToken"]?.stringValue == "fixture")
        if legacyCredential { #expect(reopened?.requests.last?.body["registrationId"]?.stringValue == "legacy") }
        #expect(restored.state?.pendingPushDeletes.isEmpty == true)
        restored.change {
            $0.places[0].disable = false
        }
        restored.change { _ = $0.bindPushSlot(for: 0) }
        #expect(restored.state?.pushSlot(for: 0) == 0)
        _ = await sync.removeCity(0)
        #expect(transport.requests.count == (legacyCredential ? 2 : 1))
    }

    @Test func disabledLocalRecordsCanReuseSlotZeroWithoutAServer() async throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], placeIndex: 0,
                             push: PushState(records: [row(0, moving).setting("enable", .bool(false))]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        holder.change { $0 = PlaceList.disableCurrent($0, true) }
        let transport = HeldTransport()
        let sync = PushSync(state: holder, queue: PushTokenQueue(url: FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)), transport: transport) { _ in nil }
        _ = await sync.removeCity(0)
        holder.change { $0 = PlaceList.disableCurrent($0, false) }
        var posts: [Int] = []
        let page = AlarmPage(holder: holder, notifications: NotificationsDouble(available: false, permission: false),
                             post: { posts.append($0) }, openSettings: {})
        page.open(fav: 0)
        page.save()
        #expect(transport.requests.isEmpty)
        #expect(holder.state?.pendingPushDeletes.isEmpty == true)
        #expect(holder.state?.pushSlot(for: 0) == 0)
        #expect(posts == [0])
    }

    @Test func pendingServerRemovalKeepsTheAlarmEditorOpen() {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], placeIndex: 0,
                             push: PushState(fcmToken: "fixture", records: [row(0, moving).setting("enable", .bool(false))]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        holder.change { $0 = PlaceList.disableCurrent($0, true) }
        holder.change { $0 = PlaceList.disableCurrent($0, false) }
        var retries: [Int] = []
        let page = AlarmPage(holder: holder, notifications: NotificationsDouble(available: false, permission: false),
                             post: { _ in Issue.record("Posted a pending slot") }, openSettings: {},
                             retryRemoval: { retries.append($0) })
        page.open(fav: 0)
        page.save()
        #expect(!page.closed)
        #expect(page.popup == .registrationPending)
        page.answerRegistrationBlock(confirm: true)
        #expect(retries == [0])
        #expect(!page.closed)
        #expect(holder.state?.pendingPushDeletes == [0])
    }

    @Test(arguments: [false, true], [false, true])
    func bothDisablePathsRetireDisabledSettingsThroughTheHolder(search: Bool, credential: Bool) throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        let other = row(3, busan)
        var state = AppState(places: [moving, busan], push: PushState(registrationId: credential ? "legacy" : nil, records: [
            row(0, moving).setting("enable", .bool(false)),
            row(0, moving, category: "alert").setting("enable", .bool(false)), other
        ]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        var slots: [Set<Int>] = []
        holder.pushSlotsRetired = { slots.append($0) }
        let repository = WeatherRepository(baseURL: nil, cacheDirectory: nil)
        let session = WeatherSession(repository: repository, holder: holder, acceptLanguage: { "en" })
        let page = PlacesPage(holder: holder, repository: repository, session: session, geocode: GeocodeClient(baseURL: nil),
                              location: LocationDouble(services: false, system: .denied), acceptLanguage: { "en" },
                              removeAlarms: { _ in Issue.record("Duplicate legacy removal") })
        if search {
            session.searchInsteadOfPosition()
            session.searchInsteadOfPosition()
        } else {
            page.setCurrentPosition(false)
            page.setCurrentPosition(false)
        }
        let disabled = try #require(holder.state)
        #expect(disabled.places[0].disable)
        #expect(disabled.push.records == [other])
        #expect(slots == (credential ? [[0]] : []))
        holder.change { $0 = PlaceList.disableCurrent($0, false) }
        var enabled = try #require(holder.state)
        let slot = enabled.bindPushSlot(for: 0)
        #expect(slot == (credential ? nil : 0))
    }

    @Test func ambiguousSlotRequiresExplicitDiscard() {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        let legacy = row(0, busan)
        var state = AppState(places: [moving, busan], push: PushState(fcmToken: "fixture", records: [legacy]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        let page = AlarmPage(holder: holder, notifications: NotificationsDouble(available: false, permission: false),
                             post: { _ in Issue.record("Posted before repair") }, openSettings: {})
        page.open(fav: 0)
        page.save()
        #expect(page.popup == .repairCurrentRegistration)
        page.answerRegistrationBlock(confirm: false)
        #expect(holder.state?.push.records == [legacy])
        #expect(holder.state?.pendingPushDeletes.isEmpty == true)
        page.save()
        page.answerRegistrationBlock(confirm: true)
        #expect(holder.state?.push.records.isEmpty == true)
        #expect(holder.state?.pendingPushDeletes == [0])
        #expect(!page.closed)
    }

    @Test(.timeLimit(.minutes(1))) func firstPostAlreadyHasCredentialWhenThePlaceIsRetired() async throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], push: PushState(records: [row(0, moving)]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        let queue = PushTokenQueue(url: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
        let transport = HeldTransport(held: true, holdMethod: "POST")
        let sync = PushSync(state: holder, queue: queue, transport: transport) { Self.context($0) }
        let open = Task { await sync.open { "first-fixture-token" } }
        await transport.waitForRequests(2)
        #expect(holder.state?.push.fcmToken == "first-fixture-token")
        holder.change {
            $0 = PlaceList.disableCurrent($0, true)
            $0.expandShortChart = true
        }
        #expect(holder.state?.pendingPushDeletes == [0])
        transport.release()
        _ = await open.value
        _ = await sync.removeCity(0)
        _ = await sync.removeCity(0)
        #expect(transport.requests.map(\.method) == ["PUT", "POST", "POST", "DELETE"])
        #expect(holder.state?.expandShortChart == true)
        #expect(holder.state?.pendingPushDeletes.isEmpty == true)
    }

    @Test func retirementBeforeTheFirstCredentialOmitsTheStaleList() async throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], push: PushState(records: [row(0, moving)]))
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        let queue = PushTokenQueue(url: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
        let transport = HeldTransport()
        let sync = PushSync(state: holder, queue: queue, transport: transport) { Self.context($0) }
        _ = await sync.open {
            try? await holder.update { $0 = PlaceList.disableCurrent($0, true) }
            return "first-fixture-token"
        }
        _ = await sync.removeCity(0)
        #expect(transport.requests.map(\.method) == ["PUT"])
        #expect(holder.state?.pendingPushDeletes.isEmpty == true)
    }

    @Test(arguments: [false, true])
    func upgradeOnlyReleasesRetiredSlotsWithoutCredentials(credential: Bool) {
        var state = AppState(places: [Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)],
                             push: PushState(fcmToken: credential ? "fixture" : nil))
        state.pendingPushDeletes = [0]
        state.restorePushPlaces()
        let slot = state.bindPushSlot(for: 0)
        #expect(slot == (credential ? nil : 0))
    }

    @Test func editorDoesNotSaveToAReplacementOrRemovedLastRow() {
        var state = AppState(places: [.currentPositionPlaceholder, daegu, busan], placeIndex: 2)
        state.restorePushPlaces()
        let holder = AppStateHolder(store: MemoryStore())
        holder.load(state)
        var calls: [Int] = []
        let page = AlarmPage(holder: holder, notifications: NotificationsDouble(available: false, permission: false),
                             post: { calls.append($0) }, openSettings: {})
        page.open(fav: 2)
        holder.change { $0.places.removeLast() }
        page.setAlert(false)
        page.save()
        #expect(calls.isEmpty)
        #expect(holder.state?.push.records.isEmpty == true)
    }

    @Test func exactWarningCancellationDoesNotMatchAnotherBulletin() throws {
        let key = "0123456789abcdef0123456789abcdef"
        let fields = ["navVersion": "1", "placeKey": key, "navKind": "warning", "cityIndex": "2", "issuer": "KMA",
                      "areaCode": "KR2", "tmFc": "209911070900", "tmSeq": "7", "warnVar": "2", "warnStress": "0", "command": "1"]
        let push = try #require(PushEntry(data: fields, title: "Fixture", body: "Daegu", platformID: "message"))
        guard case .warning(let notice) = push.kind else { Issue.record("Valid warning missing"); return }
        var other = fields
        other["tmSeq"] = "8"
        guard case .warning(let unrelated) = PushEntry(data: other, title: nil, body: nil, platformID: "other")?.kind else {
            Issue.record("Other warning missing"); return
        }
        #expect(notice.selection(now: .now, cancelled: unrelated.reference).status == .unverified)
        #expect(notice.selection(now: .now, cancelled: notice.reference).status == .ended)
        #expect(notice.selection(now: .now).issuedAt == "2099-11-07 09:00 KST")
        other["tmFc"] = "209902300900"
        #expect(PushEntry(data: other, title: nil, body: nil, platformID: "bad")?.kind == nil)
    }

    /// A delivered warning is its own snapshot (issue 2613, A1): the list has no issue and sequence to match it by, so
    /// only its known end or an exact cancellation changes it, and nothing makes it current again.
    @Test func aDeliveredWarningKeepsItsSnapshotAndEndsAtItsKnownEnd() throws {
        let key = "0123456789abcdef0123456789abcdef"
        var fields = ["navVersion": "1", "placeKey": key, "navKind": "warning", "cityIndex": "2", "issuer": "KMA",
                      "areaCode": "KR2", "tmFc": "209911070900", "tmSeq": "7", "warnVar": "2", "warnStress": "0", "command": "1"]
        func notice(_ data: [String: String]) throws -> PushEntry.Notice {
            let push = try #require(PushEntry(data: data, title: "대구 가상 알림", body: "대구광역시 동구", platformID: "message"))
            guard case .warning(let notice) = push.kind else { throw CancellationError() }
            return notice
        }
        let open = try notice(fields)
        #expect(open.selection(now: .distantPast).origin == .notification(reference: "KR2/209911070900/7/2/0/1", end: nil))
        #expect(open.selection(now: .distantFuture).status == .unverified, "no known end: time alone never ends it")
        #expect(open.selection(now: .distantPast).at(.distantFuture).status == .unverified)

        fields["endTime"] = "209911071000"
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(secondsFromGMT: 9 * 3600))
        let end = try #require(calendar.date(from: DateComponents(year: 2099, month: 11, day: 7, hour: 10)))
        let timed = try notice(fields)
        let before = timed.selection(now: end.addingTimeInterval(-1))
        #expect(before.origin == .notification(reference: "KR2/209911070900/7/2/0/1", end: end))
        #expect(before.status == .unverified)
        #expect(before.at(end.addingTimeInterval(-0.001)).status == .unverified)
        #expect(before.at(end).status == .ended, "at its end it is no longer in force")
        #expect(before.at(end.addingTimeInterval(60)).status == .ended)
        #expect(timed.selection(now: end).status == .ended)
        // An ended notice stays ended, and its delivered words and issuance stay what they were.
        let ended = before.at(end)
        #expect(ended.at(end.addingTimeInterval(-3600)).status == .ended)
        #expect(timed.selection(now: .distantPast, cancelled: timed.reference).at(.distantPast).status == .ended)
        for selection in [before, ended] {
            #expect(selection.card.heading == "대구 가상 알림")
            #expect(selection.section.title == "대구 가상 알림")
            #expect(selection.area == "대구광역시 동구")
            #expect(selection.issuedAt == "2099-11-07 09:00 KST")
            #expect(selection.origin == .notification(reference: "KR2/209911070900/7/2/0/1", end: end))
            #expect(selection.section.source == nil, "a delivered notice is never a list notice")
        }
        // Another sequence of the same issue is another delivered notice.
        fields["tmSeq"] = "8"
        #expect(try notice(fields).selection(now: .distantPast).origin == .notification(reference: "KR2/209911070900/8/2/0/1", end: end))
    }

    /// Issue 2613, A1 correction 3 (S16, DR-15): the server sends the earlier of the event's two ends. Issued at
    /// 09:29 KST and ending at 09:32, the notice is in force until 09:32:00 and over from that instant, whenever it
    /// is read.
    @Test func aDeliveredEndIsInForceFromItsOwnMinute() throws {
        var fields = ["navVersion": "1", "placeKey": "0123456789abcdef0123456789abcdef", "navKind": "warning", "cityIndex": "2",
                      "issuer": "KMA", "areaCode": "37", "tmFc": "202612310929", "endTime": "202612310932", "tmSeq": "20",
                      "warnVar": "2", "warnStress": "1", "command": "1"]
        func notice(_ data: [String: String]) -> PushEntry.Notice? {
            guard case .warning(let notice) = PushEntry(data: data, title: "Fixture", body: "Busan", platformID: "message")?.kind
            else { return nil }
            return notice
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(secondsFromGMT: 9 * 3600))
        func kst(_ hour: Int, _ minute: Int, _ second: Int = 0) throws -> Date {
            try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: hour, minute: minute, second: second)))
        }
        let timed = try #require(notice(fields))
        let end = try kst(9, 32)
        let opened = timed.selection(now: try kst(9, 31, 59))
        #expect(opened.origin == .notification(reference: "37/202612310929/20/2/1/1", end: end))
        #expect(opened.status == .unverified)
        #expect(timed.selection(now: end).status == .ended, "opened at its end")
        #expect(timed.selection(now: try kst(9, 34)).status == .ended, "opened after it")
        // Read again later: at an answer or on return.
        #expect(opened.at(try kst(9, 31, 59)).status == .unverified)
        #expect(opened.at(end).status == .ended)
        #expect(opened.at(end).at(try kst(9, 30)).status == .ended, "it does not come back")

        // An end at the issue minute is an end; one before it is not a notice the app can read.
        fields["endTime"] = "202612310929"
        let issue = try kst(9, 29)
        let brief = try #require(notice(fields))
        #expect(brief.selection(now: issue.addingTimeInterval(-1)).origin == .notification(reference: "37/202612310929/20/2/1/1", end: issue))
        #expect(brief.selection(now: issue.addingTimeInterval(-1)).status == .unverified)
        #expect(brief.selection(now: issue).status == .ended)
        fields["endTime"] = "202612310928"
        #expect(notice(fields) == nil)
        // Without an end nothing ends it.
        fields["endTime"] = nil
        let open = try #require(notice(fields))
        #expect(open.selection(now: .distantFuture).origin == .notification(reference: "37/202612310929/20/2/1/1", end: nil))
        #expect(open.selection(now: .distantFuture).at(.distantFuture).status == .unverified)
    }
}
