package net.wizardfactory.todayweather.ui.shell

import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.focus.focusProperties
import androidx.compose.foundation.focusGroup
import androidx.compose.runtime.Stable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.TraversableNode
import androidx.compose.ui.node.traverseDescendants
import androidx.compose.ui.platform.InspectorInfo
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.absolutePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.systemBarsIgnoringVisibility
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshDefaults
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.sp
import kotlin.math.max
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.offset
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.platform.LocalConfiguration
import net.wizardfactory.todayweather.core.domain.shell.BottomArea
import net.wizardfactory.todayweather.core.domain.shell.Strip
import net.wizardfactory.todayweather.core.domain.shell.ShellCapabilities
import net.wizardfactory.todayweather.core.domain.shell.StripPlan
import net.wizardfactory.todayweather.core.domain.shell.WindowSize
import net.wizardfactory.todayweather.core.domain.shell.LabelWidths
import net.wizardfactory.todayweather.core.domain.shell.TabLabelForm
import net.wizardfactory.todayweather.core.domain.shell.TabLabels
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.runtime.Immutable
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.offset

/** Rows of the side menu in Cordova order (the side menu list of client/www/index.html); [krOnly] rows need region KR. */
enum class MenuRow(val textKey: Int, val krOnly: Boolean = false, val chevron: Boolean = false, val button: Boolean = false) {
    SPECIAL_WEATHER(R.string.LOC_TYPE_SPECIAL_WEATHER, krOnly = true, chevron = true),
    NATIONAL_WEATHER(R.string.LOC_NATIONAL_WEATHER, krOnly = true, chevron = true),
    NATIONAL_AIR(R.string.LOC_NATIONAL_AIR, krOnly = true, chevron = true),
    NULLSCHOOL_WIND(R.string.regional_wind_map),
    OFFICIAL_WARNINGS(R.string.regional_official_warnings),
    UNITS(R.string.LOC_UNITS),
    STARTUP_PAGE(R.string.LOC_STARTUP_PAGE),
    REFRESH_INTERVAL(R.string.LOC_REFRESH_INTERVAL),
    THEME(R.string.LOC_THEME_SETTING),
    SEND_FEEDBACK(R.string.LOC_SEND_FEEDBACK),
    RATE(R.string.LOC_RATE_THIS_APP),
    VERSION(R.string.LOC_VERSION),
    ABOUT(R.string.LOC_ABOUT),
    // Privacy rows sit at the end of the menu, as in Cordova since #2990.
    ANALYTICS(R.string.analytics_label, button = true),
    AD_PRIVACY(R.string.LOC_AD_PRIVACY_CHOICES, button = true),
    PRIVACY_POLICY(R.string.LOC_PRIVACY_POLICY, button = true),
    TERMS(R.string.LOC_TERMS, button = true),
}

/** What the shell shows and how it reacts; screens (AN-08 and later) fill the tab pages and menu actions. */
class ShellState(
    val theme: Theme,
    val region: String?,
    val startupTab: Tab,
    val version: String,
    /** Values shown at the right of the startup page, refresh interval and theme rows. */
    val menuValues: Map<MenuRow, String> = emptyMap(),
    val viewedCountry: String? = null,
) {
    val capabilities = ShellCapabilities(region)
}

object ShellTags {
    const val MENU_BUTTON = "shell-menu-button"
    const val MENU = "shell-menu"
    const val MENU_BACK = "shell-menu-back"
    const val EXIT_DIALOG = "shell-exit-dialog"
    const val REFRESHING = "shell-refreshing"
    /** The banner while it shows, inside its strip. */
    const val BANNER = "shell-banner"
    /**
     * The reserved banner strip above the tab bar (#3270, #3392): the window's inner width from the banner's top down to
     * the bar, so the gap below the ad, which takes its touches itself.
     */
    const val BANNER_STRIP = "shell-banner-strip"
    /** The banner's box at the strip's top: placed only by a strip layout pass that keeps BA-7 and its plan (CODEX-3396-9). */
    const val BANNER_BOX = "shell-banner-box"
    /** The menu block: the full-width tab bar above the navigation bar (#3392). */
    const val BOTTOM_MENU = "shell-bottom-menu"
    /** The box of the selected page's content, its viewport: it ends at the stack's top (BA-10). */
    const val PAGE_VIEWPORT = "shell-page-viewport"
    /** The tab bar's four tabs on its opaque surface. */
    const val TAB_MENU = "shell-tab-menu"
    fun tab(tab: Tab) = "shell-tab-${tab.state}"
    fun page(tab: Tab) = "shell-page-${tab.state}"
    fun row(row: MenuRow) = "shell-menu-${row.name.lowercase()}"
}

/**
 * The selected tab and the side menu: the tab bar changes the tab, and so can a page (S03's air cells open the Air tab,
 * S05's weather opens S03); the menu button opens the menu, and the rows that leave it close it (`toggleLeft`).
 */
class ShellNavigation(initial: Tab, menuOpen: Boolean = false) {
    var selected: Tab by mutableStateOf(initial)
    var menuOpen: Boolean by mutableStateOf(menuOpen)

    companion object {
        /** The tab and the menu; a state saved before the menu was kept (the tab's name alone) or with a tab no longer there restores what it can. */
        val Saver: Saver<ShellNavigation, Any> = Saver(save = { listOf(it.selected.name, it.menuOpen) }, restore = { saved ->
            val (tab, menu) = when (saved) {
                is String -> saved to false
                is List<*> -> saved.getOrNull(0) to (saved.getOrNull(1) == true)
                else -> null to false
            }
            Tab.entries.firstOrNull { it.name == tab }?.let { ShellNavigation(it, menu) }
        })
    }
}

/** The selection, kept across configuration changes and process restores like the shell's other state. */
@Composable
fun rememberShellNavigation(startup: Tab): ShellNavigation = rememberSaveable(saver = ShellNavigation.Saver) { ShellNavigation(startup) }

/**
 * What a tab shows: its page, and in the header bar its title with what stands before it (the weather pages' location
 * glyph), what follows it (their search button) and its buttons. [scrolled] is the page's scroll in dp: the photo theme's bar darkens with it.
 */
class TabContent(
    val title: String = "",
    /** Loading state of a page that supports pull-to-refresh. */
    val refreshing: Boolean? = null,
    /** A header of the tab's own in place of the title bar (S02's search field), given the colors and the menu's opener. */
    val header: (@Composable (ShellColors, () -> Unit) -> Unit)? = null,
    val beforeTitle: @Composable RowScope.(ShellColors) -> Unit = {},
    val afterTitle: @Composable RowScope.(ShellColors) -> Unit = {},
    val actions: @Composable RowScope.(ShellColors) -> Unit = {},
    val scrolled: () -> Float = { 0f },
    /** Tab-owned modal state, drawn over the whole WebView area, including header and tabs. */
    val popups: @Composable BoxScope.() -> Unit = {},
    /** The page is in a state that hides the banner (S02's editing, spec BA-6). */
    val hidesBanner: Boolean = false,
    val page: @Composable BoxScope.(ShellColors) -> Unit = {},
)

