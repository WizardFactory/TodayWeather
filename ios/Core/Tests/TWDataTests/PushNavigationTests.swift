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

    @Test func pendingDeleteRetriesThenReleasesSlotZero() async throws {
        let moving = Place(currentPosition: true, disable: false, name: "Daegu", location: daegu.location)
        var state = AppState(places: [moving], push: PushState(fcmToken: "fixture", records: [row(0, moving)]))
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
        #expect(reopened?.requests.map(\.method) == ["DELETE"])
        #expect(restored.state?.pendingPushDeletes.isEmpty == true)
        restored.change {
            $0.places[0].disable = false
        }
        restored.change { _ = $0.bindPushSlot(for: 0) }
        #expect(restored.state?.pushSlot(for: 0) == 0)
        _ = await sync.removeCity(0)
        #expect(transport.requests.count == 1)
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
}
