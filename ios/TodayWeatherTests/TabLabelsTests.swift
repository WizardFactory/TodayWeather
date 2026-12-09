import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The tab menu's labels (#3395; AK, 2026-12-09): a label that would wrap uses its short label, and when a short label
/// would also wrap the tabs show their glyphs only, with one form for the whole menu. Checked in the shell as laid out
/// in an iPhone SE window (375 × 667 pt, the smallest iPhone of the iOS 17 target) against SwiftUI's own layout of the
/// menu's label view (`TabLabel`), which is independent of the app's UIFont measurement: the form the app picks is the
/// one SwiftUI's single-line widths give for the tabs as laid out, no label is drawn on more than one line or wider
/// than its tab, and VoiceOver names every tab by its full label in every form.
extension HostedShellTests {
@MainActor
struct TabLabelsTests {
    static let se = CGSize(width: 375, height: 667)
    static let catalogs: [(code: String, languages: [String])] = [
        ("ko", ["ko-KR"]), ("en", ["en-US"]), ("ja", ["ja-JP"]), ("zh-CN", ["zh-Hans-CN"]), ("zh-TW", ["zh-Hant-TW"]), ("de", ["de-DE"]),
    ]
    static let sizes: [DynamicTypeSize] = [.large, .accessibility1, .accessibility3, .accessibility5]

    /// The shell with the text size and Bold Text a test sets, live.
    @Observable final class Knobs {
        var textSize: DynamicTypeSize
        var bold: Bool
        init(textSize: DynamicTypeSize, bold: Bool) {
            self.textSize = textSize
            self.bold = bold
        }
    }

    struct Host: View {
        let shell: ShellModel
        let knobs: Knobs

        var body: some View {
            ShellView(model: shell)
                .environment(\.dynamicTypeSize, knobs.textSize)
                .environment(\.legibilityWeight, knobs.bold ? .bold : .regular)
        }
    }

