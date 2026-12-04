/// A fold along one logical window axis, after applying the safe-area insets.
/// The platform reader supplies leading-to-trailing or top-to-bottom coordinates.
public enum FoldDivision: Equatable, Sendable {
    case undivided(ClosedRange<Double>)
    case divided(before: ClosedRange<Double>, after: ClosedRange<Double>)

    public static func resolve(content: ClosedRange<Double>, crease: ClosedRange<Double>?,
                               separating: Bool) -> Self {
        guard separating, let crease else { return .undivided(content) }

        // Leave eight points on either side of a zero-width crease. Wider system
        // exclusions already include some or all of that clearance.
        let padding = max(0, (16 - (crease.upperBound - crease.lowerBound)) / 2)
        let start = crease.lowerBound - padding
        let end = crease.upperBound + padding
        guard start < content.upperBound, end > content.lowerBound else { return .undivided(content) }

        if start <= content.lowerBound {
            return .undivided(min(end, content.upperBound)...content.upperBound)
        }
        if end >= content.upperBound {
            return .undivided(content.lowerBound...start)
        }
        return .divided(before: content.lowerBound...start, after: end...content.upperBound)
    }
}

extension FoldDivision {
    public var firstPane: ClosedRange<Double> {
        switch self {
        case .undivided(let content), .divided(let content, _): content
        }
    }

    public var lastPane: ClosedRange<Double> {
        switch self {
        case .undivided(let content), .divided(_, let content): content
        }
    }

    public func preferredPane(required: Double) -> ClosedRange<Double> {
        let last = lastPane.upperBound - lastPane.lowerBound
        let first = firstPane.upperBound - firstPane.lowerBound
        return last >= required || last >= first ? lastPane : firstPane
    }

    /// Width of each two-tab group. The lower bound includes the gap and the pill's insets.
    public var menuGroupWidth: Double? {
        guard case .divided(let first, let last) = self else { return nil }
        let narrowest = min(first.upperBound - first.lowerBound, last.upperBound - last.lowerBound)
        guard narrowest >= 106 else { return nil }
        return min(296, max(106, narrowest - BottomArea.margin))
    }

    public enum MenuPlacement: Equatable, Sendable {
        case single(ClosedRange<Double>)
        case split(ClosedRange<Double>, ClosedRange<Double>)
    }

    public var menuPlacement: MenuPlacement {
        if let width = menuGroupWidth {
            let left = firstPane.upperBound
            let right = lastPane.lowerBound
            return .split((left - width)...left, right...(right + width))
        }
        let pane = preferredPane(required: .infinity)
        let width = min(BottomArea.menuMaxWidth, max(0, pane.upperBound - pane.lowerBound - 2 * BottomArea.margin))
        return .single(Self.centered(width, in: pane))
    }

    private static func centered(_ width: Double, in pane: ClosedRange<Double>) -> ClosedRange<Double> {
        let center = (pane.lowerBound + pane.upperBound) / 2
        return (center - width / 2)...(center + width / 2)
    }

    public func popupBounds(preferredWidth: Double, widthFraction: Double = 1) -> ClosedRange<Double> {
        let pane = preferredPane(required: preferredWidth + 32)
        let width = pane.upperBound - pane.lowerBound
        return Self.centered(max(0, min(preferredWidth, width * widthFraction, width - 32)), in: pane)
    }

    public var popupVerticalBounds: ClosedRange<Double> {
        let pane = preferredPane(required: 200)
        let margin = min(12, (pane.upperBound - pane.lowerBound) / 2)
        return (pane.lowerBound + margin)...(pane.upperBound - margin)
    }

    public func bannerBounds(width: Int) -> ClosedRange<Double> {
        Self.centered(Double(max(0, width)), in: lastPane)
    }

    /// Width available to the adaptive ad provider, in whole points.
    public func bannerWidth(omitOnFold: Bool = false) -> Int {
        let pane = lastPane
        let width = BottomArea.stripWidth(contentWidth: pane.upperBound - pane.lowerBound)
        if case .divided = self, omitOnFold || width < 320 { return 0 }
        return width
    }
}

extension FoldDivision {
    /// UIKit frames are physical. SwiftUI's mirrored reserved regions are already logical.
    public static func normalizeHorizontal(_ start: Double, _ end: Double, windowWidth: Double,
                                           isRTL: Bool) -> ClosedRange<Double> {
        isRTL ? (windowWidth - end)...(windowWidth - start) : start...end
    }

    public func titleBand(leadingReserved: Double) -> ClosedRange<Double>? {
        guard case .divided(let first, _) = self else { return nil }
        let end = max(first.lowerBound, first.upperBound - 8)
        return min(end, first.lowerBound + leadingReserved)...end
    }
}
