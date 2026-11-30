import Testing
import TWDomain

/// App-level entries (#3260, specs/issue-3246.md "Opportunities"), the iOS counterpart of the Android `AppEntriesTest`:
/// background and scene activations as UIKit reports them, hand-off marks and the mark kept across the end of a process.
@MainActor
struct AppOpenEntriesTests {
    /// The hand-off mark a process leaves for the next one (`UserDefaults` in the app).
    @MainActor final class Mark {
        var value: String?
        private(set) var writes: [String?] = []
        func save(_ value: String?) { self.value = value; writes.append(value) }
    }

    @MainActor final class Fixture {
        var now: Int64 = 0
        let mark: Mark
        let entries: AppOpenEntries
        init(mark: Mark = Mark()) {
            self.mark = mark
            var clock: () -> Int64 = { 0 }
            entries = AppOpenEntries(clock: { clock() }, loadMark: { mark.value }, saveMark: { mark.save($0) })
            clock = { [unowned self] in now }
        }
    }

    @Test("E-1: the process's first activation is the cold entry") func e1() {
        let f = Fixture()
        #expect(f.entries.activated(session: "s") == .init(handoff: false, cold: true, route: .launcher))
    }

    @Test("E-1: a process started in the background is cold at its first foreground entry") func e1Background() {
        let f = Fixture()
        f.entries.appEnteredBackground(session: nil)
        #expect(f.entries.activated(session: "s")?.cold == true)
    }

    @Test("E-2, AO-6c: a return after every scene was in the background is an entry, not cold") func e2() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s") == .init(handoff: false, cold: false, route: .launcher))
    }

    @Test("E-3: an inactive→active cycle without a background is no entry") func e3() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        // Control Center, Notification Center, a system alert or permission prompt: resign active, become active.
        #expect(f.entries.activated(session: "s") == nil)
    }

    @Test("E-5: another scene activating while one is in the foreground is no entry") func e5() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        #expect(f.entries.activated(session: "t") == nil)
    }

    @Test("E-11: two activations of one transition (two scenes, duplicate callbacks) are one entry") func e11() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s") != nil)
        #expect(f.entries.activated(session: "t") == nil)
        #expect(f.entries.activated(session: "s") == nil)
    }

    @Test("E-8: a widget, notification or link delivered before the activation routes the entry; then it resets") func e8() {
        for route in [EntryRoute.widget, .notification, .deepLink] {
            let f = Fixture()
            f.entries.routed(route)
            #expect(f.entries.activated(session: "s")?.route == route, "cold \(route)")
            f.entries.appEnteredBackground(session: "s")
            f.entries.routed(route)
            #expect(f.entries.activated(session: "s")?.route == route, "warm \(route)")
            f.entries.appEnteredBackground(session: "s")
            #expect(f.entries.activated(session: "s")?.route == .launcher, "the next plain return")
        }
    }

    @Test("E-8: a route while the app is in the foreground belongs to no entry") func e8Foreground() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.routed(.deepLink)
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.route == .launcher)
    }

    @Test("E-9: a hand-off that left the app marks the return") func e9() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.expectReturn(session: "s")
        f.now = 300
        f.entries.appEnteredBackground(session: "s")
        #expect(f.mark.value == "s")
        #expect(f.entries.activated(session: "s")?.handoff == true)
        #expect(f.mark.value == nil, "the return within the process clears the kept mark")
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false, "the next return is ordinary")
    }

    @Test("E-9: a hand-off that never left does not mark a later return") func e9Never() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.expectReturn(session: "s")
        f.now = AppOpenEntries.handoffLeaveMs + 1
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false)
        #expect(f.mark.writes.isEmpty)
    }

    @Test("E-9: a hand-off returning without a background (a confirmation alert) clears its mark") func e9Alert() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.expectReturn(session: "s")
        #expect(f.entries.activated(session: "s") == nil)
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false)
    }

    @Test("E-2: a failed hand-off start clears its mark for the next return") func e2Failed() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        let open = f.entries.expectReturn(session: "s")
        f.entries.cancelReturn(open)
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false)
    }

    @Test("E-9: the share sheet or the privacy form open while the app leaves marks the return, however long it showed") func e9Sheet() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        let sheet = f.entries.beginHandoff(session: "s")
        f.now = 60_000
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == true)
        f.entries.endHandoff(sheet)
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false, "closed: the next return is ordinary")
    }

    @Test("CODEX-3267-9, E-2: a share sheet or privacy form that closed without leaving marks nothing")
    func e2ClosedWithoutLeaving() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        // The share sheet: cancelled, or completed inside the app.
        let sheet = f.entries.beginHandoff(session: "s")
        f.now = 30_000
        f.entries.endHandoff(sheet)
        // The user leaves by the home gesture right after.
        f.now += 1000
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false)
        // The privacy form: not required, so never shown.
        let form = f.entries.beginHandoff(session: "s")
        f.entries.endHandoff(form)
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == false)
        #expect(f.mark.writes.isEmpty)
    }

    @Test("CODEX-3267-8: each operation keeps its own scene; the mark names the scene that left") func operationScene() {
        let f = Fixture()
        _ = f.entries.activated(session: "A")
        _ = f.entries.activated(session: "B")
        f.entries.expectReturn(session: "A")
        f.entries.appEnteredBackground(session: "B")
        #expect(f.mark.value == "A", "the scene that opened settings, not the last active one")
        let sheet = Fixture()
        _ = sheet.entries.activated(session: "A")
        sheet.entries.beginHandoff(session: "B")
        sheet.entries.appEnteredBackground(session: "A")
        #expect(sheet.mark.value == "B", "the scene whose share sheet left")
    }

    @Test("CODEX-3267-18: a failed open withdraws only its own mark") func failedOpenIsItsOwn() {
        let f = Fixture()
        _ = f.entries.activated(session: "A")
        _ = f.entries.activated(session: "B")
        let a = f.entries.expectReturn(session: "A")
        f.entries.expectReturn(session: "B")
        f.entries.cancelReturn(a)
        f.entries.appEnteredBackground(session: "B")
        #expect(f.mark.value == "B")
        #expect(f.entries.activated(session: "B")?.handoff == true, "B's open left the app")
    }

    @Test("E-10: an ad click-through marks the return") func e10() {
        let f = Fixture()
        _ = f.entries.activated(session: "s")
        f.entries.expectReturn(session: "s")
        f.entries.appEnteredBackground(session: "s")
        #expect(f.entries.activated(session: "s")?.handoff == true)
    }

    @Test("E-9: a hand-off return to the same scene after the process ended is marked once") func e9ProcessDeath() {
        let mark = Mark()
        let first = Fixture(mark: mark)
        _ = first.entries.activated(session: "s")
        first.entries.expectReturn(session: "s")
        first.entries.appEnteredBackground(session: "s")
        // iOS ends the process in the background (a privacy setting changed); the user returns to the same scene.
        let second = Fixture(mark: mark)
        #expect(second.entries.activated(session: "s") == .init(handoff: true, cold: true, route: .launcher))
        #expect(mark.value == nil)
        let third = Fixture(mark: mark)
        #expect(third.entries.activated(session: "s")?.handoff == false, "consumed once")
    }

    @Test("E-2: a fresh launch after an unreturned hand-off (a new scene session) is ordinary and consumes the mark") func e2NewSession() {
        let mark = Mark()
        mark.value = "old"
        let f = Fixture(mark: mark)
        #expect(f.entries.activated(session: "new")?.handoff == false)
        #expect(mark.value == nil)
    }
}
