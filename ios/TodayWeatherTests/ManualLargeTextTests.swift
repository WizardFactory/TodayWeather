import Foundation
import SwiftUI
import Testing
import TWDomain
import UIKit
import WidgetKit
@testable import TodayWeather

extension HostedShellTests {
    /// Supplementary native manual evidence. Uses the same inputs as the forecast header pilot.
    @MainActor
    struct ManualLargeTextTests {
        @Test func brazilianStartup() async throws {
            let tag = "pt-BR"
            let deviceLocation = TestLocation(system: .notDetermined, answer: .denied)
            let (app, hosted) = try NativeLocalizationTests.hostedStartup(tag, location: { deviceLocation })
            defer { hosted.close() }
            try await hosted.settle()

            let shell = try #require(app.shell)
            let catalog = Catalog(code: shell.locale.catalog)
            let notice = try #require(shell.popups.first)
            #expect(shell.locale.catalog == "pt")
            #expect(notice.title == catalog("LOC_NEEDS_ACCESS_TO"))
            #expect(notice.lines.count == 3)
            let alert = try #require(hosted.element("popup"))
            let button = try #require(hosted.element("popup-button-0"))
            let heading = try #require(hosted.elements().first { $0.accessibilityLabel == notice.title })
            let viewport = hosted.window.frame
            for element in [alert, button, heading] {
                expectVisible(element, inside: viewport)
            }
            var measurements = [measurement("permission-panel", alert), measurement("permission-title", heading),
                                measurement("permission-confirm", button)]
            try capture(hosted, "localized-large-access-\(tag)")
            try hosted.tap("popup-button-0")
            try await hosted.settle()

            #expect(shell.popups.isEmpty)
            let search = try #require(hosted.element("start-input"))
            let initialLocation = try #require(hosted.element("start-location"))
            expectVisible(search, inside: viewport)
            measurements += [measurement("search", search), measurement("location-before-scroll", initialLocation)]
            try capture(hosted, "localized-large-start-\(tag)")
            let scroll = try #require(scrollViews(in: hosted.host.view).first { $0.contentSize.height > $0.bounds.height })
            let startingOffset = scroll.contentOffset.y
            let endOffset = scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom
            scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: endOffset), animated: false)
            try await hosted.settle()

