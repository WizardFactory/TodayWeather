import Foundation

/// The anchored banner's one decision (plans/issue-3246.md "Banner decision"; specs/issue-3246.md BA-3 to BA-9; #3261,
/// port of the Android `BannerDecision` of #3259): a pure function of every current input, evaluated on each change,
/// whose `Action` the banner's owner (`TwAds`) executes.
///
/// A request needs all of: `eligible` and `wanted`, not `covered`, a reserved strip whose width the owning window has a
/// slot of now (`slotMatches`), that width without a no-fill for this owner (`noFillWidths`), and the spacing deadline
/// passed (`requestNotBefore`). A loaded banner shows only while the same conditions (spacing excepted) hold for its
/// width; otherwise it is hidden and kept. A banner loading at the reserved width keeps the strip inert. Lost
/// eligibility discards the banner and forgets the no-fills.
public enum BannerLoadDecision {
    /// The banner's load: none, loading at a width, or loaded at a width (whole points).
    public enum Load: Equatable, Sendable {
        case none
        case loading(Int)
        case loaded(Int)
    }

    public struct Inputs: Equatable, Sendable {
        /// The strip the shell reserved (nil: none).
        public var reservedWidth: Int?
        /// The window has a slot of exactly the reserved width now (a fling can keep a strip whose slot went, BA-5).
        public var slotMatches: Bool
        /// Consent permits requests, the switches are on and a window owns the banner; false discards.
        public var eligible: Bool
        /// The delay has passed, no page hides the banner and no full-screen ad covers the app.
        public var wanted: Bool
        /// A keyboard, sheet, dialog, the side menu or editing covers the strip (BA-6).
        public var covered: Bool
        /// Widths whose load got no fill for this owner (BA-4).
        public var noFillWidths: Set<Int>
        public var load: Load
        /// The previous request's time plus the spacing; nil: no previous request.
        public var requestNotBefore: Int64?
        public var now: Int64

        public init(reservedWidth: Int?, slotMatches: Bool, eligible: Bool, wanted: Bool, covered: Bool,
                    noFillWidths: Set<Int>, load: Load, requestNotBefore: Int64?, now: Int64) {
            self.reservedWidth = reservedWidth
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
        /// Hide any banner (keeping a loaded one) and request one of this width.
        case request(Int)
        /// Hide; decide again at this time (the spacing deadline).
        case wait(Int64)
        /// Show the banner loaded at this width.
        case show(Int)
        /// Hide; keep whatever is loaded or loading.
        case hide
        /// Hide, destroy the banner and forget the no-fills.
        case discard
    }

    public static func decide(_ inputs: Inputs) -> Action {
        guard inputs.eligible else {
            return inputs.load != .none || !inputs.noFillWidths.isEmpty ? .discard : .hide
        }
        guard let width = inputs.reservedWidth, inputs.slotMatches, inputs.wanted, !inputs.covered,
              !inputs.noFillWidths.contains(width) else { return .hide }
        switch inputs.load {
        case .loaded(width): return .show(width)
        case .loading(width): return .hide
        default:
            if let deadline = inputs.requestNotBefore, inputs.now < deadline { return .wait(deadline) }
            return .request(width)
        }
    }

    /// The banner wants a strip `slotWidth` wide: while `wanted`, any but a width whose load got no fill.
    public static func wantsStrip(wanted: Bool, slotWidth: Int?, noFillWidths: Set<Int>) -> Bool {
        wanted && (slotWidth.map { !noFillWidths.contains($0) } ?? true)
    }
}
