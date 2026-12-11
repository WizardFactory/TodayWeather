import Testing
import TWDomain

/// The App Open keys and the evaluation order of one opportunity (specs/issue-3246.md "Remote Config", "App Open"),
/// case for case with the Android `AppOpenPolicyTest` (#3258).
@MainActor
struct AppOpenPolicyTests {
    private func parse(_ values: [String: String]) -> AppOpenSettings { AppOpenPolicy.parse(values) }

    @Test("RC-1: only \"true\" turns App Open on") func rc1() {
        #expect(parse([AppOpenPolicy.enabledKey: "true"]).enabled)
    }

    @Test("RC-2: false, absent, empty, TRUE and 1 leave it off") func rc2() {
        for value in ["false", "", "TRUE", "1", " true", "true "] {
            #expect(!parse([AppOpenPolicy.enabledKey: value]).enabled, "value '\(value)'")
        }
        #expect(!parse([:]).enabled, "absent")
    }

    @Test("RC-3: chances 0, 30 and 100") func rc3() {
        for (value, expected) in [("0", 0), ("30", 30), ("100", 100), ("030", 30), ("0100", 100), ("1", 1)] {
            #expect(parse([AppOpenPolicy.chanceKey: value]).chance == expected, "value '\(value)'")
        }
    }

    @Test("RC-4: an absent or invalid chance is 30") func rc4() {
        for value in ["", "101", "-1", "3.5", " 30", "30%", "+5", "1000", "99999999999999999999", "٣٠", "30 "] {
            #expect(parse([AppOpenPolicy.chanceKey: value]).chance == 30, "value '\(value)'")
        }
        #expect(parse([:]).chance == 30, "absent")
    }

    @Test("RC-5: caps 0, 1 and 3") func rc5() {
        for (value, expected) in [("0", Int64(0)), ("1", 1), ("3", 3), ("000", 0)] {
            #expect(parse([AppOpenPolicy.dailyCapKey: value]).dailyCap == expected, "value '\(value)'")
        }
    }

    @Test("RC-6: an absent or invalid cap is 1") func rc6() {
        for value in ["", "-1", "x", "1.5", " 1", "1 ", "+1", "١"] {
            #expect(parse([AppOpenPolicy.dailyCapKey: value]).dailyCap == 1, "value '\(value)'")
        }
        #expect(parse([:]).dailyCap == 1, "absent")
    }

    @Test("RC-6a: digits of any length are a 64-bit count that saturates") func rc6a() {
        let cases: [(String, Int64)] = [
            ("2147483648", 2_147_483_648), ("99999999999", 99_999_999_999), ("99999999999999999999", .max), ("0002", 2),
            ("9223372036854775807", .max), ("9223372036854775806", .max - 1), ("9223372036854775808", .max),
            ("00000000000000000000000000000005", 5), (String(repeating: "9", count: 400), .max),
        ]
        for (value, expected) in cases {
            #expect(parse([AppOpenPolicy.dailyCapKey: value]).dailyCap == expected, "value '\(value.prefix(40))'")
        }
    }

