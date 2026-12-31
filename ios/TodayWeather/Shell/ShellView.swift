import SwiftUI
import TWDomain
import TWResources
import UIKit

/// What a tab shows in the shell: its header bar's title and buttons, and its page. IN-08 and later fill them; the
/// shell's own default shows the selected place's name over an empty page.
struct TabContent {
    var title: String = ""
    /// What precedes the title inside it (#3180: the current position's location glyph).
    var titleLeading: AnyView? = nil
    /// What follows the title inside it (IN-08: the loading spinner; #3180: the search button).
    var titleAccessory: AnyView? = nil
    /// The room the centered title leaves on each side for the bar's buttons (#3180: the weather pages' title with its
    /// search button gives way before the bell and share); 0 keeps the Cordova margins.
    var titleClearance: CGFloat = 0
    var actions: AnyView = AnyView(EmptyView())
    var page: AnyView = AnyView(Color.clear)
    /// What fills the header bar after the menu button instead of the title (IN-11: S02's search field and mode button,
    /// `ion-nav-title` with `p.title.search-header`).
    var titleView: AnyView? = nil
    /// Drawn over the whole shell under the popups (IN-11: `$ionicLoading` of S02).
    var overlay: AnyView? = nil
    /// The page is in a state that hides the banner (S02's editing, spec BA-6, #3261).
    var hidesBanner = false
}

extension EnvironmentValues {
    /// The shell's insets for a tab's page, which lies under the header bar (IN-11: S02 starts its list under it).
    @Entry var shellInsets: ShellInsets = .zero
    /// The side menu, a page over the tabs or a shell popup covers the tab.
    @Entry var shellTabCovered = false
    @Entry var weatherExternalCover: @MainActor () -> Bool = { false }
}

/// The insets of the Cordova iOS layout. The WebView starts under the status bar (`StatusBarOverlaysWebView` false),
/// so the status bar's height is outside it and the rest of the top safe area (5 pt on an iPhone with a Dynamic Island,
/// whose safe area is taller than its status bar) is the WebView's `env(safe-area-inset-top)`, which Ionic adds to the
/// header bar. The bottom and side insets are inside the WebView (`viewport-fit=cover`).
struct ShellInsets: Equatable {
    var statusBar: CGFloat
    var top: CGFloat
    var bottom: CGFloat
    var leading: CGFloat
    var trailing: CGFloat

    static let zero = ShellInsets(statusBar: 0, top: 0, bottom: 0, leading: 0, trailing: 0)

    /// Splits `safe.top` between the status bar and the extra safe area above it (Dynamic Island, portrait/landscape).
    static func from(_ safe: EdgeInsets, statusBarHeight: CGFloat?) -> ShellInsets {
        let bar = min(max(0, statusBarHeight ?? safe.top), safe.top)
        return ShellInsets(statusBar: bar, top: safe.top - bar, bottom: safe.bottom, leading: safe.leading,
                           trailing: safe.trailing)
    }

    /// From the window's safe area and its own scene's status bar height (0 while it is hidden, as in landscape on an iPhone).
    @MainActor static func live(_ safe: EdgeInsets, scene: UIWindowScene? = nil) -> ShellInsets {
        from(safe, statusBarHeight: scene?.statusBarManager?.statusBarFrame.height)
    }
}

/// Reports the hosting view's own `UIWindowScene` so insets read `statusBarManager` from the right window scene.
struct WindowSceneReader: UIViewRepresentable {
    let onScene: @MainActor (UIWindowScene?) -> Void

    final class Probe: UIView {
        var onScene: @MainActor (UIWindowScene?) -> Void = { _ in }
        private weak var last: UIWindowScene?
        private var hasReported = false

        override func didMoveToWindow() {
            super.didMoveToWindow()
            report()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            report()
        }

        private func report() {
            let scene = window?.windowScene
            guard !hasReported || scene !== last else { return }
            hasReported = true
            last = scene
            let onScene = self.onScene
            Task { @MainActor in onScene(scene) }
        }
    }

    func makeUIView(context: Context) -> Probe {
        let probe = Probe()
        probe.isUserInteractionEnabled = false
        probe.onScene = onScene
        return probe
    }

    func updateUIView(_ probe: Probe, context: Context) {
        probe.onScene = onScene
    }
}

@MainActor
@Observable
private final class WeatherDisplayFullScreen: FullScreenPresentationListener {
    private(set) var covered = false
    private var presentation: (any FullScreenPresentation)?

    func observe(_ next: (any FullScreenPresentation)?) {
        presentation?.removeListener(self)
        presentation = next
        covered = next?.presenting == true
        next?.addListener(self)
    }

    func presentationStarted() { covered = true }
    func presentationEnded() { covered = false }
}

/// The app's root (IN-07, #2956): the launch image until the Cordova migration has finished, then S01 while
/// `startVersion` asks for it, otherwise the shell.
struct RootView: View {
    let launch: AppLaunch
    /// This scene session's persistent identifier (App Open's presenter token, #3389): `SceneDelegate` supplies it
    /// immediately; `WindowSceneReader` falls back when hosted without it.
    var sceneToken: String? = nil
    @Environment(\.scenePhase) private var phase
    /// This window, for the one anchored banner (#3211): only the first open window shows it.
    @State private var window = UUID()
    @State private var scene: UIWindowScene?
    @State private var weatherFullScreen = WeatherDisplayFullScreen()