    /// SwiftUI's single-line size of a label as the menu draws it.
    static func single(_ text: String, _ textSize: DynamicTypeSize, selected: Bool, bold: Bool) -> CGSize {
        let view = TabLabel(text: text, size: TabLabelMetrics.size(textSize), selected: selected).fixedSize()
            .environment(\.legibilityWeight, bold ? .bold : .regular)
        return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 10_000, height: 10_000))
    }

    /// The form SwiftUI's layout gives: a form whose every label fits its tab as laid out (the tab's width without its
    /// 4 pt padding at each side) on one line in both weights.
    static func expected(_ catalog: Catalog, _ textSize: DynamicTypeSize, bold: Bool, tabs: [CGRect]) -> TabLabelForm {
        func fits(_ key: (ShellTab) -> String) -> Bool {
            zip(ShellTab.allCases, tabs).allSatisfy { tab, frame in
                [false, true].allSatisfy { single(catalog(key(tab)), textSize, selected: $0, bold: bold).width <= frame.width - 8 + 0.01 }
            }
        }
        if fits(\.textKey) { return .full }
        if fits(\.shortTextKey) { return .short }
        return .none
    }

    /// The menu's placement in the SE window as the shell resolves it.
    static func placement(_ size: CGSize, _ hosted: HostedView) -> FoldDivision.MenuPlacement {
        let safe = hosted.window.safeAreaInsets
        let insets = ShellInsets(statusBar: safe.top, top: 0, bottom: safe.bottom, leading: safe.left, trailing: safe.right)
        return ShellDivision(size: size, insets: insets, region: nil).x.menuPlacement
    }

    static func form(_ catalog: Catalog, _ textSize: DynamicTypeSize, bold: Bool, _ size: CGSize, _ hosted: HostedView) -> TabLabelForm {
        TabLabelMetrics.form(catalog: catalog, textSize: CordovaChromeTextSize.chrome(textSize), bold: bold,
                             placement: placement(size, hosted), scale: hosted.window.traitCollection.displayScale)
    }

    static func shell(_ languages: [String], _ textSize: DynamicTypeSize, bold: Bool, size: CGSize = se) throws
        -> (ShellModel, HostedView, Knobs) {
        let shell = ShellFixture.shell(ShellFixture.state(), languages: languages)
        let knobs = Knobs(textSize: textSize, bold: bold)
        let hosted = try HostedView(Host(shell: shell, knobs: knobs), size: size, dynamicType: textSize)
        return (shell, hosted, knobs)
    }

    static func tabFrames(_ hosted: HostedView) throws -> [CGRect] {
        try ShellTab.allCases.map { try #require(hosted.element("shell-tab-\($0.rawValue)"), "\($0)").accessibilityFrame }
    }

    // MARK: (a) The form from the measured fit

    /// Every catalog at the default text size in the SE window, a size where only the short labels fit and one where
    /// none fits (with and without Bold Text): the app's form is the one SwiftUI's layout of the labels gives for the
    /// tabs as laid out, and the named cases are the documented ones.
    @Test func theFormIsTheOneTheLabelsFit() async throws {
        let named: [String: TabLabelForm] = [
            "ko large": .full, "en large": .full, "ja large": .full, "zh-CN large": .full, "zh-TW large": .full, "de large": .full,
            "en accessibility1": .short, "en accessibility3": .none, "de accessibility3": .short, "de accessibility5": .none,
        ]
        var seen = Set<TabLabelForm>()
        for (code, languages) in Self.catalogs {
            for textSize in Self.sizes {
                for bold in [false, true] {
                    let (shell, hosted, _) = try Self.shell(languages, textSize, bold: bold)
                    defer { hosted.close() }
                    try await hosted.settle(150)
                    let catalog = Catalog(code: shell.locale.catalog)
                    let tabs = try Self.tabFrames(hosted)
                    let app = Self.form(catalog, textSize, bold: bold, Self.se, hosted)
                    let laidOut = Self.expected(catalog, textSize, bold: bold, tabs: tabs)
                    let name = "\(code) \(textSize)"
                    #expect(app == laidOut, "\(name) bold \(bold): the app's \(app), SwiftUI's labels fit \(laidOut) in \(tabs.map(\.width))")
                    if let form = named[name] { #expect(app == form, "\(name) bold \(bold): \(app), documented \(form)") }
                    seen.insert(app)
                }
            }
        }
        #expect(seen == Set(TabLabelForm.allCases), "the matrix reaches every form: \(seen)")
    }

    // MARK: (b) One line, never cut

    /// Every catalog in the SE window at large, accessibility1, accessibility3 and accessibility5, with Bold Text off and
    /// on, each tab selected in turn: every tab is exactly as tall as its glyph over one line of its label (no wrapped
    /// line) and its label's single line fits the tab's width (nothing cut); with the glyphs only, every tab is the
    /// least tab.
    @Test(arguments: [false, true])
    func noLabelIsWrappedOrCut(bold: Bool) async throws {
        for (code, languages) in Self.catalogs {
            for textSize in Self.sizes {
                let (shell, hosted, _) = try Self.shell(languages, textSize, bold: bold)
                defer { hosted.close() }
                try await hosted.settle(150)
                let catalog = Catalog(code: shell.locale.catalog)
                let chrome = CordovaChromeTextSize.chrome(textSize)
                let form = Self.form(catalog, textSize, bold: bold, Self.se, hosted)
                for selected in ShellTab.allCases {
                    shell.select(selected)
                    try await hosted.settle(80)
                    for (tab, frame) in zip(ShellTab.allCases, try Self.tabFrames(hosted)) {
                        let name = "\(code) \(textSize) bold \(bold) \(form), \(selected) selected, \(tab)"
                        guard form != .none else {
                            #expect(frame.height <= ShellMetrics.menuTarget + 0.5, "\(name): the glyph only, \(frame.size)")
                            continue
                        }
                        let text = catalog(form == .full ? tab.textKey : tab.shortTextKey)
                        let line = Self.single(text, textSize, selected: tab == selected, bold: bold)
                        #expect(line.width <= frame.width - 8 + 0.01, "\(name): \"\(text)\" \(line.width) pt in \(frame.width - 8) pt")
                        let oneLine = max(ShellMetrics.menuTarget, 8 + ShellMetrics.menuGlyph + max(TabLabelMetrics.line(chrome), line.height))
                        #expect(frame.height <= oneLine + 0.5, "\(name): \"\(text)\" on one line is \(oneLine) pt, the tab \(frame.height) pt")
                    }
                }
            }
        }
    }

    // MARK: (c), (d) VoiceOver's names

    /// Each tab's accessibility label is its full label in all three forms (German: Favoriten), with the button trait,
    /// the selected trait on the selected tab only and the tab's identifier.
    @Test func everyTabIsNamedByItsFullLabelInEveryForm() async throws {
        let cases: [([String], DynamicTypeSize, TabLabelForm)] = [
            (["en-US"], .large, .full), (["en-US"], .accessibility1, .short), (["en-US"], .accessibility3, .none),
            (["de-DE"], .large, .full), (["de-DE"], .accessibility3, .short), (["de-DE"], .accessibility5, .none),
        ]
        for (languages, textSize, form) in cases {
            let (shell, hosted, _) = try Self.shell(languages, textSize, bold: false)
            defer { hosted.close() }
            try await hosted.settle(150)
            let catalog = Catalog(code: shell.locale.catalog)
            let name = "\(languages[0]) \(textSize)"
            #expect(Self.form(catalog, textSize, bold: false, Self.se, hosted) == form, "\(name): \(form)")
            shell.select(.forecast)
            try await hosted.settle(100)
            for tab in ShellTab.allCases {
                let element = try #require(hosted.element("shell-tab-\(tab.rawValue)"), "\(name) \(tab)")
                #expect(element.accessibilityLabel == catalog(tab.textKey), "\(name) \(form) \(tab): \(element.accessibilityLabel ?? "nil")")
                #expect(element.accessibilityTraits.contains(.button), "\(name) \(tab)")
                #expect(element.accessibilityTraits.contains(.selected) == (tab == .forecast), "\(name) \(tab)")
            }
            if languages == ["de-DE"] {
                #expect(hosted.element("shell-tab-search")?.accessibilityLabel == "Favoriten", "\(name): the German Locations tab")
            }
        }
    }

    // MARK: Recomputed on every input

    /// One live shell: the form is decided again when the window's width, the text size or Bold Text changes. English
    /// at accessibility1 in a 342 pt window shows the short labels (Hourly 64 pt in 66 pt); Bold Text widens Hourly's
    /// selected weight past the tab (glyphs only); a 300 pt window leaves no room for Places (glyphs only);
    /// accessibility3 leaves none for any short label. Tabs with a label are taller than the least tab, glyph-only tabs
    /// are the least tab.
    @Test func theFormFollowsTheWidthTheTextSizeAndBoldText() async throws {
        let size = CGSize(width: 342, height: 667)
        let (shell, hosted, knobs) = try Self.shell(["en-US"], .accessibility1, bold: false, size: size)
        defer { hosted.close() }
        let catalog = Catalog(code: shell.locale.catalog)
        let steps: [(String, CGFloat, DynamicTypeSize, Bool, TabLabelForm)] = [
            ("342 pt, accessibility1", 342, .accessibility1, false, .short),
            ("Bold Text", 342, .accessibility1, true, .none),
            ("Bold Text off", 342, .accessibility1, false, .short),
            ("300 pt", 300, .accessibility1, false, .none),
            ("342 pt again", 342, .accessibility1, false, .short),
            ("accessibility3", 342, .accessibility3, false, .none),
            ("accessibility1 again", 342, .accessibility1, false, .short),
        ]
        for (name, width, textSize, bold, form) in steps {
            let window = CGSize(width: width, height: size.height)
            hosted.window.frame = CGRect(origin: .zero, size: window)
            knobs.textSize = textSize
            knobs.bold = bold
            try await hosted.settle(250)
            #expect(Self.form(catalog, textSize, bold: bold, window, hosted) == form, "\(name): \(form)")
            for (tab, frame) in zip(ShellTab.allCases, try Self.tabFrames(hosted)) {
                if form == .none {
                    #expect(frame.height <= ShellMetrics.menuTarget + 0.5, "\(name) \(tab): glyph only \(frame.size)")
                } else {
                    let text = catalog(form == .full ? tab.textKey : tab.shortTextKey)
                    let line = Self.single(text, textSize, selected: tab == shell.selected, bold: bold)
                    #expect(frame.height > ShellMetrics.menuTarget + 0.5, "\(name) \(tab): a label under the glyph \(frame.size)")
                    #expect(line.width <= frame.width - 8 + 0.01, "\(name) \(tab): \"\(text)\" fits")
                }
            }
        }
    }
}
}
