import Testing
import TWDomain

/// App-level entries (#3260, specs/issue-3246.md "Opportunities"), the iOS counterpart of the Android `AppEntriesTest`:
/// background and scene activations as UIKit reports them, and app-level hand-off operations with their snapshot kept
/// across the end of a process (plan "Hand-off returns are app-level").
@MainActor
struct AppOpenEntriesTests {
    /// The snapshot a process leaves for the next one (`UserDefaults` in the app).
    @MainActor final class Mark {
        var value: String?
        private(set) var writes: [String?] = []
        func save(_ value: String?) { self.value = value; writes.append(value) }
    }

    @MainActor final class Fixture {
        let mark: Mark
        let entries: AppOpenEntries
        init(mark: Mark = Mark()) {
            self.mark = mark
            entries = AppOpenEntries(loadMark: { mark.value }, saveMark: { mark.save($0) })
        }

        /// The app goes to the background, then a scene returns.
        func leaveAndReturn() -> AppOpenEntries.Entry? {
            entries.appEnteredBackground()
            return entries.activated()
        }
    }

    @Test("E-1: the process's first activation is the cold entry") func e1() {
        let f = Fixture()
        #expect(f.entries.activated() == .init(handoff: false, cold: true, route: .launcher))
    }

    @Test("E-1: a process started in the background is cold at its first foreground entry") func e1Background() {
        let f = Fixture()
        f.entries.appEnteredBackground()
        #expect(f.entries.activated()?.cold == true)
    }

    @Test("E-2, AO-6c: a return after every scene was in the background is an entry, not cold") func e2() {
        let f = Fixture()
        _ = f.entries.activated()
        #expect(f.leaveAndReturn() == .init(handoff: false, cold: false, route: .launcher))
    }

    @Test("E-3, E-5, E-11: an activation without a background is no entry; one transition is one entry") func e3e5e11() {
        let f = Fixture()
        _ = f.entries.activated()
        #expect(f.entries.activated() == nil, "Control Center, a prompt, another scene")
        #expect(f.leaveAndReturn() != nil)
        #expect(f.entries.activated() == nil, "the second scene of the transition")
    }

    @Test("E-8: a route delivered before the activation routes the entry; then it resets") func e8() {
        for route in [EntryRoute.widget, .notification, .deepLink] {
            let f = Fixture()
            f.entries.routed(route)
            #expect(f.entries.activated()?.route == route, "cold \(route)")
            f.entries.appEnteredBackground()
            f.entries.routed(route)
            #expect(f.entries.activated()?.route == route, "warm \(route)")
            #expect(f.leaveAndReturn()?.route == .launcher, "the next plain return")
        }
    }