/**
 * The frame every screen shares (gate of AN-07, #2886): the page of the selected tab under its header bar, the
 * bottom stack with the full-width tab bar and the banner (#3270, #3392), the full-screen side menu and the exit
 * confirmation. Android back closes the menu, then a dialog, and on a main tab asks before leaving ([onExit]).
 * [content] gives the selected tab's page and bar; it is composed while its tab is selected, so a page starts afresh
 * each time. [overlay], while not null, shows a page over the tab page and the menu (the settings pages, #2891): the
 * tab stays as it was under it, as the Cordova tabs stayed cached under a page outside them. [popups] shows the app's
 * own popups.
 *
 * The shell owns the bottom stack (specs/issue-3246.md BA-1 to BA-12, [BottomArea]; #3270, AK 2026-12-02, design E: a
 * fixed space for the banner, as AdMob's banner guidance asks; #3392, AK 2026-12-09: a full-width tab bar, as YouTube
 * Android). From the bottom lie the navigation bar's inset (counted once; with gesture navigation the bar's color runs
 * under it), the opaque tab bar across the window's inner width and, while one is reserved, the [banner] at that width
 * above the bar with a 4 dp non-interactive gap. Each page's viewport ends at the stack's top (its box padded by the
 * stack's height, [ShellTags.PAGE_VIEWPORT]): nothing of the page lies under the banner or the bar, and the gap shows the
 * page's background. The bar's hairline on its top edge is the one line while it shows (CODEX-3393-2). The bar never
 * moves. The stack's lengths are the layout's whole pixels, the strip's included ([BottomArea.stripPx]), so BA-7 counts
 * the viewport on screen (CODEX-3393-3).
 * The strip is reserved at the adaptive banner's height for its width while the banner wants it, the window keeps a
 * 360 dp viewport with it (BA-7) and nothing hides it (the keyboard, S02's editing, the side menu, the exit question,
 * every [CoverBanner] dialog, BA-6; a page over the tabs does not, below); it is reserved or released, changing that
 * padding, only at a stable transition ([StripReservation]), so a fill or a failure never moves anything (BA-5). With the
 * keyboard up the page ends at its top (BA-11).
 *
 * The banner shows only where the menu shows (AK, 2026-12-08, #3383): a page over the tabs ([overlay]) covers the menu,
 * so it hides the banner whatever page it is and however it opened (a menu row, a bell, a link, a restored state). It
 * ends at the navigation bar's inset and never has a strip under it. The shell knows the page from [overlay] itself
 * (null: none), which the app's page routes decide: the composition that first draws the page, the same one in which a
 * menu row's change closes the menu, has no banner view or strip and tells the banner it is covered before that frame
 * shows it, so from the page's first frame and while it shows no request is made, a page restored at launch included.
 * Before that composition the banner still holds the tab's state: after the route changes, a decision `TwAds` makes
 * from outside the shell (App Open's end, `resumeAfter` on a warm return by a link) can start a request with the tab's
 * strip, as on the base and within BA-6 (CODEX-3386-20). The
 * page does not change the tab's strip underneath (CODEX-3386-7 to -16): the strip's plan is the tab's own, which the
 * page and the dialogs in it do not affect while what hides the banner on the tabs (the keyboard, the app's and the
 * tab's dialogs, the side menu, the exit question, S02's editing) keeps hiding it as without the page, so while the page
 * shows the tab's reservation follows that plan under BA-5 exactly as without the page. An unchanged plan changes nothing, so the tab is found as it was
 * left; a new window's plan applies at its stable transition, under the page or after it, as without one. The page has
 * no exit animation: in the first frame after the close the tab shows with its reserved strip and its viewport, and its
 * loaded banner shows in it with no new request.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TodayWeatherShell(
    state: ShellState,
    onRefresh: (Tab) -> Unit,
    onMenuRow: (MenuRow) -> Unit,
    onExit: () -> Unit,
    /** The anchored banner; null: none, and the page's content padding covers the menu only. */
    banner: ShellBanner? = null,
    navigation: ShellNavigation = rememberShellNavigation(state.startupTab),
    /** A tab the user selected on the tab bar. */
    onSelect: (Tab) -> Unit = {},
    /** A tap on a tab before the shell handles it: true when the app took it (the start choice O02). */
    onTabTap: (Tab) -> Boolean = { false },
    onTabBack: (() -> Unit)? = null,
    /** The page over the tabs; null: none. Its presence, known as it is composed, covers the menu and the banner. */
    overlay: (@Composable BoxScope.() -> Unit)? = null,
    popups: @Composable BoxScope.() -> Unit = {},
    content: @Composable (Tab) -> TabContent = { TabContent() },
) {
    val tabs = state.capabilities.visibleTabs
    val selected = navigation.selected.takeIf { it in tabs } ?: Tab.HOURLY
    LaunchedEffect(navigation, tabs) {
        if (navigation.selected !in tabs) navigation.selected = Tab.HOURLY
    }
    val menuOpen = navigation.menuOpen
    var exitAsked by rememberSaveable { mutableStateOf(false) }
    val colors = ShellColors.of(state.theme, selected)

    BackHandler(enabled = menuOpen) { navigation.menuOpen = false }
    BackHandler(enabled = !menuOpen && !exitAsked) {
        if (onTabBack != null) onTabBack() else exitAsked = true
    }

    val covers = remember { BannerCovers() }
    val reservation = rememberStripReservation()
    // The presentation of an App Open ad over this shell's activity reaches the reservation as it starts and ends, at once
    // (#3297, CODEX-3348-21); a shell created under it (a recreation) starts from its state now.
    val presentation = banner?.presentation
    DisposableEffect(reservation, presentation) {
        presentation?.addListener(reservation)
        if (presentation?.presenting == true) reservation.presentationOngoing()
        onDispose { presentation?.removeListener(reservation) }
    }
    val density = LocalDensity.current
    var windowPx by remember { mutableStateOf(IntSize.Zero) }
    fun Int.dp() = this / density.density
    // The system bars the whole layout uses, the side menu's too (#3297): ignoring their visibility, so a full-screen ad
    // that hides them changes nothing, and for a recreated activity's first frame those from before.
    val bars = rememberShellBars()
    // The tab bar's labels measured for this composition (#3395). The bar's form and height follow from the width each
    // layout pass gives it ([TabBarMetrics.at]); the drawn stack (the bar, the strip's place, the page's viewport, the
    // hairline) takes them from its own constraints in that pass, so it is the bar drawn in the same frame (CODEX-3396-5).
    val tabBar = rememberTabBarMetrics(tabs)
    // The bar's height as the last layout measured it, for the composition's plan (BA-7) and the reservation, which read it
    // a frame late as they read the window (see the stack's layout below).
    var menuBlockPx by remember { mutableIntStateOf(0) }
    val window = WindowSize(windowPx.width.dp(), windowPx.height.dp(), bars.top.dp(), bars.bottom.dp(), (bars.left + bars.right).dp())
    // Compose's keyboard insets, or the window's where Compose does not report them (API 24 to 29).
    val windowKeyboard = rememberWindowKeyboardPx()
    val imeVisible = rememberKeyboardOpen()
    val imePx = maxOf(WindowInsets.ime.getBottom(density), windowKeyboard)
    val imeDp = imePx.dp()
    val strip = reservation.reserved
    val latestBanner by rememberUpdatedState(banner)
    DisposableEffect(reservation) { onDispose { latestBanner?.place?.invoke(null, null, false) } }

    val modalFocus = remember { ModalFocusStack() }

    CompositionLocalProvider(LocalBannerCovers provides covers, LocalModalFocus provides modalFocus) {
    Box(Modifier.fillMaxSize().background(colors.page)
        .modalFocusRoot(modalFocus)
        // Test tags as resource IDs for UiAutomator: the baseline profile journeys find tabs and pages in any language
        // (#3224). Semantics only; nothing is laid out or drawn differently.
        .semantics { testTagsAsResourceId = true }
        .onSizeChanged { windowPx = it }
        .observeTouches(reservation)) {
        val tab = content(selected)
        // A page over the tabs shows: known from the state that composes it, in the composition that first draws it and
        // with the same change that closes the menu for it (CODEX-3386-1, -2). The state is for readers outside composition.
        val overTabs = overlay != null
        val overTabsNow = rememberUpdatedState(overTabs)
        // BA-6: what hides the banner on the tabs; the user's action (a tap, the keyboard's field) comes first, so the strip
        // goes at its lift. It is the tab's own plan's input, the same under a page over the tabs as without one (#3383,
        // CODEX-3386-7 to -16): a page and the covers composed inside it are no input of it (BannerCovers). The keyboard is:
        // no page over the tabs has a text field (the app's fields are S02's search and the start page's), so a keyboard up
        // while a page shows is the tab's, going down once the page has taken the focus, as it would without the page. A
        // page with a field of its own would need the keyboard told apart by the field that has the focus; none needs it.
        val tabHidden = imeVisible || navigation.menuOpen || exitAsked || covers.any || tab.hidesBanner
        // What the banner hears besides the covers, which it reads as it is told (StripReport): a page over the tabs covers
        // the menu, where alone the banner shows (#3383).
        val hiddenBesidesCovers = imeVisible || navigation.menuOpen || exitAsked || tab.hidesBanner || overTabs
        val stripWidth = BottomArea.stripWidthDp(window, density.density)
        // The Ads SDK sizes the anchored adaptive banner from the width and the window's or display's height: a new height
        // at the same width asks again (CODEX-3271-3).
        val configuration = LocalConfiguration.current
        val bannerHeight = remember(stripWidth, banner != null, windowPx.height, configuration.screenHeightDp, configuration.orientation) {
            if (banner != null && stripWidth > 0) banner.heightDp(stripWidth) else 0
        }
        val menuBlock = menuBlockPx.dp()
        // The tab's strip follows the tab's own plan, as without a page over the tabs.
        val plan = if (banner == null) StripPlan(null, null)
        else BottomArea.plan(window, menuBlock, { bannerHeight }, wanted = banner.wanted, hidden = tabHidden, density = density.density)
        // Nothing is planned before the window and the menu are measured: a restored strip stays until then.
        val measured = windowPx != IntSize.Zero && menuBlockPx > 0
        // What the layout had measured when this composition planned, in the terms the strip's own layout sees: the bar's
        // width, the area under the status bar and the bar's height (the menu block).
        val plannedLayout = if (!measured) null else StripLayoutPlan(windowPx.width - bars.left - bars.right, windowPx.height - bars.top, menuBlockPx)
        val report = remember(reservation) { StripReport(reservation, covers) }
        SideEffect {
            report.banner = banner
            report.slot = plan.slot
            report.planned = plannedLayout
            report.hiddenBesidesCovers = hiddenBesidesCovers
            if (measured) {
                // App Open's hold only hides the banner's view (TwAds), so its strip stays planned and reserved, empty; while
                // the ad is presented over this window nothing is reserved or released (#3297 design F, BA-4, BA-5). A page
                // over the tabs changes nothing here: the plan is the tab's (tabHidden), and the page itself shows no strip
                // (BannerStripBox, OverlayHost; #3383).
                reservation.target(plan.target, Triple(window, menuBlockPx, bannerHeight))
                // The banner hears of a strip only from the layout pass that places it (BannerStripBox), so a request waits
                // for a strip on screen (BA-3, CODEX-3271-2, -3396-9); this plan only keeps or drops that grant, and a
                // release needs no layout and is heard at once.
                report.send()
            }
        }
        // The stack over the page (BA-10): the tab bar, the reserved strip (not the fill) and the inset, in pixels, for a bar
        // [barPx] high. The page's viewport ends above it, less what the keyboard covers (BA-11). The layout passes the
        // bar's height for its own width ([TabBarMetrics.at]), so the viewport, the strip and the hairline are placed
        // around the bar drawn in the same pass (CODEX-3396-5). BA-7's plan and the reservation above read the bar's
        // height a frame late (menuBlockPx), as they read the window: they decide whether a strip is reserved, which
        // changes only at a stable transition (BA-5). Whether the banner may show is the strip's own layout pass's
        // (BannerStripBox, CODEX-3396-7): a pass that leaves the viewport under 360 dp with the strip, or is not the one the
        // plan was made for, draws no creative and withdraws the banner's report at once, so nothing shows or is
        // requested until a laid-out strip matching a plan is reported again.
        fun stackPx(barPx: Int) = BottomArea.heightPx(barPx / density.density, strip?.heightDp, window.bottomInsetDp, density.density)
        fun contentPaddingPx(barPx: Int) = maxOf(0, stackPx(barPx) - imePx)
        // A reserved strip shrinks the viewport: the node with the accessibility focus, shown whole until now, stays shown
        // (PageViewport.prepare / PageViewport.commit); Compose keeps the input-focused child in view itself.
        val viewport = remember { PageViewport() }
        val view = LocalView.current
        // A page over the tabs ends at the navigation inset's top: it never has a strip under it (BA-6, #3383; OverlayHost).
        val overBottom = window.bottomInsetDp
        val shellFocus = remember(viewport) { ShellFocus(viewport) }
        val focusManager = LocalFocusManager.current
        val inputMode = LocalInputModeManager.current
        val currentFocusManager by rememberUpdatedState(focusManager)
        val currentInputMode by rememberUpdatedState(inputMode)
        LaunchedEffect(shellFocus, navigation, overTabsNow, modalFocus) {
            snapshotFlow { Triple(navigation.menuOpen, overTabsNow.value, modalFocus.top) }
                .collect { (menu, over, modal) ->
                    when {
                        modal != null && !modal.inOverlay ->
                            shellFocus.enterModal(modal, modalFocus, currentFocusManager, currentInputMode.inputMode, menu, over)
                        menu -> shellFocus.resumeMenuIfFromModal(currentFocusManager, currentInputMode.inputMode)
                        modal != null ->
                            shellFocus.enterModal(modal, modalFocus, currentFocusManager, currentInputMode.inputMode, menuOpen = false, overlayShown = over)
                        over -> shellFocus.enterOrResumeOverlay(currentFocusManager, currentInputMode.inputMode)
                        else -> if (!navigation.menuOpen && !overTabsNow.value && !modalFocus.hasAny) {
                            shellFocus.exitCover(currentFocusManager, currentInputMode.inputMode)
                        }
                    }
                }
        }

        Column(Modifier.fillMaxSize()) {
            Spacer(Modifier.fillMaxWidth().height(window.topInsetDp.dp).background(ShellColors.statusBar))
            Box(Modifier.fillMaxWidth().weight(1f).absolutePadding(left = bars.left.dp().dp, right = bars.right.dp().dp)
                .consumeWindowInsets(WindowInsets.sides).nestedScroll(reservation.scrolls)) {
                // Both the tab page/header and MenuBlock belong to the tab layer (#3276): covered by an overlay,
                // the side menu, or a modal popup, the whole layer rejects keyboard focus entry and covered activation.
                Box(
                    Modifier
                        .fillMaxSize()
                        .focusRequester(shellFocus.tabs)
                        .blockCoveredFocus { overTabsNow.value || navigation.menuOpen || modalFocus.hasAny },
                ) {
                    // The page's box runs down to the window's bottom, or with the keyboard up to the keyboard's top (BA-11);
                    // the stack stays where it is, under the keyboard. Below the viewport it shows the page's background.
                    Box(Modifier.fillMaxSize().padding(bottom = imeDp.dp).background(colors.page).testTag(ShellTags.page(selected))) {
                        // The page's viewport ends at the stack's top (BA-10): nothing of the page lies under the banner or the menu.
                        // Its padding is laid out with the bar's height for the width the bar has in the same pass; the
                        // viewport prepares the adjustment during measure (before child clipping) and commits it only at
                        // placement (PageViewport.prepare / PageViewport.commit).
                        Box(Modifier.fillMaxSize().bottomPadding(
                            bottomPx = { widthPx, heightPx ->
                                val padding = contentPaddingPx(tabBar.at(widthPx).heightPx)
                                // CoverBanner() registers in DisposableEffect after composition, so reading covers live
                                // during measure and placement prevents a cover opening on the same frame as a shrink from
                                // scrolling its page (CODEX-3396-14).
                                padding to viewport.prepare(
                                    view,
                                    width = widthPx.toFloat(),
                                    height = heightPx.toFloat(),
                                    tab = padding.toFloat(),
                                    over = overBottom * density.density,
                                    ime = imePx.toFloat(),
                                    hasStrip = strip != null,
                                    tabHidden = tabHidden,
                                    overTabs = overTabs,
                                    dialog = { covers.any || covers.inPage || exitAsked },
                                )
                            },
                            onPlace = viewport::commit,
                        ).onPlaced(viewport::placed).testTag(ShellTags.PAGE_VIEWPORT)) {
                            ScrollLayer(viewport, PageViewport.TAB_LAYER) { RefreshablePage(tab, colors) { onRefresh(selected) } }
                        }
                        val header = tab.header
                        if (header != null) {
                            header(colors) { navigation.menuOpen = true }
                        } else {
                            HeaderBar(colors, tab.title, onMenu = { navigation.menuOpen = true }, beforeTitle = { tab.beforeTitle(this, colors) },
                                afterTitle = { tab.afterTitle(this, colors) },
                                scrolled = if (state.theme == Theme.PHOTO) tab.scrolled else ({ 0f })) { tab.actions(this, colors) }
                        }
                    }
                    // The tab bar above the navigation bar; it never moves (BA-5). Its top edge has the one hairline while
                    // it shows, with the banner's strip above it or the page (CODEX-3393-2). With gesture navigation its
                    // color runs under the navigation bar's inset, whose handle takes no touches; three-button navigation
                    // keeps its own bar (#3392).
                    // While a page over the tabs covers it, the menu is out of the accessibility tree (CODEX-3271-38);
                    // the enclosing tab-layer focusGroup blocks keyboard focus when covered (#3276).
                    MenuBlock(selected, tabs, colors, overTabs, shellFocus.selectedTab,
                        under = if (bars.gestures) window.bottomInsetDp.dp else 0.dp, metrics = tabBar, modifier = Modifier.align(Alignment.BottomCenter)
                        .padding(bottom = window.bottomInsetDp.dp).onSizeChanged { menuBlockPx = it.height }) { tab ->
                        if (!onTabTap(tab) && tab != selected) {
                            navigation.selected = tab
                            onSelect(tab)
                        }
                    }
                }
                // The banner lies above the bar, at its width, with the gap between. A page over the tabs covers the menu, so
                // from the composition that first draws the page the banner and its strip are not in the tree (BA-6, #3383).
                if (strip != null && !overTabs) {
                    BannerStripBox(
                        strip = strip,
                        banner = banner,
                        metrics = tabBar,
                        bottomInsetDp = window.bottomInsetDp,
                        planned = plannedLayout,
                        report = report,
                        modifier = Modifier.align(Alignment.BottomCenter)
                            .blockCoveredFocus { overTabsNow.value || navigation.menuOpen || modalFocus.hasAny },
                    )
                }
                // A page over the tabs covers the menu and the banner's place down to the navigation inset (BA-6, #3383).
                // It also draws the hairline where the visible page ends: the page over the tabs', or the tab's while the
                // keyboard covers the bar's own hairline (CODEX-3393-2).
                OverlayHost(overBottom.dp, tabBottomPx = { widthPx -> imePx + contentPaddingPx(tabBar.at(widthPx).heightPx) },
                    tabLine = { widthPx -> imePx > 0 && imePx >= bars.bottom + tabBar.at(widthPx).heightPx },
                    colors.page, colors.tabLine, overTabs, shellFocus.overlay,
                    blocked = { navigation.menuOpen || modalFocus.hasShellModal }) {
                    if (overlay != null) {
                        CompositionLocalProvider(
                            LocalInOverlay provides true,
                            LocalOverlayFocus provides { if (!navigation.menuOpen && overTabsNow.value && !modalFocus.hasAny) shellFocus.enterOverlay(focusManager) },
                        ) {
                            ScrollLayer(viewport, PageViewport.OVER_LAYER) { overlay() }
                        }
                    }
                }
            }
        }
        MenuPanel(state, bars, navigation, viewport, shellFocus, modalFocus, focusManager, onMenuRow)
        tab.popups(this)
        popups()
        if (exitAsked) {
            ExitDialog(onCancel = { exitAsked = false }, onConfirm = { exitAsked = false; onExit() })
        }
    }
    }
}

