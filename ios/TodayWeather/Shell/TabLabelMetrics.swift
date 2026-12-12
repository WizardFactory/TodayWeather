import SwiftUI
import TWDomain
import UIKit

/// How the tab menu's labels are sized and which form they take (#3395; AK, 2026-12-09): each label, full and short,
/// is measured synchronously once per text basis (`TabLabelMeasures.Texts`, cached by `Texts`) using SwiftUI's own
/// `TabLabel` in an offscreen `UIHostingController` (regular and selected semibold, with Bold Text from `legibilityWeight`
/// and the shell's `locale` and `displayScale`), against the width its equal-width tab slot gives it; `TabLabelForm.of`
/// decides the one form of the menu. Widths are whole pixels: a label is rounded up and a tab's room down, since SwiftUI
/// lays text and tabs out on the pixel grid. Measuring synchronously eliminates UIKit/SwiftUI mismatch and first-layout
/// truncation without feedback loops or view-state mutation during layout.
enum TabLabelMetrics {
    @MainActor private static var measuredCache: [TabLabelMeasures.Texts: [TabLabelMeasures.Label: CGSize]] = [:]

    /// Clears the cached SwiftUI candidate measurements (used by first-layout tests).
    @MainActor static func clearCache() { measuredCache.removeAll() }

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

    /// Every candidate label (full and short, regular and selected) measured on one line via SwiftUI's `TabLabel` for
    /// `texts` and `locale`, cached by `texts` so width sweeps and tab selection never re-measure.
    @MainActor
    static func swiftUISizes(catalog: Catalog, texts: TabLabelMeasures.Texts, locale: Locale,
                             probe: TabLabelProbe? = nil) -> [TabLabelMeasures.Label: CGSize] {
        if let cached = measuredCache[texts] { return cached }
        probe?.measurementUpdates += 1
        let labelSize = size(texts.textSize)
        let strings = Set(ShellTab.allCases.flatMap { [catalog($0.textKey), catalog($0.shortTextKey)] })
        var sizes: [TabLabelMeasures.Label: CGSize] = [:]
        sizes.reserveCapacity(strings.count * 2)
        for text in strings {
            for selected in [false, true] {
                let view = TabLabel(text: text, size: labelSize, selected: selected)
                    .fixedSize()
                    .environment(\.dynamicTypeSize, texts.textSize)
                    .environment(\.legibilityWeight, texts.bold ? .bold : .regular)
                    .environment(\.locale, locale)
                    .environment(\.displayScale, texts.scale)
                let controller = UIHostingController(rootView: view)
                controller.traitOverrides.displayScale = texts.scale
                controller.traitOverrides.legibilityWeight = texts.bold ? .bold : .regular
                controller.traitOverrides.preferredContentSizeCategory = UIContentSizeCategory(texts.textSize)
                sizes[.init(text: text, selected: selected)] = controller.sizeThatFits(in: CGSize(width: 10_000, height: 10_000))
            }
        }
        if measuredCache.count >= 64 { measuredCache.removeAll() }
        measuredCache[texts] = sizes
        return sizes
    }

    /// The width a label has in each of `count` tabs of a menu `width` points wide (the surface's inset, the space
    /// between the tabs and each tab's padding taken off), down to whole pixels.
    static func available(menu width: Double, count: Int, scale: CGFloat) -> Double {
        guard count > 0 else { return 0 }
        let tab = (width - 2 * ShellMetrics.menuInset - Double(count - 1) * ShellMetrics.menuTabSpacing) / Double(count)
        let room = tab - 2 * ShellMetrics.menuTabPadding
        return Double((room * scale + 1e-9).rounded(.down) / scale)
    }

    /// Each tab's computed room in Cordova order for the menu's `placement` (one menu of `count` tabs, or two menus on
    /// a divided window matching `MenuBlock`'s `prefix(2)` / `dropFirst(2)` split).
    static func rooms(_ placement: FoldDivision.MenuPlacement, count: Int = ShellTab.allCases.count,
                      scale: CGFloat) -> [Double] {
        let scale = max(1, scale)
        let count = max(0, count)
        switch placement {
        case .single(let bounds):
            return Array(repeating: available(menu: bounds.upperBound - bounds.lowerBound, count: count, scale: scale),
                         count: count)
        case .split(let first, let last):
            let leading = min(2, count)
            let trailing = count - leading
            return Array(repeating: available(menu: first.upperBound - first.lowerBound, count: leading, scale: scale),
                         count: leading)
                + Array(repeating: available(menu: last.upperBound - last.lowerBound, count: trailing, scale: scale),
                        count: trailing)
        }
    }

