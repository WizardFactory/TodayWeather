import SwiftUI
import TWDomain
import UIKit

/// The anchored banner the shell hosts in its strip below the menu (#3261, specs/issue-3246.md BA-1 to BA-12), as the
/// app's `TwAds` reports it: whether it `wanted`s a strip, whether it is `shown` in the reserved one (then `content` is
/// drawn), whether app UI the shell does not own covers it (a share sheet, the forecast interstitial), the adaptive
/// banner's height for a strip width (`height`, whole points), and `place`, which hears the layout's strip: the width
/// that fits (nil: omitted, BA-7), the reserved width (nil: none) and whether something covers it (BA-6).
struct ShellBanner {
    var wanted: Bool
    var shown: Bool
    var covered: Bool = false
    /// The owner's generation: a new owner (`TwAds.ownerChanged`) hears the strip again even when the layout is the same.
    var generation = 0
    var height: @MainActor (Int) -> Int
    var place: @MainActor (_ slotWidth: Int?, _ reservedWidth: Int?, _ covered: Bool) -> Void
    var content: AnyView
}

/// The strip the shell has reserved (BA-3 to BA-6): it follows the layout's target only at a stable transition, with
/// no finger down and no scroll for `quietMs` (the lift of a tap that opened a sheet, the end of a fling), through
/// `BannerStrip`. Touches and scrolls come from `ShellWindowProbe`.
@MainActor
@Observable
final class StripReservation {
    /// How long nothing may move before the strip is reserved or released.
    static let quietMs = 300

    /// The reserved strip; nil: none, the page viewport extends to the menu (BA-10).
    private(set) var reserved: Strip?
    @ObservationIgnored private let machine = BannerStrip()
    @ObservationIgnored private var quietTask: Task<Void, Never>?
    /// Whether a scroll view of the window is still dragging or decelerating (a fling outlives its finger).
    @ObservationIgnored var scrolling: @MainActor () -> Bool = { false }

    var stable: Bool { machine.stable }

    func target(_ strip: Strip?) {
        let next = machine.target(strip)
        if next != reserved { reserved = next }
    }

    func touchDown() {
        quietTask?.cancel()
        machine.touchDown()
    }

    func touchUp() {
        machine.touchUp()
        restartQuiet()
    }

    func scrolled() {
        machine.scrolled()
        restartQuiet()
    }

    private func restartQuiet() {
        quietTask?.cancel()
        quietTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(Self.quietMs))
            guard let self, !Task.isCancelled else { return }
            // A fling goes on after the lift: the strip waits for its end.
            if self.scrolling() { return self.scrolled() }
            let next = self.machine.quiet()
            if next != self.reserved { self.reserved = next }
        }
    }
}

/// What the shell reads from its window (#3261): every touch, seen and never handled, which holds the strip
/// (`StripReservation`), the scroll views still moving, and the keyboard's height from the window's bottom (BA-11).
struct ShellWindowProbe: UIViewRepresentable {
    let reservation: StripReservation
    let keyboard: (CGFloat) -> Void

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.update(reservation: reservation, keyboard: keyboard)
        return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
        view.update(reservation: reservation, keyboard: keyboard)
    }

    final class ProbeView: UIView {
        private var reservation: StripReservation?
        private var keyboard: (CGFloat) -> Void = { _ in }
        private lazy var watcher = TouchWatcher(target: nil, action: nil)
        private var observers: [NSObjectProtocol] = []

        func update(reservation: StripReservation, keyboard: @escaping (CGFloat) -> Void) {
            self.keyboard = keyboard
            guard self.reservation !== reservation else { return }
            self.reservation = reservation
            watcher.down = { [weak reservation] in reservation?.touchDown() }
            watcher.up = { [weak reservation] in reservation?.touchUp() }
            reservation.scrolling = { [weak self] in self?.window.map(Self.scrolling) ?? false }
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watcher.view?.removeGestureRecognizer(watcher)
            observers.forEach(NotificationCenter.default.removeObserver)
            observers = []
            guard let window else { return }
            window.addGestureRecognizer(watcher)
            let center = NotificationCenter.default
            observers = [
                center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
                    let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                    MainActor.assumeIsolated { self?.keyboardMoved(to: end) }
                },
                center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.keyboard(0) }
                },
            ]
        }

        /// The keyboard's end frame (screen coordinates) as its height above the window's bottom edge; 0 when it does
        /// not reach into the window (hidden, or another screen).
        private func keyboardMoved(to end: CGRect?) {
            guard let window, let end, !end.isEmpty else { return keyboard(0) }
            let frame = window.convert(end, from: window.screen.coordinateSpace)
            guard frame.intersects(window.bounds) else { return keyboard(0) }
            keyboard(max(0, window.bounds.maxY - frame.minY))
        }

        /// A scroll view in `window` is dragging or decelerating.
        static func scrolling(_ window: UIWindow) -> Bool {
            var queue: [UIView] = [window]
            while let view = queue.popLast() {
                if let scroll = view as? UIScrollView, scroll.isDragging || scroll.isDecelerating { return true }
                queue += view.subviews
            }
            return false
        }
    }

    /// A recognizer that never recognizes: it sees every touch of its window before the views handle it, delays and
    /// cancels nothing, and fails once the last finger lifts.
    final class TouchWatcher: UIGestureRecognizer, UIGestureRecognizerDelegate {
        var down: () -> Void = {}
        var up: () -> Void = {}
        private var touching = 0

        override init(target: Any?, action: Selector?) {
            super.init(target: target, action: action)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            if touching == 0 { down() }
            touching += touches.count
        }

        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches) }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lifted(touches) }

        private func lifted(_ touches: Set<UITouch>) {
            touching = max(0, touching - touches.count)
            guard touching == 0 else { return }
            up()
            state = .failed
        }

        override func reset() {
            super.reset()
            if touching > 0 { up() }
            touching = 0
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}