/**
 * What the shell tells the banner ([ShellBanner.place]): the strip the window can host, whether something hides it,
 * and the reserved strip only while [BannerStripBox] has placed it on screen with the pages' padding, so TwAds requests and
 * shows the banner only in a strip that is on screen (BA-3, CODEX-3271-2, as iOS reports the strip its body lays out).
 *
 * Its one state is [granted] (CODEX-3396-9): none, or the strip and the layout of the pass that placed it. Only a pass
 * that keeps BA-7 and is the one the composition planned places the strip and reports it ([placed]), from its placement,
 * after the strip's content is placed; it grants that strip while it is the reserved one and its layout is the plan's. A
 * pass that fails withdraws it at once ([withdraw]), and the next plan drops a grant that no longer matches it or the
 * reservation; so a withdrawn strip is granted again only by a new layout that places it, never by an earlier one.
 *
 * The window is learned in a layout pass, so a composition plans with what the layout before it measured ([planned]):
 * a box laid out in a newer window fails its pass (it is not the plan's) and is withdrawn; that window's plan comes one
 * composition later and its pass grants (CODEX-3386-9).
 *
 * It reports at the shell's compositions and its strip's layouts, with the covers registered at that moment
 * (CODEX-3386-17). A dialog whose first frame neither recomposes the shell nor lays out the strip is heard in the next
 * frame; until then the banner keeps its last value (CODEX-3386-19). The covers, App Open's hold and a page over the tabs
 * are no part of the grant: the covers and the hold hide the banner in TwAds with the strip reserved; a page over the
 * tabs removes the strip's box ([detached]).
 */
