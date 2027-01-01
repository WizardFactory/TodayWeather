import SwiftUI
import UIKit

struct ForecastReadingSelection: Equatable {
    let instant: Date
    let daily: Bool
}

struct ForecastReturnPosition: Equatable {
    let x: CGFloat
    let y: CGFloat
    let chartInstant: Date?
    let chartInset: CGFloat
    let focus: String
    let expanded: Bool
    let reading: ForecastReadingSelection?
}

/// This holds the mounted scroll views weakly. Only the return position crosses a tab change.
@MainActor
final class ForecastViewport {
    weak var page: UIScrollView?
    weak var chart: UIScrollView?

    func offset(axis: Axis) -> CGFloat {
        guard let scroll = axis == .horizontal ? chart : page else { return 0 }
        return axis == .horizontal
            ? scroll.contentOffset.x + scroll.adjustedContentInset.left
            : scroll.contentOffset.y + scroll.adjustedContentInset.top
    }

    func restore(x: CGFloat, y: CGFloat, hasChart: Bool) -> Bool {
        guard let page, page.window != nil, page.bounds.height > 0, page.contentSize.height > 0,
              !hasChart || (chart?.window != nil && (chart?.contentSize.width ?? 0) > 0) else { return false }
        if let chart, chart.window != nil {
            let insets = chart.adjustedContentInset
            let maxX = max(-insets.left, chart.contentSize.width - chart.bounds.width + insets.right)
            chart.setContentOffset(CGPoint(x: min(maxX, max(-insets.left, x - insets.left)), y: chart.contentOffset.y), animated: false)
        }
        let insets = page.adjustedContentInset
        let maxY = max(-insets.top, page.contentSize.height - page.bounds.height + insets.bottom)
        page.setContentOffset(CGPoint(x: page.contentOffset.x, y: min(maxY, max(-insets.top, y - insets.top))), animated: false)
        return true
    }
}

struct ForecastScrollProbe: UIViewRepresentable {
    let viewport: ForecastViewport?
    let axis: Axis

    func makeUIView(context: Context) -> Probe {
        let view = Probe()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        return view
    }

    func updateUIView(_ view: Probe, context: Context) {
        view.viewport = viewport
        view.axis = axis
        view.attach()
    }

    final class Probe: UIView {
        weak var viewport: ForecastViewport?
        var axis: Axis = .vertical

        override func didMoveToSuperview() { super.didMoveToSuperview(); attach() }
        override func didMoveToWindow() { super.didMoveToWindow(); attach() }
        override func layoutSubviews() { super.layoutSubviews(); attach() }

        func attach() {
            guard window != nil, let viewport else { return }
            var ancestor = superview
            while let view = ancestor {
                if let scroll = view as? UIScrollView {
                    if axis == .horizontal { viewport.chart = scroll }
                    else { viewport.page = scroll }
                    return
                }
                ancestor = view.superview
            }
        }
    }
}

struct ForecastSemanticFocus {
    let accessibility: AccessibilityFocusState<String?>.Binding
    let keyboard: FocusState<String?>.Binding
}

struct ForecastTargetFocus: ViewModifier {
    let binding: ForecastSemanticFocus?
    let key: String

    func body(content: Content) -> some View {
        if let binding {
            content.accessibilityFocused(binding.accessibility, equals: key).focused(binding.keyboard, equals: key)
        } else {
            content
        }
    }
}
