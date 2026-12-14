import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

/// The shell keeps everything visible (IN-07, #2956): in iPad windows of every orientation and Split View or Stage
/// Manager size, on a small iPhone and in landscape, at the default text size and at `xxxLarge` (Dynamic Type), in the
/// six catalogs' longest labels. Checked on the views' accessibility elements as laid out in a window: every tab item
/// and menu row inside the window's width, the rounded tab menu inside its height (#3261), tabs side by side and at
/// least 48 × 48 pt, and each tab label in the menu's form on one line inside its tab, in a button tall enough for it
/// (#3395: a label never wraps; the short labels or the glyphs alone take over).
extension HostedShellTests {
@MainActor
struct ShellFitTests {
    static let sizes: [(String, CGSize)] = [
        ("iPad 13 portrait", CGSize(width: 1032, height: 1376)), ("iPad 13 landscape", CGSize(width: 1376, height: 1032)),
        ("Split View third", CGSize(width: 320, height: 1032)), ("Split View half", CGSize(width: 678, height: 1032)),
        ("Stage Manager small", CGSize(width: 500, height: 600)), ("iPhone SE", CGSize(width: 375, height: 667)),
        ("iPhone landscape", CGSize(width: 852, height: 393)),
    ]
    static let languages = [["ko-KR"], ["en-US"], ["de-DE"], ["ja-JP"], ["es-ES"], ["fr-FR"], ["pt-BR"], ["zh-Hans-CN"], ["zh-Hant-TW"]]

    @Test(arguments: [DynamicTypeSize.large, .xxxLarge])
    func nothingIsCutInAnyWindow(dynamicType: DynamicTypeSize) async throws {
        var checked = 0
        for (name, size) in Self.sizes {
            for languages in Self.languages {
                let shell = ShellFixture.shell(ShellFixture.state(theme: "dark"), languages: languages)
                let hosted = try HostedView(ShellView(model: shell), size: size, dynamicType: dynamicType)
                defer { hosted.close() }
                try await hosted.settle(200)
                let where_ = "\(name) \(languages[0]) \(dynamicType)"
                try checkTabs(hosted, shell, size, dynamicType, where_)
                shell.openMenu()
                // The menu slides in over 200 ms; wait until it is in place.
                for _ in 0..<20 {
                    try await hosted.settle(100)
                    if let back = hosted.element("shell-menu-back"), back.accessibilityFrame.minX >= 4.9 { break }
                }
                for row in shell.menuRows {
                    let element = try #require(hosted.element("shell-menu-\(row.rawValue)"), "\(where_) \(row)")
                    let frame = element.accessibilityFrame
                    #expect(frame.minX >= -0.5 && frame.maxX <= size.width + 0.5, "\(where_) menu row \(row) \(frame)")
                }
                let back = try #require(hosted.element("shell-menu-back"))
                #expect(back.accessibilityFrame.minX >= 0 && back.accessibilityFrame.minY >= 0, "\(where_) back button")
                checked += 1
            }
        }
        #expect(checked == Self.sizes.count * Self.languages.count)
    }

    /// One live shell whose window turns and resizes, as a rotation and a Split View or Stage Manager resize change an
    /// iPad window: portrait, landscape, a third, a half, a small window and back, with the menu open in the last size.
    /// iPadOS 26.5's windowing mode rejects a programmatic orientation change of the test host's scene
    /// (`UISceneErrorDomain` 101), so the window's frame changes instead; the shell lays out from its window's size and
    /// insets only.
    @Test func oneShellFollowsRotationAndResizing() async throws {
        let shell = ShellFixture.shell(ShellFixture.state(), languages: ["de-DE"])
        let sizes = [CGSize(width: 1032, height: 1376), CGSize(width: 1376, height: 1032), CGSize(width: 320, height: 1032),
                     CGSize(width: 678, height: 1032), CGSize(width: 500, height: 600), CGSize(width: 1032, height: 1376)]
        let hosted = try HostedView(ShellView(model: shell), size: sizes[0], dynamicType: .xxxLarge)
        defer { hosted.close() }
        for size in sizes {
            hosted.window.frame = CGRect(origin: .zero, size: size)
            try await hosted.settle(300)
            #expect(hosted.window.bounds.size == size)
            try checkTabs(hosted, shell, size, .xxxLarge, "resized to \(size)")
        }
        shell.openMenu()
        #expect(try await hosted.menuInPlace())
        hosted.window.frame = CGRect(origin: .zero, size: CGSize(width: 320, height: 1032))
        try await hosted.settle(300)
        for row in shell.menuRows {
            let frame = try #require(hosted.element("shell-menu-\(row.rawValue)")).accessibilityFrame
            #expect(frame.minX >= -0.5 && frame.maxX <= 320.5, "menu row \(row) \(frame) after the resize")
        }
    }

