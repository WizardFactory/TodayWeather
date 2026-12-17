import SwiftUI
import TWDomain
import UIKit

/// The anchored banner the shell hosts in its strip below the menu (#3261, specs/issue-3246.md BA-1 to BA-12), as the
/// app's `TwAds` reports it: whether it `wanted`s a strip, whether it is `shown` in the reserved one (then `content` is
/// drawn), whether app UI the shell does not own covers it (a share sheet), the adaptive
/// banner's height for a strip width (`height`, whole points), and `place`, which hears the layout's strips: the one that
/// fits (nil: omitted, BA-7), the one reserved and laid out (nil: none) and whether something covers it (BA-6). Under a
/// page over the tabs the tab's strip stays reserved by the tab's own plan, is reported as covered and is not drawn
/// (#3383), so the two are read together. `wanted` and `shown` are the values a body read; `wants` answers now, for the
/// slot `place` last told: the layout's decision (`StripDecision`) asks it right after a report, since a width's
/// no-fill history, which is the banner's, can turn the answer inside that report.
struct ShellBanner {
    var wanted: Bool
    var shown: Bool
    var covered: Bool = false
    /// The owner's generation: a new owner (`TwAds.ownerChanged`) hears the strip again even when the layout is the same.
    var generation = 0
    var height: @MainActor (Int) -> Int
    var place: @MainActor (_ slot: Strip?, _ reserved: Strip?, _ covered: Bool) -> Void
    /// Whether the banner wants a strip now.
    var wants: @MainActor () -> Bool
    /// The last `place` no longer stands: nothing is requested or shown on it until the next (CODEX-3387-8). It decides
    /// nothing in the call and changes nothing a view observes, so SwiftUI's update can make it.
    var withdraw: @MainActor () -> Void
    /// The presentation of a full-screen ad (App Open) over this shell's scene (#3389): while it covers this scene's
    /// window, `StripReservation` neither reserves nor releases its strip; nil: none.
    var presentation: (any FullScreenPresentation)? = nil
    var content: AnyView
}

/// The strip the shell has reserved (BA-3 to BA-6): it follows the layout's target only at a stable transition, with
/// no finger down, no scroll for `quietMs` (the lift of a tap that opened a sheet, the end of a fling or of a
/// trackpad or mouse-wheel scroll), and no full-screen ad presented over this scene's window (#3389), through
/// `BannerStrip`. Touches and scroll events come from `ShellWindowProbe`; a scroll view still dragging or decelerating
/// when the target changes or the quiet period ends counts as a scroll too (CODEX-3269-1: a pointer scroll has no
/// touch).
@MainActor
@Observable
final class StripReservation: FullScreenPresentationListener {
    /// How long nothing may move before the strip is reserved or released.
    static let quietMs = 300

    /// What a full-screen ad's presentation covers (#3389, port of Android `StripReservation`): the window of the last
    /// plan, another window (`elsewhere`: the window changed during the ad, or this reservation attached while the ad
    /// was already presented), or none.
    private enum PresentedOver: Equatable {
        case window(AnyHashable)
        case elsewhere
    }

    /// The reserved strip; nil: none, the page viewport extends to the menu (BA-10).
    private(set) var reserved: Strip?
    @ObservationIgnored private var window: AnyHashable?
    @ObservationIgnored private var presentedOver: PresentedOver?
    @ObservationIgnored private var machine: BannerStrip!
    @ObservationIgnored private var quietTimer: (any AdsTimer)?
    @ObservationIgnored private let clock: any AdsClock
    @ObservationIgnored private var presentation: (any FullScreenPresentation)?
    /// Whether a scroll view of the window is dragging or decelerating now (a fling outlives its finger; a trackpad
    /// scroll has none).
    @ObservationIgnored var scrolling: @MainActor () -> Bool = { false }
    /// Runs synchronously right before the quiet task changes `reserved` outside a SwiftUI body (#3394), so the shell
    /// withdraws its standing report before any observation handler or timer can act on the superseded strip.
    @ObservationIgnored var onQuietChange: @MainActor () -> Void = {}

    init(initial: Strip? = nil, clock: any AdsClock = MainClock()) {
        self.reserved = initial
        self.clock = clock
        self.machine = BannerStrip(initial: initial) { [weak self] in
            MainActor.assumeIsolated { self?.isHeldForPresentation ?? false }
        }
    }

    private var isHeldForPresentation: Bool {
        guard case .window(let over) = presentedOver, let window else { return false }
        return over == window
    }

    var stable: Bool { machine.stable }

    /// A quiet period timer is currently running (tests).
    var quietPending: Bool { quietTimer != nil }