    @Test("RC-7: each key falls back on its own") func rc7() {
        #expect(parse([AppOpenPolicy.enabledKey: "true", AppOpenPolicy.chanceKey: "3.5", AppOpenPolicy.dailyCapKey: "5"])
                    == AppOpenSettings(enabled: true, chance: 30, dailyCap: 5))
        #expect(parse([AppOpenPolicy.enabledKey: "true", AppOpenPolicy.chanceKey: "70", AppOpenPolicy.dailyCapKey: "x"])
                    == AppOpenSettings(enabled: true, chance: 70, dailyCap: 1))
        #expect(parse([AppOpenPolicy.enabledKey: "yes", AppOpenPolicy.chanceKey: "70", AppOpenPolicy.dailyCapKey: "5"])
                    == AppOpenSettings(enabled: false, chance: 70, dailyCap: 5))
    }

    @Test("RC-10: the defaults are off, 30 and 1, also as Firebase's in-app defaults") func rc10() {
        #expect(AppOpenSettings.default == AppOpenSettings(enabled: false, chance: 30, dailyCap: 1))
        #expect(parse([:]) == .default)
        #expect(AppOpenPolicy.defaults == ["tw_app_open_enabled": "false", "tw_app_open_chance": "30",
                                           "tw_app_open_daily_cap": "1"])
        #expect(parse(AppOpenPolicy.defaults) == .default)
    }

    /// A draw source that records how often it was read.
    private final class Draws {
        let value: Int
        private(set) var count = 0
        init(_ value: Int) { self.value = value }
        func next() -> Int { count += 1; return value }
    }

    private func evaluate(gates: Bool = true, adAgeMs: Int64? = 0, allowance: Bool = true, chance: Int,
                          draw: Draws = Draws(0)) -> AppOpenPolicy.Outcome {
        var allowanceRead = false
        let outcome = AppOpenPolicy.evaluate(gatesOpen: gates, adAgeMs: adAgeMs, allowance: {
            allowanceRead = true
            return allowance
        }, chance: chance, draw: draw.next)
        if !gates || adAgeMs == nil || (adAgeMs ?? 0) >= AppOpenPolicy.maxAgeMs {
            #expect(!allowanceRead, "the allowance is not read after an earlier failure")
        }
        return outcome
    }

    @Test("AO-1: chance 0 never shows") func ao1() {
        for r in 0..<100 { #expect(evaluate(chance: 0, draw: Draws(r)) == .notDrawn, "r \(r)") }
    }

    @Test("AO-2: chance 100 shows") func ao2() {
        for r in 0..<100 { #expect(evaluate(chance: 100, draw: Draws(r)) == .show, "r \(r)") }
    }

    @Test("AO-3: chance 30 shows at r = 29, not at r = 30") func ao3() {
        #expect(evaluate(chance: 30, draw: Draws(29)) == .show)
        #expect(evaluate(chance: 30, draw: Draws(30)) == .notDrawn)
    }

    @Test("AO-4: no loaded ad stops without a draw") func ao4() {
        let draws = Draws(0)
        #expect(evaluate(adAgeMs: nil, chance: 100, draw: draws) == .noAd)
        #expect(draws.count == 0)
    }

    @Test("AO-5: an ad loaded 4 hours ago or more is expired") func ao5() {
        let draws = Draws(0)
        #expect(evaluate(adAgeMs: AppOpenPolicy.maxAgeMs, chance: 100, draw: draws) == .expired)
        #expect(evaluate(adAgeMs: AppOpenPolicy.maxAgeMs + 1, chance: 100, draw: draws) == .expired)
        #expect(draws.count == 0)
        #expect(evaluate(adAgeMs: AppOpenPolicy.maxAgeMs - 1, chance: 100) == .show)
        #expect(AppOpenPolicy.maxAgeMs == 4 * 60 * 60 * 1000)
    }

    @Test("AO-8: one evaluation draws at most once") func ao8() {
        for chance in [0, 30, 100] {
            let draws = Draws(50)
            _ = evaluate(chance: chance, draw: draws)
            #expect(draws.count == 1, "chance \(chance)")
        }
    }

    @Test("RC-8: a closed gate stops before everything") func rc8() {
        let draws = Draws(0)
        #expect(evaluate(gates: false, chance: 100, draw: draws) == .gated)
        #expect(draws.count == 0)
    }

    @Test("AL-7: no allowance stops before the draw") func al7() {
        let draws = Draws(0)
        #expect(evaluate(allowance: false, chance: 100, draw: draws) == .noAllowance)
        #expect(draws.count == 0)
    }

    @Test("Units: absent or malformed turns App Open off; Release refuses Google's sample") func units() {
        let test = AppOpenPolicy.testUnit
        #expect(test == "ca-app-pub-3940256099942544/5575463023")
        #expect(AppOpenPolicy.unitUsable(test, release: false))
        #expect(!AppOpenPolicy.unitUsable(test, release: true), "a release build never requests Google's sample unit")
        #expect(AppOpenPolicy.unitUsable("ca-app-pub-1234567890123456/1234567890", release: true))
        for bad in [nil, "", " ", "ca-app-pub-123/1", "ca-app-pub-1234567890123456~1234567890",
                    "ca-app-pub-1234567890123456/12345678901", " ca-app-pub-1234567890123456/1234567890",
                    "ca-app-pub-0000000000000000/0000000000x", "$(TW_ADMOB_APP_OPEN_IOS)"] as [String?] {
            #expect(!AppOpenPolicy.unitUsable(bad, release: true), "release '\(bad ?? "nil")'")
            #expect(!AppOpenPolicy.unitUsable(bad, release: false), "debug '\(bad ?? "nil")'")
        }
    }

    private func signal(transition: Bool = true, fromAd: Bool = false, handoff: Bool = false,
                        route: EntryRoute = .launcher, setupDone: Bool? = true) -> EntrySignal {
        EntrySignal(transition: transition, fromAd: fromAd, handoff: handoff, route: route, setupDone: setupDone)
    }

    @Test("E-1, E-2: a launch or a return from the background is an opportunity") func e1e2() {
        #expect(AppOpenEntrySignals.isOpportunity(signal()))
        #expect(AppOpenEntrySignals.isOpportunity(signal(setupDone: nil)), "a cold start whose saved state is not read yet")
    }

    @Test("E-3, E-5, E-11: no app-level transition is no opportunity") func e3e5e11() {
        #expect(!AppOpenEntrySignals.isOpportunity(signal(transition: false)))
    }

    @Test("E-6, E-10: a return to an ad is no opportunity") func e6e10() {
        #expect(!AppOpenEntrySignals.isOpportunity(signal(fromAd: true)))
    }

    @Test("E-7: first-use setup is no opportunity") func e7() {
        #expect(!AppOpenEntrySignals.isOpportunity(signal(setupDone: false)))
    }

    @Test("E-8: widget, notification and deep-link entries are no opportunity") func e8() {
        for route in [EntryRoute.widget, .notification, .deepLink] {
            #expect(!AppOpenEntrySignals.isOpportunity(signal(route: route)), "\(route)")
        }
    }

    @Test("E-9: a return from a hand-off is no opportunity") func e9() {
        #expect(!AppOpenEntrySignals.isOpportunity(signal(handoff: true)))
    }
}