    /// A popup's texts follow Dynamic Type (CODEX-IN07-1): at `xxxLarge` the title, the lines and the buttons are
    /// larger than at the default size, and the popup and its buttons stay inside the smallest windows.
    @Test func popupsScaleAndFit() async throws {
        var heights: [DynamicTypeSize: CGFloat] = [:]
        for dynamicType in [DynamicTypeSize.large, .xxxLarge] {
            for (name, size) in [Self.sizes[2], Self.sizes[4], Self.sizes[5], Self.sizes[6]] {
                let shell = ShellFixture.shell(ShellFixture.state(), languages: ["de-DE"])
                shell.show(Popup(title: "TodayWeather", lines: ["Eine längere Zeile, die umbrechen muss.", "Zweite Zeile"],
                                 buttons: [.init(text: "Abbrechen") {}, .init(text: "Einstellungen öffnen", style: .positive) {}]))
                let hosted = try HostedView(ShellView(model: shell), size: size, dynamicType: dynamicType)
                defer { hosted.close() }
                try await hosted.settle(200)
                let popup = try #require(hosted.element("popup"), "\(name) \(dynamicType)").accessibilityFrame
                #expect(popup.minX >= -0.5 && popup.maxX <= size.width + 0.5, "\(name) \(dynamicType) popup \(popup)")
                #expect(popup.minY >= -0.5 && popup.maxY <= size.height + 0.5, "\(name) \(dynamicType) popup \(popup)")
                for index in 0..<2 {
                    let button = try #require(hosted.element("popup-button-\(index)")).accessibilityFrame
                    #expect(button.minX >= popup.minX - 0.5 && button.maxX <= popup.maxX + 0.5, "\(name) \(dynamicType) button \(index)")
                }
                if name == Self.sizes[5].0 { heights[dynamicType] = popup.height }
            }
        }
        let large = try #require(heights[.large]), xxxLarge = try #require(heights[.xxxLarge])
        #expect(xxxLarge > large * 1.15, "the popup grows with the text size (fixed paddings): \(large) → \(xxxLarge)")
    }

    private func checkTabs(_ hosted: HostedView, _ shell: ShellModel, _ size: CGSize, _ dynamicType: DynamicTypeSize,
                           _ where_: String) throws {
        let catalog = Catalog(code: shell.locale.catalog)
        let labelType = CordovaChromeTextSize.chrome(dynamicType)
        // The menu's one label form (#3395): each tab's label in that form, on one line.
        let form = TabLabelsTests.laidOut(catalog, dynamicType, bold: false, hosted, tabs: shell.capabilities.visibleTabs)
        var previous: CGRect?
        for tab in shell.capabilities.visibleTabs {
            let element = try #require(hosted.element("shell-tab-\(tab.rawValue)"), "\(where_) tab \(tab)")
            let frame = element.accessibilityFrame
            #expect(frame.minX >= -0.5 && frame.maxX <= size.width + 0.5, "\(where_) tab \(tab) \(frame) in \(size)")
            #expect(frame.minY >= 0 && frame.maxY <= size.height + 0.5, "\(where_) tab \(tab) \(frame) in \(size)")
            #expect(frame.width >= ShellMetrics.menuTarget - 0.5 && frame.height >= ShellMetrics.menuTarget - 0.5,
                    "\(where_) tab \(tab) target \(frame.size)")
            if let previous { #expect(frame.minX >= previous.maxX - 0.5, "\(where_) tab \(tab) overlaps") }
            previous = frame
            // The label in the menu's form on one line inside the tab's width (4 pt padding at each side), with room
            // for its line under the glyph; the glyph-only form leaves the least tab.
            guard form != .none else {
                #expect(frame.height <= ShellMetrics.menuTarget + 0.5, "\(where_) tab \(tab) glyph only \(frame.size)")
                continue
            }
            let text = catalog(form == .full ? tab.textKey : tab.shortTextKey)
            let line = TabLabelsTests.single(text, labelType, selected: tab == shell.selected, bold: false, scale: hosted.window.traitCollection.displayScale)
            #expect(line.width <= frame.width - 8 + 0.01, "\(where_) tab \(tab) \"\(text)\" \(line.width) in \(frame.width - 8)")
            #expect(frame.height + 0.5 >= ShellMetrics.menuGlyph + line.height, "\(where_) tab \(tab) \(frame.height) < \(line.height)")
        }
    }
}
}
