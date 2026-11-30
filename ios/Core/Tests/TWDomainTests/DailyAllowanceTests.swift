import Foundation
import Testing
import TWDomain

/// The App Open allowance (specs/issue-3246.md "Allowance"), case for case with the Android `DailyAllowanceTest`: the
/// interstitial's daily cap store generalized from one display to N charges. A new `DailyAllowance` over the same
/// `Disk` is a restart.
@MainActor
struct DailyAllowanceTests {
    /// A record that a failed write leaves as it was (an atomic file write).
    @MainActor final class Disk {
        var stored: AllowanceDay?
        var failWrites = false
        var unreadable = false
        private(set) var writes: [AllowanceDay?] = []
        init(_ stored: AllowanceDay? = nil) { self.stored = stored }

        func allowance() -> DailyAllowance {
            DailyAllowance(load: { [self] in
                if unreadable { throw CocoaError(.fileReadCorruptFile) }
                return stored
            }, save: { [self] day in
                if failWrites { return false }
                stored = day
                writes.append(day)
                return true
            })
        }
    }

    let a = 20_261_130
    let b = 20_261_201

    @Test("AL-1: a reservation charges its date durably before it returns") func al1() throws {
        let disk = Disk()
        let charge = try #require(disk.allowance().reserve(a, cap: 1))
        #expect(charge.date == a)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
    }

    @Test("AL-2: one impression, then a restart with cap 1 is skipped") func al2() throws {
        let disk = Disk()
        let charge = try #require(disk.allowance().reserve(a, cap: 1))
        disk.allowance().impression(charge, date: a)
        let restarted = disk.allowance()
        #expect(!restarted.permits(a, cap: 1))
        #expect(restarted.reserve(a, cap: 1) == nil)
    }

    @Test("AL-3: a later date starts at 0") func al3() {
        let disk = Disk(AllowanceDay(date: a, count: 5))
        #expect(disk.allowance().charged(b) == 0)
        #expect(disk.allowance().permits(b, cap: 1))
        _ = disk.allowance().reserve(b, cap: 1)
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
    }

    @Test("AL-4: a fresh install starts at 0") func al4() {
        let disk = Disk()
        #expect(disk.allowance().charged(a) == 0)
        #expect(disk.allowance().permits(a, cap: 1))
    }

    @Test("AL-4a, AL-4b: an earlier date is skipped; back on B its count is 1") func al4a() throws {
        let disk = Disk()
        let first = try #require(disk.allowance().reserve(a, cap: 1))
        disk.allowance().impression(first, date: a)
        let second = try #require(disk.allowance().reserve(b, cap: 1))
        disk.allowance().impression(second, date: b)
        #expect(disk.allowance().charged(a) == nil, "A is earlier than the stored B")
        #expect(!disk.allowance().permits(a, cap: 1))
        #expect(!disk.allowance().permits(a, cap: .max))
        #expect(disk.allowance().reserve(a, cap: .max) == nil)
        #expect(!disk.allowance().permits(b, cap: 1))
        #expect(disk.allowance().charged(b) == 1)
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
    }

    @Test("AL-4c: an impression on an earlier date changes nothing") func al4c() throws {
        let disk = Disk(AllowanceDay(date: b, count: 1))
        let charge = try #require(disk.allowance().reserve(b, cap: 2))
        disk.allowance().impression(charge, date: a)
        #expect(disk.stored == AllowanceDay(date: b, count: 2))
        #expect(!disk.allowance().permits(b, cap: 2))
        #expect(!disk.allowance().permits(a, cap: 2))
    }

    @Test("AL-4d: an impression after midnight charges the impression date") func al4d() throws {
        let disk = Disk()
        let charge = try #require(disk.allowance().reserve(a, cap: 1))
        disk.allowance().impression(charge, date: b)
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
        #expect(!disk.allowance().permits(b, cap: 1))
    }

    @Test("AL-5: one impression, then cap 1→3 allows two more today") func al5() throws {
        let disk = Disk()
        let first = try #require(disk.allowance().reserve(a, cap: 1))
        disk.allowance().impression(first, date: a)
        #expect(!disk.allowance().permits(a, cap: 1))
        for _ in 0..<2 {
            let allowance = disk.allowance()
            let charge = try #require(allowance.reserve(a, cap: 3))
            allowance.impression(charge, date: a)
        }
        #expect(disk.stored == AllowanceDay(date: a, count: 3))
        #expect(!disk.allowance().permits(a, cap: 3))
    }

