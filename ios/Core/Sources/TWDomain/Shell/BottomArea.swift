import Foundation

/// The window the shell lays out, in points: its size, the top system inset (status bar and the rest of the top safe
/// area), the bottom system inset (the home indicator's) and the side insets together.
public struct WindowSize: Equatable, Hashable, Sendable {
    public var width: Double
    public var height: Double
    public var topInset: Double
    public var bottomInset: Double
    public var sideInsets: Double

    public init(width: Double, height: Double, topInset: Double, bottomInset: Double, sideInsets: Double) {
        self.width = width
        self.height = height
        self.topInset = topInset
        self.bottomInset = bottomInset
        self.sideInsets = sideInsets
    }
}

/// A banner strip: the adaptive banner's width (the strip's inner width) and its height for that width, in whole points.
public struct Strip: Equatable, Hashable, Sendable {
    public var width: Int
    public var height: Int

    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

/// The strip the layout can host now (`slot`: the banner fits, BA-7; nil: omitted) and the one it should reserve
/// (`target`: the slot while the banner is wanted and nothing hides it, BA-6).
public struct StripPlan: Equatable, Sendable {
    public var slot: Strip?
    public var target: Strip?

    public init(slot: Strip?, target: Strip?) {
        self.slot = slot
        self.target = target
    }
}

/// The floating bottom stack of the iOS shell (specs/issue-3246.md BA-1, BA-2, BA-7, BA-10, BA-11; #3261; AK,
/// 2026-12-01, reference: AdMob iOS app; AK, 2026-12-10: tightened gap to 4 pt and lowered the floating menu to 21 pt
/// on Face ID portrait windows): from the window's bottom, `menuBottomOffset(bottomInset:)`, the menu block (the
/// translucent rounded menu with `menuTopPadding` above it) and, while a banner strip is reserved, the banner directly
/// above the menu, the menu block's top padding being the `gap` between them. Page content runs the whole height
/// underneath; each scrolling page's bottom content inset is the stack's height. Menu and banner keep `margin` from
/// the sides of the window without its side insets. (The Android shell of #3259/#3392 keeps an opaque full-width bar;
/// its constants are its own.)
public enum BottomArea {
    /// The shortest page viewport (top system inset excluded, header included) that keeps a banner (BA-7); tunable on
    /// device.
    public static let minViewport: Double = 360

    /// The shell's horizontal margins around the menu and the strip (BA-2 starting value).
    public static let margin: Double = 16

    /// The rounded menu's widest surface (BA-8): on a wider window it stays centered at this width.
    public static let menuMaxWidth: Double = 600

    /// Space above the menu's surface in `MenuBlock`: equal to `gap`, so the banner rests directly on `MenuBlock`'s top.
    public static let menuTopPadding: Double = 4

    /// Bottom clearance from the window edge to the menu's surface when there is no bottom safe-area inset (iPhone SE).
    public static let menuBottomFallback: Double = 8

    /// Bottom clearance from the window edge to the menu's surface on Face ID portrait windows (`21 < bottomInset <= 34`
    /// pt), matching iOS 26's floating `TabView` in the AdMob iOS reference (~8 pt above the home indicator).
    public static let menuBottomPortrait: Double = 21

    /// Largest Face ID portrait home-indicator bottom inset compressed to `menuBottomPortrait`; larger bottom insets
    /// (such as foldable tabletop exclusions) are preserved unchanged.
    private static let faceIDPortraitMaxInset: Double = 34

    /// Non-interactive space between the banner and the menu's surface (BA-2, AK 2026-12-10: tightened from 8 pt to 4 pt
    /// to match the AdMob iOS reference): the menu block's top padding.
    public static let gap: Double = 4

    /// Space between the banner and what lies above it in the stack (none: content scrolls up to it).
    public static let stripBottom: Double = 0

    /// Distance from the window's bottom edge to the bottom of the floating menu's surface:
    /// - No bottom inset (iPhone SE, `bottomInset <= 0`): `menuBottomFallback` (8 pt).
    /// - Face ID portrait home-indicator inset (`21 < bottomInset <= 34` pt): `menuBottomPortrait` (21 pt).
    /// - Compact home indicator (landscape 21 pt, iPad 20 pt) or larger system bottom exclusions (e.g. foldable
    ///   tabletop `bottomInset > 34`): preserves `bottomInset` (at least `menuBottomFallback`).
    public static func menuBottomOffset(bottomInset: Double) -> Double {
        if bottomInset <= 0 { return menuBottomFallback }
        if bottomInset > menuBottomPortrait && bottomInset <= faceIDPortraitMaxInset { return menuBottomPortrait }
        return max(menuBottomFallback, bottomInset)
    }

