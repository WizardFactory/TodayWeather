import Foundation
import Testing
import TWDomain

/// The tab menu's label form (#3395; AK, 2026-12-09): one form for the whole menu, from each tab's measured fit.
struct TabLabelFormTests {
    /// Four tabs of `available` points with full and short labels of the given widths (regular, selected).
    static func tabs(_ available: Double, full: [[Double]], short: [[Double]]) -> [TabLabelFit] {
        zip(full, short).map { TabLabelFit(available: available, full: $0, short: $1) }
    }

    static let short: [[Double]] = [[23.5, 24.5], [21.5, 22.5], [25.5, 26.5], [19, 20]]

    @Test func fullWhileEveryFullLabelFitsInBothWeights() {
        let full: [[Double]] = [[48.5, 51], [49.5, 52], [38, 39.5], [19, 20]]
        #expect(TabLabelForm.of(Self.tabs(74, full: full, short: Self.short)) == .full)
        // A label exactly as wide as its tab fits on its line.
        #expect(TabLabelForm.of(Self.tabs(52, full: full, short: Self.short)) == .full)
    }

    @Test func oneFullLabelThatDoesNotFitGivesEveryTabItsShortLabel() {
        // Only the selected weight of one label is too wide: the whole menu takes the short labels.
        let full: [[Double]] = [[74, 74.5], [49.5, 52], [38, 39.5], [19, 20]]
        #expect(TabLabelForm.of(Self.tabs(74, full: full, short: Self.short)) == .short)
        let wide: [[Double]] = [[88, 92], [49.5, 52], [38, 39.5], [19, 20]]
        #expect(TabLabelForm.of(Self.tabs(74, full: wide, short: Self.short)) == .short)
    }

    @Test func oneShortLabelThatDoesNotFitLeavesTheGlyphsOnly() {
        let full: [[Double]] = [[93.5, 100], [64, 69], [48, 51.5], [35, 37.5]]
        let short: [[Double]] = [[63.5, 68], [64, 69], [48, 51.5], [35, 37.5]]
        #expect(TabLabelForm.of(Self.tabs(70, full: full, short: short)) == .short)
        #expect(TabLabelForm.of(Self.tabs(68.5, full: full, short: short)) == .none, "Hourly's selected weight is 69 pt")
        #expect(TabLabelForm.of(Self.tabs(40, full: full, short: short)) == .none)
    }

    @Test func eachTabIsMeasuredAgainstItsOwnWidth() {
        // A divided window's two groups can differ in width.
        var tabs = Self.tabs(80, full: [[60, 62], [60, 62], [60, 62], [60, 62]], short: Self.short)
        #expect(TabLabelForm.of(tabs) == .full)
        tabs[3].available = 61
        #expect(TabLabelForm.of(tabs) == .short)
        tabs[3].available = 19.5
        #expect(TabLabelForm.of(tabs) == .none)
    }

    @Test func theShortLabelsHaveTheirOwnKeys() {
        #expect(ShellTab.allCases.map(\.shortTextKey) ==
                ["LOC_SAVED_LOCATIONS_SHORT", "LOC_HOURLY_FORECAST_SHORT", "LOC_DAILY_FORECAST_SHORT", "LOC_AIR_INFORMATION_SHORT"])
    }
}
