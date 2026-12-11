import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The tab menu's labels (#3395; AK, 2026-12-09): a label that would wrap uses its short label, and when a short label
/// would also wrap the tabs show their glyphs only, with one form for the whole menu. `TabLabelMetrics.swiftUISizes`
/// measures `TabLabel` synchronously via `UIHostingController`; the independent checks are `expectWhole` (comparing each
/// in-situ `GeometryReader` drawn label size against its single-line size and tab room) and the hard-coded
/// locale-independent named forms in the iPhone SE window (375 × 667 pt, the smallest iPhone of the iOS 17 target),
/// while VoiceOver names every tab by its full label in every form.
extension HostedShellTests {
@MainActor
struct TabLabelsTests {
    static let se = CGSize(width: 375, height: 667)
    /// All seven shipped catalogs with a KR device region so the shell displays all four tabs (including Air).
    static let catalogs: [(code: String, languages: [String])] = [
        ("ko", ["ko-KR"]), ("en", ["en-KR"]), ("ja", ["ja-KR"]), ("de", ["de-KR"]),
        ("es", ["es-KR"]), ("fr", ["fr-KR"]), ("pt", ["pt-KR"]),
    ]
    /// Non-KR locales where regional UX hides the Air tab and the menu renders three tabs.
    static let threeTabCatalogs: [(code: String, languages: [String])] = [
        ("en", ["en-US"]), ("ja", ["ja-JP"]), ("de", ["de-DE"]),
        ("es", ["es-ES"]), ("fr", ["fr-FR"]), ("pt", ["pt-BR"]),
    ]
    static let sizes: [DynamicTypeSize] = [.large, .accessibility1, .accessibility3, .accessibility5]

    /// The shell with the text size and Bold Text a test sets, live.
    @MainActor @Observable final class Knobs {
        var textSize: DynamicTypeSize
        var bold: Bool
        /// What the shell decided and measured (`TabLabelProbe`).
        @ObservationIgnored let probe = TabLabelProbe()
        init(textSize: DynamicTypeSize, bold: Bool) {
            self.textSize = textSize
            self.bold = bold
        }
    }

    struct Host: View {
        let shell: ShellModel
        let knobs: Knobs
        var probe: TabLabelProbe? = nil

        var body: some View {
            ShellView(model: shell)
                .environment(\.dynamicTypeSize, knobs.textSize)
                .environment(\.legibilityWeight, knobs.bold ? .bold : .regular)
                .environment(\.tabLabelProbe, probe ?? knobs.probe)
        }
    }

    /// SwiftUI's single-line size of a label as the menu draws it (at `scale` pixels per point when given).
    static func single(_ text: String, _ textSize: DynamicTypeSize, selected: Bool, bold: Bool, scale: CGFloat? = nil) -> CGSize {
        let view = TabLabel(text: text, size: TabLabelMetrics.size(textSize), selected: selected).fixedSize()
            .environment(\.legibilityWeight, bold ? .bold : .regular)
        guard let scale else { return UIHostingController(rootView: view).sizeThatFits(in: CGSize(width: 10_000, height: 10_000)) }
        return UIHostingController(rootView: view.environment(\.displayScale, scale))
            .sizeThatFits(in: CGSize(width: 10_000, height: 10_000))
    }

    /// `width` rounded up to whole pixels on a `scale` grid.
    static func ceilPx(_ width: CGFloat, scale: CGFloat) -> Double {
        let scale = max(1, scale)
        return Double((width * scale - 1e-9).rounded(.up) / scale)
    }

    /// The form SwiftUI's pixel-grid single-line layout gives for the equal-width rooms (`rooms`, in Cordova order):
    /// a form whose every label's rounded-up width fits its rounded-down room in both weights.
    static func expected(_ catalog: Catalog, _ textSize: DynamicTypeSize, bold: Bool, rooms: [Double], scale: CGFloat,
                         tabs: [ShellTab] = ShellTab.allCases) -> TabLabelForm {
        let fits = zip(tabs, rooms).map { tab, room in
            TabLabelFit(
                available: room,
                full: [false, true].map { ceilPx(single(catalog(tab.textKey), textSize, selected: $0, bold: bold, scale: scale).width, scale: scale) },
                short: [false, true].map { ceilPx(single(catalog(tab.shortTextKey), textSize, selected: $0, bold: bold, scale: scale).width, scale: scale) }
            )
        }
        return TabLabelForm.of(fits)
    }

    /// The menu's placement in the SE window as the shell resolves it.
    static func placement(_ size: CGSize, _ hosted: HostedView) -> FoldDivision.MenuPlacement {
        let safe = hosted.window.safeAreaInsets
        let insets = ShellInsets(statusBar: safe.top, top: 0, bottom: safe.bottom, leading: safe.left, trailing: safe.right)
        return ShellDivision(size: size, insets: insets, region: nil).x.menuPlacement
    }

