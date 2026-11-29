import Foundation

/// The App Open values of Remote Config (#3260, specs/issue-3246.md "Remote Config"): the switch, the draw per eligible
/// opportunity as a percentage and the impressions allowed per installation and local calendar day.
public struct AppOpenSettings: Equatable, Sendable {
    public var enabled: Bool
    public var chance: Int
    public var dailyCap: Int64

    public init(enabled: Bool, chance: Int, dailyCap: Int64) {
        self.enabled = enabled
        self.chance = chance
        self.dailyCap = dailyCap
    }

    /// Before any activation and without Remote Config (RC-10).
    public static let `default` = AppOpenSettings(enabled: false, chance: AppOpenPolicy.defaultChance,
                                                  dailyCap: AppOpenPolicy.defaultDailyCap)
}

/// The App Open rules shared with the Android app (`AppOpenPolicy`, #3258): parsing of the three keys and the
/// evaluation order of one opportunity.
public enum AppOpenPolicy {
    public static let enabledKey = "tw_app_open_enabled"
    public static let chanceKey = "tw_app_open_chance"
    public static let dailyCapKey = "tw_app_open_daily_cap"
    public static let defaultChance = 30
    public static let defaultDailyCap: Int64 = 1

    /// A loaded ad older than this is discarded (Google: App Open ads time out after four hours).
    public static let maxAgeMs: Int64 = 4 * 60 * 60 * 1000

    /// Google's iOS App Open demo unit (developers.google.com/admob/ios/test-ads, checked 2026-11-30).
    public static let testUnit = "ca-app-pub-3940256099942544/5575463023"

    /// The in-app defaults (Firebase's `setDefaults`).
    public static let defaults: [String: String] = [enabledKey: "false", chanceKey: String(defaultChance),
                                                    dailyCapKey: String(defaultDailyCap)]

    /// Each key on its own (RC-7): an absent or invalid value gives that key's default.
    public static func parse(_ values: [String: String]) -> AppOpenSettings {
        AppOpenSettings(enabled: values[enabledKey] == "true", chance: chance(values[chanceKey]),
                        dailyCap: dailyCap(values[dailyCapKey]))
    }

    /// ASCII digits from 0 to 100, leading zeros allowed (RC-3, RC-4).
    public static func chance(_ value: String?) -> Int {
        guard let digits = significantDigits(value), digits.count <= 3 else { return defaultChance }
        // At most three ASCII digits always parse; none left after the leading zeros is zero.
        let n = Int(digits) ?? 0
        return n <= 100 ? n : defaultChance
    }

    /// ASCII digits of any length, as a 64-bit count that saturates at `Int64.max` (RC-5, RC-6, RC-6a).
    public static func dailyCap(_ value: String?) -> Int64 {
        guard let digits = significantDigits(value) else { return defaultDailyCap }
        if digits.isEmpty { return 0 }
        if digits.count > maxInt64Digits { return .max }
        return Int64(digits) ?? .max
    }

    private static let maxInt64Digits = 19

    /// The digits without leading zeros (empty for zero), or nil unless `value` is one or more ASCII digits.
    private static func significantDigits(_ value: String?) -> Substring? {
        guard let value, !value.isEmpty, value.utf8.allSatisfy({ (0x30...0x39).contains($0) }) else { return nil }
        return value.drop { $0 == "0" }
    }

    /// Where an evaluation stopped; only `show` presents.
    public enum Outcome: Equatable, Sendable { case gated, noAd, expired, noAllowance, notDrawn, show }

    /// One opportunity, in the spec's order, stopping at the first failure without drawing: the gates (consent, the
    /// all-ads switch, the App Open switch, no privacy form), a loaded ad younger than `maxAgeMs` (`adAgeMs` nil: none),
    /// the `allowance`, then one `draw` of an integer from 0 to 99; it shows when the draw is below `chance`.
    public static func evaluate(gatesOpen: Bool, adAgeMs: Int64?, allowance: () -> Bool, chance: Int,
                                draw: () -> Int) -> Outcome {
        guard gatesOpen else { return .gated }
        guard let age = adAgeMs else { return .noAd }
        guard age < maxAgeMs else { return .expired }
        guard allowance() else { return .noAllowance }
        return draw() < chance ? .show : .notDrawn
    }

    private static let samplePublisher = "ca-app-pub-3940256099942544"

    /// An AdMob unit App Open may request (spec "Units"): absent or malformed turns App Open off; a release build also
    /// refuses Google's sample publisher, as the release checks refuse sample units.
    public static func unitUsable(_ unit: String?, release: Bool) -> Bool {
        guard let unit, let match = unit.wholeMatch(of: /(ca-app-pub-[0-9]{16})\/[0-9]{10}/) else { return false }
        return !(release && match.1 == samplePublisher)
    }
}

/// How the app was entered, from its existing scene and notification routing (E-8).
public enum EntryRoute: Equatable, Sendable { case launcher, widget, notification, deepLink }

/// What the app knows about an entry when it classifies it (specs/issue-3246.md "Opportunities").
public struct EntrySignal: Equatable, Sendable {
    /// An app-level background→foreground transition (or the process's first foreground entry); false for an
    /// inactive→active cycle, another scene and a duplicate signal (E-3, E-5, E-11).
    public var transition: Bool
    /// A full-screen ad is being presented, so the return lands on it (E-6, E-10).
    public var fromAd: Bool
    /// The return follows a hand-off the app started or an ad click-through (E-9, E-10).
    public var handoff: Bool
    /// The route of the entry (E-8).
    public var route: EntryRoute
    /// First-use setup is done; nil while the saved state is not read yet (E-7, checked again at evaluation).
    public var setupDone: Bool?

    public init(transition: Bool, fromAd: Bool, handoff: Bool, route: EntryRoute, setupDone: Bool?) {
        self.transition = transition
        self.fromAd = fromAd
        self.handoff = handoff
        self.route = route
        self.setupDone = setupDone
    }
}

public enum AppOpenEntrySignals {
    /// One opportunity (E-1, E-2) or none.
    public static func isOpportunity(_ signal: EntrySignal) -> Bool {
        signal.transition && !signal.fromAd && !signal.handoff && signal.route == .launcher && signal.setupDone != false
    }
}
