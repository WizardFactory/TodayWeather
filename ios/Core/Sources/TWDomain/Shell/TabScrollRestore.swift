/// Tracks vertical scroll offset lost to clamping when a tab page's banner strip is released by a BA-6 hiding
/// condition (#3388, specs/issue-3246.md BA-6, BA-10) so the lost offset can be restored synchronously when the strip
/// is reserved again without user scrolling.
///
/// Pure Foundation state machine driven by `TabScrollRestoreProbe` in the iOS shell and covered directly by unit tests.
public struct TabScrollRestore: Sendable {
    /// Snapshot of a vertical scroll view's geometry at one observation point.
    public struct Metrics: Equatable, Sendable {
        public var offset: Double
        public var minOffset: Double
        public var maxOffset: Double
        public var contentHeight: Double

        public init(offset: Double, minOffset: Double, maxOffset: Double, contentHeight: Double) {
            self.offset = offset
            self.minOffset = minOffset
            self.maxOffset = maxOffset
            self.contentHeight = contentHeight
        }
    }

    public private(set) var hasStrip = false
    public private(set) var hidden = false
    public private(set) var keyboardOpen = false
    /// True after a reserved strip was released while a BA-6 hiding condition held, until the strip returns or is invalidated.
    public private(set) var releasedByHide = false
    /// True if the reader manually scrolled this tab while a BA-6 hide/release cycle was active.
    public private(set) var userScrolledWhileHidden = false
    /// Remaining downward scroll distance (pt) to restore when the viewport/inset grows back.
    public private(set) var pendingRestore: Double = 0

    private var clampedAtOffset: Double = 0
    private var savedContentHeight: Double = 0
    private var lastMetrics: Metrics?
    private var lastWindowWidth: Double?
    private var lastWindowHeight: Double?
    private var initialized = false

    public init() {}

    /// Resets scroll-view-specific tracking when the underlying `UIScrollView` changes (e.g. weather loaded after placeholder).
    public mutating func resetScroll() {
        clearRestore()
        userScrolledWhileHidden = false
        lastMetrics = nil
    }

    /// Updates the shell state for the current tab page. `windowWidth` and `windowHeight` are the full window size
    /// excluding the keyboard so keyboard open/close is not treated as a window resize.
    public mutating func updateShell(hasStrip: Bool, hidden: Bool, keyboardOpen: Bool, windowWidth: Double, windowHeight: Double) {
        if let w = lastWindowWidth, let h = lastWindowHeight,
           abs(w - windowWidth) > 0.5 || abs(h - windowHeight) > 0.5 {
            clearRestore()
            releasedByHide = false
            userScrolledWhileHidden = false
        }
        lastWindowWidth = windowWidth
        lastWindowHeight = windowHeight
        self.keyboardOpen = keyboardOpen

        if !initialized {
            initialized = true
            self.hasStrip = hasStrip
            self.hidden = hidden
            return
        }

        let stripReleased = self.hasStrip && !hasStrip
        let stripReturned = !self.hasStrip && hasStrip
        let wasHidden = self.hidden
        self.hasStrip = hasStrip
        self.hidden = hidden

        if stripReleased {
            if hidden || wasHidden {
                releasedByHide = true
            } else {
                // Non-BA-6 release (no-fill, BA-7 omission, App Open hold): never arm BA-6 scroll restoration.
                releasedByHide = false
                clearRestore()
            }
        } else if stripReturned && !releasedByHide {
            clearRestore()
        }

        if hasStrip && !hidden && pendingRestore <= 0.5 {
            releasedByHide = false
            userScrolledWhileHidden = false
        }
    }