internal class StripReport(
    private val reservation: StripReservation,
    private val covers: BannerCovers,
) {
    var banner: ShellBanner? = null
    var slot: Strip? = null
    /** The layout the shell's last composition planned the strip for; null: the window or the menu is not measured yet. */
    var planned: StripLayoutPlan? = null
    /** What hides the banner as the shell composed it, but the covers ([send] reads them as it is called). */
    var hiddenBesidesCovers = false
    /** The strip a pass placed and that pass's layout, while they are the reservation's and the plan's; null: none or withdrawn. */
    private var granted: Pair<Strip, StripLayoutPlan>? = null

    /** Tells the banner; a grant that no longer matches the reservation or the plan is dropped first, never restored here. */
    fun send() {
        granted = granted?.takeIf { (strip, layout) -> strip == reservation.reserved && layout == planned }
        // The covers as registered now (CODEX-3386-17): a dialog registers in an effect after the composition that shows it
        // (CoverBanner), which runs before this composition's SideEffect and before the layout pass that reports its strip,
        // so a strip laid out in the frame a dialog first shows is told with the dialog, not with the composition's count.
        val covered = hiddenBesidesCovers || covers.any
        banner?.place?.invoke(slot, granted?.first, covered)
    }

    /** A pass that kept BA-7 and its plan placed [strip] with its content ([BannerStripBox]): the one way to a grant. */
    fun placed(strip: Strip, layout: StripLayoutPlan) {
        if (granted?.let { it.first == strip && it.second == layout } == true) return
        granted = (strip to layout).takeIf { strip == reservation.reserved && layout == planned }
        if (planned != null) send()
    }

    /** A pass failed BA-7 or its plan ([BannerStripBox]): nothing is granted, at once, from the pass. */
    fun withdraw() {
        val had = granted != null
        granted = null
        if (had && planned != null) send()
    }

    fun detached() {
        granted = null
    }
}

/**
 * The reserved strip (BA-2, BA-3): from the banner's top down to the tab bar, the window's inner width, with a box of
 * the banner's size at its top at the same width as the bar (#3392). The banner is opaque; the rest of the strip (the gap
 * below it) shows the page's background: the page's viewport ends above the strip, so nothing of the page lies there and
 * no guard is needed. Inert while the banner loads or fails.
 *
 * Uses [SubcomposeLayout] so the reserved strip container ([ShellTags.BANNER_STRIP]) stays present as parent in the
 * semantics tree whenever a strip is reserved, while whenever a pass fails BA-7 or differs from [planned]
 * (CODEX-3396-5, -7, -11), the child banner subtree ([ShellTags.BANNER_BOX], [ShellTags.BANNER], and any platform
 * `AndroidView`) inside `if (ok)` is disposed synchronously in that pass alongside [StripReport.withdraw], ensuring
 * neither a visible native view nor an active grant lingers across invalid frames; permission returns only from placement
 * ([StripReport.placed], CODEX-3396-9) when a matching pass places the strip's content.
 */
@Composable
private fun BannerStripBox(
    strip: Strip,
    banner: ShellBanner?,
    metrics: TabBarMetrics,
    bottomInsetDp: Float,
    planned: StripLayoutPlan?,
    report: StripReport,
    modifier: Modifier,
) {
    DisposableEffect(report) { onDispose { report.detached() } }
    // The strip's pixels are those BA-7 counted (BottomArea.stripPx, CODEX-3393-3).
    val density = LocalDensity.current.density
    SubcomposeLayout(modifier.fillMaxWidth()) { constraints ->
        val width = constraints.maxWidth
        val bar = metrics.at(width).heightPx
        val bottom = BottomArea.heightPx(bar / density, null, bottomInsetDp, density)
        val fits = BottomArea.fitsAbove(constraints.maxHeight, bar, strip.heightDp, bottomInsetDp, density)
        val pass = StripLayoutPlan(width, constraints.maxHeight, bar)
        val ok = fits && (planned == null || planned == pass)
        if (!ok) report.withdraw()
        val childConstraints = constraints.offset(vertical = -bottom)
        val placeables = subcompose(Unit) {
            Box(
                Modifier.fillMaxWidth().height(BottomArea.guardDp(strip.heightDp, density).dp).testTag(ShellTags.BANNER_STRIP),
                contentAlignment = Alignment.TopCenter,
            ) {
                if (ok) {
                    Box(Modifier.fillMaxWidth().height(strip.heightDp.dp).testTag(ShellTags.BANNER_BOX)) {
                        if (banner?.shown == true) Box(Modifier.fillMaxSize().testTag(ShellTags.BANNER)) { banner.content() }
                    }
                }
            }
        }.map { it.measure(childConstraints) }
        val stripWidthPx = placeables.maxOfOrNull { it.width } ?: width
        val stripHeightPx = placeables.maxOfOrNull { it.height } ?: BottomArea.guardDp(strip.heightDp, density).dp.roundToPx()
        layout(constraints.constrainWidth(stripWidthPx), constraints.constrainHeight(stripHeightPx + bottom)) {
            placeables.forEach { it.place(0, 0) }
            if (ok) {
                // From this placement, with the strip's content placed: the grant comes from this layout, not an earlier one.
                report.placed(strip, pass)
            }
        }
    }
}

/**
 * A page over the tabs ([overlay]: the settings pages, alarms, nationwide pages), over the page, the menu and the
 * banner's place down to [bottom] above the window's bottom, on a block of the [backdrop] color that covers the whole
 * window under it and takes every touch the page leaves, so none reaches the tab or the menu under it (with no strip the
 * page itself lies over the menu, #3383); nothing of it is laid out while none is [shown]. On top of both it draws the hairline
 * where the visible page ends (AK, 2026-12-02; CODEX-3271-35): the page over the tabs' bottom, or without one, while the
 * keyboard covers the tab bar's own hairline ([tabLine]), the tab's viewport end, [tabBottomPx] above the window's bottom;
 * both for the bar's height at the width this layout pass gives it (CODEX-3396-5);
 * otherwise the bar's hairline is the one line (CODEX-3393-2). The hairline is 1 px of [line] across the width, the
 * visible page's last pixel row, drawn without semantics or touches.
 */
@Composable
private fun BoxScope.OverlayHost(
    bottom: Dp,
    tabBottomPx: (widthPx: Int) -> Int,
    tabLine: (widthPx: Int) -> Boolean,
    backdrop: Color,
    line: Color,
    shown: Boolean,
    focusRequester: FocusRequester,
    blocked: () -> Boolean,
    overlay: @Composable BoxScope.() -> Unit,
) {
    val scope = this
    Layout(
        content = {
            Box(Modifier.background(backdrop).swallowTouches())
            scope.overlay()
            Spacer(Modifier.drawBehind { drawRect(line) })
        },
        modifier = Modifier
            .focusRequester(focusRequester)
            .blockCoveredFocus(blocked),
    ) { measurables, constraints ->
        val hairline = measurables.last().measure(Constraints.fixed(constraints.maxWidth, 1))
        val bottomPx = bottom.roundToPx().coerceIn(0, constraints.maxHeight)
        val above = constraints.maxHeight - bottomPx
        val cover = if (shown) measurables[0].measure(Constraints.fixed(constraints.maxWidth, constraints.maxHeight)) else null
        val pages = measurables.subList(1, measurables.size - 1).map { it.measure(Constraints(maxWidth = constraints.maxWidth, maxHeight = above)) }
        val end = if (shown) above else constraints.maxHeight - tabBottomPx(constraints.maxWidth).coerceIn(0, constraints.maxHeight)
        val covered = !shown && tabLine(constraints.maxWidth)
        layout(constraints.maxWidth, constraints.maxHeight) {
            cover?.place(0, 0)
            pages.forEach { it.place(0, 0) }
            if (shown || covered) hairline.place(0, end - 1)
        }
    }
}

/**
 * Bottom padding of [bottomPx] pixels for the width and height the layout gives the element, as `padding(bottom = …)` lays it out:
 * the shell's stack padding, which depends on the tab bar's height for that width (CODEX-3396-5), so it is computed in the
 * same layout pass as the bar is measured.
 */
private fun <T> Modifier.bottomPadding(
    bottomPx: (widthPx: Int, heightPx: Int) -> Pair<Int, T>,
    onPlace: (T) -> Unit,
) = layout { measurable, constraints ->
    val (rawBottom, prepared) = bottomPx(constraints.maxWidth, constraints.maxHeight)
    val bottom = rawBottom.coerceAtLeast(0)
    val placeable = measurable.measure(constraints.offset(vertical = -bottom))
    layout(constraints.constrainWidth(placeable.width), constraints.constrainHeight(placeable.height + bottom)) {
        // Notify only when placed so speculative intermediate measure passes never scroll the page (CODEX-3396-12).
        onPlace(prepared)
        placeable.place(0, 0)
    }
}

/** The layout a composition planned the strip for (CODEX-3396-7): the bar's width, the area under the status bar and the bar's height, in pixels. */
internal data class StripLayoutPlan(val widthPx: Int, val areaPx: Int, val barPx: Int)

/** Takes every touch inside the element and does nothing with it, so nothing under it hears the touch (BA-2). */
private fun Modifier.swallowTouches() = pointerInput(Unit) {
    awaitEachGesture {
        do {
            val event = awaitPointerEvent()
            event.changes.forEach { it.consume() }
        } while (event.changes.any { it.pressed })
    }
}

