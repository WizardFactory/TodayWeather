import Foundation
import Testing
import TWStorage
import TWWatch
@testable import TodayWeather

/// The phone end of the versioned Watch catalog sync (#3339): payload building, identity, revisions and
/// delivery across WatchConnectivity session states. No paired Watch or WCSession is used.
struct WatchSharingTests {
    final class FakeTransport: WatchSyncTransport, @unchecked Sendable {
        private let lock = NSLock()
        private var _supported = true
        private var _activated = false
        private var _paired = false
        private var _installed = false
        private var _activateCalls = 0
        private var _sent: [[String: Any]] = []
        private var _failNextSend = false

        var isSupported: Bool { lock.withLock { _supported } }
        var isActivated: Bool { lock.withLock { _activated } }
        var isPaired: Bool { lock.withLock { _paired } }
        var isWatchAppInstalled: Bool { lock.withLock { _installed } }
        var activateCalls: Int { lock.withLock { _activateCalls } }
        var sent: [[String: Any]] { lock.withLock { _sent } }

        func set(supported: Bool? = nil, activated: Bool? = nil, paired: Bool? = nil, installed: Bool? = nil, failNextSend: Bool? = nil) {
            lock.withLock {
                if let supported { _supported = supported }
                if let activated { _activated = activated }
                if let paired { _paired = paired }
                if let installed { _installed = installed }
                if let failNextSend { _failNextSend = failNextSend }
            }
        }

        func activate() {
            lock.withLock { _activateCalls += 1 }
        }

        struct SendFailure: Error {}

        func updateApplicationContext(_ context: [String: Any]) throws {
            try lock.withLock {
                if _failNextSend {
                    _failNextSend = false
                    throw SendFailure()
                }
                _sent.append(context)
            }
        }
    }