    /// The form for `rooms` when a label's single-line width in a weight is `width(text, selected)`.
    static func form(catalog: Catalog, rooms: [Double], tabs: [ShellTab] = ShellTab.allCases,
                     width: (String, Bool) -> Double) -> TabLabelForm {
        let fits = zip(tabs, rooms).map { tab, room in
            TabLabelFit(available: room,
                        full: [false, true].map { width(catalog(tab.textKey), $0) },
                        short: [false, true].map { width(catalog(tab.shortTextKey), $0) })
        }
        return TabLabelForm.of(fits)
    }

    /// The menu's label form in `catalog` at the chrome's text size `textSize`, with or without Bold Text, for the
    /// menu's `placement` and visible `tabs` on a screen of `scale` pixels per point.
    @MainActor
    static func form(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, locale: Locale = .current,
                     placement: FoldDivision.MenuPlacement, scale: CGFloat,
                     tabs: [ShellTab] = ShellTab.allCases) -> TabLabelForm {
        layout(catalog: catalog, textSize: textSize, bold: bold, locale: locale, placement: placement, scale: scale,
               tabs: tabs).form
    }

    /// The menu's labels as one body of the shell decides them (CODEX-3397-1, -2, -3): the form, and the height of the
    /// label's line in every visible tab, using cached SwiftUI `TabLabel` measurements keyed solely by `Texts` (one-way,
    /// independent of form and window width). Label widths round up and tab rooms round down to whole pixels so every
    /// chosen label fits its equal-width slot without truncation from the very first layout pass.
    @MainActor
    static func layout(catalog: Catalog, textSize: DynamicTypeSize, bold: Bool, locale: Locale = .current,
                       placement: FoldDivision.MenuPlacement, scale: CGFloat,
                       tabs: [ShellTab] = ShellTab.allCases, probe: TabLabelProbe? = nil) -> TabLabelLayout {
        let scale = max(1, scale)
        let texts = TabLabelMeasures.Texts(catalog: catalog.code, textSize: textSize, bold: bold,
                                           locale: locale.identifier, scale: Double(scale))
        let sizes = swiftUISizes(catalog: catalog, texts: texts, locale: locale, probe: probe)
        probe?.measures.texts = texts
        probe?.measures.sizes = sizes
        let form = form(catalog: catalog, rooms: rooms(placement, count: tabs.count, scale: scale), tabs: tabs) { text, selected in
            let width = sizes[.init(text: text, selected: selected)]?.width ?? 0
            return Double((width * scale - 1e-9).rounded(.up) / scale)
        }
        let shown: [String] = switch form {
        case .full: tabs.map { catalog($0.textKey) }
        case .short: tabs.map { catalog($0.shortTextKey) }
        case .none: []
        }
        var tallest = line(textSize)
        for text in shown {
            for selected in [false, true] {
                tallest = max(tallest, sizes[.init(text: text, selected: selected)]?.height ?? tallest)
            }
        }
        return TabLabelLayout(form: form, line: (tallest * scale - 1e-9).rounded(.up) / scale)
    }

    /// The menu block's height for the labels' `layout` (BA-8): a tab is the least tab, or its glyph over the label's
    /// line with the tab's padding when that is taller; the surface's inset and the block's top padding above it.
    static func menuBlock(_ layout: TabLabelLayout) -> CGFloat {
        let tab = layout.form == .none ? ShellMetrics.menuTarget
            : max(ShellMetrics.menuTarget, 2 * ShellMetrics.menuTabPadding + ShellMetrics.menuGlyph + layout.line)
        return CGFloat(BottomArea.menuTopPadding) + 2 * ShellMetrics.menuInset + tab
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
    struct Texts: Hashable, Sendable {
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

/// A test's view of the tab labels (#3395): the form each body decided and what the menu measured. Nil in the app.
@MainActor final class TabLabelProbe {
    /// What the first settled label draw reported in `ShellFrame`'s preference pass (`CODEX-3397-7`).
    struct Drawn: Equatable {
        var form: TabLabelForm
        var visible: [ShellTab: TabLabelMeasures.Visible]
    }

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

    var forms: [TabLabelForm] = []
    var bodies: [Body] = []
    var measures = TabLabelMeasures()
    var firstDrawn: Drawn?
    var measurementUpdates = 0
    var form: TabLabelForm? { forms.last }
}

extension EnvironmentValues {
    @Entry var tabLabelProbe: TabLabelProbe? = nil
}