private val HeaderHeight = 44.dp

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BoxScope.RefreshablePage(tab: TabContent, colors: ShellColors, onRefresh: () -> Unit) {
    val refreshing = tab.refreshing
    if (refreshing == null) {
        tab.page(this, colors)
        return
    }
    val state = rememberPullToRefreshState()
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = onRefresh,
        state = state,
        modifier = Modifier.fillMaxSize(),
        indicator = {
            Box(Modifier.align(Alignment.TopCenter).padding(top = HeaderHeight)) {
                PullToRefreshDefaults.Indicator(
                    state = state,
                    isRefreshing = refreshing,
                    modifier = if (refreshing) Modifier.testTag(ShellTags.REFRESHING) else Modifier,
                )
            }
        },
    ) { tab.page(this, colors) }
}

/**
 * The header bar of a tab (`ion-nav-bar`, `.bar.bar-header`): 44 dp with a hairline at the bottom, the menu button
 * at the left, the page's [actions] at the right and the title (19 sp, medium, then [afterTitle]) centered between
 * equal sides that clear the wider group of buttons, as Ionic places it (ionic.bundle.js `calcWidths`: that group
 * plus 10 dp, and the title's 10 dp margin). Once the page has [scrolled] past 44 dp a dark gradient fills in over
 * the next 88 dp (`bar-scrolled`, app.js; the photo theme passes the page's scroll).
 */
@Composable
fun HeaderBar(
    colors: ShellColors,
    title: String,
    onMenu: () -> Unit,
    afterTitle: @Composable RowScope.() -> Unit = {},
    scrolled: () -> Float = { 0f },
    beforeTitle: @Composable RowScope.() -> Unit = {},
    actions: @Composable RowScope.() -> Unit = {},
) {
    Layout(
        content = {
            BarButton(Glyphs.NAVICON, colors, onMenu, Modifier.testTag(ShellTags.MENU_BUTTON))
            Row { actions() }
            BarTitle(title, colors, beforeTitle = beforeTitle, afterTitle = afterTitle)
        },
        modifier = Modifier.fillMaxWidth().height(HeaderHeight).background(colors.headerBar).drawBehind {
            val y = scrolled()
            if (y >= 44) {
                val start = minOf(1f, (y - 44) / 88)
                val gradient = Brush.verticalGradient(0f to Color(0xFF444444).copy(alpha = start),
                    0.5f to Color(0xFF444444).copy(alpha = start), 1f to Color(0xFF444444).copy(alpha = start / 2))
                // Android Ionic keeps the cached bar's surface behind the active bar
                // (only its header items are hidden). barScrolled paints both, so
                // their translucent gradients compose twice; captured at 88/176dp.
                repeat(2) { drawRect(gradient) }
            }
        }.hairline(colors.headerLine, bottom = true),
    ) { (menu, buttons, text), constraints ->
        val loose = constraints.copy(minWidth = 0)
        val left = menu.measure(loose)
        val right = buttons.measure(loose)
        val padding = 5.dp.roundToPx()
        val side = max(left.width, right.width) + 20.dp.roundToPx()
        val label = text.measure(constraints.copy(minWidth = 0, maxWidth = (constraints.maxWidth - 2 * side).coerceAtLeast(0)))
        layout(constraints.maxWidth, constraints.maxHeight) {
            label.place((constraints.maxWidth - label.width) / 2, 0)
            left.place(padding, 0)
            right.place(constraints.maxWidth - padding - right.width, 0)
        }
    }
}

/**
 * An icon button of a header bar (`.bar .button.button-icon`) below the bar's 5 dp padding: a transparent 1 dp
 * border, [padding] at each side, a 32 dp glyph on a 32 dp line with 2 dp at each side, and 0.87 opacity, which
 * every `.button` has in ionic.app.scss.
 */
@Composable
fun BarButton(glyph: String, colors: ShellColors, onClick: () -> Unit, modifier: Modifier = Modifier, padding: Dp = 8.dp) {
    Box(modifier.padding(top = 5.dp).alpha(0.87f).clickable(onClick = onClick).padding(vertical = 1.dp, horizontal = 1.dp + padding + 2.dp)) {
        Icon { OutlinedText(glyph, line(32.sp, 32.sp, colors.headerText, family = Glyphs.ionicons), colors.headerOutline) }
    }
}

/**
 * `.bar .title` on Android: 19 sp, medium, on one line of 44 dp; what stands before and after it is centered on the
 * line. A title too long for the bar gives way first, so the glyph and the button beside it keep their size.
 */
@Composable
private fun BarTitle(title: String, colors: ShellColors, modifier: Modifier = Modifier, beforeTitle: @Composable RowScope.() -> Unit = {},
                     afterTitle: @Composable RowScope.() -> Unit = {}) {
    FixedLine(44.dp, modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            beforeTitle()
            OutlinedText(title, line(19.sp, TextUnit.Unspecified, colors.headerText, FontWeight.Medium), colors.headerOutline,
                Modifier.weight(1f, fill = false))
            afterTitle()
        }
    }
}

/**
 * The menu block of the bottom stack (BA-1): the [TabMenu] across the window's inner width, with nothing around it, so
 * the bar meets the navigation bar's inset below and the strip or the page above (#3392). The bar draws the hairline at
 * its top edge itself, the one line whether the banner's strip or the page lies above it (CODEX-3393-2).
 * [under]: the height below the block the bar's color fills (the gesture navigation's inset), drawn without a node of
 * its own, so nothing there takes a touch or reaches a service.
 */
@Composable
private fun MenuBlock(
    selected: Tab,
    tabs: List<Tab>,
    colors: ShellColors,
    covered: Boolean,
    selectedTabFocus: FocusRequester,
    under: Dp,
    metrics: TabBarMetrics,
    modifier: Modifier = Modifier,
    onTab: (Tab) -> Unit,
) {
    // Covered by a page over the tabs: out of the accessibility tree, so no node a service can reach, focus or click
    // (CODEX-3271-38). Keyboard focus isolation and restoration live on the enclosing tab-layer focusGroup (#3276).
    val hidden = if (!covered) Modifier else Modifier.clearAndSetSemantics {}
    val surface = colors.menuSurface
    Box(modifier.fillMaxWidth().then(hidden).testTag(ShellTags.BOTTOM_MENU).drawBehind {
        if (under > 0.dp) drawRect(surface, topLeft = Offset(0f, size.height), size = Size(size.width, under.toPx()))
    }) {
        TabMenu(selected, tabs, colors, onTab, metrics, selectedTabFocus)
    }
}

private val TabTarget = BottomArea.TAB_TARGET_DP.dp

/** The line that marks the selected tab at the bar's top edge while high-contrast text is on (#3392). */
private val SelectedLine = 2.dp

/** The horizontal padding of each tab, on both sides of its glyph and label. */
private val TabPadding = 4.dp

/** A tab's label text in the regular weight, or the selected tab's semibold. */
private fun tabLabelStyle(ink: Color, selected: Boolean) =
    line(11.sp, 14.sp, ink, if (selected) FontWeight.SemiBold else FontWeight.Normal).copy(textAlign = TextAlign.Center)

/** A tab's full label (its accessible name in every form) and its short label (#3395). */
private val Tab.fullLabel get() = when (this) {
    Tab.LOCATIONS -> R.string.saved_locations
    Tab.HOURLY -> R.string.LOC_HOURLY_FORECAST
    Tab.DAILY -> R.string.LOC_DAILY_FORECAST
    Tab.AIR -> R.string.LOC_AIR_INFORMATION
}
private val Tab.shortLabel get() = when (this) {
    Tab.LOCATIONS -> R.string.tab_short_locations
    Tab.HOURLY -> R.string.tab_short_hourly
    Tab.DAILY -> R.string.tab_short_daily
    Tab.AIR -> R.string.tab_short_air
}

/** The vertical padding of each tab, above its glyph and below its label. */
private val TabVerticalPadding = 6.dp

/** A tab's glyph line: 24 dp whatever the font scale ([Icon]). */
private fun tabGlyphStyle(ink: Color) = line(24.sp, 24.sp, ink, family = Glyphs.ionicons)

/** The tab bar's label form and its height in pixels for one width (#3395, [TabBarMetrics.at]). */
@Immutable
data class TabBar(val form: TabLabelForm, val heightPx: Int)

/**
 * The tab bar's labels measured once for a composition, and the form and height they give a bar of any width (#3395).
 * Each label is measured on one line with its own style, in the regular and the selected weight, at the composition's
 * density and font scale and with its font resolver, which applies the system's font weight adjustment (Bold Text); a new
 * density, font scale, resolver or language gives new metrics. [at] takes the width a layout pass gives
 * the bar (CODEX-3396-5): every label against its own tab's room as the Row divides that width (CODEX-3396-3,
 * [TabLabels]), and the tab's height: its padding, the glyph's line and, unless the form is icons only, the tallest shown
 * label line across all tabs and both weights (so switching tabs never changes the bar's height, BA-5), at least the 48 dp target.
 */
@Stable
internal class TabBarMetrics(
    private val full: List<Pair<IntSize, IntSize>>,
    private val short: List<Pair<IntSize, IntSize>>,
    private val glyphPx: Int,
    private val paddingPx: Int,
    private val verticalPaddingPx: Int,
    private val targetPx: Int,
) {
    private var lastWidth = -1
    private var last = TabBar(TabLabelForm.NONE, targetPx)

    /** The form and height of a bar [widthPx] wide. */
    fun at(widthPx: Int): TabBar {
        if (widthPx == lastWidth) return last
        fun widths(sizes: List<Pair<IntSize, IntSize>>) = sizes.map { (regular, bold) -> LabelWidths(regular.width, bold.width) }
        val form = TabLabels.form(TabLabels.labelRoomsPx(widthPx, full.size, paddingPx), widths(full), widths(short))
        val shown = when (form) {
            TabLabelForm.FULL -> full
            TabLabelForm.SHORT -> short
            TabLabelForm.NONE -> null
        }
        val label = shown?.maxOf { (regular, bold) -> maxOf(regular.height, bold.height) } ?: 0
        last = TabBar(form, maxOf(targetPx, 2 * verticalPaddingPx + glyphPx + label))
        lastWidth = widthPx
        return last
    }
}