    /// Listens to `next` (App Open over this shell's scene, #3389); nil stops listening.
    func follow(_ next: (any FullScreenPresentation)?) {
        guard presentation !== next else { return }
        presentation?.removeListener(self)
        presentation = next
        presentedOver = nil
        guard let next else { return }
        next.addListener(self)
        if next.presenting { presentationOngoing() }
    }

    /// A full-screen ad presentation started over this scene: covers the window of the last plan until its end.
    func presentationStarted() {
        presentedOver = window.map(PresentedOver.window) ?? .elsewhere
    }

    /// The presentation ended (dismissed or failed): start a fresh quiet period so any pending plan applies `quietMs`
    /// after the end, never sooner (#3389, port of Android `StripReservation`).
    func presentationEnded() {
        presentedOver = nil
        scrolled()
    }

    /// A presentation began before this reservation attached or planned: the viewport follows the ordinary rules.
    func presentationOngoing() {
        presentedOver = .elsewhere
    }

    /// The layout's plan: `strip` (nil: none) for `window` (when given). A plan for another window than the one an ad
    /// is presented over ends the hold and follows the normal rules until the presentation ends.
    func target(_ strip: Strip?, window: AnyHashable? = nil) {
        if let window {
            if case .window(let over) = presentedOver, over != window {
                presentedOver = .elsewhere
            }
            self.window = window
        }
        if strip != reserved && scrolling() { scrolled() }
        let next = machine.target(strip)
        if next != reserved { reserved = next }
    }

    func touchDown() {
        quietTimer?.cancel()
        quietTimer = nil
        machine.touchDown()
    }

    func touchUp() {
        machine.touchUp()
        restartQuiet()
    }

    /// Content scrolled: by a finger, a fling, a trackpad or a mouse wheel.
    func scrolled() {
        machine.scrolled()
        restartQuiet()
    }

    private func restartQuiet() {
        quietTimer?.cancel()
        quietTimer = clock.after(Int64(Self.quietMs)) { [weak self] in
            guard let self else { return }
            self.quietTimer = nil
            // A fling or a pointer scroll goes on: the strip waits for its end.
            if self.scrolling() { return self.scrolled() }
            let next = self.machine.quiet()
            if next != self.reserved {
                self.onQuietChange()
                self.reserved = next
            }
        }
    }
}