    @Test("AL-6, AL-6a: a lowered cap applies to the charged count") func al6() {
        #expect(!Disk(AllowanceDay(date: a, count: 3)).allowance().permits(a, cap: 1))
        let one = Disk(AllowanceDay(date: a, count: 1))
        #expect(!one.allowance().permits(a, cap: 1), "the count equals the cap")
        #expect(one.allowance().permits(a, cap: 3))
    }

    @Test("AL-7: cap 0 never charges") func al7() {
        let disk = Disk()
        #expect(!disk.allowance().permits(a, cap: 0))
        #expect(disk.allowance().reserve(a, cap: 0) == nil)
        #expect(disk.stored == nil && disk.writes.isEmpty)
    }

    @Test("AL-8: a failed persist gives no reservation and consumes nothing") func al8() {
        for previous in [nil, AllowanceDay(date: a, count: 0), AllowanceDay(date: a, count: 1)] {
            let disk = Disk(previous)
            let allowance = disk.allowance()
            disk.failWrites = true
            #expect(allowance.reserve(a, cap: 2) == nil, "previous \(String(describing: previous))")
            #expect(disk.stored == previous)
            #expect(allowance.permits(a, cap: 2), "the failed reservation consumed nothing")
            disk.failWrites = false
            #expect(allowance.reserve(a, cap: 2) != nil)
            #expect(disk.stored == AllowanceDay(date: a, count: (previous?.count ?? 0) + 1))
        }
    }

    @Test("AL-8: cap 1 with a failed persist leaves the allowance") func al8cap1() {
        let disk = Disk()
        let allowance = disk.allowance()
        disk.failWrites = true
        #expect(allowance.reserve(a, cap: 1) == nil)
        #expect(allowance.permits(a, cap: 1))
    }

    @Test("AL-9: a presentation error before an impression refunds, once") func al9() throws {
        let disk = Disk(AllowanceDay(date: a, count: 1))
        let charge = try #require(disk.allowance().reserve(a, cap: 3))
        #expect(disk.stored == AllowanceDay(date: a, count: 2))
        disk.allowance().refund(charge)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        disk.allowance().refund(charge)
        #expect(disk.stored == AllowanceDay(date: a, count: 1), "a second refund of the same charge changes nothing")
    }