/** [TabBarMetrics] for the composition's density, font scale, font resolver and strings. */
@Composable
internal fun rememberTabBarMetrics(tabs: List<Tab> = Tab.entries): TabBarMetrics {
    val full = tabs.map { stringResource(it.fullLabel) }
    val short = tabs.map { stringResource(it.shortLabel) }
    val measurer = rememberTextMeasurer(cacheSize = 24)
    val density = LocalDensity.current
    return remember(measurer, density, full, short) {
        fun size(text: String, bold: Boolean) = measurer.measure(text, tabLabelStyle(Color.Unspecified, bold), softWrap = false, maxLines = 1).size
        val glyph = measurer.measure(Glyphs.STAR, tabGlyphStyle(Color.Unspecified), softWrap = false, maxLines = 1,
            density = Density(density.density, fontScale = 1f)).size.height
        with(density) {
            TabBarMetrics(full.map { size(it, false) to size(it, true) }, short.map { size(it, false) to size(it, true) }, glyph,
                TabPadding.roundToPx(), TabVerticalPadding.roundToPx(), TabTarget.roundToPx())
        }
    }
}

/**
 * The tab bar (#3392, spec BA-8; AK, 2026-12-09: as YouTube Android): Locations, Hourly, Daily and Air in the Cordova
 * order, sharing the window's inner width equally, each a glyph over its label, on an opaque surface with square ends and
 * no outline. The surface is dark where the bar's text is white (the dark theme, the old theme's colored weather tabs)
 * and light otherwise ([ShellColors.menuSurface]), with a hairline in the theme's divider color on its first row, the one
 * line between the bar and what lies above it, the banner's strip or the page (CODEX-3393-2).
 * The selected tab shows its filled glyph and a semibold label, the others their outlined glyphs; no pill. With
 * high-contrast text on, a [SelectedLine] in the text color at the bar's top edge across the selected tab marks it
 * without color (in place of #3270's pill outline, CODEX-3269-21). Each tab is a selectable `Tab` of one group for
 * TalkBack, the bar's full height and at least 48 × 48 dp; a 24 dp glyph over an 11 sp label on one line.
 * Labels never wrap (#3395, AK 2026-12-09): the bar shows one form for all four tabs, the full labels when they all fit,
 * else the short labels when they all fit, else icons only, and is as high as that form (48 dp with icons only). The form
 * and the height are [metrics]' for the width this layout pass gives the bar, chosen as the bar is measured, so the labels
 * drawn are those that fit the bar drawn in the same frame (CODEX-3396-5); the shell lays out the rest of the stack from
 * the same [TabBarMetrics.at]. Each tab is one accessibility node named by its full label in every form; its glyph and
 * label are drawn only, outside the accessibility tree, so a screen reader reads the name once (CODEX-3396-1).
 */
@Composable
private fun TabMenu(selected: Tab, tabs: List<Tab>, colors: ShellColors, onTab: (Tab) -> Unit, metrics: TabBarMetrics, selectedTabFocus: FocusRequester?) {
    val highContrast = rememberHighContrastText()
    val full = tabs.map { stringResource(it.fullLabel) }
    val short = tabs.map { stringResource(it.shortLabel) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val bar = metrics.at(constraints.maxWidth)
        Row(
            Modifier.fillMaxWidth().height(with(LocalDensity.current) { bar.heightPx.toDp() }).testTag(ShellTags.TAB_MENU).background(colors.menuSurface)
                .drawBehind { drawRect(colors.tabLine, size = Size(size.width, 1f)) }.selectableGroup(),
        ) {
            for ((index, tab) in tabs.withIndex()) {
                key(tab) {
                    val on = tab == selected
                    val ink = colors.tabText
                    val glyph = when (tab) {
                        Tab.LOCATIONS -> if (on) Glyphs.STAR else Glyphs.STAR_OUTLINE
                        Tab.HOURLY -> if (on) Glyphs.CLOCK else Glyphs.CLOCK_OUTLINE
                        Tab.DAILY -> if (on) Glyphs.IOS_CALENDAR else Glyphs.CALENDAR_OUTLINE
                        Tab.AIR -> if (on) Glyphs.CLOUD else Glyphs.CLOUD_OUTLINE
                    }
                    val name = full[index]
                    val label = when (bar.form) {
                        TabLabelForm.FULL -> name
                        TabLabelForm.SHORT -> short[index]
                        TabLabelForm.NONE -> null
                    }
                    val mark = if (!(on && highContrast)) Modifier else Modifier.drawBehind {
                        drawRect(ink, size = Size(size.width, SelectedLine.toPx()))
                    }
                    val focusTarget = if (on && selectedTabFocus != null) Modifier.focusRequester(selectedTabFocus) else Modifier
                    Column(
                        Modifier.weight(1f).fillMaxHeight().heightIn(min = TabTarget).then(mark).then(focusTarget)
                            .selectable(selected = on, role = Role.Tab, onClick = { onTab(tab) }).testTag(ShellTags.tab(tab))
                            // One node named by the full label (CODEX-3396-1): the glyph and the label, inside it, add no text
                            // or child nodes; the selectable's role, selection and click and the tag, before it, stay the tab's.
                            .clearAndSetSemantics { contentDescription = name }
                            .padding(horizontal = TabPadding, vertical = TabVerticalPadding),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Icon { LineText(glyph, tabGlyphStyle(ink)) }
                        if (label != null) LineText(label, tabLabelStyle(ink, on))
                    }
                }
            }
        }
    }
}

/** The side menu sliding in over the page (200 ms). Composed, also while it leaves, it covers the pages ([CoversPages]). */
@Composable
private fun MenuPanel(
    state: ShellState,
    bars: ShellBars,
    navigation: ShellNavigation,
    viewport: PageViewport,
    shellFocus: ShellFocus,
    modalFocus: ModalFocusStack,
    focusManager: FocusManager,
    onMenuRow: (MenuRow) -> Unit,
) {
    AnimatedVisibility(
        visible = navigation.menuOpen,
        enter = slideInHorizontally(tween(200)) { -it },
        exit = slideOutHorizontally(tween(200)) { -it },
    ) {
        CoversPages(viewport)
        LaunchedEffect(navigation.menuOpen) {
            if (navigation.menuOpen && !modalFocus.hasShellModal) shellFocus.enterMenu(focusManager)
        }
        Box(
            Modifier
                .fillMaxSize()
                .focusRequester(shellFocus.menu)
                .blockCoveredFocus { !navigation.menuOpen || modalFocus.hasShellModal },
        ) {
            SideMenu(state, scrollFocus = shellFocus.menuScroll, bars = bars) { row ->
                if (row == null) navigation.menuOpen = false else onMenuRow(row)
            }
        }
    }
}

/**
 * The full-screen side menu (S06): the theme's header with the back arrow and the app name, then the rows. Plain
 * rows (`.item`) share 1 dp borders; the analytics, ad privacy, policy and terms rows are blocks
 * (`.item.button.button-block`) with 9 to 10 dp around them. [onRow] null means close. It lays out with the shell's
 * [bars] (#3297, CODEX-3348-2), not the window's live insets: a full-screen ad that hides the system bars moves nothing.
 */
@Composable
internal fun SideMenu(state: ShellState, scrollFocus: FocusRequester? = null, bars: ShellBars = rememberShellBars(), onRow: (MenuRow?) -> Unit) {
    val officialLink = state.capabilities.officialWarningLinks(state.viewedCountry, activeWarning = false).side
    val rows = MenuRow.entries.filter {
        (!it.krOnly || state.capabilities.hasAirTab) && (it != MenuRow.OFFICIAL_WARNINGS || officialLink != null)
    }.map { MenuEntry(it) }
    SideMenuLayout(state, rows, scrollFocus, bars, onRow)
}

internal data class MenuEntry(val row: MenuRow, val label: Int = row.textKey, val chevron: Boolean = row.chevron)

@Composable
internal fun SideMenuLayout(state: ShellState, rows: List<MenuEntry>, scrollFocus: FocusRequester? = null, bars: ShellBars = rememberShellBars(), onRow: (MenuRow?) -> Unit) {
    val colors = ShellColors.menu(state.theme)
    val density = LocalDensity.current
    val sidePadding = with(density) { Modifier.absolutePadding(left = bars.left.toDp(), right = bars.right.toDp()) }
    Column(Modifier.fillMaxSize().background(colors.menuList).testTag(ShellTags.MENU).consumeWindowInsets(WindowInsets.sides)) {
        Spacer(Modifier.fillMaxWidth().height(with(density) { bars.top.toDp() }).background(ShellColors.statusBar))
        PlainHeader(stringResource(R.string.LOC_TODAYWEATHER), colors, { onRow(null) }, sidePadding, ShellTags.MENU_BACK)
        val scrollModifier = if (scrollFocus != null) Modifier.focusRequester(scrollFocus) else Modifier
        Column(Modifier.fillMaxWidth().weight(1f).then(sidePadding).then(scrollModifier).verticalScroll(rememberScrollState())) {
            // Chrome puts each box edge on the device pixel nearest its fractional position; so does this list.
            val px = LocalDensity.current.density
            var y = 0f
            fun snapped(height: Dp): Dp {
                val top = Math.round(y)
                y += height.value * px
                return ((Math.round(y) - top) / px).dp
            }
            rows.forEachIndexed { i, entry ->
                val row = entry.row
                val previous = rows.getOrNull(i - 1)?.row
                if (row.button) {
                    val topGap = snapped(if (previous?.button == true) 10.dp else 9.dp)
                    val buttonHeight = snapped(47.dp)
                    val middleGap = if (rows.getOrNull(i + 1)?.row?.button == false) snapped(9.dp) else null
                    val bottomGap = if (i == rows.lastIndex) snapped(10.dp) else null
                    key(row) {
                        Spacer(Modifier.height(topGap))
                        MenuButton(row, state.menuValues[row], colors, buttonHeight) { onRow(row) }
                        if (middleGap != null) Spacer(Modifier.height(middleGap))
                        // The last block ends the list with its 10 dp margin when the privacy rows come last (#2990).
                        if (bottomGap != null) Spacer(Modifier.height(bottomGap))
                    }
                } else {
                    val topBorder = snapped(1.dp)
                    val itemHeight = snapped(54.85.dp)
                    val bottomBorder = if (rows.getOrNull(i + 1)?.row?.button != false) snapped(1.dp) else null
                    key(row) {
                        MenuItem(entry, state, colors, topBorder, itemHeight) { onRow(row) }
                        if (bottomBorder != null) Box(Modifier.fillMaxWidth().height(bottomBorder).background(colors.menuBorder))
                    }
                }
            }
        }
        // .menu: a 1 dp border at the bottom of the panel, above the navigation bar.
        Box(Modifier.fillMaxWidth().height(1.dp).background(Color(0xFFD2D2D2)))
        Spacer(Modifier.fillMaxWidth().height(with(density) { bars.bottom.toDp() }))
    }
}