    /// Each tab's room as laid out in `hosted`, rounded down to whole pixels at its scale.
    static func rooms(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) -> [Double] {
        TabLabelMetrics.rooms(placement(hosted.window.bounds.size, hosted), count: tabs.count,
                              scale: hosted.window.traitCollection.displayScale)
    }

    /// The form SwiftUI's layout gives for the tabs as laid out in `hosted` at its scale.
    static func laidOut(_ catalog: Catalog, _ textSize: DynamicTypeSize, bold: Bool, _ hosted: HostedView,
                        tabs: [ShellTab] = ShellTab.allCases) -> TabLabelForm {
        expected(catalog, CordovaChromeTextSize.chrome(textSize), bold: bold, rooms: rooms(hosted, tabs: tabs),
                 scale: hosted.window.traitCollection.displayScale, tabs: tabs)
    }

    static func shell(_ languages: [String], _ textSize: DynamicTypeSize, bold: Bool, size: CGSize = se,
                      probe: TabLabelProbe? = nil) throws -> (ShellModel, HostedView, Knobs) {
        let shell = ShellFixture.shell(ShellFixture.state(), languages: languages)
        let knobs = Knobs(textSize: textSize, bold: bold)
        let hosted = try HostedView(Host(shell: shell, knobs: knobs, probe: probe), size: size, dynamicType: textSize)
        return (shell, hosted, knobs)
    }

