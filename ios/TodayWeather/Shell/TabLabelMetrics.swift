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
        return Double((room * scale + 1e-9).rounded(.down) / scale)
    }

    /// Each tab's computed room in Cordova order for the menu's `placement` (one menu, or two of two tabs on a divided
    /// window).
    static func rooms(_ placement: FoldDivision.MenuPlacement, scale: CGFloat) -> [Double] {
        let scale = max(1, scale)
        return switch placement {
        case .single(let bounds):
            Array(repeating: available(menu: bounds.upperBound - bounds.lowerBound, count: 4, scale: scale), count: 4)
        case .split(let first, let last):
            Array(repeating: available(menu: first.upperBound - first.lowerBound, count: 2, scale: scale), count: 2)
                + Array(repeating: available(menu: last.upperBound - last.lowerBound, count: 2, scale: scale), count: 2)
        }
    }

    /// The form for `rooms` when a label's single-line width in a weight is `width(text, selected)`.
    static func form(catalog: Catalog, rooms: [Double], width: (String, Bool) -> Double) -> TabLabelForm {
        let fits = zip(ShellTab.allCases, rooms).map { tab, room in
            TabLabelFit(available: room,
                        full: [false, true].map { width(catalog(tab.textKey), $0) },
                        short: [false, true].map { width(catalog(tab.shortTextKey), $0) })
        }
        return TabLabelForm.of(fits)
    }

    /// The menu's label form in `catalog` at the chrome's text size `textSize`, with or without Bold Text, for the
    /// menu's `placement` (one menu, or two of two tabs on a divided window) on a screen of `scale` pixels per point,
    /// from the UIKit estimate of the labels' widths (`estimate` replaces it in a test).
    static func form(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, placement: FoldDivision.MenuPlacement,
                     scale: CGFloat, estimate: ((String, UIFont) -> Double)? = nil) -> TabLabelForm {
        layout(catalog: catalog, textSize: textSize, bold: bold, placement: placement, scale: scale, estimate: estimate).form
    }

    /// The menu's labels as one body of the shell decides them (CODEX-3397-1, -2, -3): the form, and the height of the
    /// label's line in every tab. The labels' widths and heights are SwiftUI's own (`measured`, the menu's one-way
    /// layout of every candidate label with `.fixedSize()`) when measured for `texts`, else the UIKit estimate
    /// (`estimate` replaces it in a test). Because `measured.sizes` depends only on `texts` and never on the chosen form
    /// or window width, measurement and form cannot form a feedback loop; label widths round up and tab rooms round down
    /// to whole pixels so every chosen label fits its equal-width slot without truncation.
    static func layout(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, placement: FoldDivision.MenuPlacement,
                       scale: CGFloat, measured: TabLabelMeasures = TabLabelMeasures(), texts: TabLabelMeasures.Texts? = nil,
                       estimate: ((String, UIFont) -> Double)? = nil) -> TabLabelLayout {
        let scale = max(1, scale)
        let size = size(textSize)
        let fonts = [false, true].map { font(size: size, selected: $0, bold: bold) }
        let sizes = texts != nil && measured.texts == texts ? measured.sizes : [:]
        let form = form(catalog: catalog, rooms: rooms(placement, scale: scale)) { text, selected in
            if let measuredSize = sizes[.init(text: text, selected: selected)] {
                return Double((measuredSize.width * scale - 1e-9).rounded(.up) / scale)
            }
            let font = fonts[selected ? 1 : 0]
            return estimate?(text, font) ?? width(text, font, scale: scale)
        }
        let shown: [String] = switch form {
        case .full: ShellTab.allCases.map { catalog($0.textKey) }
        case .short: ShellTab.allCases.map { catalog($0.shortTextKey) }
        case .none: []
        }
        var tallest = line(textSize)
        for text in shown {
            for selected in [false, true] {
                tallest = max(tallest, sizes[.init(text: text, selected: selected)]?.height ?? fonts[selected ? 1 : 0].lineHeight)
            }
        }
        return TabLabelLayout(form: form, line: (tallest * scale - 1e-9).rounded(.up) / scale)
    }

    /// The menu block's height for the labels' `layout` (BA-8): a tab is the least tab, or its glyph over the label's
    /// line with the tab's padding when that is taller; the surface's inset and the block's padding around it.
    static func menuBlock(_ layout: TabLabelLayout) -> CGFloat {
        let tab = layout.form == .none ? ShellMetrics.menuTarget
            : max(ShellMetrics.menuTarget, 2 * ShellMetrics.menuTabPadding + ShellMetrics.menuGlyph + layout.line)
        return 2 * CGFloat(BottomArea.menuPadding) + 2 * ShellMetrics.menuInset + tab
    }
}

/// The menu's labels as one body of the shell decides them: their form and the height of their line.
struct TabLabelLayout: Equatable, Sendable {
    var form: TabLabelForm
    var line: CGFloat
}

/// What the menu measured of its labels as SwiftUI lays them out (#3395, CODEX-3397-2, -3), delivered to `ShellFrame`
/// through `TabLabelMeasures.Key`: every candidate label's single-line size (full and short, regular and selected) for
/// the texts' basis (one-way, independent of form and window width), and, when a test probe is attached, the drawn form
/// and visible label sizes.
struct TabLabelMeasures: Equatable, Sendable {
    /// What the labels' sizes follow: the catalog, the chrome's text size, Bold Text, the locale and the scale.
    struct Texts: Equatable, Sendable {
        var catalog: String
        var textSize: DynamicTypeSize
        var bold: Bool
        var locale: String
        var scale: Double
    }

    struct Label: Hashable, Sendable {
        var text: String
        var selected: Bool
    }

    /// A visible label as drawn: its text and weight and its laid-out size.
    struct Visible: Equatable, Sendable {
        var text: String
        var selected: Bool
        var size: CGSize
    }

    var texts: Texts?
    var sizes: [Label: CGSize] = [:]
    var form: TabLabelForm?
    var visible: [ShellTab: Visible] = [:]

    struct Key: PreferenceKey {
        static let defaultValue = TabLabelMeasures()
        static func reduce(value: inout TabLabelMeasures, nextValue: () -> TabLabelMeasures) {
            let next = nextValue()
            value.texts = value.texts ?? next.texts
            value.sizes.merge(next.sizes) { $1 }
            value.form = value.form ?? next.form
            value.visible.merge(next.visible) { $1 }
        }
    }
}

/// A test's view of the tab labels (#3395): the form each body decided and what the menu measured; `estimate` replaces
/// the UIKit estimate of a label's width. Nil in the app.
@MainActor final class TabLabelProbe {
    /// What one body of the shell gave the stack: the labels' form, the menu block's height and the stack's height
    /// above the window's bottom edge (the page's bottom inset, the strip's place, the notice's).
    struct Body: Equatable {
        var form: TabLabelForm
        var menuBlock: Double
        var below: Double
        /// The menu block's height from the labels' layout (`TabLabelMetrics.menuBlock`), and whether the body's
        /// menu block is the measured one.
        var derived: Double
        var measured: Bool
    }

    var estimate: ((String, UIFont) -> Double)?
    var forms: [TabLabelForm] = []
    var bodies: [Body] = []
    var measures = TabLabelMeasures()
    var measurementUpdates = 0
    var form: TabLabelForm? { forms.last }
}

extension EnvironmentValues {
    @Entry var tabLabelProbe: TabLabelProbe? = nil
}
