import Foundation

/// The anchored banner's one decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3261,
/// port of the Android `BannerDecision` of #3259): a pure function of every current input, evaluated on each change,
/// whose `Action` the banner's owner (`TwAds`) executes.
///
/// A request needs all of: `eligible` and `wanted`, not `covered`, a reserved strip that the owning window has a slot of
/// now (`slotMatches`), its width without a no-fill for this owner (`noFillWidths`), and the spacing deadline passed
/// (`requestNotBefore`). A loaded banner shows only while the same conditions (spacing excepted) hold for its strip;
/// otherwise it is hidden and kept. A banner loading for the reserved strip keeps it inert. Lost eligibility discards
/// the banner and forgets the no-fills. A loading or loaded banner is matched by width and height: the adaptive height
/// can change at the same width (an orientation change), and a banner of the old size does not show in the new strip
/// (CODEX-3269-6). The no-fill history is kept by width (BA-4, plans/issue-3246.md): a width that got no fill is not
/// requested again at another height (CODEX-3269-12).
public enum BannerLoadDecision {
    /// The banner's load: none, loading for a strip, or loaded for a strip.
    public enum Load: Equatable, Sendable {
        case none
        case loading(Strip)
        case loaded(Strip)
    }

    public struct Inputs: Equatable, Sendable {
        /// The strip the shell reserved and laid out (nil: none).
        public var reserved: Strip?
        /// The window has a slot of exactly the reserved strip now (a fling can keep a strip whose slot went, BA-5).
        public var slotMatches: Bool
        /// Consent permits requests, the switches are on and a window owns the banner; false discards.
        public var eligible: Bool
        /// The delay has passed, no page hides the banner and no full-screen ad covers the app.
        public var wanted: Bool
        /// A keyboard, sheet, dialog, the side menu, editing or a full-screen ad covers the strip (BA-6).
        public var covered: Bool
        /// Widths whose load got no fill for this owner (BA-4).
        public var noFillWidths: Set<Int>
        public var load: Load
        /// The previous request's time plus the spacing; nil: no previous request.
        public var requestNotBefore: Int64?
        public var now: Int64

        public init(reserved: Strip?, slotMatches: Bool, eligible: Bool, wanted: Bool, covered: Bool,
                    noFillWidths: Set<Int>, load: Load, requestNotBefore: Int64?, now: Int64) {
            self.reserved = reserved
            self.slotMatches = slotMatches
            self.eligible = eligible
            self.wanted = wanted
            self.covered = covered
            self.noFillWidths = noFillWidths
            self.load = load
            self.requestNotBefore = requestNotBefore
            self.now = now
        }
    }

    public enum Action: Equatable, Sendable {
        /// Hide any banner (keeping a loaded one) and request one for this strip.
        case request(Strip)
        /// Hide; decide again at this time (the spacing deadline).
        case wait(Int64)
        /// Show the banner loaded for this strip.
        case show(Strip)
        /// Hide; keep whatever is loaded or loading.
        case hide
        /// Hide, destroy the banner and forget the no-fills.
        case discard
    }

    public static func decide(_ inputs: Inputs) -> Action {
        guard inputs.eligible else {
            return inputs.load != .none || !inputs.noFillWidths.isEmpty ? .discard : .hide
        }
        guard let strip = inputs.reserved, inputs.slotMatches, inputs.wanted, !inputs.covered,
              !inputs.noFillWidths.contains(strip.width) else { return .hide }
        switch inputs.load {
        case .loaded(strip): return .show(strip)
        case .loading(strip): return .hide
        default:
            if let deadline = inputs.requestNotBefore, inputs.now < deadline { return .wait(deadline) }
            return .request(strip)
        }
    }

    /// The banner wants the window's `slot`: while `wanted`, any but a strip whose width got no fill.
    public static func wantsStrip(wanted: Bool, slot: Strip?, noFillWidths: Set<Int>) -> Bool {
        wanted && (slot.map { !noFillWidths.contains($0.width) } ?? true)
    }
}