/// What the shell reads from its window (#3261): every touch and every pointer scroll, seen and never handled, which
/// hold the strip (`StripReservation`), the scroll views still moving, and the keyboard's height from the window's
/// bottom (BA-11), for the keyboard of this window's screen only.
///
/// It is also how each body's inputs reach the strip's decision (`StripDecision`, CODEX-3387-6). SwiftUI updates a
/// representable with the values of the body it ends an update with, so the view always holds the latest body's
/// inputs; it asks for a layout, and UIKit's layout pass, after SwiftUI's update, settles the decision with them. An
/// `onChange` action is no such path: SwiftUI was seen to run one twice in a frame and drop a third change of its
/// value ("tried to update multiple times per frame"), and documents no bound. What the decision changes (the
/// reservation, the banner's `wanted` and `shown`) gives a new body, which arrives the same way and settles to the
/// same state.
struct ShellWindowProbe: UIViewRepresentable {
    let reservation: StripReservation
    let decision: StripDecision
    let inputs: StripDecision.Inputs
    let banner: ShellBanner?
    let tabCovered: Bool
    let keyboard: (CGFloat) -> Void

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.update(reservation: reservation, tabCovered: tabCovered, keyboard: keyboard)
        view.deliver(inputs, banner: banner, to: decision)
        return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
        view.update(reservation: reservation, tabCovered: tabCovered, keyboard: keyboard)
        view.deliver(inputs, banner: banner, to: decision)
    }

    static func dismantleUIView(_ view: ProbeView, coordinator: ()) {
        view.dismantle()
    }

    final class ProbeView: UIView {
        private var reservation: StripReservation?
        private var tabCovered = false
        private var keyboard: (CGFloat) -> Void = { _ in }
        private lazy var watcher = TouchWatcher(target: nil, action: nil)
        private(set) lazy var scrollWatcher = ScrollWatcher()
        nonisolated(unsafe) private var observers: [(center: NotificationCenter, token: NSObjectProtocol)] = []
        /// Notification center for keyboard and scene lifecycle events (`NotificationCenter.default` in the app; tests
        /// may substitute an isolated center so synthetic scene notifications do not disturb the test host).
        var notificationCenter: NotificationCenter = .default {
            didSet {
                guard notificationCenter !== oldValue, window != nil else { return }
                attachObservers()
            }
        }
        /// Reads a scene's activation state (the scene's own in the app; tests may override to simulate attaching to a
        /// scene that is already backgrounded or inactive).
        var sceneActivationState: @MainActor (UIWindowScene) -> UIScene.ActivationState = { $0.activationState }
        /// Whether this probe's window scene is foreground-active (true when attached to a window with no scene).
        private var sceneActive = false
        /// The latest body's inputs for the strip's decision.
        private(set) var latest: (inputs: StripDecision.Inputs, banner: ShellBanner?, decision: StripDecision)?

        deinit {
            for observer in observers { observer.center.removeObserver(observer.token) }
        }

        func update(reservation: StripReservation, tabCovered: Bool = false, keyboard: @escaping (CGFloat) -> Void) {
            self.tabCovered = tabCovered
            self.keyboard = keyboard
            guard self.reservation !== reservation else { return }
            self.reservation?.scrolling = { false }
            self.reservation?.onQuietChange = {}
            self.reservation?.follow(nil)
            self.reservation = reservation
            watcher.down = { [weak reservation] in reservation?.touchDown() }
            watcher.up = { [weak reservation] in reservation?.touchUp() }
            scrollWatcher.moved = { [weak reservation] in reservation?.scrolled() }
            reservation.scrolling = { [weak self] in self?.window.map(Self.scrolling) ?? false }
            reservation.onQuietChange = { [weak self] in self?.withdraw() }
        }

        /// A body's inputs: kept, and settled at the layout that follows the update. What the last settle told the
        /// banner stands only for the inputs it settled: inputs that change the layout or the cover, or another owner,
        /// take it back now, before the layout, which can wait (CODEX-3387-8); only an attached foreground-active
        /// layout gives it back (#3394).
        func deliver(_ inputs: StripDecision.Inputs, banner: ShellBanner?, to decision: StripDecision) {
            if let latest, latest.decision !== decision || latest.banner?.generation != banner?.generation
                || !latest.inputs.reportStands(for: inputs) {
                latest.decision.withdraw(latest.banner)
            }
            latest = (inputs, banner, decision)
            if window == nil || !sceneActive {
                decision.withdraw(banner)
            }
            if window != nil { reservation?.follow(banner?.presentation) }
            setNeedsLayout()
        }

        func dismantle() {
            reservation?.follow(nil)
            reservation?.scrolling = { false }
            reservation?.onQuietChange = {}
            watcher.view?.removeGestureRecognizer(watcher)
            scrollWatcher.view?.removeGestureRecognizer(scrollWatcher)
            removeObservers()
        }

        /// After SwiftUI's update, outside it: the decision settles with the latest body's inputs while the probe is
        /// attached to a foreground-active window. A layout with no new inputs settles the same ones again, which
        /// changes nothing; after a foreground return, `sceneActivated()` calls `setNeedsLayout()` so this pass
        /// restores the withdrawn report even when SwiftUI produces no new body of its own (#3394).
        override func layoutSubviews() {
            super.layoutSubviews()
            // UIKit delivers keyboard notifications when editing ends. Wait until SwiftUI has applied the cover.
            if tabCovered { window?.endEditing(true) }
            guard window != nil, sceneActive, let latest, let reservation else { return }
            latest.decision.settle(latest.inputs, banner: latest.banner, reservation: reservation)
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            watcher.view?.removeGestureRecognizer(watcher)
            scrollWatcher.view?.removeGestureRecognizer(scrollWatcher)
            removeObservers()
            guard let window else {
                sceneActive = false
                // Out of the window there is no layout to stand behind the last report (CODEX-3387-8). Keep the
                // presentation listener attached here: UIKit removes the presenting view from its window while a
                // `.fullScreen` App Open modal covers the scene, which is the exact window the hold protects (#3389);
                // `dismantle()` detaches when the shell itself leaves the view tree.
                withdraw()
                return
            }
            reservation?.follow(latest?.banner?.presentation)
            sceneActive = window.windowScene.map { sceneActivationState($0) == .foregroundActive } ?? true
            if !sceneActive {
                withdraw()
            } else {
                setNeedsLayout()
            }
            window.addGestureRecognizer(watcher)
            window.addGestureRecognizer(scrollWatcher)
            attachObservers()
        }

        private func withdraw() {
            guard let latest else { return }
            latest.decision.withdraw(latest.banner)
        }

        private func sceneDeactivated() {
            sceneActive = false
            withdraw()
        }

        /// The probe's scene became foreground-active again (#3394): mark the probe dirty (`setNeedsLayout()`) so
        /// UIKit runs `layoutSubviews()` on the next layout pass and restores the report even when SwiftUI produces no
        /// new body of its own.
        private func sceneActivated() {
            guard window != nil else { return }
            sceneActive = true
            setNeedsLayout()
        }

        private func removeObservers() {
            for observer in observers { observer.center.removeObserver(observer.token) }
            observers = []
        }

        private func attachObservers() {
            removeObservers()
            guard let window else { return }
            let center = notificationCenter
            var added: [(NotificationCenter, NSObjectProtocol)] = [
                (center, center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) { [weak self] note in
                    let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
                    let source = Self.source(of: note)
                    MainActor.assumeIsolated { self?.keyboardMoved(to: end, source: source) }
                }),
                (center, center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] note in
                    let source = Self.source(of: note)
                    MainActor.assumeIsolated { self?.keyboardMoved(to: nil, source: source) }
                }),
            ]
            if let scene = window.windowScene {
                // Observe only this window's scene so another scene leaving the foreground on iPad does not withdraw
                // this window's report (#3394).
                added.append((center, center.addObserver(forName: UIScene.willDeactivateNotification, object: scene, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.sceneDeactivated() }
                }))
                added.append((center, center.addObserver(forName: UIScene.didEnterBackgroundNotification, object: scene, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.sceneDeactivated() }
                }))
                added.append((center, center.addObserver(forName: UIScene.didActivateNotification, object: scene, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.sceneActivated() }
                }))
            }
            observers = added
        }

        /// Where a keyboard notification comes from: none (no object), a screen (the keyboard's, iOS 16.1 and later)
        /// or something else.
        enum Source: Sendable { case none, screen(ObjectIdentifier), other }

        nonisolated static func source(of note: Notification) -> Source {
            guard let object = note.object else { return .none }
            guard let screen = object as? UIScreen else { return .other }
            return .screen(ObjectIdentifier(screen))
        }

        /// The screen a keyboard notification is about: its object, else this window's; nil when it belongs to another
        /// screen (CODEX-3269-2).
        private func screen(of source: Source) -> UIScreen? {
            guard let window else { return nil }
            switch source {
            case .none: return window.screen
            case .screen(let id): return id == ObjectIdentifier(window.screen) ? window.screen : nil
            case .other: return nil
            }
        }

        /// The keyboard's end frame, in its screen's coordinates, as its height above this window's bottom edge where
        /// it overlaps the window; 0 when hidden or when it does not reach into the window. A notification of another
        /// screen's keyboard changes nothing.
        func keyboardMoved(to end: CGRect?, source: Source) {
            guard let window, let screen = screen(of: source) else { return }
            guard let end, !end.isEmpty else { return keyboard(0) }
            let overlap = window.convert(end, from: screen.coordinateSpace).intersection(window.bounds)
            keyboard(overlap.isNull || overlap.isEmpty ? 0 : window.bounds.maxY - overlap.minY)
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

    /// Trackpad and mouse-wheel scrolling of the window (CODEX-3269-1): a pan that takes scroll events only (no
    /// touches), recognized beside every other recognizer and cancelling nothing; each step of it is a scroll.
    final class ScrollWatcher: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
        var moved: () -> Void = {}

        init() {
            super.init(target: nil, action: nil)
            addTarget(self, action: #selector(scrollEvent))
            allowedScrollTypesMask = .all
            allowedTouchTypes = []
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }

        /// A step of a pointer scroll (began, changed or ended).
        @objc func scrollEvent() { moved() }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}

/// Observes the active tab page's vertical `UIScrollView` and synchronously restores scroll offset lost to clamping
/// when a BA-6 hiding condition releases the banner strip and the strip later returns (#3388, specs/issue-3246.md
/// BA-6, BA-10). Placed inside `tab.page`'s `.id(model.pageVisit)` scope so tab switches and place changes start fresh.
struct TabScrollRestoreProbe: UIViewRepresentable {
    let hasStrip: Bool
    let hidden: Bool
    let keyboardOpen: Bool
    let contentInset: CGFloat
    let windowSize: CGSize

    func makeUIView(context: Context) -> ProbeView {
        let view = ProbeView()
        view.isUserInteractionEnabled = false
        view.isAccessibilityElement = false
        view.accessibilityElementsHidden = true
        view.backgroundColor = .clear
        view.update(hasStrip: hasStrip, hidden: hidden, keyboardOpen: keyboardOpen,
                    contentInset: contentInset, windowSize: windowSize)
        return view
    }

    func updateUIView(_ view: ProbeView, context: Context) {
        view.update(hasStrip: hasStrip, hidden: hidden, keyboardOpen: keyboardOpen,
                    contentInset: contentInset, windowSize: windowSize)
    }

    final class ProbeView: UIView {
        private var restore = TabScrollRestore()
        private weak var scrollView: UIScrollView?
        private var kvo: [NSKeyValueObservation] = []
        private var contentInset: CGFloat = 0
        private var lastContentInset: CGFloat = 0
        private var isRestoring = false
        private var deferredCheckScheduled = false

        func update(hasStrip: Bool, hidden: Bool, keyboardOpen: Bool, contentInset: CGFloat, windowSize: CGSize) {
            if abs(self.contentInset - contentInset) > 0.5 {
                lastContentInset = self.contentInset
                self.contentInset = contentInset
            }
            restore.updateShell(hasStrip: hasStrip, hidden: hidden, keyboardOpen: keyboardOpen,
                                windowWidth: Double(windowSize.width), windowHeight: Double(windowSize.height))
            resolveScrollView()
            scrollChanged()
            setNeedsLayout()
        }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window == nil {
                detach()
            } else {
                setNeedsLayout()
            }
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            guard window != nil else { return }
            resolveScrollView()
            scrollChanged()
            // If UIKit has not yet updated the scroll view's adjustedContentInset in this pass, re-check immediately
            // after layout finishes so the restore still completes with no user interaction.
            if restore.pendingRestore > 0.5, let scroll = scrollView,
               abs(scroll.adjustedContentInset.bottom - contentInset) >= 2.0, !deferredCheckScheduled {
                deferredCheckScheduled = true
                DispatchQueue.main.async { [weak self] in
                    guard let self else { return }
                    self.deferredCheckScheduled = false
                    self.scrollChanged()
                }
            }
        }

        private func detach() {
            kvo.removeAll()
            scrollView = nil
            restore.resetScroll()
        }

        private func resolveScrollView() {
            guard let window else { return }
            if let current = scrollView, current.window === window { return }
            if scrollView != nil || !kvo.isEmpty { detach() }
            // Only discover the tab's vertical scroll view when the shell bottom inset is applied (keyboard closed),
            // so `adjustedContentInset.bottom` uniquely identifies the tab page's scroll view and excludes SideMenu,
            // pages over the tabs, popups, and horizontal chart scrollers (`.withoutShellBottomInset()`).
            guard contentInset > 1.0 else { return }
            let probeFrame = convert(bounds, to: window)
            guard probeFrame.width > 1, probeFrame.height > 1 else { return }

            var candidates: [UIScrollView] = []
            var queue: [UIView] = [window]
            while let view = queue.popLast() {
                if let scroll = view as? UIScrollView, !scroll.isHidden, scroll.alpha > 0.01 {
                    let frame = scroll.convert(scroll.bounds, to: window)
                    let vertical = !(scroll.alwaysBounceHorizontal && !scroll.alwaysBounceVertical)
                    let insetMatches = abs(scroll.adjustedContentInset.bottom - contentInset) < 2.0
                        || (lastContentInset > 1.0 && abs(scroll.adjustedContentInset.bottom - lastContentInset) < 2.0)
                    if vertical && insetMatches && frame.height > 50 && frame.width >= probeFrame.width * 0.5
                        && frame.intersects(probeFrame) {
                        candidates.append(scroll)
                    }
                }
                queue += view.subviews
            }
            guard let match = candidates.max(by: { a, b in
                if abs(a.contentSize.height - b.contentSize.height) > 1 {
                    return a.contentSize.height < b.contentSize.height
                }
                return a.bounds.height < b.bounds.height
            }) else { return }
            attach(match)
        }

        private func attach(_ scroll: UIScrollView) {
            scrollView = scroll
            restore.resetScroll()
            _ = restore.observeScroll(Self.metrics(of: scroll), isUserScrolling: Self.userScrolling(scroll))
            kvo = [
                scroll.observe(\.contentOffset, options: [.new]) { [weak self] _, _ in
                    MainActor.assumeIsolated { self?.scrollChanged() }
                },
                scroll.observe(\.contentInset, options: [.new]) { [weak self] _, _ in
                    MainActor.assumeIsolated { self?.scrollChanged() }
                },
                scroll.observe(\.bounds, options: [.new]) { [weak self] _, _ in
                    MainActor.assumeIsolated { self?.scrollChanged() }
                },
                scroll.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
                    MainActor.assumeIsolated { self?.scrollChanged() }
                },
            ]
        }

        private func scrollChanged() {
            guard !isRestoring, let scroll = scrollView, scroll.window === window else { return }
            let metrics = Self.metrics(of: scroll)
            if let target = restore.observeScroll(metrics, isUserScrolling: Self.userScrolling(scroll)) {
                applyOffset(target, to: scroll)
            }
        }

        private func applyOffset(_ targetY: Double, to scroll: UIScrollView) {
            isRestoring = true
            defer { isRestoring = false }
            let minY = Double(-scroll.adjustedContentInset.top)
            let maxY = max(minY, Double(scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height))
            let clamped = min(max(targetY, minY), maxY)
            if abs(Double(scroll.contentOffset.y) - clamped) > 0.25 {
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: CGFloat(clamped)), animated: false)
            }
        }

        private static func metrics(of scroll: UIScrollView) -> TabScrollRestore.Metrics {
            let minY = Double(-scroll.adjustedContentInset.top)
            let maxY = max(minY, Double(scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height))
            return TabScrollRestore.Metrics(offset: Double(scroll.contentOffset.y), minOffset: minY,
                                            maxOffset: maxY, contentHeight: Double(scroll.contentSize.height))
        }

        private static func userScrolling(_ scroll: UIScrollView) -> Bool {
            scroll.isDragging || scroll.isDecelerating || scroll.isTracking
        }
    }
}