            #expect(scroll.contentOffset.y > startingOffset)
            #expect(abs(scroll.contentOffset.y - endOffset) < 1)
            let location = try #require(hosted.element("start-location"))
            #expect(location.accessibilityLabel == catalog("LOC_USE_YOUR_CURRENT_LOCATION"))
            let visible = scroll.convert(scroll.bounds, to: hosted.window).intersection(viewport)
            expectVisible(location, inside: visible)
            #expect(visible.contains(location.accessibilityActivationPoint))
            measurements += [
                measurement("scroll-viewport", frame: visible, label: "offset y \(startingOffset) → \(scroll.contentOffset.y)"),
                measurement("location-after-scroll", location)
            ]
            try capture(hosted, "localized-large-start-scrolled-\(tag)")
            #expect(deviceLocation.prompts == 0)
            try hosted.tap("start-location")
            try #require(await AirLiveTests.wait(5) { deviceLocation.prompts == 1 && !shell.popups.isEmpty })
            try await hosted.settle()
            try capture(hosted, "localized-large-start-location-result-\(tag)")
            record(measurements, "localized-large-start-slots-\(tag)")
        }

        @Test(arguments: ["de-DE", "pt-BR"])
        func wholeMenu(_ tag: String) async throws {
            let fixtures = RegionalWeatherTests()
            let f = fixtures.localizedMadrid(tag)
            let hosted = try RegionalWeatherTests.hostedLocalizedScene(f, type: .xxxLarge)
            defer { hosted.close() }
            f.screens.handle(.launch)
            try await hosted.settle(500)
            #expect(f.shell.viewedPlace?.country == "ES")

            let offscreen = Set(scrollViews(in: hosted.host.view).filter {
                $0.convert($0.bounds, to: hosted.window).maxX <= 1
            }.map(ObjectIdentifier.init))
            try hosted.tap("shell-menu-button")
            #expect(try await hosted.menuInPlace())
            #expect(f.shell.menuOpen)
            let menu = try #require(scrollViews(in: hosted.host.view).first { scroll in
                offscreen.contains(ObjectIdentifier(scroll)) &&
                    scroll.convert(scroll.bounds, to: hosted.window).midX > 0 &&
                    scroll.contentSize.height > scroll.bounds.height
            })
            let frame = menu.convert(menu.bounds, to: hosted.window)
            let visible = frame.intersection(hosted.window.bounds)
            let minimum = -menu.adjustedContentInset.top
            let maximum = menu.contentSize.height - menu.bounds.height + menu.adjustedContentInset.bottom
            let bar = try #require(hosted.element("shell-menu-title"))
            let back = try #require(hosted.element("shell-menu-back"))
            expectVisible(bar, inside: hosted.window.frame)
            expectVisible(back, inside: hosted.window.frame)
            let rows = f.shell.menuRows
            #expect(rows.contains(.officialWarningsLink))
            #expect(rows.last == .terms)
            let catalog = Catalog(locale: f.shell.locale)
            var seen: [String: String] = [:]
            let positions = [minimum, (minimum + maximum) / 2, maximum]
            for (index, position) in positions.enumerated() {
                menu.setContentOffset(CGPoint(x: menu.contentOffset.x, y: position), animated: false)
                try await hosted.settle()
                #expect(abs(menu.contentOffset.y - position) < 1)
                for row in rows {
                    let identifier = "shell-menu-\(row.rawValue)"
                    guard let element = hosted.element(identifier), contains(visible, element.accessibilityFrame) else {
                        continue
                    }
                    #expect(element.accessibilityLabel?.contains(catalog(row.textKey)) == true, "\(identifier)")
                    #expect(element.accessibilityFrame.height >= 44, "\(identifier)")
                    seen[identifier] = measurement(identifier, element)
                }
                try capture(hosted, "localized-large-menu-madrid-\(tag)-\(index + 1)")
            }
            let terms = try #require(hosted.element("shell-menu-terms"))
            expectVisible(terms, inside: visible)
            let order = rows.map { "shell-menu-\($0.rawValue)" }
            let layout = [measurement("menu-title", bar), measurement("menu-back", back),
                          measurement("scroll-viewport", frame: visible, label: ""),
                          measurement("scroll-content", frame: CGRect(origin: .zero, size: menu.contentSize), label: "")]
            record(layout + order.compactMap { seen[$0] }, "localized-large-menu-slots-\(tag)")
            #expect(seen.count == rows.count, "Missing full rows: \(order.filter { seen[$0] == nil })")
            try hosted.tap("shell-menu-back")
            #expect(!f.shell.menuOpen)
        }

        @Test func frenchWidgetGeometry() async throws {
            let bundle = try NativeLocalizationTests.shippingWidgetBundle()
            let (entry, _, _, locale) = try NativeLocalizationTests.frenchWidgetFixture()
            let families: [(String, WidgetFamily, CGSize)] = [
                ("small", .systemSmall, CGSize(width: 158, height: 158)),
                ("medium", .systemMedium, CGSize(width: 338, height: 158))
            ]
            let sizes: [(String, DynamicTypeSize)] = [("large", .large), ("xxxLarge", .xxxLarge)]
            for (name, family, size) in families {
                for (typeName, type) in sizes {
                    let widget = WeatherWidgetView(entry: entry, design: .classic, locale: locale, bundle: bundle, family: family)
                    try await measureWidget(widget, name: "widget-geometry-fr-CA-\(name)-\(typeName)",
                                            size: size, type: type, safeAreaRegions: [])
                }
            }
            // Show the effect of the app's status-bar inset in the same-sized widget host.
            let small = WeatherWidgetView(entry: entry, design: .classic, locale: locale, bundle: bundle, family: .systemSmall)
            try await measureWidget(small, name: "widget-geometry-fr-CA-small-xxxLarge-app-insets",
                                    size: CGSize(width: 158, height: 158), type: .xxxLarge, safeAreaRegions: .all)
        }

        private struct WidgetGeometry: Equatable {
            let frame: CGRect
            let insets: EdgeInsets
        }

        private func measureWidget(_ widget: WeatherWidgetView, name: String, size: CGSize,
                                   type: DynamicTypeSize, safeAreaRegions: SafeAreaRegions) async throws {
            var measured: WidgetGeometry?
            let view = widget.onGeometryChange(for: WidgetGeometry.self) { proxy in
                WidgetGeometry(frame: proxy.frame(in: .global), insets: proxy.safeAreaInsets)
            } action: { measured = $0 }
            let hosted = try HostedView(view, size: size, dynamicType: type, safeAreaRegions: safeAreaRegions)
            defer { hosted.close() }
            try await hosted.settle()
            let geometry = try #require(measured)
            #expect(hosted.window.bounds.size == size)
            #expect(hosted.host.view.bounds.size == size)
            try capture(hosted, name)

            let labels = hosted.elements().filter { element in
                element.isAccessibilityElement && element.accessibilityLabel?.isEmpty == false
            }.sorted {
                let lhs = $0.accessibilityFrame, rhs = $1.accessibilityFrame
                return (lhs.minY, lhs.minX) < (rhs.minY, rhs.minX)
            }
            let windowInsets = hosted.window.safeAreaInsets
            let effectiveInsets = geometry.insets
            let layout = [
                measurement("window", frame: hosted.window.bounds,
                            label: "UIKit safe area top=\(windowInsets.top) left=\(windowInsets.left) bottom=\(windowInsets.bottom) right=\(windowInsets.right)"),
                measurement("content", frame: geometry.frame,
                            label: "SwiftUI safe area top=\(effectiveInsets.top) leading=\(effectiveInsets.leading) bottom=\(effectiveInsets.bottom) trailing=\(effectiveInsets.trailing)")
            ]
            record(layout + labels.enumerated().map { measurement("text-\($0.offset + 1)", $0.element) }, name)

            if safeAreaRegions.isEmpty {
                #expect(geometry.frame == CGRect(origin: .zero, size: size))
                #expect(effectiveInsets == EdgeInsets())
                for text in ["Montréal", "12,5°", "16,5°", "9,2°", "Qualité de l’air modérée"] {
                    #expect(labels.contains { element in
                        element.accessibilityLabel?.contains(text) == true &&
                            contains(hosted.window.frame, element.accessibilityFrame)
                    }, "\(name): \(text)")
                }
            }
        }

        private func scrollViews(in view: UIView) -> [UIScrollView] {
            var pending = [view]
            var scrolls: [UIScrollView] = []
            while let next = pending.popLast() {
                if let scroll = next as? UIScrollView { scrolls.append(scroll) }
                pending.append(contentsOf: next.subviews)
            }
            return scrolls
        }

        private func contains(_ viewport: CGRect, _ frame: CGRect) -> Bool {
            !frame.isEmpty && viewport.insetBy(dx: -0.5, dy: -0.5).contains(frame)
        }

        private func expectVisible(_ element: NSObject, inside viewport: CGRect) {
            #expect(contains(viewport, element.accessibilityFrame),
                    "\(element.accessibilityLabel ?? "") \(element.accessibilityFrame) inside \(viewport)")
        }

        private func measurement(_ slot: String, _ element: NSObject) -> String {
            measurement(slot, frame: element.accessibilityFrame, label: element.accessibilityLabel ?? "")
        }

        private func measurement(_ slot: String, frame: CGRect, label: String) -> String {
            let singleLine = label.split(whereSeparator: \.isNewline).joined(separator: " / ")
            return "\(slot)\t\(frame.minX)\t\(frame.minY)\t\(frame.width)\t\(frame.height)\t\(singleLine)"
        }

        private func record(_ measurements: [String], _ name: String) {
            let tsv = (["slot\tx_pt\ty_pt\twidth_pt\theight_pt\tlabel"] + measurements).joined(separator: "\n")
            Attachment.record(Data(tsv.utf8), named: "\(name).tsv")
        }

        private func capture(_ hosted: HostedView, _ name: String) throws {
            let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).image { _ in
                hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
            }
            Attachment.record(try #require(image.pngData()), named: "\(name).png")
        }
    }
}
