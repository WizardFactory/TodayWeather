import SwiftUI
import TWDomain
import UIKit

/// How the tab menu's labels are sized and which form they take (#3395; AK, 2026-12-09): each label, full and short,
/// is measured on one line in the font the menu draws it in, regular and selected (semibold), with Bold Text as UIKit
/// applies it (regular draws semibold, semibold draws heavy, as SwiftUI's `legibilityWeight` does), against the width
/// its tab gives it; `TabLabelForm.of` decides the one form of the menu. Widths are whole pixels: a label is rounded up
/// and a tab's room down, since SwiftUI lays text and tabs out on the pixel grid.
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

    /// The font of a label of `size` points, selected or not, with or without Bold Text. The weight is set on the text
    /// style's descriptor for the given legibility weight, so the face follows `bold` and not the process's setting
    /// (`UIFont.systemFont(ofSize:weight:)` takes Bold Text from the system, while the shell reads the environment).
    static func font(size: CGFloat, selected: Bool, bold: Bool) -> UIFont {
        let style = UIFontDescriptor.preferredFontDescriptor(withTextStyle: .caption2,
                                                             compatibleWith: UITraitCollection(legibilityWeight: bold ? .bold : .regular))
        let weight: UIFont.Weight = selected ? .semibold : .regular
        return UIFont(descriptor: style.addingAttributes([.traits: [UIFontDescriptor.TraitKey.weight: weight]]), size: size)
    }

    /// `text`'s width on one line in `font`, up to whole pixels.
    static func width(_ text: String, _ font: UIFont, scale: CGFloat) -> Double {
        let width = (text as NSString).size(withAttributes: [.font: font]).width
        return Double((width * scale).rounded(.up) / scale)
    }

    /// The width a label has in each of `count` tabs of a menu `width` points wide (the surface's inset, the space
    /// between the tabs and each tab's padding taken off), down to whole pixels.
    static func available(menu width: Double, count: Int, scale: CGFloat) -> Double {
        guard count > 0 else { return 0 }
        let tab = (width - 2 * ShellMetrics.menuInset - Double(count - 1) * ShellMetrics.menuTabSpacing) / Double(count)
        let room = tab - 2 * ShellMetrics.menuTabPadding
        return Double((room * scale).rounded(.down) / scale)
    }

    /// The menu's label form in `catalog` at the chrome's text size `textSize`, with or without Bold Text, for the
    /// menu's `placement` (one menu, or two of two tabs on a divided window) on a screen of `scale` pixels per point.
    static func form(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, placement: FoldDivision.MenuPlacement,
                     scale: CGFloat) -> TabLabelForm {
        let scale = max(1, scale)
        let size = size(textSize)
        let fonts = [false, true].map { font(size: size, selected: $0, bold: bold) }
        let rooms: [Double] = switch placement {
        case .single(let bounds):
            Array(repeating: available(menu: bounds.upperBound - bounds.lowerBound, count: 4, scale: scale), count: 4)
        case .split(let first, let last):
            Array(repeating: available(menu: first.upperBound - first.lowerBound, count: 2, scale: scale), count: 2)
                + Array(repeating: available(menu: last.upperBound - last.lowerBound, count: 2, scale: scale), count: 2)
        }
        let fits = zip(ShellTab.allCases, rooms).map { tab, room in
            TabLabelFit(available: room,
                        full: fonts.map { width(catalog(tab.textKey), $0, scale: scale) },
                        short: fonts.map { width(catalog(tab.shortTextKey), $0, scale: scale) })
        }
        return TabLabelForm.of(fits)
    }
}