/// The menu block of the floating stack (BA-1): `BottomArea.menuTopPadding` (4 pt, equal to the gap under a banner)
/// above the `TabMenu` and the shell's margins beside it, inside the side insets; bottom clearance below the menu is
/// owned by `ShellFrame` through `BottomArea.menuBottomOffset(bottomInset:)`; no background and no line, so the page
/// shows around the menu and through it (AK, 2026-12-01, 2026-12-10, reference: AdMob iOS app).
struct MenuBlock: View {
    let selected: ShellTab
    let colors: ShellColors
    let catalog: Catalog
    var theme: Theme = .light
    /// The labels' one form for all four tabs, on a divided window across both menus (#3395).
    var labels: TabLabelForm = .full
    /// The height of the labels' line in every tab (`TabLabelLayout.line`; 0: the label's least line).
    var line: CGFloat = 0
    let insets: ShellInsets
    let onTap: (ShellTab) -> Void

    @Environment(\.shellDivision) private var division

    private func menu(_ tabs: [ShellTab]) -> some View {
        TabMenu(selected: selected, colors: colors, catalog: catalog, theme: theme, labels: labels, line: line,
                onTap: onTap, tabs: tabs)
    }

    var body: some View {
        Group {
            if let division {
                switch division.x.menuPlacement {
                case .split(let first, let last):
                    HStack(spacing: last.lowerBound - first.upperBound) {
                        menu(Array(ShellTab.allCases.prefix(2))).frame(width: first.upperBound - first.lowerBound)
                        menu(Array(ShellTab.allCases.suffix(2))).frame(width: last.upperBound - last.lowerBound)
                    }
                    .padding(.leading, first.lowerBound)
                    .frame(maxWidth: .infinity, alignment: .leading)
                case .single(let bounds):
                    menu(ShellTab.allCases)
                        .frame(width: bounds.upperBound - bounds.lowerBound)
                        .padding(.leading, bounds.lowerBound)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                menu(ShellTab.allCases)
                    .padding(.horizontal, BottomArea.margin)
                    .padding(.leading, insets.leading)
                    .padding(.trailing, insets.trailing)
            }
        }
            .padding(.top, BottomArea.menuTopPadding)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("shell-bottom-menu")
    }
}

/// Lays out equal-width slots in one row regardless of each child's text or selection state, so the tabs always share
/// the menu's width equally and changing `labels` cannot shrink or widen any tab (#3395).
private struct EqualWidthRow: Layout {
    var spacing: CGFloat = 0

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else { return .zero }
        let count = subviews.count
        let totalSpacing = spacing * CGFloat(count - 1)
        let slotWidth: CGFloat
        if let total = proposal.width, total.isFinite {
            slotWidth = max(0, (total - totalSpacing) / CGFloat(count))
        } else {
            slotWidth = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        }
        let childProposal = ProposedViewSize(width: slotWidth, height: proposal.height)
        let maxHeight = subviews.map { $0.sizeThatFits(childProposal).height }.max() ?? 0
        let width = (proposal.width?.isFinite == true ? proposal.width : nil) ?? (slotWidth * CGFloat(count) + totalSpacing)
        return CGSize(width: width, height: maxHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let count = subviews.count
        let totalSpacing = spacing * CGFloat(count - 1)
        let slotWidth = max(0, (bounds.width - totalSpacing) / CGFloat(count))
        let childProposal = ProposedViewSize(width: slotWidth, height: bounds.height)
        for (index, subview) in subviews.enumerated() {
            let x = bounds.minX + CGFloat(index) * (slotWidth + spacing)
            subview.place(at: CGPoint(x: x, y: bounds.midY), anchor: .leading, proposal: childProposal)
        }
    }
}

/// The floating, rounded four-tab menu (#3261, spec BA-8; AK, 2026-12-01, reference: AdMob iOS app): Locations, Hourly,
/// Daily and Air in the Cordova order with their outlined glyphs over their labels, on a translucent surface (the
/// Liquid Glass effect on iOS 26 and later, the thin material before) with a thin rounded outline, fully rounded ends,
/// up to 600 pt wide on large windows; the page shows through it. The selected tab is a soft filled pill (light gray on
/// the light surface, a subtle light fill on the dark one) with a semibold label; with Increase Contrast the pill also
/// gets a clear outline (CODEX-3269-21). The surface follows the theme: dark for the dark theme and
/// for the old theme's colored weather tabs (white text), light otherwise. Each tab is a button of at least 48 × 48 pt
/// with the selected trait on the current one; a 24 pt glyph over an 11 pt label, which grows with Dynamic Type at
/// accessibility sizes (the shell's `CordovaChromeTextSize`). A label is never wrapped (#3395; AK, 2026-12-09): the
/// shell gives the menu one form for its four labels (`TabLabelMetrics`): the full labels while each fits on one line
/// in its tab in both weights, the short ones while those do, else the glyphs alone, which make the shortest menu.
/// VoiceOver names each tab by its full label in every form, and the Large Content Viewer shows the full label with the
/// glyph. Every tab's label line has the height the shell gives it (`TabLabelLayout.line`, the tallest label of the form
/// in either weight), so every tab is as tall and the menu is as tall whichever tab is selected (BA-5: the menu never
/// moves; its height is what BA-7 measures), and the shell knows that height in the layout that draws it.
struct TabMenu: View {
    let selected: ShellTab
    let colors: ShellColors
    let catalog: Catalog
    var theme: Theme = .light
    /// The labels' form (#3395); the shell decides it for the whole menu.
    var labels: TabLabelForm = .full
    /// The height of the label's line in every tab (0: the label's least line at the text size).
    var line: CGFloat = 0
    let onTap: (ShellTab) -> Void
    var tabs = ShellTab.allCases
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.tabLabelProbe) private var labelProbe