    var body: some View {
        let token = sceneToken ?? scene?.session.persistentIdentifier
        Group {
            if let shell = launch.shell {
                switch shell.screen {
                case .start:
                    // S01 (IN-10), created with the shell while the start gate holds.
                    if let start = launch.startPage { StartView(page: start) } else { SplashView() }
                case .tab: ShellView(model: shell, content: { launch.tabContent($0) },
                                     banner: Monetization.shared.shellBanner(for: window, scene: token),
                                     page: launch.pageView)
                    .environment(\.weatherExternalCover, {
                        weatherFullScreen.covered || Monetization.shared.bannerCovers > 0 || launch.pageScreen != nil
                    })
                }
            } else {
                SplashView()
            }
        }
        .background {
            if sceneToken == nil { WindowSceneReader { if let resolved = $0 { scene = resolved } } }
        }
        .onChange(of: phase, initial: true) { _, phase in
            if phase == .active { Monetization.shared.refreshEligibility() }
        }
        .onAppear { Monetization.shared.bannerWindowAppeared(window) }
        .onDisappear {
            Monetization.shared.bannerWindowDisappeared(window)
            weatherFullScreen.observe(nil)
        }
        .onChange(of: token, initial: true) { _, token in
            weatherFullScreen.observe(token.map { Monetization.shared.appOpen.presentation(for: $0) })
        }
        .task { launch.start(); Monetization.shared.uiStarted() }
    }
}

/// The launch image as the Cordova splash shows it after the launch screen, until the first view: the status bar white
/// with dark content (its state before the theme applies) over the image `Splash`, which fills the screen with aspect
/// fill (cordova-ios CDVLaunchScreen), as captured from the Cordova build (shell-<lang>-splash.png).
struct SplashView: View {
    @State private var scene: UIWindowScene?

    var body: some View {
        GeometryReader { geometry in
            SplashFrame(size: geometry.size, insets: .live(geometry.safeAreaInsets, scene: scene))
                .background(WindowSceneReader { scene = $0 })
                .ignoresSafeArea()
        }
        .statusBarStyle(lightContent: false)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("splash")
    }
}

/// `SplashView` for a window of `size` (without the safe area) and `insets`.
struct SplashFrame: View {
    let size: CGSize
    let insets: ShellInsets

    var body: some View {
        let width = size.width + insets.leading + insets.trailing
        let height = size.height + insets.statusBar + insets.top + insets.bottom
        // The image fills the whole screen (the splash view covers the window); the status bar's white background
        // covers its top.
        ZStack(alignment: .top) {
            Image("Splash").resizable().aspectRatio(contentMode: .fill)
                .frame(width: width, height: height).clipped()
            Color.white.frame(height: insets.statusBar)
        }
        .frame(width: width, height: height)
        .background(Color.white)
    }
}

/// Cordova used fixed CSS sizes in the forecast summary and navigation bars.
struct CordovaChromeTextSize: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size

    /// The text size the chrome is laid out at when the system's is `size`.
    static func chrome(_ size: DynamicTypeSize) -> DynamicTypeSize {
        size.isAccessibilitySize ? size : min(size, .large)
    }

    func body(content: Content) -> some View {
        content.environment(\.dynamicTypeSize, Self.chrome(size))
    }
}

/// The frame every screen shares (IN-07): the page of the selected tab under its header bar, the bottom area with the
/// rounded four-tab menu and the banner strip (#3261), the full-screen side menu and the popups. The status bar keeps
/// the theme's color (`applyIOSStatusBar`) above the page; the header bar keeps the side insets clear.
struct ShellView: View {
    let model: ShellModel
    /// The page of a tab; IN-08 and later give it. Nil (or nil for a tab): the shell's default.
    var content: ((ShellTab) -> TabContent?)? = nil
    /// The anchored banner of this window (#3211, #3261); nil: none, and the page extends to the menu.
    var banner: ShellBanner? = nil
    /// A page over the tabs and the menu, from the status bar down, in the given insets, the window's (IN-12's settings
    /// pages, IN-13's nationwide pages, S09); nil while none shows. While one shows the banner is hidden (#3383).
    var page: ((ShellInsets) -> AnyView?)? = nil
    @State private var scene: UIWindowScene?

    var body: some View {
        GeometryReader { geometry in
            ShellFrame(model: model, insets: .live(geometry.safeAreaInsets, scene: scene), content: content,
                       banner: banner, page: page)
                .background(WindowSceneReader { scene = $0 })
                .ignoresSafeArea()
        }
        // The shell reads the keyboard itself (BA-11): the page ends at its top, the bottom area stays under it.
        .ignoresSafeArea(.keyboard)
        .statusBarStyle(lightContent: ShellColors.of(model.theme, tab: model.selected).statusBarLightContent)
    }
}