    @Test("E-8: a route while the app is in the foreground belongs to no entry") func e8Foreground() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.routed(.deepLink)
        #expect(f.leaveAndReturn()?.route == .launcher)
    }

    @Test("E-9: a system open that left the app makes the return a hand-off, from any scene, once") func e9() {
        let f = Fixture()
        _ = f.entries.activated()
        let open = f.entries.begin(.open)
        f.entries.launched(open)
        #expect(f.leaveAndReturn()?.handoff == true)
        #expect(f.mark.value == nil, "the return consumed the snapshot")
        #expect(f.leaveAndReturn()?.handoff == false, "the next return is ordinary")
    }

    @Test("E-9, CODEX-3267-8: an asynchronous open, with other scenes' input before it, is still the app's hand-off")
    func e9AsyncOpen() {
        let f = Fixture()
        _ = f.entries.activated()
        // The feedback mail waits for WebKit's answer; meanwhile another scene is activated and used.
        _ = f.entries.activated()
        let mail = f.entries.begin(.open)
        _ = f.entries.activated()
        f.entries.launched(mail)
        #expect(f.leaveAndReturn()?.handoff == true)
    }

    @Test("E-9, CODEX-3267-22: another scene's activation never clears an open in progress") func e9OtherScene() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.begin(.open)
        // Scene B is activated (no background), then the app leaves and A returns.
        #expect(f.entries.activated() == nil)
        #expect(f.leaveAndReturn()?.handoff == true)
    }

    @Test("E-9, CODEX-3267-23: a late failure of one open leaves another's hand-off; only failures make it ordinary")
    func e9LateFailure() {
        let f = Fixture()
        _ = f.entries.activated()
        let a = f.entries.begin(.open)
        f.entries.launched(a)
        let b = f.entries.begin(.open)
        f.entries.appEnteredBackground()
        f.entries.failed(b)
        #expect(f.mark.value == a.uuidString, "the persisted snapshot keeps A only")
        #expect(f.entries.activated()?.handoff == true, "A has not failed")
        // Only B, failing after the background: the return is ordinary.
        let g = Fixture()
        _ = g.entries.activated()
        let only = g.entries.begin(.open)
        g.entries.appEnteredBackground()
        #expect(g.mark.value == only.uuidString)
        g.entries.failed(only)
        #expect(g.mark.value == nil)
        #expect(g.entries.activated()?.handoff == false)
    }

    @Test("E-9: a hand-off return after the process ended is marked once") func e9ProcessDeath() {
        let mark = Mark()
        let first = Fixture(mark: mark)
        _ = first.entries.activated()
        first.entries.begin(.open)
        first.entries.appEnteredBackground()
        #expect(mark.value != nil)
        // iOS ends the process in the background; the app returns in a new process.
        let second = Fixture(mark: mark)
        #expect(second.entries.activated() == .init(handoff: true, cold: true, route: .launcher))
        #expect(mark.value == nil)
        let third = Fixture(mark: mark)
        #expect(third.entries.activated()?.handoff == false, "consumed once")
    }

    @Test("E-2: an open that failed before the background leaves nothing") func e2Opens() {
        let f = Fixture()
        _ = f.entries.activated()
        let refused = f.entries.begin(.open)
        f.entries.failed(refused)
        #expect(f.leaveAndReturn()?.handoff == false)
        #expect(f.mark.writes.allSatisfy { $0 == nil })
    }

    @Test("E-9, CODEX-3267-25: an open still pending at the background counts, however late; a later launched still counts")
    func e9LateLaunch() {
        let f = Fixture()
        _ = f.entries.activated()
        let open = f.entries.begin(.open)
        // 5,001 ms pass (WebKit's answer, a slow system), then the app leaves and the system reports the launch.
        f.entries.appEnteredBackground()
        f.entries.launched(open)
        #expect(f.entries.activated()?.handoff == true)
    }

    @Test("E-9, CODEX-3267-26: a background before the new process's first entry keeps the persisted snapshot")
    func e9BackgroundBeforeFirstEntry() {
        let mark = Mark()
        let first = Fixture(mark: mark)
        _ = first.entries.activated()
        first.entries.begin(.open)
        first.entries.appEnteredBackground()
        #expect(mark.value != nil)
        // The new process starts in the background (a push, a background task) before the user returns.
        let second = Fixture(mark: mark)
        second.entries.appEnteredBackground()
        #expect(mark.value != nil, "not overwritten by the new process's empty snapshot")
        #expect(second.entries.activated() == .init(handoff: true, cold: true, route: .launcher))
        #expect(mark.value == nil, "consumed by the entry")
    }

    @Test("E-9, E-2: a sheet or form counts while it shows; closed before the background it is dropped") func sheets() {
        let f = Fixture()
        _ = f.entries.activated()
        let sheet = f.entries.begin(.sheet)
        #expect(f.leaveAndReturn()?.handoff == true, "an app chosen in the share sheet, however long it showed")
        #expect(f.leaveAndReturn()?.handoff == true, "still open at the next background")
        f.entries.ended(sheet)
        #expect(f.leaveAndReturn()?.handoff == false, "closed: the next return is ordinary")
        // Cancelled, completed in the app, or a privacy form that was never shown.
        let cancelled = f.entries.begin(.sheet)
        f.entries.ended(cancelled)
        #expect(f.leaveAndReturn()?.handoff == false)
    }

    @Test("E-10: an ad click-through makes the next return a hand-off, once") func e10() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.clickedThrough()
        #expect(f.leaveAndReturn()?.handoff == true)
        #expect(f.leaveAndReturn()?.handoff == false)
    }

    @Test("E-10, CODEX-3267-28: a banner destroyed during its in-app screen: only the first return after the click is a hand-off")
    func e10BannerDestroyed() {
        let f = Fixture()
        _ = f.entries.activated()
        // The click shows the store inside the app; the banner is destroyed before that screen is dismissed.
        f.entries.clickedThrough()
        #expect(f.leaveAndReturn()?.handoff == true, "the click's mark, consumed")
        for i in 1...3 { #expect(f.leaveAndReturn()?.handoff == false, "ordinary return \(i)") }
    }

    @Test("E-10, CODEX-3267-30: two clicks are one mark: hand-off once, then ordinary") func e10TwoClicks() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.clickedThrough()
        f.entries.clickedThrough()
        #expect(f.leaveAndReturn()?.handoff == true)
        #expect(f.leaveAndReturn()?.handoff == false)
    }

    @Test("E-10: the click mark survives the end of the process") func e10ProcessDeath() {
        let mark = Mark()
        let first = Fixture(mark: mark)
        _ = first.entries.activated()
        first.entries.clickedThrough()
        first.entries.appEnteredBackground()
        let second = Fixture(mark: mark)
        #expect(second.entries.activated()?.handoff == true)
        #expect(Fixture(mark: mark).entries.activated()?.handoff == false)
    }

    @Test("E-10, CODEX-3267-31: a click reported after the background joins the open snapshot: the next return is a hand-off, then ordinary")
    func e10ClickAfterBackground() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.appEnteredBackground()
        // The click callback arrives after the background notification.
        f.entries.clickedThrough()
        #expect(f.mark.value != nil, "persisted at once")
        #expect(f.entries.activated()?.handoff == true)
        #expect(f.leaveAndReturn()?.handoff == false, "the following return draws")
    }

    @Test("E-10, CODEX-3267-31: a click reported after the background survives the end of the process")
    func e10ClickAfterBackgroundProcessDeath() {
        let mark = Mark()
        let first = Fixture(mark: mark)
        _ = first.entries.activated()
        first.entries.appEnteredBackground()
        first.entries.clickedThrough()
        let second = Fixture(mark: mark)
        #expect(second.entries.activated()?.handoff == true)
        #expect(Fixture(mark: mark).entries.activated()?.handoff == false)
    }

    @Test("E-10, CODEX-3267-31: clicks before and after the background make one hand-off return only")
    func e10ClicksAroundBackground() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.clickedThrough()
        f.entries.appEnteredBackground()
        f.entries.clickedThrough()
        f.entries.clickedThrough()
        #expect(f.entries.activated()?.handoff == true)
        #expect(f.leaveAndReturn()?.handoff == false)
        #expect(f.leaveAndReturn()?.handoff == false)
    }

    @Test("E-9, CODEX-3267-31: an open started and failed between the background and the return leaves nothing; launched counts")
    func e9OperationsInTheOpenSnapshot() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.appEnteredBackground()
        let refused = f.entries.begin(.open)
        f.entries.failed(refused)
        #expect(f.entries.activated()?.handoff == false)
        f.entries.appEnteredBackground()
        let late = f.entries.begin(.open)
        f.entries.launched(late)
        #expect(f.entries.activated()?.handoff == true)
        #expect(f.leaveAndReturn()?.handoff == false)
    }

    @Test("E-9, CODEX-3267-34: a sheet reported after the background keeps counting after the return until it ends")
    func e9SheetAfterBackground() {
        let f = Fixture()
        _ = f.entries.activated()
        f.entries.appEnteredBackground()
        let sheet = f.entries.begin(.sheet)
        #expect(f.entries.activated()?.handoff == true)
        // The app leaves again with the sheet still showing; it closes while the app is in the background.
        f.entries.appEnteredBackground()
        f.entries.ended(sheet)
        #expect(f.entries.activated()?.handoff == true, "the sheet was showing at that background")
        #expect(f.leaveAndReturn()?.handoff == false, "ended: the next return is ordinary")
    }

    @Test("E-2: a fresh launch with no snapshot is ordinary") func e2Fresh() {
        let f = Fixture()
        #expect(f.entries.activated()?.handoff == false)
    }
}