    /// The surface's appearance: dark where the menu's text is white (the dark theme, the old theme's weather tabs).
    var scheme: ColorScheme { colors.tabText == CssColor(0xFFFFFF) ? .dark : .light }

    /// The label a tab shows in the menu's form; nil: the glyph only.
    private func text(_ tab: ShellTab) -> String? {
        switch labels {
        case .full: catalog(tab.textKey)
        case .short: catalog(tab.shortTextKey)
        case .none: nil
        }
    }

    /// A tab's label as it shows selected (semibold) or not, at the size `TabLabelMetrics` measures.
    private func label(_ text: String, selected: Bool) -> some View {
        TabLabel(text: text, size: TabLabelMetrics.size(textSize), selected: selected)
    }

    /// A tab's glyph over its label (none in the glyph-only form), with the tab's padding and its least size.
    private func tabFace<Label: View>(_ tab: ShellTab, @ViewBuilder label: () -> Label) -> some View {
        VStack(spacing: 0) {
            Text(Glyphs.tab(tab))
                .font(Glyphs.ionicons(ShellMetrics.menuGlyph))
                .frame(height: ShellMetrics.menuGlyph)
            if labels != .none { label().frame(height: line > 0 ? line : TabLabelMetrics.line(textSize)) }
        }
        .padding(.horizontal, ShellMetrics.menuTabPadding)
        .padding(.vertical, ShellMetrics.menuTabPadding)
        .frame(maxWidth: .infinity, minHeight: ShellMetrics.menuTarget)
    }