    /// Observes the tab scroll view's latest geometry. Returns the target vertical `contentOffset.y` when a synchronous
    /// restoration should be applied right now, or `nil` when no restoration should occur.
    @discardableResult
    public mutating func observeScroll(_ metrics: Metrics, isUserScrolling: Bool) -> Double? {
        guard let prev = lastMetrics else {
            lastMetrics = metrics
            return nil
        }

        let contentChanged = prev.contentHeight > 0 && metrics.contentHeight > 0
            && abs(metrics.contentHeight - prev.contentHeight) > 2.0
        if contentChanged {
            clearRestore()
            if isUserScrolling && (hidden || releasedByHide) {
                userScrolledWhileHidden = true
            }
            lastMetrics = metrics
            return nil
        }

        if isUserScrolling {
            if hidden || releasedByHide {
                userScrolledWhileHidden = true
            }
            clearRestore()
            lastMetrics = metrics
            return nil
        }

        // Case 1: maxOffset shrank (viewport expanded or bottom content inset shrank, e.g. strip released or keyboard closed).
        if metrics.maxOffset < prev.maxOffset - 0.5 {
            if isClamp(from: prev.offset, to: metrics) {
                recordClamp(from: prev.offset, to: metrics)
            } else if abs(metrics.offset - prev.offset) > 0.5 {
                if hidden || releasedByHide {
                    userScrolledWhileHidden = true
                }
                clearRestore()
            }
            lastMetrics = metrics
            return nil
        }

        // Case 2: maxOffset grew (bottom content inset grew back, e.g. strip reserved again or keyboard-close inset applied).
        if metrics.maxOffset > prev.maxOffset + 0.5 {
            let contentMatches = savedContentHeight <= 0 || metrics.contentHeight <= 0
                || abs(metrics.contentHeight - savedContentHeight) <= 2.0
            if !keyboardOpen && pendingRestore > 0.5 && !userScrolledWhileHidden
                && abs(metrics.offset - clampedAtOffset) < 1.5 && contentMatches {
                let available = max(0, metrics.maxOffset - metrics.offset)
                let delta = min(pendingRestore, available)
                if delta > 0.5 {
                    let target = metrics.offset + delta
                    pendingRestore = max(0, pendingRestore - delta)
                    if hasStrip || pendingRestore <= 0.5 {
                        clearRestore()
                        if hasStrip {
                            releasedByHide = false
                            userScrolledWhileHidden = false
                        }
                    } else {
                        clampedAtOffset = target
                    }
                    lastMetrics = Metrics(offset: target, minOffset: metrics.minOffset,
                                          maxOffset: metrics.maxOffset, contentHeight: metrics.contentHeight)
                    return target
                }
            }
            if hasStrip && !hidden {
                clearRestore()
                releasedByHide = false
                userScrolledWhileHidden = false
            }
            lastMetrics = metrics
            return nil
        }

        // Case 3: maxOffset unchanged — either UIKit's delayed clamp following an earlier maxOffset shrink
        // (e.g. contentInset/bounds KVO fired before contentOffset KVO; GEM-3430-1) or manual/programmatic scrolling.
        if isClamp(from: prev.offset, to: metrics) {
            recordClamp(from: prev.offset, to: metrics)
        } else if abs(metrics.offset - prev.offset) > 0.5 {
            if hidden || releasedByHide {
                userScrolledWhileHidden = true
            }
            clearRestore()
        }
        lastMetrics = metrics
        return nil
    }

    private func isClamp(from prevOffset: Double, to metrics: Metrics) -> Bool {
        prevOffset > metrics.maxOffset + 0.5
            && metrics.offset < prevOffset - 0.5
            && abs(metrics.offset - metrics.maxOffset) < 1.5
    }

    private mutating func recordClamp(from prevOffset: Double, to metrics: Metrics) {
        if (releasedByHide || hidden) && !userScrolledWhileHidden {
            let lost = prevOffset - metrics.offset
            if pendingRestore <= 0.5 {
                savedContentHeight = metrics.contentHeight
                pendingRestore = lost
            } else if abs(prevOffset - clampedAtOffset) < 1.5 {
                pendingRestore += lost
            } else {
                clearRestore()
            }
            if pendingRestore > 0.5 {
                clampedAtOffset = metrics.offset
            }
        } else {
            clearRestore()
        }
    }

    private mutating func clearRestore() {
        pendingRestore = 0
        clampedAtOffset = 0
        savedContentHeight = 0
    }
}