    static func tabFrames(_ hosted: HostedView, tabs: [ShellTab] = ShellTab.allCases) throws -> [CGRect] {
        try tabs.map { try #require(hosted.element("shell-tab-\($0.rawValue)"), "\($0)").accessibilityFrame }
    }

    // MARK: (a) The form from the measured fit

    /// Every catalog at the default text size in the SE window, a size where only the short labels fit and one where
    /// none fits (with and without Bold Text): the app's form is the one SwiftUI's layout of the labels gives for the
    /// tabs as laid out, and the locale-independent cases match the documented ones (Japanese default width depends on
    /// the system CJK fallback font, so `ja large` is checked against SwiftUI's measured oracle rather than hardcoded).
    @Test func theFormIsTheOneTheLabelsFit() async throws {
        let named: [String: TabLabelForm] = [
            "ko large": .full, "en large": .full, "de large": .full,
            "en accessibility1": .short, "en accessibility3": .none, "de accessibility3": .short, "de accessibility5": .none,
        ]
        var seen = Set<TabLabelForm>()
        for (code, languages) in Self.catalogs {
            for textSize in Self.sizes {
                for bold in [false, true] {
                    let (shell, hosted, knobs) = try Self.shell(languages, textSize, bold: bold)
                    defer { hosted.close() }
                    try await hosted.settle(150)
                    let catalog = Catalog(code: shell.locale.catalog)
                    let visibleTabs = shell.capabilities.visibleTabs
                    #expect(visibleTabs == ShellTab.allCases, "\(code): KR fixture shows all four tabs")
                    let tabs = Self.rooms(hosted, tabs: visibleTabs)
                    let app = try #require(knobs.probe.form)
                    let laidOut = Self.laidOut(catalog, textSize, bold: bold, hosted, tabs: visibleTabs)
                    let name = "\(code) \(textSize)"
                    #expect(app == laidOut, "\(name) bold \(bold): the app's \(app), SwiftUI's labels fit \(laidOut) in \(tabs)")
                    #expect(knobs.probe.measurementUpdates <= 1, "\(name) bold \(bold): one-way measurement settled in \(knobs.probe.measurementUpdates) update(s)")
                    if let form = named[name] { #expect(app == form, "\(name) bold \(bold): \(app), documented \(form)") }
                    seen.insert(app)
                }
            }
        }
        #expect(seen == Set(TabLabelForm.allCases), "the matrix reaches every form: \(seen)")
    }

    // MARK: (b) One line, never cut

    /// Every catalog in the SE window at large, accessibility1, accessibility3 and accessibility5, with Bold Text off and
    /// on, each tab selected in turn: every tab is as tall as its glyph over one line of its label (no wrapped line)
    /// and its label's single line fits the tab's width (nothing cut); with the glyphs only, every tab is the least tab.
    @Test(arguments: [false, true])
    func noLabelIsWrappedOrCut(bold: Bool) async throws {
        for (code, languages) in Self.catalogs {
            for textSize in Self.sizes {
                let (shell, hosted, knobs) = try Self.shell(languages, textSize, bold: bold)
                defer { hosted.close() }
                try await hosted.settle(150)
                let catalog = Catalog(code: shell.locale.catalog)
                let chrome = CordovaChromeTextSize.chrome(textSize)
                let form = try #require(knobs.probe.form)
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
                        let line = Self.single(text, textSize, selected: tab == selected, bold: bold, scale: hosted.window.traitCollection.displayScale)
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
            (["en-KR"], .large, .full), (["en-KR"], .accessibility1, .short), (["en-KR"], .accessibility3, .none),
            (["de-KR"], .large, .full), (["de-KR"], .accessibility3, .short), (["de-KR"], .accessibility5, .none),
        ]
        for (languages, textSize, form) in cases {
            let (shell, hosted, knobs) = try Self.shell(languages, textSize, bold: false)
            defer { hosted.close() }
            try await hosted.settle(150)
            let catalog = Catalog(code: shell.locale.catalog)
            let name = "\(languages[0]) \(textSize)"
            #expect(knobs.probe.form == form, "\(name): \(form)")
            shell.select(.forecast)
            try await hosted.settle(100)
            for tab in ShellTab.allCases {
                let element = try #require(hosted.element("shell-tab-\(tab.rawValue)"), "\(name) \(tab)")
                #expect(element.accessibilityLabel == catalog(tab.textKey), "\(name) \(form) \(tab): \(element.accessibilityLabel ?? "nil")")
                #expect(element.accessibilityTraits.contains(.button), "\(name) \(tab)")
                #expect(element.accessibilityTraits.contains(.selected) == (tab == .forecast), "\(name) \(tab)")
            }
            if languages == ["de-KR"] {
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
        let (shell, hosted, knobs) = try Self.shell(["en-KR"], .accessibility1, bold: false, size: size)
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
            #expect(knobs.probe.form == form, "\(name): \(form)")
            for (tab, frame) in zip(ShellTab.allCases, try Self.tabFrames(hosted)) {
                if form == .none {
                    #expect(frame.height <= ShellMetrics.menuTarget + 0.5, "\(name) \(tab): glyph only \(frame.size)")
                } else {
                    let text = catalog(form == .full ? tab.textKey : tab.shortTextKey)
                    let line = Self.single(text, textSize, selected: tab == shell.selected, bold: bold, scale: hosted.window.traitCollection.displayScale)
                    #expect(frame.height > ShellMetrics.menuTarget + 0.5, "\(name) \(tab): a label under the glyph \(frame.size)")
                    #expect(line.width <= frame.width - 8 + 0.01, "\(name) \(tab): \"\(text)\" fits")
                }
            }
        }
    }

    // MARK: CODEX-3397-2: the drawn labels, whole on one line

    /// Each label the menu draws, as laid out in its tab, against its own single-line size as the shell's renderer laid
    /// it out (`TabLabelProbe`): as wide (no ellipsis) and no taller (no second line). The last body's menu block from
    /// the labels' layout is the measured one.
    static func expectWhole(form: TabLabelForm?, visible: [ShellTab: TabLabelMeasures.Visible],
                            sizes: [TabLabelMeasures.Label: CGSize], _ name: String,
                            tabCount: Int = ShellTab.allCases.count,
                            sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(visible.count == (form == TabLabelForm.none ? 0 : tabCount), "\(name): \(visible.count) labels drawn",
                sourceLocation: sourceLocation)
        for (tab, shown) in visible {
            guard let line = sizes[.init(text: shown.text, selected: shown.selected)] else {
                Issue.record("\(name) \(tab): \"\(shown.text)\" not measured", sourceLocation: sourceLocation)
                continue
            }
            #expect(shown.size.width >= line.width - 0.01 && shown.size.height <= line.height + 0.01,
                    "\(name) \(tab): \"\(shown.text)\" drawn \(shown.size), on one line \(line)", sourceLocation: sourceLocation)
        }
    }

    static func expectWhole(_ probe: TabLabelProbe, _ name: String,
                            tabCount: Int = ShellTab.allCases.count,
                            sourceLocation: SourceLocation = #_sourceLocation) {
        let measures = probe.measures
        #expect(measures.form == probe.form, "\(name): drawn \(String(describing: measures.form)), decided \(String(describing: probe.form))",
                sourceLocation: sourceLocation)
        // The menu block's height from the labels' layout, which a body takes before the menu is measured
        // (CODEX-3397-1), is the measured one.
        if let body = probe.bodies.last {
            #expect(body.measured && abs(body.menuBlock - body.derived) < 0.01,
                    "\(name): the menu block measured \(body.menuBlock) (\(body.measured)), from the layout \(body.derived)",
                    sourceLocation: sourceLocation)
        }
        expectWhole(form: measures.form, visible: measures.visible, sizes: measures.sizes, name,
                    tabCount: tabCount, sourceLocation: sourceLocation)
    }

    /// Every catalog in the SE window at each test text size, Bold Text off and on, each tab selected in turn: every
    /// drawn label is whole on one line.
    @Test(arguments: [false, true])
    func everyDrawnLabelIsWholeOnOneLine(bold: Bool) async throws {
        for (code, languages) in Self.catalogs {
            for textSize in Self.sizes {
                let probe = TabLabelProbe()
                let (shell, hosted, _) = try Self.shell(languages, textSize, bold: bold, probe: probe)
                defer { hosted.close() }
                try await hosted.settle(150)
                for selected in ShellTab.allCases {
                    shell.select(selected)
                    try await hosted.settle(60)
                    Self.expectWhole(probe, "\(code) \(textSize) bold \(bold), \(selected) selected")
                }
            }
        }
    }

    /// With a cleared measurement cache (`CODEX-3397-2`), the very first body picks the exact form that fits without
    /// waiting for a second pass or truncating any label, and `measurementUpdates` increments once for that basis.
    @Test func theFirstLayoutDrawsTheExactFormWithoutTruncation() async throws {
        let cases: [(String, [String], DynamicTypeSize, TabLabelForm?)] = [
            ("en accessibility1", ["en-KR"], .accessibility1, .short),
            ("de default", ["de-KR"], .large, .full),
            ("de accessibility2", ["de-KR"], .accessibility2, .short),
            ("ja default", ["ja-KR"], .large, nil),
        ]
        for (name, languages, textSize, expected) in cases {
            TabLabelMetrics.clearCache()
            let probe = TabLabelProbe()
            let (shell, hosted, _) = try Self.shell(languages, textSize, bold: false, probe: probe)
            defer { hosted.close() }
            hosted.host.view.setNeedsLayout()
            hosted.host.view.layoutIfNeeded()
            try await hosted.settle(150)
            let catalog = Catalog(code: shell.locale.catalog)
            let target = expected ?? Self.laidOut(catalog, textSize, bold: false, hosted)
            #expect(probe.forms.first == target && Set(probe.forms) == [target],
                    "\(name): first body \(String(describing: probe.forms.first)), all \(probe.forms), expected \(target)")
            #expect(probe.bodies.first?.form == target, "\(name): first stack body \(String(describing: probe.bodies.first))")
            #expect(probe.measurementUpdates == 1, "\(name): measured \(probe.measurementUpdates) time(s)")
            let first = try #require(probe.firstDrawn, "\(name): first drawn layout recorded")
            #expect(first.form == target, "\(name): first drawn form \(first.form), expected \(target)")
            Self.expectWhole(form: first.form, visible: first.visible, sizes: probe.measures.sizes, "first-drawn: \(name)")
            Self.expectWhole(probe, "first-layout: \(name)")
        }
    }