    /// The strip's inner width, which the banner is requested at and its adaptive height and BA-7 use: the menu's width,
    /// the window without its side insets and both margins up to `menuMaxWidth`, whole points (CODEX-3269-16).
    public static func stripWidth(_ window: WindowSize) -> Int {
        stripWidth(contentWidth: window.width - window.sideInsets)
    }

    static func stripWidth(contentWidth: Double) -> Int {
        max(0, Int(min(menuMaxWidth, contentWidth - 2 * margin).rounded(.down)))
    }

    /// What a reserved strip adds to the stack above the menu block: the rest of the gap (none) and the banner.
    public static func stripHeight(banner: Int) -> Double {
        gap - menuTopPadding + Double(banner) + stripBottom
    }

    /// The stack's height: the menu block, the strip of a banner `banner` high (nil: none, BA-10) and the bottom offset.
    public static func height(menuBlock: Double, banner: Int?, bottomInset: Double) -> Double {
        menuBlock + (banner.map(stripHeight) ?? 0) + menuBottomOffset(bottomInset: bottomInset)
    }

    /// The visible page viewport (BA-7): the window under the top system inset and above the stack.
    public static func viewport(_ window: WindowSize, menuBlock: Double, banner: Int?) -> Double {
        window.height - window.topInset - height(menuBlock: menuBlock, banner: banner, bottomInset: window.bottomInset)
    }

    /// BA-7: the banner stays only while the viewport keeps at least `minViewport` with it.
    public static func fits(_ window: WindowSize, menuBlock: Double, banner: Int) -> Bool {
        viewport(window, menuBlock: menuBlock, banner: banner) >= minViewport
    }

    /// The strips of a `window` whose menu block measured `menuBlock` (0: not measured yet), with the adaptive banner's
    /// height for a width (`bannerHeight`), while the banner is `wanted` and while something `hidden` it (BA-6).
    public static func plan(_ window: WindowSize, menuBlock: Double, bannerHeight: (Int) -> Int, wanted: Bool,
                            hidden: Bool, candidateWidth: Int? = nil) -> StripPlan {
        let width = candidateWidth ?? stripWidth(window)
        guard width > 0, menuBlock > 0 else { return StripPlan(slot: nil, target: nil) }
        let height = bannerHeight(width)
        let slot = height > 0 && fits(window, menuBlock: menuBlock, banner: height) ? Strip(width: width, height: height) : nil
        return StripPlan(slot: slot, target: wanted && !hidden ? slot : nil)
    }

    /// BA-11: the padding that ends the viewport at the keyboard's top, given the keyboard's height from the window's
    /// bottom (`keyboard`) and what lies under the page already (`belowPage`: the bottom area). The bottom area stays
    /// put under the keyboard.
    public static func keyboardPadding(keyboard: Double, belowPage: Double) -> Double {
        max(0, keyboard - belowPage)
    }
}

/// Whether the layout reserves a banner strip (BA-3 to BA-6, BA-9, BA-10): `target` is what the layout asks for; the
/// reservation follows it only at a stable transition, when no touch is down and no scroll moved since the last quiet
/// period (`quiet`, which the caller reports a fixed time after the last `touchUp` or `scrolled`). So a fill, a failure
/// or a hide inside a reserved strip never moves the menu under a finger or a fling, and a strip comes back only at such
/// a moment. No moment is stable either while `held` answers true, read at the moment of each decision: a full-screen ad
/// presented over the scene (#3389), so a change queued before or during it waits until after it. A new width or height
/// is a transition like any other. Port of the Android `BannerStrip`.
public final class BannerStrip {
    /// The strip the layout has now; nil: none, the viewport extends to the menu.
    public private(set) var reserved: Strip?
    private var wanted: Strip?
    private var touching = false
    private var moving = false
    private let held: () -> Bool

    public init(initial: Strip? = nil, held: @escaping () -> Bool = { false }) {
        reserved = initial
        wanted = initial
        self.held = held
    }

    /// No touch is down, nothing has moved since the last quiet period, and nothing holds the strip.
    public var stable: Bool { !touching && !moving && !held() }

    /// The layout asks for `strip` (nil: none); returns the reservation.
    @discardableResult
    public func target(_ strip: Strip?) -> Strip? {
        wanted = strip
        return settle()
    }

    public func touchDown() {
        touching = true
    }

    /// The last finger lifted: a fling may follow, so the caller reports `quiet` after the quiet period.
    public func touchUp() {
        touching = false
        moving = true
    }

    /// Content scrolled (a drag or a fling): the caller reports `quiet` after the quiet period.
    public func scrolled() {
        moving = true
    }

    /// The quiet period after the last lift or scroll has passed; returns the reservation.
    @discardableResult
    public func quiet() -> Strip? {
        moving = false
        return settle()
    }

    private func settle() -> Strip? {
        if stable && wanted != reserved { reserved = wanted }
        return reserved
    }
}