/// The shell for given insets; `ShellView` gives the window's, the screenshot tests their own.
///
/// The shell owns the floating bottom stack (specs/issue-3246.md BA-1 to BA-12, `BottomArea`; AK, 2026-12-01,
/// reference: AdMob iOS app; AK, 2026-12-10): the page runs the window's whole height, and over it, from the bottom,
/// `BottomArea.menuBottomOffset(bottomInset:)` (21 pt on Face ID portrait, 8 pt on SE), the translucent rounded menu
/// and, while one is reserved, the opaque banner 4 pt above the menu. Each scrolling
/// page gets a bottom content and scroll-indicator inset of the stack's height (`contentMargins`), so its end scrolls
/// above the stack. The menu never moves; the strip is reserved at the adaptive banner's height for its width while the
/// banner wants it, the window keeps a 360 pt viewport with it (BA-7) and nothing hides it (the keyboard, S02's editing,
/// the side menu, popups, the loading overlay, and the sheets the banner reports as `covered`, BA-6); it is reserved or
/// released, changing that inset, only at a stable transition (`StripReservation`). A page over the tabs shows no banner
/// (#3383: the banner shows only with the four-tab menu) and has no strip of its own: no strip is drawn while it shows
/// and the banner hears that it is covered, but the page is no term of the tab's plan, so the tab's reservation
/// underneath follows the tab's own plan as it would without the page. With the keyboard up the page ends at its top
/// (BA-11).
///
/// BA-7 reads the menu block's measured height, and a measurement is a previous layout's: in the update in which the
/// text size or the menu's width changes, the body still has the height measured before. The measurement therefore
/// carries what it was measured with (`MenuMeasure`), and a body whose measurement is not its own decides nothing from
/// it: the reservation keeps what it has, the banner hears that no strip is laid out, and the strip drawn gets no
/// creative, so nothing is requested or shown for a slot the new layout may not have (CODEX-3387-3, CODEX-3387-7).
///
/// The body decides nothing about the strip itself. It gives its inputs to `StripDecision` through `ShellWindowProbe`,
/// which settles them after the update, in one call: what the banner hears and what the reservation is asked for do
/// not pass through further updates of this view (CODEX-3387-6).
struct ShellFrame: View {
    let model: ShellModel
    let insets: ShellInsets
    var content: ((ShellTab) -> TabContent?)? = nil
    var banner: ShellBanner? = nil
    var page: ((ShellInsets) -> AnyView?)? = nil
    /// The strip's reservation; hosted tests give their own to hold a touch.
    var reservation: StripReservation? = nil
    var injectedRegion: CGRect? = nil
    @State private var ownReservation = StripReservation()
    @State private var decision = StripDecision()
    /// The menu block's measured height (0: not laid out yet), with what that layout was made with.
    @State private var menu = MenuMeasure()
    /// The keyboard's height above the window's bottom edge (0: none).
    @State private var keyboard: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.legibilityWeight) private var legibilityWeight
    @Environment(\.displayScale) private var displayScale
    @Environment(\.locale) private var locale
    @Environment(\.tabLabelProbe) private var labelProbe

    /// What the menu block's height follows (BA-8): the text size and weight of its labels, their catalog, the width of
    /// the menu's surface, or of its two on a divided window, and the labels' form (#3395: full, short or none, which
    /// those and the screen's scale decide; the glyphs alone make the shortest menu) with the height of their line. The
    /// selected tab is none of them: every tab's label line has that height in either weight.
    struct MenuBasis: Equatable, Sendable {
        var textSize: DynamicTypeSize
        var bold: Bool
        var catalog: String
        var widths: [Double]
        var labels: TabLabelForm
        var line: Double

        /// The basis of a menu laid out at `textSize` (its labels take the chrome's size, `CordovaChromeTextSize`) and
        /// `legibilityWeight`, in `catalog`, at `placement`'s widths, with its labels in the form `labels` and line `line`.
        init(textSize: DynamicTypeSize, legibilityWeight: LegibilityWeight?, catalog: String,
             placement: FoldDivision.MenuPlacement, labels: TabLabelForm = .full, line: CGFloat = 0) {
            self.textSize = CordovaChromeTextSize.chrome(textSize)
            bold = legibilityWeight == .bold
            self.catalog = catalog
            self.labels = labels
            self.line = Double(line)
            widths = switch placement {
            case .single(let bounds): [bounds.upperBound - bounds.lowerBound]
            case .split(let first, let last): [first.upperBound - first.lowerBound, last.upperBound - last.lowerBound]
            }
        }
    }

    /// The menu block's height as a layout measured it, and what that layout was made with (nil: none yet).
    struct MenuMeasure: Equatable, Sendable {
        var height: CGFloat = 0
        var basis: MenuBasis?
    }

    var body: some View {
        GeometryReader { geometry in
            let division = ShellDivision(size: geometry.size, insets: insets,
                                         region: injectedRegion ?? ShellDivision.liveRegion(geometry))
            shell(size: geometry.size, division: division)
                .environment(\.shellDivision, division)
                .frame(width: geometry.size.width, height: geometry.size.height)
        }
    }

    private func shell(size: CGSize, division: ShellDivision) -> some View {
        var insets = self.insets
        insets.leading = division.x.firstPane.lowerBound
        insets.trailing = size.width - division.x.lastPane.upperBound
        insets.top = max(0, division.y.firstPane.lowerBound - insets.statusBar)
        insets.bottom = size.height - division.y.lastPane.upperBound
        let colors = ShellColors.of(model.theme, tab: model.selected)
        let catalog = Catalog(code: model.locale.catalog)
        let tab = content.flatMap { $0(model.selected) } ?? defaultContent(model.selected)
        let reservation = self.reservation ?? ownReservation
        // A page over the tabs covers the menu, so it shows no banner (#3383): it gets the window's insets, with no strip
        // space, from its first layout.
        let over = page.flatMap { $0(insets) }
        let tabCovered = model.menuOpen || over != nil || !model.popups.isEmpty
        // BA-6: what hides the banner in the tab's own plan, each term the shell's or the tab's: the keyboard (a tab
        // field's: no page over the tabs has a text field), the side menu, the popups the shell shows over everything (a
        // page's own popup is drawn inside the page and is not among them), the tab's loading overlay and editing, and
        // the sheet a tab presented (`ShellBanner.covered`: the share sheet). The user's action (a tap, the keyboard's
        // field) comes first, so the strip goes at its lift.
        let hidden = keyboard > 0 || model.menuOpen || !model.popups.isEmpty || tab.overlay != nil || tab.hidesBanner
            || banner?.covered == true
        // A page over the tabs is no term of that plan (#3383; AK, 2026-12-08): it has no strip of its own and does not
        // change the tab's underneath, whose reservation follows the tab's own plan as it would without the page, so the
        // tab's bottom inset and a tab read to its end do not move. The page changes what is drawn (no strip, no guard)
        // and what the banner hears: covered, so nothing is requested or shown.
        let covered = hidden || over != nil
        let window = WindowSize(width: size.width, height: size.height, topInset: insets.statusBar + insets.top,
                                bottomInset: insets.bottom, sideInsets: insets.leading + insets.trailing)
        // The menu's measured height is a previous layout's. `measured`: that layout was made with what this body gives
        // the menu, so its height is this layout's too; otherwise the measurement of this layout is still to come.
        // One form for the menu's labels (#3395): full while every label fits on one line in its tab, short while every
        // short one does, else the glyphs only; decided again with each body, so with the width, the text size, Bold
        // Text and the catalog.
        // The labels' widths and heights are SwiftUI's own, measured synchronously once per text/locale/scale basis and
        // cached by `TabLabelMeasures.Texts`, so the very first layout picks the exact form without truncation or
        // feedback loops (CODEX-3397-2, -3).
        let chrome = CordovaChromeTextSize.chrome(textSize)
        let layout = TabLabelMetrics.layout(catalog: catalog, textSize: chrome, bold: legibilityWeight == .bold,
                                            locale: locale, placement: division.x.menuPlacement, scale: displayScale,
                                            probe: labelProbe)
        let labels = layout.form
        labelProbe?.forms.append(labels)
        let basis = MenuBasis(textSize: textSize, legibilityWeight: legibilityWeight, catalog: catalog.code,
                              placement: division.x.menuPlacement, labels: labels, line: layout.line)
        let measured = menu.basis == basis
        // The menu block's height in this very layout (CODEX-3397-1): the measured one when it is this layout's, else
        // the one the labels' layout gives (every tab's height is fixed by the form and the label's line), so the page's
        // bottom inset, the strip's place and the notice follow a new form in the layout that draws it.
        let derived = TabLabelMetrics.menuBlock(layout)
        let menuBlock = measured ? menu.height : derived
        let stripWidth = division.x.bannerWidth()
        let bannerHeight = stripWidth > 0 ? banner?.height(stripWidth) ?? 0 : 0
        let strip = reservation.reserved
        // What this body gives the strip's decision (`StripDecision`), which settles after the update: the window's
        // slot (BA-7), what the banner hears, and the strip the reservation is asked for. The banner's `wanted` and
        // `shown` are read here so that a change of either gives a new body.
        let inputs = StripDecision.Inputs(window: window, menuBlock: Double(menuBlock), measured: measured, hidden: hidden,
                                          covered: covered, stripWidth: stripWidth, bannerHeight: bannerHeight, reserved: strip,
                                          wanted: banner?.wanted ?? false, shown: banner?.shown ?? false)
        let menuBottom = BottomArea.menuBottomOffset(bottomInset: insets.bottom)
        let below = BottomArea.height(menuBlock: menuBlock, banner: strip?.height, bottomInset: insets.bottom)
        labelProbe?.bodies.append(.init(form: labels, menuBlock: Double(menuBlock), below: Double(below), derived: Double(derived),
                                        measured: measured))
        // The page's bottom content inset: the stack, or none while the keyboard (over the stack) ends the page (BA-11).
        let contentInset = keyboard > 0 ? 0 : below
        return ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                colors.statusBar.color.frame(height: insets.statusBar)
                ZStack(alignment: .top) {
                    tab.page
                        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
                        .id(model.pageVisit)
                        .environment(\.shellInsets, insets)
                        // Content scrolls under the floating stack and ends above it (BA-12).
                        .contentMargins(.bottom, contentInset, for: .scrollContent)
                        .contentMargins(.bottom, contentInset, for: .scrollIndicators)
                        .accessibilityIdentifier("shell-page-\(model.selected.rawValue)")
                    HeaderBar(colors: colors, title: tab.title, titleLeading: tab.titleLeading, titleAccessory: tab.titleAccessory,
                              titleClearance: tab.titleClearance, titleView: tab.titleView,
                              insets: insets, onMenu: model.openMenu) { tab.actions }
                }
                .frame(minHeight: 0, maxHeight: .infinity)
                // The page: a page scrolled up must not draw over the status bar (IN-18), and with the keyboard up it ends
                // at the keyboard's top (BA-11).
                .clipped()
                .padding(.bottom, keyboard)
            }
            .environment(\.shellTabCovered, tabCovered)
            .accessibilityHidden(over != nil)
            // The floating menu at the bottom, above the home indicator; it never moves (BA-5).
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                MenuBlock(selected: model.selected, colors: colors, catalog: catalog, theme: model.theme, labels: labels,
                          line: layout.line, insets: insets, onTap: model.tapTab)
                    .modifier(CordovaChromeTextSize())
                    // The height with the inputs of the body that laid it out.
                    .onGeometryChange(for: MenuMeasure.self) { MenuMeasure(height: $0.size.height, basis: basis) } action: { menu = $0 }
                    .onPreferenceChange(TabLabelMeasures.Key.self) { measures in
                        MainActor.assumeIsolated {
                            guard let labelProbe else { return }
                            labelProbe.measures.form = measures.form
                            labelProbe.measures.visible = measures.visible
                            if let form = measures.form, labelProbe.firstDrawn == nil,
                               form == .none || measures.visible.count == ShellTab.allCases.count {
                                labelProbe.firstDrawn = TabLabelProbe.Drawn(form: form, visible: measures.visible)
                            }
                        }
                    }
                Color.clear.frame(height: menuBottom).allowsHitTesting(false)
            }
            .accessibilityHidden(over != nil)
            if let over { over }
            // The banner floats directly above the menu, at the menu's width. A page over the tabs has no menu, no banner
            // and no strip of its own: the tab's strip, reserved under it by the tab's own plan, is not drawn over it.
            if let strip, over == nil {
                VStack(spacing: 0) {
                    Spacer(minLength: 0)
                    ZStack(alignment: .top) {
                        // The strip's area, the margins beside the ad and the gap below it, takes the touches of what
                        // scrolls under it; the ad, above it, keeps its own (BA-2, CODEX-3269-17, CODEX-3269-22).
                        BannerStripGuard()
                            .padding(.leading, division.isBook ? division.x.lastPane.lowerBound : 0)
                            .frame(maxWidth: .infinity)
                            .frame(height: BottomArea.stripHeight(banner: strip.height) + BottomArea.menuTopPadding)
                            .accessibilityHidden(true)
                        let bounds = division.x.bannerBounds(width: strip.width)
                        // No creative in a strip of another width, nor from a body whose menu measurement is another
                        // layout's: its slot is not known yet (CODEX-3387-7).
                        BannerStripView(strip: strip, banner: measured && strip.width == stripWidth ? banner : nil, colors: colors)
                            .frame(width: CGFloat(strip.width))
                            .padding(.leading, bounds.lowerBound)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    Color.clear.frame(height: max(0, menuBlock - BottomArea.menuTopPadding) + menuBottom).allowsHitTesting(false)
                }
            }
            // The side menu covers the window under the status bar, whose color stays the tab's (Cordova does not change it).
            GeometryReader { area in
                SideMenu(model: model, catalog: catalog, insets: insets)
                    .offset(x: model.menuOpen ? 0 : -area.size.width)
                    .animation(.easeInOut(duration: 0.2), value: model.menuOpen)
                    .accessibilityHidden(!model.menuOpen)
            }
            .padding(.top, insets.statusBar)
            if let overlay = tab.overlay {
                overlay.padding(.top, insets.statusBar).environment(\.shellInsets, insets)
            }
            if let notice = model.notice {
                // The star's short notice (#3180), above the bottom area. A page over the tabs shows neither the menu nor a
                // strip (#3383): the notice sits above the page's own bottom inset there, whatever the tab's own plan does
                // with the tab's strip under the page (CODEX-3387-1).
                VStack {
                    Spacer()
                    Text(notice)
                        .font(.system(size: 15))
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(Capsule().fill(Color.black.opacity(0.8)))
                        .padding(.horizontal, 24)
                        .padding(.bottom, (over == nil ? below : insets.bottom) + 16)
                }
                .frame(maxWidth: .infinity)
                .padding(.leading, division.x.preferredPane(required: 282).lowerBound)
                .padding(.trailing, size.width - division.x.preferredPane(required: 282).upperBound)
                .allowsHitTesting(false)
                .accessibilityIdentifier("shell-notice")
                .transition(.opacity)
            }
            if let popup = model.popups.first {
                IonicPopupView(popup: popup, onTap: model.tapPopupButton, insets: insets).padding(.top, insets.statusBar)
            }
        }
        .background(CssColor(0xF5F5F5).color)
        // Behind the opaque shell background so SwiftUI's `ImageRenderer` never draws a UIViewRepresentable placeholder
        // over the tab content; `.id(model.pageVisit)` still resets the probe on tab switches and place changes (#3388).
        .background(TabScrollRestoreProbe(hasStrip: strip != nil, hidden: hidden, keyboardOpen: keyboard > 0,
                                          contentInset: contentInset, windowSize: size)
            .id(model.pageVisit)
            .allowsHitTesting(false)
            .accessibilityHidden(true))
        // The probe also carries this body's inputs to the strip's decision, settled after the update. The banner hears
        // of the strip this body lays out, not of a reservation made since: a new strip is reported from the body that
        // draws it, so a request waits for a strip that is on screen (BA-3, CODEX-3269-4). `reserved` alone does not say
        // that a strip is on screen: under a page over the tabs (#3383) the tab's strip stays reserved by the tab's own
        // plan and is reported with `covered` true while neither the strip nor its guard is drawn. What hears this
        // reads the two together, as `TwAds` does: nothing is requested or shown under a cover (CODEX-3387-2). The slot
        // is this body's, the current window's, also in the update that changes the window or closes a page: a strip
        // of another size is reported beside it and gets no request.
        .background(ShellWindowProbe(reservation: reservation, decision: decision, inputs: inputs,
                                     banner: banner, tabCovered: tabCovered) { height in
            if abs(height - keyboard) >= 0.5 { keyboard = height }
        })
    }

    /// The shell's own content: the selected place's name in the header bar of the weather and air tabs.
    private func defaultContent(_ tab: ShellTab) -> TabContent {
        guard tab != .search, let state = model.shownState() ?? model.holder.state, state.places.indices.contains(state.placeIndex) else {
            return TabContent()
        }
        let place = state.places[state.placeIndex]
        return TabContent(title: place.name ?? place.address ?? "")
    }
}

