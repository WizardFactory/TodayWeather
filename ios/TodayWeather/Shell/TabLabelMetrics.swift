import SwiftUI
import TWDomain
import UIKit

/// How the tab menu's labels are sized and which form they take (#3395).
enum TabLabelMetrics {
    private static func traits(_ textSize: DynamicTypeSize) -> UITraitCollection {
        UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(textSize))
    }

    /// A label's point size at the chrome's text size `textSize` (`CordovaChromeTextSize`).
    static func size(_ textSize: DynamicTypeSize) -> CGFloat {
        UIFontMetrics(forTextStyle: .caption2).scaledValue(for: ShellMetrics.menuLabel, compatibleWith: traits(textSize))
    }

    /// A label's least line height at the chrome's text size `textSize`.
    static func line(_ textSize: DynamicTypeSize) -> CGFloat {
        UIFontMetrics(forTextStyle: .caption2).scaledValue(for: ShellMetrics.menuLabelLine, compatibleWith: traits(textSize))
    }

    /// The menu's label form in `catalog` at the chrome's text size `textSize`, with or without Bold Text, for the
    /// menu's `placement` on a screen of `scale` pixels per point.
    static func form(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, placement: FoldDivision.MenuPlacement,
                     scale: CGFloat) -> TabLabelForm {
        .full
    }
}