    final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var value: Date
        init(_ value: Date) { self.value = value }
        var now: Date { lock.withLock { value } }
        func set(_ date: Date) { lock.withLock { value = date } }
    }

    private static let seoul = Place(currentPosition: false, disable: false, name: "회현동", address: "대한민국 서울특별시 중구 회현동",
                                     country: "KR", location: Location(lat: 37.56, long: 126.98))
    private static let busan = Place(currentPosition: false, disable: false, name: "부산", address: "대한민국 부산광역시",
                                     country: "KR", location: Location(lat: 35.179, long: 129.075))
    private static let disabled = Place(currentPosition: false, disable: true, name: "제주", address: "대한민국 제주특별자치도",
                                        country: "KR", location: Location(lat: 33.5, long: 126.53))
    private static let noCoordinate = Place(currentPosition: false, disable: false, name: "대구", address: "대한민국 대구광역시",
                                            country: "KR", location: nil)
    private static let currentPosition = Place(currentPosition: true, disable: false, name: "현재", address: "대한민국 서울특별시",
                                               country: "KR", location: Location(lat: 37.5, long: 127.0))

    private static func defaults() -> (UserDefaults, String) {
        let suite = "net.wizardfactory.todayweather.watchsharing.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return (defaults, suite)
    }

    private static func state(_ places: [Place], units: UnitSettings = .defaults(region: "KR"), placeIndex: Int = 0) -> AppState {
        AppState(places: places, placeIndex: placeIndex, units: units)
    }

    private static func decode(_ context: [String: Any]) throws -> WatchSettingsSyncPayload {
        try WatchSyncEnvelope.decode(context).get()
    }

    @Test func payloadKeepsOnlyEnabledSavedPlacesWithCoordinates() {
        let content = WatchSharing.content(Self.state([Self.currentPosition, Self.disabled, Self.noCoordinate, Self.seoul, Self.busan]))
        #expect(content.savedPlaces.map(\.id) == [WidgetSharing.id(Self.seoul), WidgetSharing.id(Self.busan)])
        #expect(content.savedPlaces.map(\.name) == ["회현동", "부산"])
        #expect(content.savedPlaces[0].lat == 37.56 && content.savedPlaces[0].long == 126.98)
        #expect(content.savedPlaces[0].address == "대한민국 서울특별시 중구 회현동")
        #expect(!content.savedPlaces.contains { $0.id == "current" })
    }

    @Test func unitsCarryAllSixSettingsIncludingTheAirStandard() {
        let units = UnitSettings(temperatureUnit: "F", windSpeedUnit: "mph", pressureUnit: "inHg", distanceUnit: "mi",
                                 precipitationUnit: "in", airUnit: "airnow")
        let content = WatchSharing.content(Self.state([Self.seoul], units: units))
        #expect(content.units == WatchUnits(temperatureUnit: "F", windSpeedUnit: "mph", pressureUnit: "inHg",
                                            distanceUnit: "mi", precipitationUnit: "in", airUnit: "airnow"))
    }

    @Test func savedPlaceIDsSurviveReorderEditsOfOtherPlacesAndPhoneSelection() {
        let original = WatchSharing.content(Self.state([Self.currentPosition, Self.seoul, Self.busan], placeIndex: 1))
        var editedBusan = Self.busan
        editedBusan.location = Location(lat: 35.2, long: 129.1)
        // Reordered, with Busan edited and a different phone selection.
        let changed = WatchSharing.content(Self.state([editedBusan, Self.seoul, Self.currentPosition], placeIndex: 0))
        let seoulID = WidgetSharing.id(Self.seoul)
        #expect(original.savedPlaces.contains { $0.id == seoulID })
        #expect(changed.savedPlaces.contains { $0.id == seoulID })
        #expect(original.savedPlaces.first { $0.id == seoulID } == changed.savedPlaces.first { $0.id == seoulID })
        // The phone's selected index is not part of the payload.
        #expect(WatchSharing.content(Self.state([Self.seoul, Self.busan], placeIndex: 0))
            == WatchSharing.content(Self.state([Self.seoul, Self.busan], placeIndex: 1)))
        // Acquiring coordinates keeps the identity (the hash covers the address and name only).
        var seoulWithoutCoordinates = Self.seoul
        seoulWithoutCoordinates.location = nil
        #expect(WidgetSharing.id(seoulWithoutCoordinates) == seoulID)
    }

    @Test func revisionsIncreaseMonotonicallyAndUnchangedContentIsNotResent() throws {
        let (defaults, suite) = Self.defaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let transport = FakeTransport()
        transport.set(activated: true, paired: true, installed: true)
        let clock = Clock(Date(timeIntervalSince1970: 1_800_000_000))
        let sync = WatchPhoneSync(transport: transport, defaults: defaults, now: { clock.now })

        sync.publish(Self.state([Self.seoul]))
        sync.publish(Self.state([Self.seoul]))
        #expect(transport.sent.count == 1, "the same content is sent once")

        // The phone clock moves backwards: the revision still increases.
        clock.set(Date(timeIntervalSince1970: 1_700_000_000))
        sync.publish(Self.state([Self.seoul, Self.busan]))
        #expect(transport.sent.count == 2)
        let first = try Self.decode(transport.sent[0])
        let second = try Self.decode(transport.sent[1])
        #expect(first.revision == 1_800_000_000_000)
        #expect(second.revision == first.revision + 1)
        #expect(second.savedPlaces.map(\.id) == [WidgetSharing.id(Self.seoul), WidgetSharing.id(Self.busan)])

        // A new sender (next launch) continues after the persisted revision.
        let relaunched = WatchPhoneSync(transport: transport, defaults: defaults, now: { clock.now })
        relaunched.publish(Self.state([Self.busan]))
        #expect(try Self.decode(transport.sent[2]).revision == second.revision + 1)
    }

    @Test func pendingCatalogWaitsForActivationPairingAndInstallationThenSendsOnlyTheLatest() throws {
        let (defaults, suite) = Self.defaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let transport = FakeTransport()
        let sync = WatchPhoneSync(transport: transport, defaults: defaults, now: { Date(timeIntervalSince1970: 1_800_000_000) })

        // Delayed activation: the first publish requests activation once and keeps the payload.
        sync.publish(Self.state([Self.seoul]))
        sync.publish(Self.state([Self.seoul, Self.busan]))
        #expect(transport.activateCalls == 1)
        #expect(transport.sent.isEmpty)

        // Activated, but no paired Watch.
        transport.set(activated: true)
        sync.handle(.activationCompleted(activated: true))
        #expect(transport.sent.isEmpty)
        #expect(sync.pendingPayload != nil)

        // Paired, but the Watch app is not installed.
        transport.set(paired: true)
        sync.handle(.watchStateChanged)
        #expect(transport.sent.isEmpty)

        // Installed: the newest catalog is delivered once.
        transport.set(installed: true)
        sync.handle(.watchStateChanged)
        #expect(transport.sent.count == 1)
        let delivered = try Self.decode(transport.sent[0])
        #expect(delivered.savedPlaces.map(\.id) == [WidgetSharing.id(Self.seoul), WidgetSharing.id(Self.busan)])
        #expect(delivered.schemaVersion == WatchSettingsSyncPayload.currentSchemaVersion)
        #expect(sync.pendingPayload == nil)

        sync.handle(.watchStateChanged)
        #expect(transport.sent.count == 1, "nothing is resent without a new catalog")
    }

    @Test func failedSendAndDeactivationKeepThePayloadForTheNextAttempt() throws {
        let (defaults, suite) = Self.defaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let transport = FakeTransport()
        transport.set(activated: true, paired: true, installed: true, failNextSend: true)
        let sync = WatchPhoneSync(transport: transport, defaults: defaults, now: { Date(timeIntervalSince1970: 1_800_000_000) })

        sync.publish(Self.state([Self.seoul]))
        #expect(transport.sent.isEmpty)
        #expect(sync.pendingPayload != nil)

        // Switching watches deactivates the session; it is activated again and the payload sent.
        transport.set(activated: false)
        sync.handle(.deactivated)
        #expect(transport.activateCalls == 1)
        transport.set(activated: true)
        sync.handle(.activationCompleted(activated: true))
        #expect(transport.sent.count == 1)
    }

    @Test func unsupportedSessionSendsNothing() {
        let (defaults, suite) = Self.defaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let transport = FakeTransport()
        transport.set(supported: false)
        let sync = WatchPhoneSync(transport: transport, defaults: defaults)
        sync.publish(Self.state([Self.seoul]))
        #expect(transport.activateCalls == 0)
        #expect(transport.sent.isEmpty)
        #expect(defaults.object(forKey: WatchPhoneSync.revisionKey) == nil)
    }

    @Test func watchAppliesDeliveredCatalogsInRevisionOrderOnly() throws {
        let (phoneDefaults, phoneSuite) = Self.defaults()
        let (watchDefaults, watchSuite) = Self.defaults()
        defer {
            phoneDefaults.removePersistentDomain(forName: phoneSuite)
            watchDefaults.removePersistentDomain(forName: watchSuite)
        }
        let transport = FakeTransport()
        transport.set(activated: true, paired: true, installed: true)
        let clock = Clock(Date(timeIntervalSince1970: 1_800_000_000))
        let sync = WatchPhoneSync(transport: transport, defaults: phoneDefaults, now: { clock.now })
        sync.publish(Self.state([Self.seoul, Self.busan]))
        clock.set(Date(timeIntervalSince1970: 1_800_000_100))
        sync.publish(Self.state([Self.busan]))

        let store = WatchSnapshotStore(defaults: watchDefaults)
        // The newer catalog arrives first; the older one is then rejected.
        #expect(WatchPhoneSyncInbox.receive(transport.sent[1], store: store).applied)
        let late = WatchPhoneSyncInbox.receive(transport.sent[0], store: store)
        #expect(late == .processed(.rejectedStale(appliedRevision: try Self.decode(transport.sent[1]).revision)))
        #expect(store.savedPlaces().map(\.id) == [WidgetSharing.id(Self.busan)])
    }

    @MainActor @Test func appLaunchWithoutWidgetSharingNeverStartsTheWatchSync() async {
        let transport = FakeTransport()
        let (defaults, suite) = Self.defaults()
        defer { defaults.removePersistentDomain(forName: suite) }
        let sync = WatchPhoneSync(transport: transport, defaults: defaults)
        let launch = AppLaunch(store: MemoryStore(), environment: .init(preferredLanguages: ["ko-KR"], photosURL: nil, version: "test"),
                               sharesWidgets: false, watchSync: sync, weatherCache: nil, placeSearch: { nil })
        launch.migrationFinished(ShellFixture.state())
        await launch.holder.saved()
        #expect(transport.activateCalls == 0)
        #expect(transport.sent.isEmpty)
        #expect(sync.pendingPayload == nil)
    }
}