/// A header bar (`.bar.bar-header`, iOS): `env(safe-area-inset-top)` plus 44 pt, with a hairline at the bottom; inside,
/// 5 pt from the edges, the icon buttons at the left and right; the title (17 pt, medium, on a 44 pt line) centered
/// over the whole bar with 10 pt margins (the app's `.title { left: 0; right: 0 }`).
struct BarFrame<Leading: View, Trailing: View>: View {
    let colors: ShellColors
    let title: String
    var titleLeading: AnyView? = nil
    var titleAccessory: AnyView? = nil
    /// The room the title leaves on each side (`TabContent.titleClearance`); the Cordova margins when smaller.
    var titleClearance: CGFloat = 0
    /// Instead of the title: a view from 50 pt to 10 pt before the bar's end (S02's search header, IN-11).
    var titleView: AnyView? = nil
    let insets: ShellInsets
    let titleIdentifier: String
    var usesCordovaTitleSize = false
    /// How far WebKit puts the title below where SwiftUI centers it on the 44 pt line (measured: 1 pt in a tab's
    /// `ion-header-bar`, -1/3 pt in the menu's `header.bar`).
    var titleOffset: CGFloat = ShellMetrics.titleBaseline
    @ViewBuilder let leading: () -> Leading
    @ViewBuilder let trailing: () -> Trailing
    @Environment(\.dynamicTypeSize) private var dynamicType
    @Environment(\.shellDivision) private var division
    @ScaledMetric(relativeTo: .headline) private var titleSize = ShellMetrics.titleSize