/// The menu block at the top of the bottom area (BA-1): a hairline over the page's color, `BottomArea.menuPadding`
/// above and below the `TabMenu` and the shell's margins beside it, inside the side insets.
struct MenuBlock: View {
    let selected: ShellTab
    let colors: ShellColors
    let catalog: Catalog
    let insets: ShellInsets
    let onTap: (ShellTab) -> Void

    var body: some View {
        TabMenu(selected: selected, colors: colors, catalog: catalog, onTap: onTap)
            .padding(.vertical, BottomArea.menuPadding)
            .padding(.horizontal, BottomArea.margin)
            .padding(.leading, insets.leading)
            .padding(.trailing, insets.trailing)
            .frame(maxWidth: .infinity)
            .background(alignment: .top) {
                ZStack(alignment: .top) {
                    colors.page.color
                    colors.tabLine.color.frame(height: ShellMetrics.hairline)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("shell-bottom-menu")
    }
}

/// The rounded, inset four-tab menu (#3261, spec BA-8; the Android `TabMenu` of #3259): Locations, Hourly, Daily and
/// Air in the Cordova order with their outlined glyphs and labels, on the theme's tab-bar surface with a 1 pt outline
/// and fully rounded ends, up to 600 pt wide on large windows. The selected tab is a pill filled with its accent
/// (`ShellColors.tabIndicator`), its glyph and label in the surface color (`tabSelectedInk`); the others are at 0.7
/// opacity, as the Cordova tabs were. Each tab is a button of at least 48 × 48 pt with the selected trait on the
/// current one; a 24 pt glyph over an 11 pt label, which grows with Dynamic Type at accessibility sizes (the shell's
/// `CordovaChromeTextSize`), wraps onto as many lines as it needs and makes the menu taller.
struct TabMenu: View {
    let selected: ShellTab
    let colors: ShellColors
    let catalog: Catalog
    let onTap: (ShellTab) -> Void
    @ScaledMetric(relativeTo: .caption2) private var labelSize = ShellMetrics.menuLabel
    @ScaledMetric(relativeTo: .caption2) private var labelLine = ShellMetrics.menuLabelLine

    var body: some View {
        HStack(alignment: .center, spacing: ShellMetrics.menuTabSpacing) {
            ForEach(ShellTab.allCases, id: \.self) { tab in
                let on = tab == selected
                let ink = (on ? colors.tabSelectedInk : colors.tabText).color
                Button { onTap(tab) } label: {
                    VStack(spacing: 0) {
                        Text(Glyphs.tab(tab))
                            .font(Glyphs.ionicons(ShellMetrics.menuGlyph))
                            .frame(height: ShellMetrics.menuGlyph)
                        Text(catalog(tab.textKey))
                            .font(.system(size: labelSize))
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(minHeight: labelLine)
                    }
                    .foregroundStyle(ink)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 4)
                    .frame(maxWidth: .infinity, minHeight: ShellMetrics.menuTarget)
                    .background {
                        if on { RoundedRectangle(cornerRadius: ShellMetrics.menuTabRadius, style: .continuous).fill(colors.tabIndicator.color) }
                    }
                    .contentShape(RoundedRectangle(cornerRadius: ShellMetrics.menuTabRadius, style: .continuous))
                }
                .buttonStyle(.plain)
                .opacity(on ? 1 : 0.7)
                .accessibilityIdentifier("shell-tab-\(tab.rawValue)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(ShellMetrics.menuInset)
        .frame(maxWidth: ShellMetrics.menuMaxWidth)
        .background(RoundedRectangle(cornerRadius: ShellMetrics.menuRadius, style: .continuous).fill(colors.tabBar.color))
        .overlay(RoundedRectangle(cornerRadius: ShellMetrics.menuRadius, style: .continuous)
            .strokeBorder(colors.tabLine.color, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shell-tab-menu")
    }
}

/// The reserved strip (BA-2, BA-3): the rest of the gap above, `BottomArea.stripBottom` below and the page's color
/// around a box of the banner's size, none of them interactive; the box stays empty (inert) while the banner loads,
/// after it failed and while it is hidden.
struct BannerStripView: View {
    let strip: Strip
    let banner: ShellBanner?
    let colors: ShellColors

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: BottomArea.gap - BottomArea.menuPadding)
            ZStack {
                if let banner, banner.shown {
                    banner.content.accessibilityElement(children: .contain).accessibilityIdentifier("shell-banner")
                }
            }
            .frame(width: CGFloat(strip.width), height: CGFloat(strip.height))
            Color.clear.frame(height: BottomArea.stripBottom)
        }
        .frame(maxWidth: .infinity)
        .background(colors.page.color)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shell-banner-strip")
    }
}
