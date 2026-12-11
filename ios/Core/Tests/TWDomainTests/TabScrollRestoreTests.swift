import Testing
@testable import TWDomain

struct TabScrollRestoreTests {
    private static let windowW = 393.0
    private static let windowH = 852.0
    private static let contentH = 2000.0
    private static let withStripMax = 1350.0
    private static let withoutStripMax = 1296.0 // 54 pt strip released

    private func metrics(offset: Double, maxOffset: Double = withStripMax, contentHeight: Double = contentH) -> TabScrollRestore.Metrics {
        .init(offset: offset, minOffset: 0, maxOffset: maxOffset, contentHeight: contentHeight)
    }

    @Test("BA-6 (#3388): reader at exact end restores exact end when strip returns")
    func exactEndRestores() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false) == nil)

        // Side menu opens, then strip releases after 300 ms.
        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false) == nil)
        #expect(abs(r.pendingRestore - 54.0) < 0.01)

        // Side menu closes, then strip returns after 300 ms.
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        let target = r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false)
        #expect(target == Self.withStripMax)
        #expect(r.pendingRestore == 0)
        #expect(!r.releasedByHide)
    }

    @Test("BA-6 (#3388): partially clamped reader within one banner height restores exact pre-release offset")
    func partialClampRestoresExactly() {
        var r = TabScrollRestore()
        let partial = Self.withStripMax - 20.0
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: partial), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(abs(r.pendingRestore - 34.0) < 0.01)

        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        let target = r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false)
        #expect(target == partial)
    }

    @Test("BA-6 (#3388): reader in the middle of the page is unchanged")
    func middleOfPageUnchanged() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: 400.0), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: 400.0, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(r.pendingRestore == 0)

        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: 400.0, maxOffset: Self.withStripMax), isUserScrolling: false) == nil)
    }

    @Test("BA-6 (#3388): UIKit updating contentInset before updateShell still captures clamp and restores")
    func uikitInsetBeforeUpdateShellStillWorks() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        // Menu opens (`hidden = true`), then UIKit clamps BEFORE `updateShell(hasStrip: false)` arrives.
        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(abs(r.pendingRestore - 54.0) < 0.01)

        // Menu closes, then UIKit grows inset back BEFORE `updateShell(hasStrip: true)` arrives.
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        let target = r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false)
        #expect(target == Self.withStripMax)
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.pendingRestore == 0)
    }

    @Test("BA-6 (#3388): manual scroll while hidden clears pending restore so return never jumps")
    func manualScrollClearsPendingRestore() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(abs(r.pendingRestore - 54.0) < 0.01)

        // User scrolls up and back down to the clamped end.
        r.observeScroll(metrics(offset: 1100.0, maxOffset: Self.withoutStripMax), isUserScrolling: true)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: true)
        #expect(r.pendingRestore == 0)
        #expect(r.userScrolledWhileHidden)

        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false) == nil)
    }

    @Test("BA-6 (#3388): keyboard open/close with split bounds-then-inset update restores smoothly without jump")
    func keyboardOpenCloseRestoresWithSplitBoundsAndInset() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        // Keyboard opens (maxOffset grows to 1550); strip releases while keyboard is open.
        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: true, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withStripMax, maxOffset: 1550.0), isUserScrolling: false) == nil)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: true, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.releasedByHide)

        // Keyboard closes: UIKit grows bounds first (contentInset still 0 -> max drops to 1211), then applies withoutStrip inset (max -> 1296).
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: 1211.0, maxOffset: 1211.0), isUserScrolling: false) == nil)
        #expect(abs(r.pendingRestore - 139.0) < 0.01)

        let intermediate = r.observeScroll(metrics(offset: 1211.0, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(intermediate == Self.withoutStripMax)
        #expect(abs(r.pendingRestore - 54.0) < 0.01)

        // 300 ms later, strip returns -> restores final 54 pt back to 1350.
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        let finalTarget = r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false)
        #expect(finalTarget == Self.withStripMax)
        #expect(r.pendingRestore == 0)
    }

    @Test("BA-6 (#3388): manual scroll while keyboard is open suppresses restore on close")
    func manualScrollWhileKeyboardOpenSuppressesRestore() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: true, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax, maxOffset: 1550.0), isUserScrolling: false)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: true, windowWidth: Self.windowW, windowHeight: Self.windowH)

        // User scrolls manually while keyboard is open.
        r.observeScroll(metrics(offset: 1330.0, maxOffset: 1550.0), isUserScrolling: true)
        #expect(r.userScrolledWhileHidden)

        // Keyboard closes -> clamped to 1296, but user scrolled so no restore is armed.
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(r.pendingRestore == 0)

        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false) == nil)
    }

    @Test("BA-6 (#3388): content change or window resize clears pending restore")
    func contentChangeOrResizeClearsPendingRestore() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(r.pendingRestore > 0)

        // Content height changed (refresh / row edit) -> cleared.
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax + 100, contentHeight: Self.contentH + 100), isUserScrolling: false)
        #expect(r.pendingRestore == 0)

        // Repeat and test window resize.
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)
        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(r.pendingRestore > 0)

        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowH, windowHeight: Self.windowW)
        #expect(r.pendingRestore == 0)
    }

    @Test("Non-BA-6 release (no-fill or App Open hold, #3389) does not arm BA-6 scroll restore")
    func nonHideReleaseDoesNotRestore() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        // Strip released while hidden == false (e.g. App Open hold on iOS #3389 or no-fill).
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false)
        #expect(r.pendingRestore == 0)
        #expect(!r.releasedByHide)

        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        #expect(r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false) == nil)
    }

    @Test("GEM-3430-1: split KVO where maxOffset shrinks before UIKit clamps contentOffset still captures clamp and restores")
    func splitMaxOffsetShrinkThenContentOffsetClampRestores() {
        var r = TabScrollRestore()
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.observeScroll(metrics(offset: Self.withStripMax), isUserScrolling: false)

        r.updateShell(hasStrip: true, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: false, hidden: true, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)

        // Observation 1 (contentInset/bounds KVO): maxOffset shrank, offset not yet clamped.
        #expect(r.observeScroll(metrics(offset: Self.withStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false) == nil)
        #expect(!r.userScrolledWhileHidden)
        #expect(r.pendingRestore == 0)

        // Observation 2 (contentOffset KVO): UIKit clamps offset down to new maxOffset.
        #expect(r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withoutStripMax), isUserScrolling: false) == nil)
        #expect(!r.userScrolledWhileHidden)
        #expect(abs(r.pendingRestore - 54.0) < 0.01)

        // Strip returns -> restores exact pre-release offset.
        r.updateShell(hasStrip: false, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        r.updateShell(hasStrip: true, hidden: false, keyboardOpen: false, windowWidth: Self.windowW, windowHeight: Self.windowH)
        let target = r.observeScroll(metrics(offset: Self.withoutStripMax, maxOffset: Self.withStripMax), isUserScrolling: false)
        #expect(target == Self.withStripMax)
        #expect(r.pendingRestore == 0)
    }
}