    private var displayedTitleSize: CGFloat {
        usesCordovaTitleSize && !dynamicType.isAccessibilitySize ? min(titleSize, ShellMetrics.titleSize) : titleSize
    }

    var body: some View {
        let band = division?.x.titleBand(leadingReserved: max(titleView == nil ? 48 : 50, titleClearance))
        let start = band.map { max(0, $0.lowerBound - insets.leading) }
        let end = band.map { max(0, (division?.size.width ?? 0) - insets.trailing - $0.upperBound) }
        return ZStack(alignment: .top) {
            if let titleView {
                titleView
                    .frame(maxWidth: .infinity, minHeight: ShellMetrics.headerHeight, alignment: .topLeading)
                    .padding(.leading, start ?? 50).padding(.trailing, end ?? 10)
            } else {
                HStack(spacing: 0) {
                    if let titleLeading { titleLeading }
                    // The name gives way with an ellipsis; the glyph and the buttons beside it keep their size (#3180).
                    Text(title)
                        .font(.system(size: displayedTitleSize, weight: .medium))
                        .foregroundStyle(colors.headerText.color)
                        .outlined(colors.headerOutline)
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .layoutPriority(-1)
                        // On the name only: the glyph and buttons beside it keep their own identifiers (#3180).
                        .accessibilityIdentifier(titleIdentifier)
                    if let titleAccessory { titleAccessory }
                }
                    // WebKit puts the baseline of a 44 pt line 1 pt lower than SwiftUI centers the text (measured).
                    .offset(y: titleOffset)
                    .frame(maxWidth: .infinity, minHeight: ShellMetrics.headerHeight)
                    .padding(.leading, start ?? max(ShellMetrics.titleMargin, titleClearance))
                    .padding(.trailing, end ?? max(ShellMetrics.titleMargin, titleClearance))
            }
            HStack(alignment: .top, spacing: 0) {
                leading()
                Spacer(minLength: 0)
                trailing()
            }
            .padding(.horizontal, ShellMetrics.barPadding)
        }
        .padding(.top, insets.top)
        .padding(.leading, insets.leading)
        .padding(.trailing, insets.trailing)
        .frame(maxWidth: .infinity)
        .background(alignment: .bottom) {
            ZStack(alignment: .bottom) {
                colors.headerBar.color
                if let line = colors.headerLine { line.color.frame(height: ShellMetrics.hairline) }
            }
        }
    }
}

