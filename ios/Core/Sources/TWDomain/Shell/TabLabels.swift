import Foundation

/// The form of the four-tab menu's labels (#3395; AK, 2026-12-09): one form for the whole menu. `full` while every
/// tab's label fits on one line in its tab, in the regular and the selected weight; `short` while the full labels do
/// not all fit but every short label does; `none` (the glyphs only) otherwise. The accessible name of a tab is its full
/// label in every form.
public enum TabLabelForm: String, CaseIterable, Sendable {
    case full, short, none
}

/// One tab's fit: the width its label can take on one line and the single-line widths of its full and short labels in
/// each weight it is drawn in (regular and selected), in points as they are laid out.
public struct TabLabelFit: Equatable, Sendable {
    public var available: Double
    public var full: [Double]
    public var short: [Double]

    public init(available: Double, full: [Double], short: [Double]) {
        self.available = available
        self.full = full
        self.short = short
    }
}

extension TabLabelForm {
    /// The menu's form for its tabs' fits: the first of full and short in which every label of every tab fits its tab
    /// in every weight (a label exactly as wide as its tab fits), else none.
    public static func of(_ tabs: [TabLabelFit]) -> TabLabelForm {
        func fits(_ widths: KeyPath<TabLabelFit, [Double]>) -> Bool {
            tabs.allSatisfy { tab in tab[keyPath: widths].allSatisfy { $0 <= tab.available } }
        }
        if fits(\.full) { return .full }
        if fits(\.short) { return .short }
        return .none
    }
}

extension ShellTab {
    /// The tab's short label (#3395), shown when a full label of the menu would not fit on one line.
    public var shortTextKey: String { textKey + "_SHORT" }
}
