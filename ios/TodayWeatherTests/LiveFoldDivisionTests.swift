import SwiftUI
import Testing
import TWDomain
import UIKit
@testable import TodayWeather

extension HostedShellTests {
@MainActor
struct LiveFoldDivisionTests {
    /// Run once per Device Hub pose with TEST_RUNNER_TW_FOLD_POSE=W5 or W6.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["TW_FOLD_POSE"] != nil))
    func liveWindowAvoidsItsReportedDivision() async throws {
        let pose = try #require(ProcessInfo.processInfo.environment["TW_FOLD_POSE"])
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let size = scene.coordinateSpace.bounds.size
        let model = ShellFixture.shell(ShellFixture.state())
        let banner = BannerLayoutTests.Banner()
        banner.shown = true
        var region: CGRect?
        let hosted = try HostedView(ShellView(model: model, banner: banner.shell)
            .overlay {
                GeometryReader { proxy in
                    Color.clear.onAppear { region = ShellDivision.liveRegion(proxy) }
                }
                .ignoresSafeArea()
                .allowsHitTesting(false)
            }, size: size)
        defer { hosted.close() }
        try await hosted.settle(600)
        print("Device Hub \(pose), scene \(size), safe \(hosted.window.safeAreaInsets), division \(String(describing: region))")
        let fold = try #require(region)
        try #require(["W5", "W6"].contains(pose))
        #expect((fold.height > fold.width) == (pose == "W5"))
        let tabs = try BannerLayoutTests.tabFrames(hosted)
        for frame in tabs { #expect(!frame.intersects(fold)) }
        if pose == "W5" {
            #expect(tabs[1].maxX <= fold.minX + 1 && tabs[2].minX >= fold.maxX - 1)
        }
        let ad = try #require(hosted.element("test-banner")?.accessibilityFrame)
        #expect(!ad.intersects(fold))
        print("Device Hub tabs \(tabs), banner \(ad)")
        try capture(hosted, pose + "-menu")
        model.show(Popup(title: "Weather", lines: ["Forecast"], buttons: [Popup.Button(text: "OK", style: .positive)]))
        try await hosted.settle()
        let popup = try #require(hosted.element("popup")?.accessibilityFrame)
        #expect(!popup.intersects(fold))
        print("Device Hub popup \(popup)")
        try capture(hosted, pose + "-popup")
    }

    /// Exercise RootView and the screen navigation with deterministic repository fixtures.
    @Test(.enabled(if: ProcessInfo.processInfo.environment["TW_FOLD_WALK"] != nil))
    func screensAtDeviceHubPose() async throws {
        let pose = try #require(ProcessInfo.processInfo.environment["TW_FOLD_WALK"])
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let size = scene.coordinateSpace.bounds.size
        let expected: [String: CGSize] = [
            "W1": CGSize(width: 466, height: 678), "W2": CGSize(width: 678, height: 466),
            "W3": CGSize(width: 951, height: 669), "W4": CGSize(width: 669, height: 951),
            "W5": CGSize(width: 951, height: 669), "W6": CGSize(width: 669, height: 951)
        ]
        try #require(size == expected[pose], "Unexpected scene dimensions for \(pose): \(size)")
        var region: CGRect?
        let probe = try HostedView(GeometryReader { geometry in
            Color.clear.onAppear { region = ShellDivision.liveRegion(geometry) }
        }.ignoresSafeArea(), size: size)
        defer { probe.close() }
        try await probe.settle()
        let folded = pose == "W5" || pose == "W6"
        try #require((region != nil) == folded, "Unexpected division for \(pose): \(String(describing: region))")
        print("Device Hub journey \(pose), scene \(size), division \(String(describing: region))")
        let app = try IPadFitTests.App(language: "ko-KR", size: (pose, size))
        defer { app.close() }
        try await IPadFitTests.walk(app) { state in
            try app.check(state)
            if let region {
                let division = ShellDivision(size: size, insets: .zero, region: region)
                let axis = pose == "W5" ? division.x : division.y
                let gap = axis.firstPane.upperBound..<axis.lastPane.lowerBound
                let ids: [String]
                switch state {
                case "O01", "O10", "O12": ids = ["popup"]
                case "O14": ids = ["picker"]
                case "S01": ids = ["start-input", "start-shortcut-0"]
                case "S03", "S04", "S05": ids = ShellTab.allCases.map { "shell-tab-" + $0.rawValue }
                case "S10", "S11": ids = ["nation-map"]
                default: ids = []
                }
                for id in ids {
                    let frame = try #require(app.hosted.element(id)?.accessibilityFrame, "\(state): \(id)")
                    let start = pose == "W5" ? frame.minX : frame.minY
                    let end = pose == "W5" ? frame.maxX : frame.maxY
                    #expect(end <= gap.lowerBound || start >= gap.upperBound,
                            "\(pose) \(state) \(id): \(frame) intersects effective division \(gap)")
                }
            }
        }
        #expect(app.checked.count == 18)
    }

    private func capture(_ hosted: HostedView, _ name: String) throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("fold-division")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let image = UIGraphicsImageRenderer(bounds: hosted.window.bounds).pngData { _ in
            hosted.window.drawHierarchy(in: hosted.window.bounds, afterScreenUpdates: true)
        }
        try image.write(to: directory.appendingPathComponent(name + ".png"))
    }
}
}