/// The header bar of a tab: the menu button (`ion-navicon`) at the left and the page's buttons at the right.
struct HeaderBar<Actions: View>: View {
    let colors: ShellColors
    let title: String
    var titleLeading: AnyView? = nil
    var titleAccessory: AnyView? = nil
    var titleClearance: CGFloat = 0
    var titleView: AnyView? = nil
    let insets: ShellInsets
    let onMenu: () -> Void
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        BarFrame(colors: colors, title: title, titleLeading: titleLeading, titleAccessory: titleAccessory,
                 titleClearance: titleClearance, titleView: titleView, insets: insets,
                 titleIdentifier: "shell-title", usesCordovaTitleSize: true) {
            BarButton(glyph: Glyphs.navicon, colors: colors, width: 40, action: onMenu)
                .accessibilityLabel("menu")
                .accessibilityIdentifier("shell-menu-button")
        } trailing: {
            HStack(alignment: .top, spacing: 0) { actions() }
        }
    }
}

/// An icon button of a header bar (`.bar .button.button-icon`): 5 pt below the bar's top, a 1 pt transparent border,
/// `padding` at the sides and a 32 pt Ionicons glyph on a 32 pt line, at 0.87 opacity as every `.button` in
/// ionic.app.scss. Glyphs keep their size with larger text, as the Cordova app's did.
struct BarButton: View {
    let glyph: String
    let colors: ShellColors
    /// The width inside the border (the measured button less 2 pt): the glyph is centered in it.
    var width: CGFloat
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(glyph)
                .font(Glyphs.ionicons(ShellMetrics.barGlyph))
                .foregroundStyle(colors.headerText.color)
                .outlined(colors.headerOutline)
                .frame(width: width, height: ShellMetrics.barGlyph)
                .padding(.horizontal, 1)
                .padding(.vertical, 1)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(0.87)
        .padding(.top, 5)
    }
}

/// The full-screen side menu (S06) over the WebView's area: the theme's header bar with the back arrow and the app's
/// name, then the rows in Cordova order. Plain rows (`.item`: 16 pt text on a 22 pt line with 16 pt padding) share
/// 1 pt borders; the analytics, ad privacy, policy and terms rows are blocks (`.item.button.button-block`: 47 pt, bold
/// 15 pt, 4 pt corners, at 0.87 opacity) 9 pt from the plain rows and 10 pt apart. The list scrolls.
struct SideMenu: View {
    let model: ShellModel
    let catalog: Catalog
    let insets: ShellInsets
    /// False: the rows at the top without a scroll view (the screenshot tests render it, as `HourlyChartFrame` does).
    var scrolls = true
    @ScaledMetric(relativeTo: .body) private var rowText = ShellMetrics.menuText
    @ScaledMetric(relativeTo: .body) private var rowLine = ShellMetrics.menuLine
    @ScaledMetric(relativeTo: .body) private var buttonText = ShellMetrics.menuButtonText

    var body: some View {
        let colors = ShellColors.menu(model.theme)
        let rows = MenuRows(model: model, catalog: catalog, colors: colors, rowText: rowText, rowLine: rowLine,
                            buttonText: buttonText)
            .padding(.leading, insets.leading).padding(.trailing, insets.trailing)
            .padding(.bottom, insets.bottom)
        VStack(spacing: 0) {
            BarFrame(colors: colors, title: catalog("LOC_TODAYWEATHER"), insets: insets, titleIdentifier: "shell-menu-title",
                     titleOffset: ShellMetrics.menuTitleBaseline) {
                BarButton(glyph: Glyphs.arrowBack, colors: colors, width: 32, action: model.closeMenu)
                    .accessibilityLabel("back")
                    .accessibilityIdentifier("shell-menu-back")
            } trailing: {
                EmptyView()
            }
            if scrolls {
                ScrollView { rows }.background(colors.menuList.color)
            } else {
                rows.frame(minHeight: 0, maxHeight: .infinity, alignment: .top).clipped()
            }
        }
        .background(colors.menuList.color)
        // `.menu { border-bottom: 1px solid #d2d2d2 }`: a line at the bottom of the panel.
        .overlay(alignment: .bottom) { CssColor(0xD2D2D2).color.frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("shell-menu")
    }
}

/// The rows of the side menu (`.list` in `ion-content.menu-content`).
struct MenuRows: View {
    let model: ShellModel
    let catalog: Catalog
    let colors: ShellColors
    let rowText: CGFloat
    let rowLine: CGFloat
    let buttonText: CGFloat