/**
 * A plain `.bar.bar-header` (the menu, the settings pages): 44 dp in the theme's color with a hairline at the bottom,
 * the title centered over the whole bar with its 10 dp margins and the back arrow at the left ([onBack]).
 */
@Composable
internal fun PlainHeader(title: String, colors: ShellColors, onBack: () -> Unit, modifier: Modifier = Modifier, backTag: String) {
    Box(modifier.fillMaxWidth().height(HeaderHeight).background(colors.headerBar).hairline(colors.headerLine, bottom = true)) {
        BarTitle(title, colors, Modifier.align(Alignment.TopCenter).padding(horizontal = 10.dp))
        BarButton(Glyphs.ARROW_BACK, colors, onBack, Modifier.padding(start = 5.dp).testTag(backTag))
    }
}

/** The side insets the shell keeps clear of: a navigation bar or a camera cutout at the side in landscape. */
@OptIn(ExperimentalLayoutApi::class)
internal val WindowInsets.Companion.sides: WindowInsets
    @Composable get() = systemBarsIgnoringVisibility.union(displayCutout).only(WindowInsetsSides.Horizontal)

/** `.item`: a border above, 16 dp padding around a 16 sp line of 22.85 dp, and the value or a chevron at the right. */
@Composable
private fun MenuItem(entry: MenuEntry, state: ShellState, colors: ShellColors, border: Dp, height: Dp, onClick: () -> Unit) {
    val row = entry.row
    val value = state.menuValues[row] ?: if (row == MenuRow.VERSION) state.version else null
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).testTag(ShellTags.row(row))) {
        Box(Modifier.fillMaxWidth().height(border).background(colors.menuBorder))
        Row(Modifier.fillMaxWidth().heightIn(min = height).background(colors.menuItem).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            val style = line(16.sp, 22.85.sp, colors.menuText)
            LabelAndValue(stringResource(entry.label), value, style, Modifier.weight(1f))
            // The chevron sits on the row's baseline (`<i class="icon ion-chevron-right">` floated in the text's line).
            if (entry.chevron) LineText(Glyphs.CHEVRON_RIGHT, line(16.sp, 22.85.sp, colors.menuText, family = Glyphs.ionicons), baselineOf = style)
        }
    }
}

/**
 * A row's label with its [value] at the right (`<span style="float: right">`). When large text in a narrow window
 * leaves no room for both, the value moves under the label, 16 dp from the row's edges, and the row grows.
 */
@Composable
internal fun LabelAndValue(label: String, value: String?, style: TextStyle, modifier: Modifier) {
    Layout(content = { LineText(label, style); if (value != null) LineText(value, style) }, modifier) { parts, constraints ->
        val loose = constraints.copy(minWidth = 0, minHeight = 0)
        val right = parts.getOrNull(1)?.measure(loose)
        val oneLine = right == null || parts[0].maxIntrinsicWidth(loose.maxHeight) + right.width <= constraints.maxWidth
        val left = parts[0].measure(loose.copy(maxWidth = if (oneLine && right != null) constraints.maxWidth - right.width else constraints.maxWidth))
        val padding = 16.dp.roundToPx()
        val height = if (oneLine) max(left.height, right?.height ?: 0) else padding + left.height + right!!.height + padding
        layout(constraints.maxWidth, height) {
            if (oneLine) {
                left.place(0, (height - left.height) / 2)
                right?.place(constraints.maxWidth - right.width, (height - right.height) / 2)
            } else {
                left.place(0, padding)
                right!!.place(constraints.maxWidth - right.width, padding + left.height)
            }
        }
    }
}

/**
 * `.item.button.button-block`: a 47 dp block with a 1 dp border and 4 dp corners, a bold 15 sp label on a 42 dp
 * line followed by " · [value]" when the row has one (the analytics choice), at 0.87 opacity.
 */
@Composable
private fun MenuButton(row: MenuRow, value: String?, colors: ShellColors, height: Dp, onClick: () -> Unit) {
    val text = stringResource(row.textKey).let { if (value != null) "$it · $value" else it }
    Box(
        Modifier.fillMaxWidth().height(height).alpha(0.87f).clip(RoundedCornerShape(4.dp)).background(colors.menuItem)
            .border(1.dp, colors.menuBorder, RoundedCornerShape(4.dp)).clickable(onClick = onClick).testTag(ShellTags.row(row)),
    ) {
        FixedLine(42.dp, Modifier.align(Alignment.TopCenter).padding(top = 1.dp, start = 12.dp, end = 12.dp)) {
            LineText(text, line(15.sp, TextUnit.Unspecified, colors.menuText, FontWeight.Bold))
        }
    }
}

/**
 * Glyphs keep their size whatever the system font scale. The Cordova app kept the WebView's text zoom at 100 %; the
 * native app lets text follow the font scale (AN-06) but not the icons.
 */
@Composable
internal fun Icon(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 1f), content = content)
}

/**
 * A CSS line of a fixed [height] (`line-height` in px): its text, which follows the font scale, centered in it as
 * the half-leading centers a line's font box. A text taller than the line (a fallback font's box, a larger font scale)
 * keeps its height and overflows the line equally above and below, as glyphs overflow a CSS line box.
 */
@Composable
internal fun FixedLine(height: Dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Box(modifier.height(height), contentAlignment = Alignment.Center) {
        Box(Modifier.wrapContentHeight(unbounded = true)) { content() }
    }
}

/**
 * A CSS line box: [lineHeight] with half the leading above the font's ascent and half below its descent; an
 * unspecified [lineHeight] keeps the font's own box (for [FixedLine]).
 */
internal fun line(size: TextUnit, lineHeight: TextUnit, color: Color, weight: FontWeight = FontWeight.Normal, family: FontFamily? = null) =
    TextStyle(
        fontSize = size, lineHeight = lineHeight, color = color, fontWeight = weight, fontFamily = family,
        lineHeightStyle = if (lineHeight.isSpecified) LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None) else null,
        platformStyle = PlatformTextStyle(includeFontPadding = false),
    )

/**
 * [text] where Chrome puts it: its first line on the baseline of a line in the font of [baselineOf]. Android lowers
 * a line drawn by a taller fallback font, such as Noto Sans CJK for Korean, while Chrome keeps the first font's
 * baseline. Icon fonts draw their own glyphs; an icon inside a line of text takes the text's baseline.
 */
@Composable
internal fun LineText(text: String, style: TextStyle, modifier: Modifier = Modifier, baselineOf: TextStyle = style, maxLines: Int = 1) =
    LineText(AnnotatedString(text), style, modifier, baselineOf, maxLines)

/** [LineText] of styled text, such as [net.wizardfactory.todayweather.ui.text.chromeRuns]' font runs. */
@Composable
internal fun LineText(text: AnnotatedString, style: TextStyle, modifier: Modifier = Modifier, baselineOf: TextStyle = style, maxLines: Int = 1) {
    ShellLine(text, style, modifier, baselineOf, maxLines, outline = null)
}

/** The text matches the width of its box when the header aligns it across the whole row. */
@Composable
internal fun OutlinedText(text: String, style: TextStyle, outline: Color?, modifier: Modifier = Modifier, maxLines: Int = 1, fill: Boolean = false) {
    Box(modifier) {
        ShellLine(AnnotatedString(text), style, if (fill) Modifier.fillMaxWidth() else Modifier,
            style, maxLines, outline)
    }
}

/** Ionic draws a bar's 1 px border as a hairline: the half CSS pixel on the inner side of its top or [bottom] edge. */
internal fun Modifier.hairline(color: Color, bottom: Boolean) = drawBehind {
    val h = 0.5.dp.toPx()
    drawRect(color, Offset(0f, if (bottom) size.height - h else h), Size(size.width, h))
}

/** O15: both buttons use Ionic's default color; back only dismisses. */
@Composable
internal fun ExitDialog(onCancel: () -> Unit, onConfirm: () -> Unit) {
    IonicPopup("", listOf(stringResource(R.string.LOC_DO_YOU_WANT_TO_EXIT)),
        listOf(PopupButton(stringResource(R.string.LOC_CANCEL), onTap = onCancel),
            PopupButton(stringResource(R.string.LOC_OK), onTap = onConfirm)),
        onBack = onCancel, modifier = Modifier.testTag(ShellTags.EXIT_DIALOG))
}

