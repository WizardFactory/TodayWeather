import SwiftUI
import TWDomain

/// Window-local logical coordinates. SwiftUI mirrors the reserved region for RTL.
struct ShellDivision: Equatable {
    let size: CGSize
    let x: FoldDivision
    let y: FoldDivision

    init(size: CGSize, insets: ShellInsets, region: CGRect?) {
        self.size = size
        let vertical = region.map { $0.height >= $0.width } ?? false
        let left = min(insets.leading, size.width)
        let top = min(insets.statusBar + insets.top, size.height)
        x = .resolve(content: left...max(left, size.width - insets.trailing),
                     crease: region.map { $0.minX...$0.maxX }, separating: vertical)
        y = .resolve(content: top...max(top, size.height - insets.bottom),
                     crease: region.map { $0.minY...$0.maxY }, separating: !vertical)
    }

    static func liveRegion(_ proxy: GeometryProxy) -> CGRect? {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            return proxy.reservedRegions(kind: .division, layoutDirectionBehavior: .mirrors).first?.frame
        }
        #endif
        return nil
    }

    var isBook: Bool {
        if case .divided = x { return true }
        return false
    }

    var isTabletop: Bool {
        if case .divided = y { return true }
        return false
    }
}

extension EnvironmentValues {
    @Entry var shellDivision: ShellDivision? = nil
}

/// Popups are hosted below the status bar. Keep the backdrop window-wide and
/// position only the interactive content within the selected pane.
extension ShellDivision {
    func overlayInsets(_ insets: ShellInsets, preferredWidth: CGFloat) -> EdgeInsets {
        let horizontal = x.preferredPane(required: preferredWidth + 32)
        let vertical = y.preferredPane(required: 200)
        return EdgeInsets(top: isTabletop ? max(0, vertical.lowerBound - insets.statusBar) + 12 : 0,
                          leading: horizontal.lowerBound,
                          bottom: isTabletop ? max(0, size.height - vertical.upperBound) + 12 : 0,
                          trailing: max(0, size.width - horizontal.upperBound))
    }

    func popupWidth(_ preferred: CGFloat) -> CGFloat {
        let pane = x.preferredPane(required: preferred + 32)
        return min(preferred, max(0, pane.upperBound - pane.lowerBound - 32))
    }
}