    /// The label as laid out in the visible tab when a test probe is attached.
    @ViewBuilder private func reportVisible(_ tab: ShellTab, _ text: String, selected: Bool) -> some View {
        if labelProbe != nil {
            GeometryReader { geometry in
                Color.clear.preference(key: TabLabelMeasures.Key.self, value: TabLabelMeasures(
                    form: labels, visible: [tab: .init(text: text, selected: selected, size: geometry.size)]))
            }
        }
    }

    var body: some View {
        let surface = RoundedRectangle(cornerRadius: ShellMetrics.menuRadius, style: .continuous)
        let pill = RoundedRectangle(cornerRadius: ShellMetrics.menuTabRadius, style: .continuous)
        tabRow(pill: pill)
            .padding(ShellMetrics.menuInset)
            .background {
                if labelProbe != nil {
                    Color.clear.preference(key: TabLabelMeasures.Key.self, value: TabLabelMeasures(form: labels))
                }
            }
            .frame(maxWidth: ShellMetrics.menuMaxWidth)
            .modifier(TranslucentSurface(shape: surface))
            .overlay(surface.strokeBorder(Color.primary.opacity(ShellMetrics.menuOutlineOpacity), lineWidth: 1))
            .environment(\.colorScheme, scheme)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("shell-tab-menu")
    }