    // MARK: CLAUDE-3397-3: Large Content Viewer glyph images

    /// Every tab provides a non-zero template image for the Large Content Viewer (`Glyphs.image`).
    @Test func largeContentViewerGlyphImagesHaveNonZeroTemplateSize() {
        for tab in ShellTab.allCases {
            let image = Glyphs.image(tab)
            #expect(image.size.width > 0 && image.size.height > 0, "\(tab): non-zero image size \(image.size)")
            #expect(image.renderingMode == .alwaysTemplate, "\(tab): template rendering mode")
        }
    }

    // MARK: CODEX-3397-3: the boundaries without oscillation

    /// For every catalog, Bold Text off and on, from the default size to accessibility3: the window at which the widest
    /// full label, and the widest short one, as SwiftUI draws them on this scale's pixel grid, just fits its tab, a pixel
    /// narrower and a pixel wider. Width changes never re-measure `TabLabelMetrics` (`measurementUpdates` stays constant
    /// across the sweep, preventing feedback loops such as on a CJK catalog), the chosen form equals `laidOut`, and every drawn
    /// label is whole on one line.
    @Test(arguments: [false, true])
    func theFormAtEachBoundaryIsTheOneTheDrawnLabelsAllow(bold: Bool) async throws {
        for (code, languages) in Self.catalogs {
            let probe = TabLabelProbe()
            let (shell, hosted, knobs) = try Self.shell(languages, .large, bold: bold, probe: probe)
            defer { hosted.close() }
            let catalog = Catalog(code: shell.locale.catalog)
            let scale = hosted.window.traitCollection.displayScale
            for textSize in [DynamicTypeSize.large, .accessibility1, .accessibility2, .accessibility3] {
                knobs.textSize = textSize
                hosted.window.frame = CGRect(x: 0, y: 0, width: Self.se.width, height: Self.se.height)
                try await hosted.settle(150)
                let updatesBeforeSweep = probe.measurementUpdates
                let keys: [(ShellTab) -> String] = [{ $0.textKey }, { $0.shortTextKey }]
                let needs = keys.map { key in
                    ShellTab.allCases.flatMap { tab in
                        [false, true].map {
                            Self.ceilPx(Self.single(catalog(key(tab)), textSize, selected: $0, bold: bold, scale: scale).width, scale: scale)
                        }
                    }.max() ?? 0
                }
                for need in needs {
                    let edge = 4 * (need + 2 * ShellMetrics.menuTabPadding) + 2 * BottomArea.margin + 2 * ShellMetrics.menuInset
                        + 3 * ShellMetrics.menuTabSpacing
                    guard edge <= ShellMetrics.menuMaxWidth + 2 * BottomArea.margin else { continue }
                    for step in [-1.0, 0, 1] {
                        let width = edge + step / scale
                        hosted.window.frame = CGRect(x: 0, y: 0, width: width, height: Self.se.height)
                        try await hosted.settle(150)
                        let tabs = Self.rooms(hosted)
                        let laidOut = Self.laidOut(catalog, textSize, bold: bold, hosted)
                        let name = "\(code) \(textSize) bold \(bold) at \(width) pt (\(scale)x)"
                        #expect(probe.form == laidOut,
                                "\(name): \(String(describing: probe.form)), the drawn labels fit \(laidOut) in \(tabs)")
                        Self.expectWhole(probe, name)
                    }
                }
                #expect(probe.measurementUpdates == updatesBeforeSweep,
                        "\(code) \(textSize) bold \(bold): width sweep re-measured candidates (\(updatesBeforeSweep) -> \(probe.measurementUpdates))")
            }
        }
    }

    // MARK: CODEX-3397-1: the first layout of a new form

    /// The shell in a window with SE's insets and the double's banner (nil: none), with the test's text size, Bold
    /// Text and probe.
    struct FrameHost: View {
        let model: ShellModel
        let insets: ShellInsets
        let banner: BannerLayoutTests.Banner?
        let knobs: Knobs
        let probe: TabLabelProbe
        var region: CGRect? = nil

        var body: some View {
            ShellFrame(model: model, insets: insets, content: { _ in BannerLayoutTests.rows() }, banner: banner?.shell,
                       injectedRegion: region)
                .environment(\.dynamicTypeSize, knobs.textSize)
                .environment(\.legibilityWeight, knobs.bold ? .bold : .regular)
                .environment(\.tabLabelProbe, probe)
                .ignoresSafeArea()
        }
    }

    /// English at accessibility1 in a 342 pt SE window (short labels): Bold Text (glyphs only), Bold Text off, a 300 pt
    /// window (glyphs only) and 342 pt again. Every body of the shell from the change on, the first one included, gives
    /// the stack the height of the menu it lays out: the first layout already draws the menu, the real
    /// `UIScrollView.adjustedContentInset.bottom`, and the banner strip at the settled positions of the new form.
    @Test(arguments: [false, true])
    func theFirstLayoutOfANewFormPlacesThePageAndTheStripByItsHeight(strip: Bool) async throws {
        let insets = ShellInsets(statusBar: 20, top: 0, bottom: 21, leading: 0, trailing: 0)
        let banner = strip ? BannerLayoutTests.Banner(insets: insets) : nil
        banner?.shown = true
        let shell = ShellFixture.shell(ShellFixture.state(), languages: ["en-KR"])
        let knobs = Knobs(textSize: .accessibility1, bold: false)
        let probe = TabLabelProbe()
        let hosted = try HostedView(FrameHost(model: shell, insets: insets, banner: banner, knobs: knobs, probe: probe),
                                    size: CGSize(width: 342, height: Self.se.height), dynamicType: .accessibility1)
        defer { hosted.close() }
        try await BannerLayoutTests.until(hosted) { !strip || hosted.element("shell-banner-strip") != nil }
        try await hosted.settle(300)
        #expect(probe.form == .short)
        let steps: [(String, () -> Void, TabLabelForm)] = [
            ("Bold Text", { knobs.bold = true }, .none),
            ("Bold Text off", { knobs.bold = false }, .short),
            ("300 pt", { hosted.window.frame = CGRect(x: 0, y: 0, width: 300, height: Self.se.height) }, .none),
            ("342 pt", { hosted.window.frame = CGRect(x: 0, y: 0, width: 342, height: Self.se.height) }, .short),
        ]
        for (name, change, form) in steps {
            let label = "strip \(strip), \(name)"
            let previous = try BannerLayoutTests.menuBlock(hosted).height
            let mark = probe.bodies.count
            change()
            hosted.host.view.setNeedsLayout()
            hosted.host.view.layoutIfNeeded()
            let first = try BannerLayoutTests.menuBlock(hosted).height
            let firstInset = try BannerLayoutTests.pageScroll(hosted).adjustedContentInset.bottom
            if strip {
                let firstSurface = try BannerLayoutTests.menuSurface(hosted)
                let firstStrip = try BannerLayoutTests.frame(hosted, "shell-banner-strip")
                #expect(abs((firstSurface.minY - firstStrip.maxY) - BottomArea.gap) < 0.5,
                        "\(label): first-layout banner gap \(firstSurface.minY - firstStrip.maxY)")
            }
            try await hosted.settle(300)
            try await BannerLayoutTests.until(hosted) { !strip || hosted.element("shell-banner-strip") != nil }
            let settled = try BannerLayoutTests.menuBlock(hosted).height
            let settledInset = try BannerLayoutTests.pageScroll(hosted).adjustedContentInset.bottom
            let stack = (probe.bodies.last?.below ?? 0) - (probe.bodies.last?.menuBlock ?? 0)
            #expect(probe.form == form, "\(label): \(String(describing: probe.form))")
            #expect(abs(first - settled) < 0.5 && abs(settled - previous) > 0.5,
                    "\(label): the menu block \(previous) -> first layout \(first), settled \(settled)")
            #expect(abs(firstInset - settledInset) < 0.5 && abs(settledInset - (settled + stack)) < 0.5,
                    "\(label): first inset \(firstInset), settled inset \(settledInset), expected \(settled + stack)")
            let bodies = probe.bodies[mark...].filter { $0.form == form }
            #expect(!bodies.isEmpty, "\(label): a body with the new form")
            for (index, body) in bodies.enumerated() {
                #expect(abs(body.menuBlock - settled) < 0.5 && abs(body.below - body.menuBlock - stack) < 0.5,
                        "\(label), body \(index + 1) of the new form: the stack takes the menu block \(body.menuBlock) (below \(body.below)), the menu is \(settled) (below \(settled + stack))")
            }
        }
    }

    /// On a divided (fold) window with bottom safe-area inset and a banner strip, crossing a form boundary by Bold
    /// Text places both split menus, the banner strip, and the page's real scroll inset at the new height from the
    /// first layout, and shrinking past BA-7 omits the banner strip while keeping the tabs intact.
    @Test func theFirstLayoutOfANewFormPlacesSplitWindowInsetAndStripByItsHeight() async throws {
        let insets = ShellInsets(statusBar: 20, top: 0, bottom: 21, leading: 0, trailing: 0)
        let banner = BannerLayoutTests.Banner(insets: insets)
        banner.shown = true
        let region = CGRect(x: 175, y: 0, width: 31, height: 600)
        let shell = ShellFixture.shell(ShellFixture.state(), languages: ["en-KR"])
        let knobs = Knobs(textSize: .accessibility1, bold: false)
        let probe = TabLabelProbe()
        let hosted = try HostedView(FrameHost(model: shell, insets: insets, banner: banner, knobs: knobs, probe: probe, region: region),
                                    size: CGSize(width: 580, height: 600), dynamicType: .accessibility1)
        defer { hosted.close() }
        try await BannerLayoutTests.until(hosted) { hosted.element("shell-banner-strip") != nil }
        try await hosted.settle(300)
        #expect(probe.form == .short)
        let previous = try BannerLayoutTests.menuBlock(hosted).height
        knobs.bold = true
        hosted.host.view.setNeedsLayout()
        hosted.host.view.layoutIfNeeded()
        let firstMenu = try BannerLayoutTests.menuBlock(hosted).height
        let firstInset = try BannerLayoutTests.pageScroll(hosted).adjustedContentInset.bottom
        let firstSurface = try BannerLayoutTests.menuSurface(hosted)
        let firstStrip = try BannerLayoutTests.frame(hosted, "shell-banner-strip")
        #expect(abs((firstSurface.minY - firstStrip.maxY) - BottomArea.gap) < 0.5,
                "split first-layout banner gap \(firstSurface.minY - firstStrip.maxY)")
        try await hosted.settle(300)
        let settledMenu = try BannerLayoutTests.menuBlock(hosted).height
        let settledInset = try BannerLayoutTests.pageScroll(hosted).adjustedContentInset.bottom
        #expect(probe.form == TabLabelForm.none)
        #expect(abs(firstMenu - settledMenu) < 0.5 && abs(settledMenu - previous) > 0.5,
                "split menu block \(previous) -> first \(firstMenu), settled \(settledMenu)")
        #expect(abs(firstInset - settledInset) < 0.5, "split inset first \(firstInset), settled \(settledInset)")

        // Crossing BA-7 on the divided window drops the strip cleanly.
        hosted.window.frame = CGRect(x: 0, y: 0, width: 580, height: 460)
        try await hosted.settle(300)
        #expect(hosted.element("shell-banner-strip") == nil, "split window shorter than BA-7 omits strip")
    }

    // MARK: Regional 3-tab menu (non-KR, #2613)

    /// Outside KR, the shell hides the Air tab and renders three tabs: `TabLabelMetrics` divides the menu by three,
    /// decides the 3-tab form without considering `.air`, draws three whole single-line labels (zero in `.none`),
    /// exposes full accessibility labels on all three tabs, and never renders `shell-tab-air`.
    @Test func threeTabMenuComputesThreeTabFormAndDrawsWholeLabels() async throws {
        for (code, languages) in Self.threeTabCatalogs {
            for textSize in Self.sizes {
                for bold in [false, true] {
                    let probe = TabLabelProbe()
                    let (shell, hosted, _) = try Self.shell(languages, textSize, bold: bold, probe: probe)
                    defer { hosted.close() }
                    try await hosted.settle(150)
                    let visibleTabs = shell.capabilities.visibleTabs
                    #expect(visibleTabs == [.search, .forecast, .dailyforecast], "\(code): 3 visible tabs outside KR")
                    #expect(hosted.element("shell-tab-air") == nil, "\(code) \(textSize) bold \(bold): no Air tab")
                    let catalog = Catalog(code: shell.locale.catalog)
                    let laidOut = Self.laidOut(catalog, textSize, bold: bold, hosted, tabs: visibleTabs)
                    let name = "3-tab \(code) \(textSize) bold \(bold)"
                    #expect(probe.form == laidOut, "\(name): app \(String(describing: probe.form)), expected \(laidOut)")
                    #expect(probe.measurementUpdates <= 1, "\(name): one-way measurement (\(probe.measurementUpdates))")
                    #expect(probe.measures.visible[.air] == nil, "\(name): Air label is not drawn")
                    Self.expectWhole(probe, name, tabCount: visibleTabs.count)
                    for tab in visibleTabs {
                        let element = try #require(hosted.element("shell-tab-\(tab.rawValue)"), "\(name) \(tab)")
                        #expect(element.accessibilityLabel == catalog(tab.textKey), "\(name) \(tab) full VoiceOver name")
                    }
                }
            }
        }
    }

    /// Around the exact 3-tab pixel boundaries (`-1 px`, `0 px`, `+1 px`) across non-KR catalogs, the menu follows the
    /// 3-tab room formula without re-measuring candidates or truncating any drawn label.
    @Test func threeTabBoundarySweepFollowsThreeTabRoomsWithoutTruncation() async throws {
        var seen = Set<TabLabelForm>()
        for (code, languages) in Self.threeTabCatalogs {
            let probe = TabLabelProbe()
            let (shell, hosted, knobs) = try Self.shell(languages, .large, bold: false, probe: probe)
            defer { hosted.close() }
            let visibleTabs = shell.capabilities.visibleTabs
            #expect(visibleTabs.count == 3, "\(code): 3 tabs")
            let catalog = Catalog(code: shell.locale.catalog)
            let scale = hosted.window.traitCollection.displayScale
            for textSize in [DynamicTypeSize.large, .accessibility1, .accessibility3] {
                knobs.textSize = textSize
                hosted.window.frame = CGRect(x: 0, y: 0, width: Self.se.width, height: Self.se.height)
                try await hosted.settle(150)
                let updatesBeforeSweep = probe.measurementUpdates
                let keys: [(ShellTab) -> String] = [{ $0.textKey }, { $0.shortTextKey }]
                let needs = keys.map { key in
                    visibleTabs.flatMap { tab in
                        [false, true].map {
                            Self.ceilPx(Self.single(catalog(key(tab)), textSize, selected: $0, bold: false, scale: scale).width, scale: scale)
                        }
                    }.max() ?? 0
                }
                for need in needs {
                    let edge = 3 * (need + 2 * ShellMetrics.menuTabPadding) + 2 * BottomArea.margin + 2 * ShellMetrics.menuInset
                        + 2 * ShellMetrics.menuTabSpacing
                    guard edge <= ShellMetrics.menuMaxWidth + 2 * BottomArea.margin else { continue }
                    for step in [-1.0, 0, 1] {
                        let width = edge + step / scale
                        hosted.window.frame = CGRect(x: 0, y: 0, width: width, height: Self.se.height)
                        try await hosted.settle(150)
                        let laidOut = Self.laidOut(catalog, textSize, bold: false, hosted, tabs: visibleTabs)
                        let name = "3-tab \(code) \(textSize) at \(width) pt (\(scale)x)"
                        #expect(probe.form == laidOut, "\(name): \(String(describing: probe.form)), expected \(laidOut)")
                        #expect(hosted.element("shell-tab-air") == nil, "\(name): Air tab hidden")
                        Self.expectWhole(probe, name, tabCount: visibleTabs.count)
                        if let form = probe.form { seen.insert(form) }
                    }
                }
                #expect(probe.measurementUpdates == updatesBeforeSweep,
                        "3-tab \(code) \(textSize): width sweep re-measured (\(updatesBeforeSweep) -> \(probe.measurementUpdates))")
            }
        }
        #expect(seen == Set(TabLabelForm.allCases), "3-tab boundary sweep reaches every form: \(seen)")
    }

    /// A 3-tab menu on a divided (fold) window splits as 2 leading tabs + 1 trailing tab matching `MenuBlock`, and
    /// switching a live shell between KR (4 tabs) and non-KR (3 tabs) invalidates `MenuBasis` and re-measures cleanly.
    @Test func threeTabSplitWindowAndLiveLocaleSwitch() async throws {
        let insets = ShellInsets(statusBar: 20, top: 0, bottom: 21, leading: 0, trailing: 0)
        let region = CGRect(x: 175, y: 0, width: 31, height: 600)
        let splitSize = CGSize(width: 580, height: 600)
        let splitShell = ShellFixture.shell(ShellFixture.state(), languages: ["en-US"])
        let splitKnobs = Knobs(textSize: .accessibility1, bold: false)
        let splitProbe = TabLabelProbe()
        let splitHosted = try HostedView(
            FrameHost(model: splitShell, insets: insets, banner: nil, knobs: splitKnobs, probe: splitProbe, region: region),
            size: splitSize, dynamicType: .accessibility1
        )
        defer { splitHosted.close() }
        try await splitHosted.settle(300)
        let threeTabs = splitShell.capabilities.visibleTabs
        #expect(threeTabs == [.search, .forecast, .dailyforecast])
        #expect(splitHosted.element("shell-tab-air") == nil)
        let splitScale = splitHosted.window.traitCollection.displayScale
        let splitPlacement = ShellDivision(size: splitSize, insets: insets, region: region).x.menuPlacement
        let splitRooms = TabLabelMetrics.rooms(splitPlacement, count: threeTabs.count, scale: splitScale)
        #expect(splitRooms.count == 3 && splitRooms[0] == splitRooms[1] && splitRooms[2] > splitRooms[0],
                "split 3-tab rooms (2 + 1): \(splitRooms)")
        let splitExpected = Self.expected(Catalog(code: splitShell.locale.catalog), CordovaChromeTextSize.chrome(.accessibility1),
                                          bold: false, rooms: splitRooms, scale: splitScale, tabs: threeTabs)
        #expect(splitProbe.form == splitExpected, "split 3-tab form \(String(describing: splitProbe.form)), expected \(splitExpected)")
        Self.expectWhole(splitProbe, "3-tab split", tabCount: 3)
        let origin = try BannerLayoutTests.frame(splitHosted, "shell-bottom-menu").minX
        let frames = try BannerLayoutTests.tabFrames(splitHosted, tabs: threeTabs)
        #expect(frames.prefix(2).allSatisfy { $0.maxX <= origin + 175 + 0.5 }, "leading 2 tabs left of fold: \(frames)")
        #expect(frames[2].minX >= origin + 206 - 0.5 && frames[2].width > frames[0].width + 50,
                "trailing 1 tab right of fold and wider: \(frames)")
        let splitMenuHeight = try BannerLayoutTests.menuBlock(splitHosted, tabs: threeTabs).height
        #expect(abs(splitMenuHeight - CGFloat(splitProbe.bodies.last?.menuBlock ?? 0)) < 0.5,
                "split 3-tab menu block \(splitMenuHeight) vs body \(String(describing: splitProbe.bodies.last?.menuBlock))")

        // Live switch between 4 tabs (en-KR) and 3 tabs (en-US) in one shell updates form, visible labels, and MenuBasis.
        let liveProbe = TabLabelProbe()
        let (liveShell, liveHosted, _) = try Self.shell(["en-KR"], .accessibility1, bold: false, probe: liveProbe)
        defer { liveHosted.close() }
        try await liveHosted.settle(200)
        #expect(liveShell.capabilities.visibleTabs.count == 4 && liveHosted.element("shell-tab-air") != nil)
        #expect(liveProbe.form == .short)
        Self.expectWhole(liveProbe, "live 4-tab en-KR", tabCount: 4)

        liveShell.updateLocale(ShellLocale(preferredLanguages: ["en-US"]))
        try await liveHosted.settle(250)
        let updatedThree = liveShell.capabilities.visibleTabs
        #expect(updatedThree.count == 3 && liveHosted.element("shell-tab-air") == nil)
        let threeExpected = Self.laidOut(Catalog(code: "en"), .accessibility1, bold: false, liveHosted, tabs: updatedThree)
        #expect(liveProbe.form == threeExpected, "switched to 3-tab en-US: \(String(describing: liveProbe.form)) vs \(threeExpected)")
        Self.expectWhole(liveProbe, "live 3-tab en-US", tabCount: 3)

        liveShell.updateLocale(ShellLocale(preferredLanguages: ["en-KR"]))
        try await liveHosted.settle(250)
        #expect(liveShell.capabilities.visibleTabs.count == 4 && liveHosted.element("shell-tab-air") != nil)
        #expect(liveProbe.form == .short)
        Self.expectWhole(liveProbe, "live back to 4-tab en-KR", tabCount: 4)
    }
}
}