/** Moves keyboard focus into the currently shown page over the tabs when its route changes (#3276). */
internal val LocalOverlayFocus = staticCompositionLocalOf<() -> Unit> { {} }

/** Marks whether the composition sits inside [OverlayHost] so modal popups avoid blocking their own overlay host. */
internal val LocalInOverlay = staticCompositionLocalOf { false }

/** Tracks active modal popups/dialogs/loading overlays inside [TodayWeatherShell] (#3276). */
internal val LocalModalFocus = staticCompositionLocalOf<ModalFocusStack?> { null }

/**
 * Rejects keyboard focus entry and Enter/Space activation while [covered] holds, evaluating [covered]
 * dynamically so first-frame transitions cannot leak focus or clicks (#3276).
 */
internal fun Modifier.blockCoveredFocus(covered: () -> Boolean): Modifier = this
    .focusProperties { if (covered()) onEnter = { cancelFocusChange() } }
    .onPreviewKeyEvent { event ->
        covered() && (event.key == Key.Enter || event.key == Key.NumPadEnter || event.key == Key.DirectionCenter || event.key == Key.Spacebar)
    }
    .focusGroup()

private object ModalNodeKey

private class ModalRootNode(var stack: ModalFocusStack) : Modifier.Node() {
    override fun onAttach() {
        stack.attachRoot(this)
    }

    override fun onDetach() {
        stack.detachRoot(this)
    }
}

private class ModalRootElement(private val stack: ModalFocusStack) : ModifierNodeElement<ModalRootNode>() {
    override fun create(): ModalRootNode = ModalRootNode(stack)

    override fun update(node: ModalRootNode) {
        if (node.stack !== stack) {
            val previous = node.stack
            node.stack = stack
            previous.detachRoot(node)
            if (node.isAttached) stack.attachRoot(node)
        }
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "modalFocusRoot"
    }

    override fun equals(other: Any?): Boolean = other is ModalRootElement && other.stack === stack

    override fun hashCode(): Int = stack.hashCode()
}

private class ModalEntryNode(
    var entry: ModalFocusStack.Entry,
    var stack: ModalFocusStack,
) : Modifier.Node(), TraversableNode {
    override val traverseKey: Any = ModalNodeKey
    var active = false

    override fun onAttach() {
        active = true
        stack.refreshOrder()
    }

    override fun onDetach() {
        // isAttached remains true during onDetach(), so refreshOrder() relies on active = false.
        active = false
        stack.refreshOrder()
    }
}

private class ModalEntryElement(
    private val entry: ModalFocusStack.Entry,
    private val stack: ModalFocusStack,
) : ModifierNodeElement<ModalEntryNode>() {
    override fun create(): ModalEntryNode = ModalEntryNode(entry, stack)

    override fun update(node: ModalEntryNode) {
        val oldStack = node.stack
        val oldEntry = node.entry
        node.entry = entry
        node.stack = stack
        if (oldStack !== stack) oldStack.refreshOrder()
        if (oldStack !== stack || oldEntry !== entry) stack.refreshOrder()
    }

    override fun InspectorInfo.inspectableProperties() {
        name = "modalFocusLayer"
    }

    override fun equals(other: Any?): Boolean =
        other is ModalEntryElement && other.entry === entry && other.stack === stack

    override fun hashCode(): Int = 31 * entry.hashCode() + stack.hashCode()
}

private fun Modifier.modalFocusRoot(stack: ModalFocusStack): Modifier = this then ModalRootElement(stack)

/** Coordinates active modal popups, dialogs, and loading overlays drawn above the shell layers (#3276). */
@Stable
internal class ModalFocusStack {
    class Entry(val requester: FocusRequester, val inOverlay: Boolean) {
        var savedChild = false
    }

    private val entries = mutableStateListOf<Entry>()
    private var rootNode: Modifier.Node? = null

    val top: Entry? get() = entries.lastOrNull()
    val hasAny: Boolean get() = entries.isNotEmpty()
    val hasShellModal: Boolean get() = entries.any { !it.inOverlay }

    fun isTop(entry: Entry): Boolean = entries.lastOrNull() === entry

    fun contains(entry: Entry): Boolean = entries.any { it === entry }

    internal fun attachRoot(node: Modifier.Node) {
        rootNode = node
        refreshOrder()
    }

    internal fun detachRoot(node: Modifier.Node) {
        if (rootNode === node) {
            rootNode = null
            refreshOrder()
        }
    }

    /** Rebuilds [entries] in DFS pre-order matching Compose's visual back-to-front paint order. */
    internal fun refreshOrder() {
        val ordered = mutableListOf<Entry>()
        val root = rootNode?.takeIf { it.isAttached }
        root?.traverseDescendants(ModalNodeKey) { node ->
            if (node is ModalEntryNode && node.active && node.stack === this) {
                ordered += node.entry
            }
            TraversableNode.Companion.TraverseDescendantsAction.ContinueTraversal
        }
        if (entries.size == ordered.size && entries.indices.all { entries[it] === ordered[it] }) return
        entries.clear()
        entries.addAll(ordered)
    }
}

/** Registers a modal popup, dialog, or loading overlay on [LocalModalFocus] while attached (#3276). */
@Composable
internal fun Modifier.modalFocusLayer(): Modifier {
    val stack = LocalModalFocus.current ?: return this
    val inOverlay = LocalInOverlay.current
    val entry = remember(stack, inOverlay) { ModalFocusStack.Entry(FocusRequester(), inOverlay) }
    return this
        .then(ModalEntryElement(entry, stack))
        .focusRequester(entry.requester)
        .blockCoveredFocus { !stack.isTop(entry) }
}

/**
 * Coordinates hardware-keyboard focus across the shell's covering layers (#3276):
 * tab content + header + bottom menu ([tabs]), pages over the tabs ([overlay]), the side menu ([menu]),
 * and modal popups tracked by [ModalFocusStack].
 */
@Stable
private class ShellFocus(private val viewport: PageViewport) {
    val tabs = FocusRequester()
    val selectedTab = FocusRequester()
    val overlay = FocusRequester()
    val menu = FocusRequester()
    val menuScroll = FocusRequester()

    private var covered = false
    private var savedTabChild = false
    private var activeModal: ModalFocusStack.Entry? = null
    private var savedMenuChild = false
    private var savedOverlayChild = false

    private fun saveTabIfNeeded() {
        if (!covered) {
            viewport.saveLayerFocus(PageViewport.TAB_LAYER)
            savedTabChild = tabs.saveFocusedChild()
            covered = true
        }
    }

    private fun focusOrClear(target: FocusRequester, focusManager: FocusManager) {
        if (!target.requestFocus()) {
            focusManager.clearFocus(force = true)
        }
    }

    fun enterModal(
        modal: ModalFocusStack.Entry,
        modalFocus: ModalFocusStack,
        focusManager: FocusManager,
        inputMode: InputMode,
        menuOpen: Boolean,
        overlayShown: Boolean,
    ) {
        saveTabIfNeeded()
        val prev = activeModal
        if (prev === modal) return
        if (prev == null) {
            savedMenuChild = if (menuOpen) {
                menuScroll.saveFocusedChild()
                menu.saveFocusedChild()
            } else {
                false
            }
            savedOverlayChild = if (overlayShown) {
                viewport.saveLayerFocus(PageViewport.OVER_LAYER)
                overlay.saveFocusedChild()
            } else {
                false
            }
        } else if (modalFocus.contains(prev)) {
            prev.savedChild = prev.requester.saveFocusedChild()
        }
        activeModal = modal
        val restore = modal.savedChild
        modal.savedChild = false
        if (inputMode == InputMode.Touch) {
            focusManager.clearFocus(force = true)
            return
        }
        if (!(restore && modal.requester.restoreFocusedChild())) {
            focusOrClear(modal.requester, focusManager)
        }
    }

    fun enterOverlay(focusManager: FocusManager) {
        saveTabIfNeeded()
        activeModal = null
        savedOverlayChild = false
        focusOrClear(overlay, focusManager)
    }

    fun enterMenu(focusManager: FocusManager) {
        saveTabIfNeeded()
        activeModal = null
        savedMenuChild = false
        focusOrClear(menu, focusManager)
    }

    fun resumeMenuIfFromModal(focusManager: FocusManager, inputMode: InputMode) {
        if (activeModal == null) return
        activeModal = null
        val restore = savedMenuChild
        savedMenuChild = false
        if (inputMode == InputMode.Touch) {
            focusManager.clearFocus(force = true)
            return
        }
        if (!(restore && menu.restoreFocusedChild())) {
            focusOrClear(menu, focusManager)
        }
    }

    fun enterOrResumeOverlay(focusManager: FocusManager, inputMode: InputMode) {
        if (activeModal != null) {
            activeModal = null
            val restore = savedOverlayChild
            savedOverlayChild = false
            if (inputMode == InputMode.Touch) {
                focusManager.clearFocus(force = true)
                return
            }
            if (!(restore && overlay.restoreFocusedChild())) {
                focusOrClear(overlay, focusManager)
            }
        } else {
            enterOverlay(focusManager)
        }
    }

    fun exitCover(focusManager: FocusManager, inputMode: InputMode) {
        activeModal = null
        savedMenuChild = false
        savedOverlayChild = false
        if (!covered) return
        covered = false
        val restore = savedTabChild
        savedTabChild = false
        if (inputMode == InputMode.Touch) {
            focusManager.clearFocus(force = true)
            return
        }
        val restored = restore && tabs.restoreFocusedChild()
        if (!restored && !selectedTab.requestFocus()) {
            focusManager.clearFocus(force = true)
        }
    }
}