    /// The four tab buttons in equal-width slots, centered in the row.
    private func tabRow<Pill: InsettableShape>(pill: Pill) -> some View {
        EqualWidthRow(spacing: ShellMetrics.menuTabSpacing) {
            ForEach(tabs, id: \.self) { tab in
                let on = tab == selected
                Button { onTap(tab) } label: {
                    tabFace(tab) {
                        if let text = text(tab) { label(text, selected: on).background { reportVisible(tab, text, selected: on) } }
                    }
                    .foregroundStyle(colors.tabText.color)
                    .background {
                        if on { pill.fill(Color.primary.opacity(ShellMetrics.menuPillOpacity)) }
                    }
                    .overlay {
                        // Increase Contrast: a clear outline around the soft pill (CODEX-3269-21).
                        if on && contrast == .increased {
                            pill.strokeBorder(Color.primary.opacity(ShellMetrics.menuPillOutlineOpacity),
                                              lineWidth: ShellMetrics.menuPillOutline)
                        }
                    }
                    .contentShape(pill)
                }
                .buttonStyle(.plain)
                // The full label in every form (#3395): a short label or the glyph alone is still named in full.
                .accessibilityLabel(Text(catalog(tab.textKey)))
                // The Large Content Viewer shows the tab's full label and glyph, also where the menu shows the short
                // label or the glyph alone (CODEX-3397-4).
                .accessibilityShowsLargeContentViewer {
                    Label { Text(catalog(tab.textKey)) } icon: { Image(uiImage: Glyphs.image(tab)) }
                }
                .accessibilityIdentifier("shell-tab-\(tab.rawValue)")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}

/// A tab's label as the menu draws it, selected (semibold) or not, at `size` points.
struct TabLabel: View {
    let text: String
    let size: CGFloat
    let selected: Bool

    var body: some View {
        // One line, never wrapped (#3395, CODEX-3397-2): the shell's form gives each label a tab it fits.
        Text(text)
            .font(.system(size: size, weight: selected ? .semibold : .regular))
            .lineLimit(1)
    }
}

/// The menu's translucent surface: Liquid Glass on iOS 26 and later, the thin material before.
private struct TranslucentSurface<S: Shape>: ViewModifier {
    let shape: S

    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) {
            content.glassEffect(.regular, in: shape)
        } else {
            content.background(.ultraThinMaterial, in: shape)
        }
    }
}

/// The reserved strip (BA-2, BA-3): a box of the banner's size, directly above the menu at the menu's width (the menu
/// block's top padding is the gap); it stays empty (inert, the page showing through) while the banner loads, after it
/// failed and while it is hidden. The banner itself, the ad's creative, is opaque.
struct BannerStripView: View {
    let strip: Strip
    let banner: ShellBanner?
    let colors: ShellColors