    var body: some View {
        let rows = model.menuRows
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.element) { index, row in
                if row.isButton {
                    Spacer().frame(height: index > 0 && rows[index - 1].isButton ? ShellMetrics.blockGap : ShellMetrics.blockMargin)
                    block(row)
                    // The block's bottom margin before an item, and after the last block, which ends the list (#2990).
                    if index + 1 == rows.count || !rows[index + 1].isButton {
                        Spacer().frame(height: ShellMetrics.blockMargin)
                    }
                } else {
                    item(row)
                    if index + 1 == rows.count || rows[index + 1].isButton {
                        colors.menuBorder.color.frame(height: 1)
                    }
                }
            }
        }
    }

    private func item(_ row: MenuRow) -> some View {
        Button { model.chooseMenuRow(row) } label: {
            VStack(spacing: 0) {
                colors.menuBorder.color.frame(height: 1)
                HStack(alignment: .center, spacing: 8) {
                    Text(catalog(row.textKey))
                        .font(.system(size: rowText))
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let value = model.menuValue(row) {
                        Text(valueText(value))
                            .font(.system(size: rowText))
                            .multilineTextAlignment(.trailing)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if row.chevron {
                        Text(Glyphs.chevronRight).font(Glyphs.ionicons(ShellMetrics.menuText))
                    }
                }
                .frame(minHeight: rowLine)
                .foregroundStyle(colors.menuText.color)
                .padding(.horizontal, ShellMetrics.itemPadding)
                .padding(.vertical, ShellMetrics.itemPadding)
                .background(colors.menuItem.color)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("shell-menu-\(row.rawValue)")
    }

    private func block(_ row: MenuRow) -> some View {
        Button { model.chooseMenuRow(row) } label: {
            Text(blockText(row))
                .font(.system(size: buttonText, weight: .bold))
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .foregroundStyle(colors.menuText.color)
                .padding(.horizontal, 12)
                .padding(.vertical, 2)
                .frame(maxWidth: .infinity, minHeight: ShellMetrics.blockHeight)
                .background(colors.menuItem.color)
                .clipShape(RoundedRectangle(cornerRadius: 4))
                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(colors.menuBorder.color, lineWidth: 1))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(0.87)
        .accessibilityIdentifier("shell-menu-\(row.rawValue)")
    }

    /// The analytics row shows whether analytics is on after a middle dot (이용 통계 · 켜짐 or · 꺼짐, the native texts of
    /// `LOC_ANALYTICS_CHOICE`, `LOC_ANALYTICS_ALLOWED` and `LOC_ANALYTICS_DISABLED`; IN-15 sets it from the stored choice,
    /// else the region's default).
    private func blockText(_ row: MenuRow) -> String {
        if row == .trackingPermission {
            return "\(catalog(row.textKey)) · \(catalog(model.trackingStatus == .authorized ? "LOC_TRACKING_ALLOWED" : "LOC_TRACKING_NOT_ALLOWED"))"
        }
        guard row == .analytics else { return catalog(row.textKey) }
        return "\(catalog(row.textKey)) · \(catalog(model.analyticsAllowed ? "LOC_ANALYTICS_ALLOWED" : "LOC_ANALYTICS_DISABLED"))"
    }

    private func valueText(_ value: ShellModel.MenuValue) -> String {
        switch value {
        case .key(let key): catalog(key)
        case .text(let text): text
        }
    }
}

/// An Ionic popup (`$ionicPopup.show`): the backdrop darkens the page (40 % black), a 250 pt popup in its middle,
/// white at 90 %: the title (15 pt, medium), the lines (14 pt) and the buttons side by side, each size at the default
/// text size and scaled with Dynamic Type (CODEX-IN07-1). Only its buttons close it.
struct IonicPopupView: View {
    let popup: Popup
    let onTap: (Int) -> Void
    /// False: the lines without a scroll view (the screenshot tests render it, as `SideMenu(scrolls: false)`).
    var scrolls = true
    var insets: ShellInsets = .zero
    @Environment(\.shellDivision) private var division
    @ScaledMetric(relativeTo: .headline) private var titleSize: CGFloat = 15
    @ScaledMetric(relativeTo: .body) private var lineSize: CGFloat = 14
    @ScaledMetric(relativeTo: .body) private var buttonSize: CGFloat = 15
    @ScaledMetric(relativeTo: .body) private var buttonHeight: CGFloat = 45

    var body: some View {
        ZStack {
            Color.black.opacity(0.4).contentShape(Rectangle()).onTapGesture {}
            Group {
                if scrolls {
                    GeometryReader { area in
                        ScrollView {
                            popupBody
                                .frame(maxWidth: .infinity)
                                .frame(minHeight: area.size.height)
                        }
                        .scrollBounceBehavior(.basedOnSize)
                    }
                } else {
                    popupBody
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(division?.overlayInsets(insets, preferredWidth: popup.preferredWidth)
                        ?? EdgeInsets(top: 0, leading: insets.leading, bottom: 0, trailing: insets.trailing))
        }
    }

    @ViewBuilder private var popupBody: some View {
        if let custom = popup.custom { custom } else { standard }
    }

    private var standard: some View {
            VStack(spacing: 0) {
                if !popup.title.isEmpty {
                    Text(popup.title).font(.system(size: titleSize, weight: .medium)).multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 10).padding(.top, 15)
                }
                // `.popup-head` keeps its 15 pt padding above and below an empty title (`$ionicPopup.alert` without one,
                // O13 of IN-14: 31 pt in the capture).
                Color(white: 0.933).frame(height: 1).padding(.top, popup.title.isEmpty ? 30 : 15)
                // WebKit lays the 14 px lines 18 pt apart (measured in the About capture, IN-12), more than the
                // system font's own line height.
                // Each line takes its whole 18 pt line box, the text centered in it, as in WebKit (IN-14: a three-line
                // popup was 4 px shorter than the Cordova one with the spacing between the lines only).
                let gap = max(0, lineSize * 18 / 14 - UIFont.systemFont(ofSize: lineSize).lineHeight)
                let lines = Text(Self.syllableBreaks(popup.lines.joined(separator: "\n"))).font(.system(size: lineSize))
                    .lineSpacing(gap)
                    .padding(.vertical, gap / 2)
                    // WebKit lays text out in 1/64 px units, so a line 0.01 pt wider than the box still fits (IN-14's
                    // English O06 fills its first line to 230.009 pt).
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 10).padding(.horizontal, 9.99)
                if scrolls {
                    ScrollView { lines }.fixedSize(horizontal: false, vertical: true)
                } else {
                    lines.fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 5) {
                    ForEach(Array(popup.buttons.enumerated()), id: \.offset) { index, button in
                        Button { onTap(index) } label: {
                            Text(button.text).font(.system(size: buttonSize, weight: .bold))
                                .multilineTextAlignment(.center)
                                .foregroundStyle(button.style == .standard ? CssColor(0x444444).color : .white)
                                .padding(.horizontal, 13)
                                .frame(maxWidth: .infinity, minHeight: buttonHeight)
                                .background(buttonColor(button.style))
                                .clipShape(RoundedRectangle(cornerRadius: 2))
                        }
                        .buttonStyle(.plain)
                        .opacity(0.87)
                        .accessibilityIdentifier("popup-button-\(index)")
                    }
                }
                .padding(10)
            }
            .foregroundStyle(.black)
            .frame(width: division?.popupWidth(popup.preferredWidth) ?? popup.preferredWidth)
            .background(Color.white.opacity(0.9))
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("popup")
    }

    /// WebKit breaks Korean text between any two syllables (the Cordova O01 capture wraps "위 / 해"), where CoreText
    /// keeps a Korean word whole: a zero-width space between two Hangul syllables gives the same break opportunities
    /// (IN-10). Nothing else changes.
    static func syllableBreaks(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        var previousHangul = false
        for scalar in text.unicodeScalars {
            let hangul = (0xAC00...0xD7A3).contains(scalar.value)
            if hangul && previousHangul { out.append("\u{200B}") }
            out.append(scalar)
            previousHangul = hangul
        }
        return String(out)
    }

    private func buttonColor(_ style: Popup.Button.Style) -> Color {
        switch style {
        case .positive: CssColor(0x387EF5).color
        case .dark: CssColor(0x444444).color
        case .standard: CssColor(0xF8F8F8).color
        }
    }
}

/// Sizes of the Cordova iOS shell in points (Ionic 1.3.5 with the app's SCSS), measured in the captures
/// (TodayWeatherTests/ShellReference/shell-<lang>-<theme>.json).
enum ShellMetrics {
    static let headerHeight: CGFloat = 44
    static let barPadding: CGFloat = 5
    static let barGlyph: CGFloat = 32
    static let titleSize: CGFloat = 17
    static let titleMargin: CGFloat = 10
    static let titleBaseline: CGFloat = 1
    static let menuTitleBaseline: CGFloat = -1.0 / 3
    /// Ionic draws a 1 px border as the half of a 1 pt strip; WebKit paints it on two device rows at 3x (2/3 pt).
    static let hairline: CGFloat = 2.0 / 3
    // The rounded tab menu (#3261, the Android `TabMenu` of #3259).
    /// A tab's least width and height (BA-8: at least 44 × 44 pt; 48 as on Android).
    static let menuTarget: CGFloat = 48
    static let menuGlyph: CGFloat = 24
    static let menuLabel: CGFloat = 11
    static let menuLabelLine: CGFloat = 14
    /// The surface's padding around the tabs, the space between them and the corner radii (the selected pill is
    /// concentric with the surface).
    static let menuInset: CGFloat = 4
    static let menuTabSpacing: CGFloat = 2
    /// A tab's padding around its glyph and label, at each side.
    static let menuTabPadding: CGFloat = 4
    static let menuRadius: CGFloat = 28
    static let menuTabRadius: CGFloat = 24
    /// The banner strip is requested at the same width (`BottomArea.stripWidth`, CODEX-3269-16).
    static let menuMaxWidth = CGFloat(BottomArea.menuMaxWidth)
    /// The selected pill's fill and the surface's outline over the translucent surface (the primary color at these opacities).
    static let menuPillOpacity: Double = 0.1
    static let menuOutlineOpacity: Double = 0.12
    /// The selected pill's outline with Increase Contrast (CODEX-3269-21): at least 3:1 against the surface.
    static let menuPillOutlineOpacity: Double = 0.6
    static let menuPillOutline: CGFloat = 1.5
    static let menuText: CGFloat = 16
    static let menuLine: CGFloat = 22
    static let menuButtonText: CGFloat = 15
    static let itemPadding: CGFloat = 16
    static let blockHeight: CGFloat = 47
    static let blockGap: CGFloat = 10
    static let blockMargin: CGFloat = 9
}

extension View {
    /// The photo theme's outline (`text-shadow` of four 0.5 pt diagonal shadows) when `color` is set.
    @ViewBuilder func outlined(_ color: CssColor?) -> some View {
        if let color {
            self.shadow(color: color.color, radius: 0, x: -0.5, y: -0.5).shadow(color: color.color, radius: 0, x: 0.5, y: -0.5)
                .shadow(color: color.color, radius: 0, x: -0.5, y: 0.5).shadow(color: color.color, radius: 0, x: 0.5, y: 0.5)
        } else {
            self
        }
    }
}