    @Test("AL-9: no refund after an impression") func al9AfterImpression() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 1))
        allowance.impression(charge, date: a)
        allowance.refund(charge)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
    }

    @Test("AL-9: a failed refund write stays pending and is written before the next reservation") func al9Pending() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 1))
        disk.failWrites = true
        allowance.refund(charge)
        #expect(disk.stored == AllowanceDay(date: a, count: 1), "the write failed")
        #expect(allowance.permits(a, cap: 1), "the refund counts in this process")
        disk.failWrites = false
        let next = try #require(allowance.reserve(a, cap: 1))
        #expect(next.date == a)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        #expect(disk.writes == [AllowanceDay(date: a, count: 1), AllowanceDay(date: a, count: 0), AllowanceDay(date: a, count: 1)])
    }

    @Test("AL-8: a reservation while a pending write cannot be saved presents nothing") func al8Pending() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 2))
        disk.failWrites = true
        allowance.refund(charge)
        #expect(allowance.reserve(a, cap: 2) == nil)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
    }

    @Test("AL-4d: a failed impression-date write stays pending and is retried before the next read") func al4dPending() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 1))
        disk.failWrites = true
        allowance.impression(charge, date: b)
        #expect(disk.stored == AllowanceDay(date: a, count: 1), "the write failed")
        #expect(!allowance.permits(b, cap: 1), "the impression on B counts in this process")
        #expect(allowance.charged(b) == 1)
        disk.failWrites = false
        #expect(!allowance.permits(b, cap: 1))
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
        #expect(allowance.reserve(b, cap: 1) == nil)
        #expect(allowance.reserve(b, cap: 2) != nil)
        #expect(disk.stored == AllowanceDay(date: b, count: 2))
    }

    @Test("AL-10, AL-10a: an unfinished reservation keeps its date only") func al10() throws {
        let disk = Disk()
        _ = try #require(disk.allowance().reserve(a, cap: 1))
        // The process ends: no impression callback.
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        #expect(!disk.allowance().permits(a, cap: 1))
        #expect(disk.allowance().charged(b) == 0)
        #expect(disk.allowance().permits(b, cap: 1))
    }

    @Test("AL-10b: a charge moved to the impression date stays there after a restart") func al10b() throws {
        let disk = Disk()
        let charge = try #require(disk.allowance().reserve(a, cap: 1))
        disk.allowance().impression(charge, date: b)
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
        #expect(!disk.allowance().permits(b, cap: 1))
    }

    @Test("AL-11: a second impression callback charges nothing") func al11() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 5))
        allowance.impression(charge, date: a)
        allowance.impression(charge, date: b)
        allowance.impression(charge, date: b)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        #expect(disk.writes.count == 1)
    }

    @Test("AL-12: dismissal keeps the charge; the next opportunity is evaluated normally") func al12() {
        let disk = Disk()
        let allowance = disk.allowance()
        _ = allowance.reserve(a, cap: 2)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        #expect(allowance.permits(a, cap: 2))
    }

    @Test("RC-6a: a saturated cap never overflows the count") func rc6aSaturation() {
        let disk = Disk(AllowanceDay(date: a, count: .max - 1))
        #expect(disk.allowance().reserve(a, cap: .max) != nil)
        #expect(disk.stored == AllowanceDay(date: a, count: .max))
        #expect(disk.allowance().reserve(a, cap: .max) == nil)
    }

    @Test("CODEX-3267-7: an unreadable record blocks every opportunity and is never overwritten") func unreadable() {
        let disk = Disk(AllowanceDay(date: a, count: 0))
        disk.unreadable = true
        let allowance = disk.allowance()
        #expect(!allowance.permits(a, cap: .max))
        #expect(!allowance.permits(b, cap: .max), "a later date is blocked too: the stored date is unknown")
        #expect(allowance.reserve(a, cap: .max) == nil)
        #expect(disk.writes.isEmpty && disk.stored == AllowanceDay(date: a, count: 0))
        disk.unreadable = false
        #expect(allowance.permits(a, cap: 1), "readable again: the stored record decides")
    }

    @Test("CODEX-3267-7, AL-4a, AL-4b: a clock moved back while the record is unreadable never reopens the spent date")
    func unreadableClockBack() {
        let disk = Disk(AllowanceDay(date: b, count: 1))
        disk.unreadable = true
        let allowance = disk.allowance()
        // The clock moves back to A; the record cannot be read.
        #expect(!allowance.permits(a, cap: 1))
        #expect(allowance.reserve(a, cap: 1) == nil)
        #expect(disk.writes.isEmpty, "no date is written over the unreadable record")
        disk.unreadable = false
        // The clock returns to B: its count is still 1 (AL-4b); A stays earlier than B (AL-4a).
        #expect(!allowance.permits(b, cap: 1))
        #expect(!allowance.permits(a, cap: 1))
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
    }

    @Test("CODEX-3267-6, AL-4d: an impression callback whose read fails charges its later date at the next read")
    func impressionReadFails() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 1))
        disk.unreadable = true
        allowance.impression(charge, date: b)
        #expect(disk.stored == AllowanceDay(date: a, count: 1), "nothing could be applied yet")
        #expect(!allowance.permits(b, cap: 1), "blocked while unreadable")
        disk.unreadable = false
        #expect(!allowance.permits(b, cap: 1), "cap 1: the impression on B is charged once readable")
        #expect(disk.stored == AllowanceDay(date: b, count: 1))
        allowance.impression(charge, date: b)
        #expect(disk.writes == [AllowanceDay(date: a, count: 1), AllowanceDay(date: b, count: 1)], "applied once")
    }

    @Test("CODEX-3267-6, AL-9: a refund whose read fails is applied at the next read") func refundReadFails() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 1))
        disk.unreadable = true
        allowance.refund(charge)
        #expect(disk.stored == AllowanceDay(date: a, count: 1))
        disk.unreadable = false
        #expect(allowance.permits(a, cap: 1), "the refund reached the record")
        #expect(disk.stored == AllowanceDay(date: a, count: 0))
        allowance.refund(charge)
        allowance.impression(charge, date: a)
        #expect(disk.stored == AllowanceDay(date: a, count: 0), "a second refund changes nothing")
    }

    @Test("CODEX-3267-6: owed work is applied before a reservation reads the record") func owedBeforeReservation() throws {
        let disk = Disk()
        let allowance = disk.allowance()
        let charge = try #require(allowance.reserve(a, cap: 2))
        disk.unreadable = true
        allowance.refund(charge)
        disk.unreadable = false
        _ = try #require(allowance.reserve(a, cap: 1), "the refunded charge makes room")
        #expect(disk.writes == [AllowanceDay(date: a, count: 1), AllowanceDay(date: a, count: 0), AllowanceDay(date: a, count: 1)])
    }

    // MARK: The file record

    private func directory() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("app-open-\(UUID().uuidString)", isDirectory: true)
    }

    @Test("AL-13: App Open keeps its own file beside the interstitial's forecast-ad-day.json") func al13() throws {
        let folder = directory()
        defer { try? FileManager.default.removeItem(at: folder) }
        // The interstitial shows today and spends its own record.
        let visits = ForecastAdVisits(directory: folder, localDay: { 20_261_130 }, draw: { 0 })
        visits.markVisible(.forecast)
        visits.markVisible(.dailyforecast)
        let id = try #require(visits.reserve(from: .forecast, to: .dailyforecast, readPastChart: true, navigate: {}))
        visits.displayed(id)
        visits.finish(id, failedBeforeDisplay: false)
        let interstitialFile = folder.appendingPathComponent("forecast-ad-day.json")
        let interstitialBefore = try Data(contentsOf: interstitialFile)
        #expect(!visits.available)

        let file = AppOpenAllowanceFile(directory: folder)
        let allowance = file.allowance()
        #expect(allowance.charged(a) == 0, "App Open is evaluated with its own count 0")
        let charge = try #require(allowance.reserve(a, cap: 1))
        allowance.impression(charge, date: a)
        #expect(try Data(contentsOf: interstitialFile) == interstitialBefore, "the interstitial's record is unchanged")
        #expect(FileManager.default.fileExists(atPath: folder.appendingPathComponent(AppOpenAllowanceFile.name).path))
        #expect(AppOpenAllowanceFile.name != "forecast-ad-day.json")
        #expect(!visits.available)
    }

    @Test("AL-2: the file record survives a restart and is excluded from backup") func fileRestart() throws {
        let folder = directory()
        defer { try? FileManager.default.removeItem(at: folder) }
        #expect(try AppOpenAllowanceFile(directory: folder).load() == nil, "AL-4: no file, no record")
        let charge = try #require(AppOpenAllowanceFile(directory: folder).allowance().reserve(a, cap: 1))
        #expect(charge.date == a)
        let restarted = AppOpenAllowanceFile(directory: folder)
        #expect(try restarted.load() == AllowanceDay(date: a, count: 1))
        #expect(!restarted.allowance().permits(a, cap: 1))
        let values = try folder.resourceValues(forKeys: [.isExcludedFromBackupKey])
        #expect(values.isExcludedFromBackup == true)
        #expect(restarted.save(nil))
        #expect(try restarted.load() == nil)
    }

    @Test("A corrupt file is unreadable, not a fresh install") func fileCorrupt() throws {
        let folder = directory()
        defer { try? FileManager.default.removeItem(at: folder) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("{".utf8).write(to: folder.appendingPathComponent(AppOpenAllowanceFile.name))
        let file = AppOpenAllowanceFile(directory: folder)
        #expect(throws: (any Error).self) { try file.load() }
        #expect(!file.allowance().permits(a, cap: 1))
    }

    @Test("A write that cannot reach the disk answers false") func fileWriteFails() throws {
        let parent = directory()
        defer { try? FileManager.default.removeItem(at: parent) }
        try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
        // A file where the directory should be.
        let folder = parent.appendingPathComponent("blocked")
        try Data().write(to: folder)
        let file = AppOpenAllowanceFile(directory: folder)
        #expect(!file.save(AllowanceDay(date: a, count: 1)))
        #expect(file.allowance().reserve(a, cap: 1) == nil, "AL-8: no reservation without a persisted charge")
    }

    @Test("The local day is a date-ordered number") func today() {
        let day = DailyAllowance.today()
        #expect(day > 2026_00_00 && day < 9999_12_32)
        #expect(day % 100 >= 1 && day % 100 <= 31)
    }
}