    var body: some View {
        ZStack {
            if let banner, banner.shown {
                banner.content.accessibilityElement(children: .contain).accessibilityIdentifier("shell-banner")
            }
        }
        .frame(width: CGFloat(strip.width), height: CGFloat(strip.height))
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shell-banner-strip")
    }
}

/// The reserved strip's non-interactive area (BA-2, CODEX-3269-17, CODEX-3269-22): the window's width from the strip's
/// top down to the menu's surface, so the margins beside the ad and the gap below it. The page scrolls under it, so it
/// takes the touches there itself and does nothing with them, keeping a tap that misses the ad or a tab from the row
/// behind; the ad lies above it and keeps its own. A plain UIKit view: the window's hit test (SwiftUI's own, for the
/// hosting view) resolves the point to it. Shown only while a strip is reserved; hidden from VoiceOver, which reaches
/// the rows by navigation.
struct BannerStripGuard: UIViewRepresentable {
    final class GuardView: UIView {
        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .clear
            isUserInteractionEnabled = true
            isAccessibilityElement = false
            accessibilityIdentifier = "shell-banner-guard"
        }

        required init?(coder: NSCoder) { nil }

        // The touches end here: nothing is forwarded to the responders behind.
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {}
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {}
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {}
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {}
    }

    func makeUIView(context: Context) -> GuardView { GuardView() }
    func updateUIView(_ view: GuardView, context: Context) {}
}

extension View {
    /// A horizontal scroll view inside a page takes none of the shell's bottom content inset, which is for the page's
    /// own vertical scroll (`ShellFrame`'s `contentMargins`, #3261). On iOS 26 SwiftUI already leaves a nested scroll
    /// view's insets at zero (measured); this states the intent and `BottomAreaFitTests.BA_12_…` checks the insets.
    func withoutShellBottomInset() -> some View {
        contentMargins(.bottom, 0, for: .scrollContent).contentMargins(.bottom, 0, for: .scrollIndicators)
    }
}
