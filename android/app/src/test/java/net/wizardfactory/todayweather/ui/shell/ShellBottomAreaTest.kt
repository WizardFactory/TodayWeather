package net.wizardfactory.todayweather.ui.shell

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.foundation.background
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.withKeyDown
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.swipe
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.shell.BottomArea
import net.wizardfactory.todayweather.core.domain.shell.Strip
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The shell's bottom stack (#3270; #3392, the full-width tab bar; specs/issue-3246.md BA-1 to BA-11) with a [TestBanner]:
 * the page under the whole stack, the inset counted once, the banner 4 dp above the bar at its width (the window's inner
 * width), the gap taking its touches, the page's bottom content padding equal to the stack (the strip, not
 * the fill), the strip reserved before the fill and changed only at a stable moment while the menu never moves, the
 * hides, the 360 dp omission with the measured menu, the menu's targets and semantics, a new width, the keyboard, a page
 * over the tabs and a nested horizontal scroller. BA-12 on the pages is `BottomAreaFitTest` and `BottomAreaDeviceTest`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellBottomAreaTest {
    private companion object {
        const val LONG_PAGE = "long-page"
        const val ROWS = 300
        const val OVER = "over-page"
        const val NESTED = "nested-row"
        const val NESTED_LOW = "nested-row-low"
        const val OVER_LIST = "over-list"
        fun overRow(i: Int) = "over-row-$i"
        const val OVER_DIALOG = "over-dialog-button"
        fun row(i: Int) = "row-$i"
        /** The row the accessibility tests place at the stack's top ([rowAtTheStacksTop]). */
        const val EDGE_ROW = 20
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    /** Taps on each row of the long page. */
    private val rowTaps = mutableListOf<Int>()

    /** Pull-to-refresh requests of the long page. */
    private var refreshes = 0

    private fun show(banner: TestBanner?, theme: Theme = Theme.LIGHT, width: () -> Dp? = { null }, longPage: Boolean = false, height: () -> Dp? = { null },
                     over: () -> Boolean = { false }, overList: Boolean = false, overDialog: () -> Boolean = { false }) {
        render = {
            val w = width()
            val h = height()
            Box((if (w != null) Modifier.width(w) else Modifier).then(if (h != null) Modifier.height(h) else Modifier)) {
                TodayWeatherShell(ShellState(theme, "KR", Tab.HOURLY, "2.1.0"), onRefresh = { refreshes++ }, onMenuRow = {}, onExit = {}, banner = banner?.host(),
                    overlay = if (!over()) null else ({
                        if (overList) {
                            val list = rememberScrollState()
                            Column(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.White).scrollOwner(list).verticalScroll(list).testTag(OVER_LIST)) {
                                repeat(40) { i -> Text("setting $i", Modifier.fillMaxWidth().height(48.dp).clickable {}.testTag(overRow(i))) }
                            }
                        } else Box(Modifier.fillMaxSize().testTag(OVER))
                        // A dialog of the page's own, its button at the page's end.
                        if (overDialog()) Box(Modifier.fillMaxSize()) {
                            CoverBanner()
                            Text("ok", Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(48.dp).clickable {}.testTag(OVER_DIALOG))
                        }
                    })) {
                    if (!longPage) TabContent() else TabContent(refreshing = false, page = {
                        val scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                            // A horizontal scroller inside the page: the stack's padding is not its own.
                            Row(Modifier.horizontalScroll(rememberScrollState()).testTag(NESTED)) { Text("wide", Modifier.width(800.dp).height(40.dp)) }
                            repeat(ROWS) { i ->
                                Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag(row(i)))
                                // A second horizontal scroller, low on the page: at the start it lies beside the menu.
                                if (i == 13) Row(Modifier.horizontalScroll(rememberScrollState()).testTag(NESTED_LOW)) { Text("wide", Modifier.width(1600.dp).height(40.dp)) }
                            }
                        }
                    })
                }
            }
        }
        rule.setContent(render)
        rule.waitForIdle()
    }

    /** What [show] set, for a recreated activity. */
    private lateinit var render: @Composable () -> Unit

    /** Status bar 24 dp, navigation bar 48 dp (three buttons), and optionally the keyboard [ime] dp from the bottom. */
    private fun insets(navigation: Int = 48, ime: Int = 0) {
        rule.runOnUiThread {
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigation * 2)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigation * 2))
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, ime * 2))
                .setVisible(WindowInsetsCompat.Type.ime(), ime > 0)
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0), builder.build())
        }
        rule.waitForIdle()
    }

    private fun bounds(tag: String): DpRect = rule.onNodeWithTag(tag).getBoundsInRoot()
    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun root(): DpRect = rule.onRoot().getBoundsInRoot()
    private fun height(r: DpRect) = r.bottom - r.top

    /** The viewport's bottom padding ([ShellTags.PAGE_VIEWPORT]): the stack over the page, less the keyboard (0: none). */
    private fun stackPadding(): Dp = bounds(ShellTags.page(Tab.HOURLY)).bottom - bounds(ShellTags.PAGE_VIEWPORT).bottom

    private fun quiet() {
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun near(message: String, expected: Dp, actual: Dp) = assertEquals(message, expected.value, actual.value, 0.6f)

    private fun tapAt(x: Dp, y: Dp) {
        rule.onRoot().performTouchInput { click(Offset(x.toPx(), y.toPx())) }
        rule.waitForIdle()
    }

    @Test
    fun BA_1_thePageRunsUnderTheStackOfInsetMenuAndBanner() {
        val banner = TestBanner()
        show(banner)
        insets()
        val page = bounds(ShellTags.page(Tab.HOURLY))
        val block = bounds(ShellTags.BOTTOM_MENU)
        val menu = bounds(ShellTags.TAB_MENU)
        val strip = bounds(ShellTags.BANNER_STRIP)
        val ad = bounds(ShellTags.BANNER)
        near("the page runs the whole height", root().bottom, page.bottom)
        near("the inset once, under the menu block", root().bottom - 48.dp, block.bottom)
        near("the bar is the menu block, nothing under it (#3392)", block.bottom, menu.bottom)
        near("the banner 4 dp above the bar", menu.top - 4.dp, ad.bottom)
        near("the strip starts at the banner's top", ad.top, strip.top)
        near("and ends at the menu's surface", menu.top, strip.bottom)
        near("the strip is the window's width", root().right - root().left, strip.right - strip.left)
    }

    @Test
    fun BA_2_theBannerHasTheBarsWidthAndTheGapTakesItsTouches() {
        val banner = TestBanner()
        show(banner, longPage = true)
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        assertEquals(384, banner.reserved)
        near("no margin (#3392)", 0.dp, ad.left)
        near("the bar's left edge", menu.left, ad.left)
        near("the bar's right edge", menu.right, ad.right)
        near("50 dp, the banner's height", 50.dp, height(ad))
        // Rows lie under the whole stack: a tap in the gap reaches no row, no tab, no banner.
        for ((x, y) in listOf(192.dp to (ad.bottom + menu.top) / 2, 8.dp to (ad.bottom + menu.top) / 2, root().right - 6.dp to (ad.bottom + menu.top) / 2)) {
            tapAt(x, y)
        }
        assertEquals("no row under the strip heard a tap", emptyList<Int>(), rowTaps)
        assertEquals(0, banner.clicks)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        // Control: a row above the stack takes its tap.
        tapAt(192.dp, ad.top - 30.dp)
        assertEquals(1, rowTaps.size)
        rule.onNodeWithTag(ShellTags.BANNER).performClick()
        assertEquals("the banner itself is tappable", 1, banner.clicks)
    }

    /**
     * CODEX-3271-1: the ad is an Android View (the AdView). A tap whose finger moves a little (DOWN, a small MOVE, UP)
     * runs the view's own click; the same gesture beside the ad or in the gap reaches nothing, neither a row nor the ad.
     */
    @Test
    fun BA_2_aTapThatMovesALittleReachesTheAdViewAndNothingAroundIt() {
        val banner = TestBanner(view = true)
        show(banner, longPage = true)
        fun wiggle(x: Dp, y: Dp) {
            rule.onRoot().performTouchInput {
                down(Offset(x.toPx(), y.toPx()))
                moveBy(Offset(3f, 2f))
                up()
            }
            rule.waitForIdle()
        }
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        wiggle((ad.left + ad.right) / 2, (ad.top + ad.bottom) / 2)
        assertEquals("the ad's own click ran", 1, banner.clicks)
        for ((x, y) in listOf(192.dp to (ad.bottom + menu.top) / 2, 8.dp to (ad.bottom + menu.top) / 2, root().right - 6.dp to (ad.bottom + menu.top) / 2)) {
            wiggle(x, y)
        }
        assertEquals("nothing below the ad reacted", 1, banner.clicks)
        assertEquals(emptyList<Int>(), rowTaps)
    }

    /**
     * CODEX-3271-2 (BA-3): the banner is requested (TwAds's `create`, here the synchronous [TestBanner.onReserved]) only
     * once its strip is laid out on screen and the pages' padding includes it.
     */
    @Test
    fun BA_3_theRequestSeesItsStripLaidOutAndThePaddingApplied() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        val menuBlock = height(bounds(ShellTags.BOTTOM_MENU))
        var stripAtRequest: Boolean? = null
        var paddingAtRequest: Dp? = null
        // At the request the test reads the composition's semantics as they are, without waiting for idle.
        val owner = ((rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0) as androidx.compose.ui.platform.ViewRootForTest).semanticsOwner
        fun all(node: androidx.compose.ui.semantics.SemanticsNode): List<androidx.compose.ui.semantics.SemanticsNode> =
            listOf(node) + node.children.flatMap(::all)
        fun tagged(tag: String) = all(owner.unmergedRootSemanticsNode).filter { it.config.getOrNull(SemanticsProperties.TestTag) == tag }
        banner.onReserved = {
            val strip = tagged(ShellTags.BANNER_STRIP)
            stripAtRequest = strip.isNotEmpty() && strip.first().size.height > 0
            val page = tagged(ShellTags.page(Tab.HOURLY)).first().boundsInRoot.bottom
            paddingAtRequest = with(rule.density) { (page - tagged(ShellTags.PAGE_VIEWPORT).first().boundsInRoot.bottom).toDp() }
        }
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        assertEquals("a strip was reported", 384, banner.reserved)
        assertEquals("the strip is on screen when the banner is requested", true, stripAtRequest)
        near("and the pages' padding includes it", menuBlock + (50 + BottomArea.GAP_DP).dp, paddingAtRequest ?: 0.dp)
    }

    /**
     * CODEX-3271-3: the window's height changes at the same width and the SDK's adaptive height with it: the strip, the
     * BA-7 decision and what TwAds hears follow the new height.
     */
    @Test
    fun BA_9_aNewWindowHeightAtTheSameWidthReservesTheNewAdaptiveHeight() {
        val banner = TestBanner()
        var height by mutableStateOf<Dp?>(null)
        show(banner, longPage = true, height = { height })
        assertEquals(Strip(384, 50), banner.reservedStrip)
        banner.heightDp = 60
        height = 700.dp
        rule.waitForIdle()
        quiet()
        assertEquals("the strip at the new adaptive height", Strip(384, 60), banner.reservedStrip)
        assertEquals(Strip(384, 60), banner.slotStrip)
        near("the strip's area grew", (60 + BottomArea.GAP_DP).dp, height(bounds(ShellTags.BANNER_STRIP)))
        // BA-7 with the new height: a window that keeps 360 dp with 50 but not with 120 omits the banner.
        banner.heightDp = 300
        height = 690.dp
        rule.waitForIdle()
        quiet()
        assertNull("too tall for this window now (BA-7)", banner.slotStrip)
        assertFalse(exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3271-5 (round 2): across narrow window widths the banner's edges are the menu's to the pixel and every tab is at
     * least 48 dp, at mdpi (where a 7.5 dp margin is half a pixel) and at xhdpi.
     */
    private fun narrowSweep() {
        val banner = TestBanner()
        var width by mutableStateOf<Dp?>(218.dp)
        show(banner, width = { width })
        val density = rule.density.density
        fun px(v: Dp) = Math.round(v.value * density)
        val problems = mutableListOf<String>()
        for (w in 218..230) {
            width = w.dp
            rule.waitForIdle()
            quiet()
            val menu = bounds(ShellTags.TAB_MENU)
            val ad = bounds(ShellTags.BANNER)
            if (px(menu.left) != px(ad.left) || px(menu.right) != px(ad.right)) {
                problems += "$w dp: menu ${px(menu.left)}..${px(menu.right)} px, banner ${px(ad.left)}..${px(ad.right)} px"
            }
            for (tab in Tab.entries) {
                val box = bounds(ShellTags.tab(tab))
                if (px(box.right) - px(box.left) < Math.round(48 * density)) problems += "$w dp: $tab is ${px(box.right) - px(box.left)} px"
            }
        }
        assertEquals(emptyList<String>(), problems)
    }

    @Test
    @Config(qualifiers = "w384dp-h832dp-mdpi")
    fun BA_2_narrowWindowsAtMdpiMatchTheBannerToTheMenuToThePixel() = narrowSweep()

    @Test
    fun BA_2_narrowWindowsAtXhdpiMatchTheBannerToTheMenuToThePixel() = narrowSweep()

    /** CODEX-3271-5 (round 3): at 440 dpi a 4 dp inset rounds to 11 px and a 2 dp space to 6 px; the tabs still keep 48 dp. */
    @Test
    @Config(qualifiers = "w384dp-h832dp-440dpi")
    fun BA_2_narrowWindowsAt440DpiMatchTheBannerToTheMenuToThePixel() = narrowSweep()

    @Test
    @Config(qualifiers = "w384dp-h832dp-hdpi")
    fun BA_2_narrowWindowsAtHdpiMatchTheBannerToTheMenuToThePixel() = narrowSweep()

    @Test
    @Config(qualifiers = "w384dp-h832dp-xxhdpi")
    fun BA_2_narrowWindowsAtXxhdpiMatchTheBannerToTheMenuToThePixel() = narrowSweep()

    /** #3392: a 220 dp window gives the bar and the banner its whole 220 dp width. */
    @Test
    fun BA_2_aNarrowWindowGivesTheBannerTheBarsWidth() {
        val banner = TestBanner()
        show(banner, width = { 220.dp })
        val menu = bounds(ShellTags.TAB_MENU)
        val ad = bounds(ShellTags.BANNER)
        near("no margin", 0.dp, menu.left)
        near("the bar is 220 dp", 220.dp, menu.right - menu.left)
        assertEquals(220, banner.reserved)
        near("the ad at the menu's left edge", menu.left, ad.left)
        near("and its right edge", menu.right, ad.right)
    }

    @Test
    @Config(qualifiers = "w1024dp-h768dp-land")
    fun BA_2_aWideWindowGivesTheBarAndTheBannerItsWholeWidth() {
        val banner = TestBanner()
        show(banner)
        assertEquals(1024, banner.reserved)
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        near("the bar is the window's 1024 dp (#3392)", 1024.dp, menu.right - menu.left)
        near("from its left edge", 0.dp, menu.left)
        near("the banner at the menu's left edge", menu.left, ad.left)
        near("and its right edge", menu.right, ad.right)
    }

    @Test
    fun BA_3_theStripIsReservedBeforeTheFillAndTheFillMovesNothing() {
        val banner = TestBanner(loaded = false)
        show(banner, longPage = true)
        assertEquals("reserved while loading", 384, banner.reserved)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertFalse("inert while it loads", exists(ShellTags.BANNER))
        val menu = bounds(ShellTags.TAB_MENU)
        val padding = stackPadding()
        near("the padding includes the reserved strip before the fill", height(bounds(ShellTags.BOTTOM_MENU)) + (50 + BottomArea.GAP_DP).dp, padding)
        banner.loaded = true
        rule.waitForIdle()
        assertTrue(exists(ShellTags.BANNER))
        assertEquals("BA-5: the fill does not move the menu", menu, bounds(ShellTags.TAB_MENU))
        assertEquals("nor the page's padding", padding, stackPadding())
    }

    @Test
    fun BA_4_BA_5_aNoFillDuringATouchKeepsTheStripUntilTheStableMomentAfterAndTheMenuNeverMoves() {
        val banner = TestBanner(loaded = false)
        show(banner, longPage = true)
        val menu = bounds(ShellTags.TAB_MENU)
        val padding = stackPadding()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        // The load fails while the finger is down: TwAds no longer wants the strip.
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertEquals("kept while the touch goes on", padding, stackPadding())
        assertTrue(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.waitForIdle()
        assertEquals("not at the lift: a fling may follow", padding, stackPadding())
        quiet()
        assertFalse("reclaimed at the stable moment", exists(ShellTags.BANNER_STRIP))
        assertNull(banner.reserved)
        near("the padding is the menu block alone now", height(bounds(ShellTags.BOTTOM_MENU)), stackPadding())
        assertEquals("the menu never moves", menu, bounds(ShellTags.TAB_MENU))
    }

    @Test
    fun BA_6_theSideMenuAndTheExitQuestionHideTheBannerAndItReturnsAfter() {
        val banner = TestBanner()
        show(banner)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        assertFalse("hidden at once", exists(ShellTags.BANNER))
        assertTrue(banner.covered)
        quiet()
        assertFalse("released", exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertTrue("back at the stable moment once nothing hides it", exists(ShellTags.BANNER))
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        assertFalse("the exit question hides it", exists(ShellTags.BANNER))
    }

    @Test
    @Config(qualifiers = "w360dp-h476dp-port", fontScale = 1f)
    fun BA_7_theDefaultTextSizeKeepsTheBannerInAShortWindow() {
        val banner = TestBanner()
        show(banner)
        assertTrue(exists(ShellTags.BANNER))
        assertTrue(BottomArea.fits(window(), menuBlock(), 50, rule.density.density))
    }

    @Test
    @Config(qualifiers = "w360dp-h476dp-port", fontScale = 2f)
    fun BA_7_largeFontOmitsTheBanner() {
        val banner = TestBanner()
        show(banner, longPage = true)
        assertFalse("the measured menu at the largest text leaves less than 360 dp with a banner", BottomArea.fits(window(), menuBlock(), 50, rule.density.density))
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertNull("no slot: nothing is requested", banner.slot)
        near("BA-10: the padding covers the menu alone", menuBlock().dp, stackPadding())
        near("no gap under the menu", root().bottom, bounds(ShellTags.BOTTOM_MENU).bottom)
    }

    @Test
    @Config(qualifiers = "w832dp-h384dp-land")
    fun BA_7_compactLandscapeOmitsTheBanner() {
        val banner = TestBanner()
        show(banner)
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertNull(banner.slot)
    }

    private fun window() = net.wizardfactory.todayweather.core.domain.shell.WindowSize(root().right.value, root().bottom.value, 0f, 0f, 0f)
    private fun menuBlock() = height(bounds(ShellTags.BOTTOM_MENU)).value

    @Test
    fun BA_8_fourTabsInOrderWithSelectedSemanticsAndTargetsOfAtLeast48Dp() {
        show(TestBanner())
        val tabs = Tab.entries.map { bounds(ShellTags.tab(it)) }
        assertEquals("Cordova order, left to right", tabs.sortedBy { it.left }, tabs)
        for ((tab, box) in Tab.entries.zip(tabs)) {
            assertTrue("$tab at least 48 dp wide", box.right - box.left >= 48.dp)
            assertTrue("$tab at least 48 dp high", box.bottom - box.top >= 48.dp)
            val node = rule.onNodeWithTag(ShellTags.tab(tab)).fetchSemanticsNode()
            assertEquals(Role.Tab, node.config.getOrNull(SemanticsProperties.Role))
        }
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsNotSelected()
        rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsProperties.SelectableGroup)).assertCountEquals(1)
        val menu = bounds(ShellTags.TAB_MENU)
        assertTrue("across the window's width (#3392)", menu.left <= 0.5.dp && root().right - menu.right <= 0.5.dp)
    }

    @Test
    @Config(qualifiers = "de-rDE-w320dp-h694dp-port", fontScale = 2f)
    fun BA_8_shortLabelsOnOneLineAndTheMenuGrowsAtTheLargestText() {
        // #3395: German's full labels do not fit a 320 dp window at font scale 2, its short labels do; they stay on one
        // line (TabLabelsFitTest covers every catalog), and the larger text makes the bar taller than at font scale 1.
        show(null)
        val menu = bounds(ShellTags.TAB_MENU)
        assertTrue("taller than one 48 dp row", menu.bottom - menu.top > 56.dp)
        val labels = listOf(R.string.tab_short_locations, R.string.tab_short_hourly, R.string.tab_short_daily, R.string.tab_short_air)
            .map { rule.activity.getString(it) }
        for (label in labels) rule.onNode(hasText(label), useUnmergedTree = true).assertExists()
        assertEquals("no label is cut", emptyList<String>(), ShellFit.texts(rule, "menu", null).filter { problem -> labels.any { label -> "\"$label\"" in problem } })
        for (tab in Tab.entries) assertTrue(bounds(ShellTags.tab(tab)).let { it.right - it.left >= 48.dp })
    }

    /**
     * CODEX-3396-2 (#3395): the bar's label form changes its height (full labels at 384 dp, icons only at 150 dp, and back).
     * In every frame of the change the stack the shell plans is the bar it draws: the page's viewport ends at the strip's top
     * or the bar's, and a reserved strip ends at the bar's top, also in the first frame after the width changes; the labels
     * drawn in each frame lie whole on one line in their tabs (CODEX-3396-5).
     */
    @Test
    fun BA_8_aLabelFormChangeMovesTheStackWithTheBarWithAStrip() = formChangeFrames(TestBanner())

    @Test
    fun BA_8_aLabelFormChangeMovesTheStackWithTheBarWithoutAStrip() = formChangeFrames(null)

    private fun formChangeFrames(banner: TestBanner?) {
        var width by mutableStateOf<Dp?>(384.dp)
        show(banner, width = { width })
        insets()
        quiet()
        assertEquals("a strip is reserved", banner != null, exists(ShellTags.BANNER_STRIP))
        val problems = mutableListOf<String>()
        val heights = mutableMapOf<Dp, Dp>()
        for (next in listOf(150.dp, 384.dp)) {
            rule.mainClock.autoAdvance = false
            width = next
            for (frame in 1..4) {
                rule.mainClock.advanceTimeByFrame()
                val menu = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot()
                val viewport = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).getUnclippedBoundsInRoot()
                val strip = rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().firstOrNull()
                    ?.let { rule.onNodeWithTag(ShellTags.BANNER_STRIP).getUnclippedBoundsInRoot() }
                val where = "$next, frame $frame (bar ${menu.top}..${menu.bottom})"
                if (strip != null) {
                    if (kotlin.math.abs((strip.bottom - menu.top).value) > 0.6f) problems += "$where: the strip ends at ${strip.bottom}"
                    if (kotlin.math.abs((viewport.bottom - strip.top).value) > 0.6f) problems += "$where: the viewport ends at ${viewport.bottom}, the strip starts at ${strip.top}"
                } else if (kotlin.math.abs((viewport.bottom - menu.top).value) > 0.6f) {
                    problems += "$where: the viewport ends at ${viewport.bottom}"
                }
                // The labels drawn in this frame lie whole on one line in their tabs, one form for the bar (CODEX-3396-5).
                val labels = Tab.entries.map { tabLabel(rule, it) }
                if (labels.any { it == null } && labels.any { it != null }) problems += "$where: labels on some tabs only"
                for ((tab, layout) in Tab.entries.zip(labels)) if (layout != null &&
                    (layout.lineCount != 1 || layout.isLineEllipsized(0) || layout.hasVisualOverflow)) problems += "$where: $tab \"${layout.layoutInput.text}\" is not whole on one line"
                heights[next] = menu.bottom - menu.top
            }
            rule.mainClock.autoAdvance = true
            quiet()
        }
        assertEquals(emptyList<String>(), problems)
        near("icons only at 150 dp: the 48 dp target", 48.dp, heights.getValue(150.dp))
        assertTrue("a label line at 384 dp: ${heights[384.dp]}", heights.getValue(384.dp) > 48.dp)
    }

    @Test
    fun BA_9_aNewWidthReservesAStripOfThatWidth() {
        val banner = TestBanner()
        var width by mutableStateOf<Dp?>(null)
        show(banner, width = { width })
        assertEquals(384, banner.reserved)
        width = 300.dp
        rule.waitForIdle()
        quiet()
        assertEquals(300, banner.reserved)
        near(300.dp, bounds(ShellTags.BANNER).let { it.right - it.left })
    }

    private fun near(expected: Dp, actual: Dp) = near("", expected, actual)

    @Test
    fun BA_10_withoutABannerThePaddingCoversTheMenuOnly() {
        show(TestBanner(wanted = false), longPage = true)
        insets()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        val block = bounds(ShellTags.BOTTOM_MENU)
        near("the inset once, under the menu", root().bottom - 48.dp, block.bottom)
        near("the page's padding is the menu block and the inset", height(block) + 48.dp, stackPadding())
    }

    @Test
    fun BA_10_theContentPaddingIsTheStackAndTheLastRowEndsAboveIt() {
        val banner = TestBanner()
        show(banner, longPage = true)
        insets()
        val strip = bounds(ShellTags.BANNER_STRIP)
        near("menu block, banner and inset", root().bottom - strip.top, stackPadding())
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val last = rule.onNodeWithTag(row(ROWS - 1)).getUnclippedBoundsInRoot()
        near("scrolled to the end, the last row ends at the banner's top", strip.top, last.bottom)
        // Its tap runs its own handler, not the banner's or a tab's.
        rule.onNodeWithTag(row(ROWS - 1)).performTouchInput { click(Offset(width / 2f, height - 4f)) }
        rule.waitForIdle()
        assertEquals(listOf(ROWS - 1), rowTaps)
        assertEquals(0, banner.clicks)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
    }

    /** A recreated activity keeps the reserved strip and the menu's height at its first frame: the reading position at the end stays. */
    @Test
    fun BA_10_aRecreatedActivityKeepsTheReadingPositionAtTheEnd() {
        val banner = TestBanner()
        show(banner, longPage = true)
        fun offset() = rule.onNodeWithTag(LONG_PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val end = offset()
        rule.activityRule.scenario.recreate()
        rule.activityRule.scenario.onActivity { it.setContent(content = render) }
        rule.waitForIdle()
        assertEquals("the end is still the end", end, offset(), 0.5f)
        assertTrue(exists(ShellTags.BANNER_STRIP))
    }

    /**
     * Design E (AK, 2026-12-02): a drag that starts below the viewport, beside the menu, does nothing: no scroll, no
     * pull-to-refresh, no horizontal move. Nothing of the page lies there. The same drags inside the viewport work.
     */
    @Test
    fun aDragBelowTheViewportDoesNothingAndInsideItScrollsAndPulls() {
        show(TestBanner(wanted = false), longPage = true)
        insets()
        fun offset() = rule.onNodeWithTag(LONG_PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val menu = bounds(ShellTags.TAB_MENU)
        val y = (menu.top + menu.bottom) / 2
        rule.onRoot().performTouchInput {
            swipe(Offset(6.dp.toPx(), y.toPx()), Offset(6.dp.toPx(), y.toPx() - 300.dp.toPx()), durationMillis = 300)
        }
        rule.waitForIdle()
        assertEquals("an upward drag beside the menu scrolls nothing", 0f, offset(), 0.5f)
        rule.onRoot().performTouchInput {
            swipe(Offset(6.dp.toPx(), y.toPx()), Offset(6.dp.toPx(), y.toPx() + 200.dp.toPx()), durationMillis = 400)
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("a downward drag beside the menu pulls nothing", 0, refreshes)
        rule.onRoot().performTouchInput {
            val x = (root().right - 6.dp).toPx()
            swipe(Offset(x, y.toPx()), Offset(x - 250.dp.toPx(), y.toPx()), durationMillis = 300)
        }
        rule.waitForIdle()
        assertEquals("a sideways drag beside the menu moves no scroller", 0f,
            rule.onNodeWithTag(NESTED_LOW, useUnmergedTree = true).fetchSemanticsNode().config[SemanticsProperties.HorizontalScrollAxisRange].value(), 0.5f)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        // Inside the viewport: a pull at the top refreshes, a drag scrolls.
        val top = bounds(ShellTags.PAGE_VIEWPORT).top + 100.dp
        rule.onRoot().performTouchInput { swipe(Offset(192.dp.toPx(), top.toPx()), Offset(192.dp.toPx(), top.toPx() + 200.dp.toPx()), durationMillis = 400) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("a pull inside the viewport refreshes once", 1, refreshes)
        rule.onRoot().performTouchInput { swipe(Offset(192.dp.toPx(), top.toPx() + 300.dp.toPx()), Offset(192.dp.toPx(), top.toPx()), durationMillis = 300) }
        rule.waitForIdle()
        assertTrue("a drag inside the viewport scrolls (${offset()})", offset() > 0f)
    }

    /**
     * Design E: no node of the page lies in the strip's or the menu block's area (the page's nodes end at the viewport,
     * which ends at the stack's top); only the menu's and the banner's nodes are there.
     */
    @Test
    fun noPageNodeLiesInTheStripOrTheMenu() {
        show(TestBanner(), longPage = true)
        insets()
        val top = bounds(ShellTags.BANNER_STRIP).top.value * rule.density.density
        fun all(node: androidx.compose.ui.semantics.SemanticsNode): List<androidx.compose.ui.semantics.SemanticsNode> =
            listOf(node) + node.children.flatMap(::all)
        val owners = setOf(ShellTags.TAB_MENU, ShellTags.BOTTOM_MENU, ShellTags.BANNER_STRIP)
        val strays = all(rule.onRoot(useUnmergedTree = true).fetchSemanticsNode()).filter { node ->
            node.boundsInRoot.height > 0f && node.boundsInRoot.bottom > top + 1f && node.boundsInRoot.top >= top - 1f &&
                generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsProperties.TestTag) in owners }
        }.map { "${it.id} ${it.config.getOrNull(SemanticsProperties.TestTag)} ${it.boundsInRoot}" }
        assertEquals("nodes below the stack's top outside the menu and the strip", emptyList<String>(), strays)
        val page = all(rule.onRoot(useUnmergedTree = true).fetchSemanticsNode()).filter { node ->
            generateSequence(node) { it.parent }.any { it.config.getOrNull(SemanticsProperties.TestTag) == LONG_PAGE } && node.boundsInRoot.height > 0f
        }
        assertTrue("the page's nodes end at the stack's top", page.all { it.boundsInRoot.bottom <= top + 1f })
    }

    /**
     * Design E, #3392: the strip's gap shows the page's background (no page content is drawn there), and the bar is
     * opaque: its own color inside it to its edges, in both themes.
     */
    @Test
    fun theStripsGapShowsThePageBackgroundAndTheBarIsOpaqueInLight() = marginsAndMenu(Theme.LIGHT)

    @Test
    fun theStripsGapShowsThePageBackgroundAndTheBarIsOpaqueInDark() = marginsAndMenu(Theme.DARK)

    /**
     * The separator (AK, 2026-12-02; CODEX-3393-2): one 1 px hairline in the theme's divider color across the width, the
     * tab bar's own on its first row while the bar shows (with a banner, whose strip lies between the page and the bar, and
     * without one), none at the page's end then; with the keyboard over the bar, the page's on its last row above the
     * keyboard. It is no semantics node (no touches, nothing a service reads).
     */
    @Test
    fun aHairlineEndsTheViewportInEveryStateInLight() = separator(Theme.LIGHT)

    @Test
    fun aHairlineEndsTheViewportInEveryStateInDark() = separator(Theme.DARK)

    private fun separator(theme: Theme) {
        val banner = TestBanner()
        show(banner, theme = theme, longPage = true)
        insets()
        quiet()
        val color = ShellColors.of(theme, Tab.HOURLY).tabLine.toArgb()
        fun check(state: String, keyboard: Boolean = false) {
            val bottom = node(ShellTags.PAGE_VIEWPORT).boundsInRoot.bottom
            val end = (bottom - 0.5f).toInt()
            val bar = (node(ShellTags.TAB_MENU).boundsInRoot.top + 0.5f).toInt()
            val image = rule.onRoot().captureToImage().asAndroidBitmap()
            // Under the keyboard nothing shows: the rows from the page's end to the bar, or with the keyboard to its top.
            val last = if (keyboard) end else bar + 2
            val expected = listOf(if (keyboard) end else bar)
            for (x in listOf(image.width / 2, image.width - 2)) {
                val rows = (end - 3..last).filter { image.getPixel(x, it) == color }
                assertEquals("$theme, $state: one hairline at $x (page's last row $end, bar's first row $bar)", expected, rows)
            }
            fun all(node: androidx.compose.ui.semantics.SemanticsNode): List<androidx.compose.ui.semantics.SemanticsNode> =
                listOf(node) + node.children.flatMap(::all)
            val lines = all(rule.onRoot(useUnmergedTree = true).fetchSemanticsNode())
                .filter { it.boundsInRoot.height in 0.5f..1.5f && kotlin.math.abs(it.boundsInRoot.bottom - bottom) <= 1f }
            assertEquals("$theme, $state: no semantics node for the hairline", emptyList<String>(), lines.map { "${it.id} ${it.config}" })
        }
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("with the strip the viewport ends at its top", bounds(ShellTags.BANNER_STRIP).top.value * rule.density.density,
            node(ShellTags.PAGE_VIEWPORT).boundsInRoot.bottom, 1f)
        check("banner")
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        check("no banner")
        insets(ime = 300)
        quiet()
        check("keyboard", keyboard = true)
    }

    /**
     * CODEX-3271-35: with a page over the tabs (a scrollable list on the page's color, as SettingsPage) the hairline lies
     * on that page's last pixel row, light and dark, whether the banner wants a strip or not (BA-6, #3383: the page has
     * none and ends at the navigation bar's inset either way); no semantics node.
     */
    @Test
    fun aHairlineEndsThePageOverTheTabsInLight() = overSeparator(Theme.LIGHT)

    @Test
    fun aHairlineEndsThePageOverTheTabsInDark() = overSeparator(Theme.DARK)

    private fun overSeparator(theme: Theme) {
        val banner = TestBanner()
        show(banner, theme = theme, longPage = true, over = { true }, overList = true)
        insets()
        quiet()
        val color = ShellColors.of(theme, Tab.HOURLY).tabLine.toArgb()
        fun check(state: String) {
            val bottom = node(OVER_LIST).boundsInRoot.bottom
            val y = (bottom - 0.5f).toInt()
            val image = rule.onRoot().captureToImage().asAndroidBitmap()
            for (x in listOf(1, image.width / 2, image.width - 2)) {
                assertEquals("$theme, $state: the hairline at ($x, $y), the page over the tabs' last row", Integer.toHexString(color), Integer.toHexString(image.getPixel(x, y)))
            }
            fun all(node: androidx.compose.ui.semantics.SemanticsNode): List<androidx.compose.ui.semantics.SemanticsNode> =
                listOf(node) + node.children.flatMap(::all)
            val lines = all(rule.onRoot(useUnmergedTree = true).fetchSemanticsNode())
                .filter { it.boundsInRoot.height in 0.5f..1.5f && kotlin.math.abs(it.boundsInRoot.bottom - bottom) <= 1f }
            assertEquals("$theme, $state: no semantics node for the hairline", emptyList<String>(), lines.map { "${it.id} ${it.config}" })
        }
        assertFalse("BA-6: no strip under a page over the tabs", exists(ShellTags.BANNER_STRIP))
        assertEquals("the page over the tabs ends at the navigation bar's inset", (root().bottom - 48.dp).value * rule.density.density,
            node(OVER_LIST).boundsInRoot.bottom, 1f)
        check("banner wanted")
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        check("no banner")
    }

    private fun marginsAndMenu(theme: Theme) {
        show(TestBanner(), theme = theme, longPage = true)
        insets()
        val colors = ShellColors.of(theme, Tab.HOURLY)
        val image = rule.onRoot().captureToImage().asAndroidBitmap()
        val d = rule.density.density
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        fun px(x: Dp, y: Dp) = image.getPixel((x.value * d).toInt(), (y.value * d).toInt())
        val background = colors.page.toArgb()
        for ((name, x, y) in listOf(Triple("the gap", (ad.left + ad.right) / 2, (ad.bottom + menu.top) / 2),
            Triple("the gap's left end", 0.5.dp, (ad.bottom + menu.top) / 2))) {
            assertEquals("$theme: $name shows the page's background", Integer.toHexString(background), Integer.toHexString(px(x, y)))
        }
        // Inside the bar, at its left edge beside the first tab's glyph: the surface's own color, nothing of the page.
        assertEquals("$theme: the bar's surface is opaque", Integer.toHexString(colors.menuSurface.toArgb()),
            Integer.toHexString(px(0.5.dp, (menu.top + menu.bottom) / 2)))
    }

    private fun composeView() = (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0)

    /** Touch exploration on or off, as a screen reader turns it on (design E follows it), and accessibility enabled. */
    private fun exploration(on: Boolean) {
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(on)
        }
        rule.waitForIdle()
    }

    /** The window leaves touch mode, as its first key does on a device (ViewRootImpl): keyboard input (design E). */
    private fun leaveTouchMode() {
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
        rule.waitForIdle()
    }

    /** Performs [actions] (node id to action) in one frame through the compose view's real accessibility node provider. */
    private fun accessibilityActions(vararg actions: Pair<Int, Int>): List<Boolean> {
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider ?: error("no accessibility node provider")
            handled = actions.map { (id, action) -> provider.performAction(id, action, null) }
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        return handled
    }

    private fun accessibilityAction(id: Int, action: Int): Boolean = accessibilityActions(id to action).single()

    private val showOnScreen = android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id
    private val accessibilityFocus = android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS
    private val clearAccessibilityFocus = android.view.accessibility.AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS

    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
    private fun androidx.compose.ui.semantics.SemanticsNode.fullBottom() = positionInRoot.y + size.height
    private fun pageOffset() = node(LONG_PAGE).config[SemanticsProperties.VerticalScrollAxisRange].value()
    /** The stack's top: the strip's while one is reserved, else the menu block's. */
    private fun stackTopPx() = node(if (exists(ShellTags.BANNER_STRIP)) ShellTags.BANNER_STRIP else ShellTags.BOTTOM_MENU).boundsInRoot.top
    private fun pageTopPx() = node(ShellTags.page(Tab.HOURLY)).boundsInRoot.top
    private fun viewportBottomPx() = node(ShellTags.PAGE_VIEWPORT).boundsInRoot.bottom

    /** Whether [i]'s whole row lies on the page above the stack, by its real layout (not clipped bounds). */
    private fun wholeAboveTheStack(i: Int) = node(row(i)).let { it.positionInRoot.y >= pageTopPx() - 0.5f && it.fullBottom() <= stackTopPx() + 1f }

    /** The first row whose bottom runs under the stack's top (with the viewport ending there: beyond the viewport). */
    private fun rowUnderTheStack(): Int = (0 until ROWS).first { node(row(it)).fullBottom() > stackTopPx() + 1f }

    /**
     * Scrolls the long page so that row [EDGE_ROW] ends [margin] px above the stack's top (or, negative, runs that far
     * under it) and returns it: a row placed by the test, not by where the stack's height leaves the rows and the low
     * scroller (#3392 changed the stack's height).
     */
    private fun rowAtTheStacksTop(margin: Float): Int {
        val by = node(row(EDGE_ROW)).fullBottom() - (stackTopPx() - margin)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("row $EDGE_ROW placed", stackTopPx() - margin, node(row(EDGE_ROW)).fullBottom(), 0.5f)
        return EDGE_ROW
    }

    /** The long page with the strip reserved, in accessibility mode (touch exploration on): its viewport ends at the stack. */
    private fun accessibleLongPage(banner: TestBanner = TestBanner()) {
        show(banner, longPage = true)
        // API 24 keeps the window's own insets: the stand-in ones would count as a keyboard there.
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        exploration(true)
        quiet()
    }

    private fun pageBottomPx() = node(ShellTags.page(Tab.HOURLY)).boundsInRoot.bottom

    /**
     * Design E: the page's viewport ends at the stack's top in every input mode (touch, touch exploration on, keyboard),
     * with and without a strip, and scrolled to the end the last row ends whole above the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun theViewportEndsAtTheStackInEveryInputMode() {
        val banner = TestBanner()
        show(banner, longPage = true)
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("touch", stackTopPx(), viewportBottomPx(), 1f)
        exploration(true)
        assertEquals("touch exploration", stackTopPx(), viewportBottomPx(), 1f)
        exploration(false)
        leaveTouchMode()
        assertEquals("keyboard", stackTopPx(), viewportBottomPx(), 1f)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        assertTrue("scrolled to the end, the last row ends above the stack", wholeAboveTheStack(ROWS - 1))
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertFalse("released", exists(ShellTags.BANNER_STRIP))
        assertEquals("without a strip: the menu block's top", stackTopPx(), viewportBottomPx(), 1f)
    }

    /**
     * CODEX-3271-11 (design E): show-on-screen through the real node provider of a row past the viewport's end, and of a
     * node inside the low horizontal scroller, ends each whole above the stack; Compose's own handling does it.
     */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenBringsANodeUnderTheStackAboveIt() {
        accessibleLongPage()
        val i = rowAtTheStacksTop(-20f)
        assertEquals(i, rowUnderTheStack())
        assertTrue("the provider took the request", accessibilityAction(node(row(i)).id, showOnScreen))
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px", wholeAboveTheStack(i))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -node(LONG_PAGE).config[SemanticsProperties.VerticalScrollAxisRange].value()) }
        rule.waitForIdle()
        val wide = rule.onAllNodes(androidx.compose.ui.test.hasText("wide") and
            androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(NESTED_LOW)), useUnmergedTree = true).fetchSemanticsNodes().single()
        assertTrue("the low scroller starts past the viewport", wide.fullBottom() > stackTopPx() + 1f)
        // A service reaches a node the viewport partly shows: scroll until 20 px of the scroller show, if fewer show. Not
        // backwards: at the page's top pull-to-refresh takes a backward scroll as a pull, which the next scroll undoes first
        // (with #3392's shorter stack the scroller shows 24 px at the top on API 24).
        val by = wide.positionInRoot.y + 20f - stackTopPx()
        if (by > 0f) rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        rule.waitForIdle()
        assertTrue("part of the low scroller shows", node(NESTED_LOW).positionInRoot.y < stackTopPx() - 1f)
        assertTrue("the low scroller runs past the viewport", node(NESTED_LOW).fullBottom() > stackTopPx() + 1f)
        assertTrue(accessibilityAction(wide.id, showOnScreen))
        assertTrue("the low scroller ends at ${node(NESTED_LOW).fullBottom()} px, the stack's top is ${stackTopPx()} px",
            node(NESTED_LOW).fullBottom() <= stackTopPx() + 1f)
    }

    /** Show-on-screen of a row already shown, or of a node outside the page (a menu tab), scrolls nothing. */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenOfAVisibleRowOrTheMenuScrollsNothing() {
        accessibleLongPage()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 300f) }
        rule.waitForIdle()
        val before = pageOffset()
        val visible = (0 until ROWS).first { node(row(it)).positionInRoot.y > pageTopPx() + 200f }
        accessibilityAction(node(row(visible)).id, showOnScreen)
        assertEquals("a row shown: no scroll", before, pageOffset(), 0.5f)
        accessibilityAction(node(ShellTags.tab(Tab.DAILY)).id, showOnScreen)
        assertEquals("a menu tab: no scroll", before, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
    }

    /**
     * CODEX-3271-34, as BA-6 has it since #3383 (AK, 2026-12-08): a scrollable page over the tabs (as SettingsPage) has
     * the accessibility focus on a row near its end; then the banner wants a strip. Nothing of the banner shows on the
     * page and the banner hears no strip, only that it is covered: the page over the tabs, its focused row and the tab's
     * scroll offset stay where they were. The tab's own plan is not changed by the page (CODEX-3386-7 to -12), so once
     * the page closes the tab shows its strip and the banner.
     */
    @Test @Config(sdk = [24, 34])
    fun BA_6_aLateBannerShowsNothingOnAPageOverTheTabs() {
        val banner = TestBanner(wanted = false)
        var over by mutableStateOf(false)
        show(banner, longPage = true, over = { over }, overList = true)
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        exploration(true)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100f) }
        rule.waitForIdle()
        val tabOffset = pageOffset()
        over = true
        rule.waitForIdle()
        quiet()
        val listBottom = node(OVER_LIST).boundsInRoot.bottom
        val r = (0 until 40).last { node(overRow(it)).fullBottom() <= listBottom + 0.5f }
        val id = node(overRow(r)).id
        assertTrue("the focus was handled", accessibilityAction(id, accessibilityFocus))
        val before = node(overRow(r)).fullBottom()
        fun listOffset() = node(OVER_LIST).config[SemanticsProperties.VerticalScrollAxisRange].value()
        val listBefore = listOffset()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("no strip shows on the page over the tabs", exists(ShellTags.BANNER_STRIP))
        assertNull("the banner hears no strip", banner.reservedStrip)
        assertTrue("and that it is covered", banner.covered)
        assertEquals("the page over the tabs ends where it did", listBottom, node(OVER_LIST).boundsInRoot.bottom, 0.5f)
        assertEquals("setting $r did not move", before, node(overRow(r)).fullBottom(), 0.5f)
        assertEquals("the page over the tabs did not scroll", listBefore, listOffset(), 0.5f)
        assertEquals("the hidden tab's page did not move", tabOffset, pageOffset(), 0.5f)
        over = false
        rule.waitForIdle()
        quiet()
        assertTrue("closed: the tab shows its strip", exists(ShellTags.BANNER_STRIP))
        assertTrue(exists(ShellTags.BANNER))
    }

    /** One frame's state: whether the strip is reserved, where the viewport ends and the page's scroll offset. */
    private data class Frame(val strip: Boolean, val viewportBottom: Float, val offset: Float)

    private fun frame() = Frame(exists(ShellTags.BANNER_STRIP), viewportBottomPx(), pageOffset())

    /** Advances [count] frames one by one with the clock held, returning the state after each. */
    private fun frames(count: Int): List<Frame> = List(count) {
        rule.mainClock.advanceTimeByFrame()
        frame()
    }

    /**
     * CODEX-3271-37 (round 12): the banner is reserved over an accessibility-focused row. The page's offset reaches its
     * final value in the very frame the viewport shrinks (no animation, nothing in flight); the focus then moves to a row
     * shown near the top, and nothing moves it off the page afterwards.
     */
    @Test @Config(sdk = [24, 34])
    fun aReservationScrollsTheFocusedRowInTheFrameOfThePaddingChange() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = rowAtTheStacksTop(8f)
        assertTrue(accessibilityAction(node(row(i)).id, accessibilityFocus))
        val upper = (0 until ROWS).first { node(row(it)).positionInRoot.y > pageTopPx() + 150f }
        val upperId = node(row(upper)).id
        val start = frame()
        rule.mainClock.autoAdvance = false
        banner.wanted = true
        val before = frames(40)
        val shrink = before.indexOfFirst { kotlin.math.abs(it.viewportBottom - start.viewportBottom) > 0.5f }
        assertTrue("the viewport shrank within 40 frames: $before", shrink >= 0)
        assertTrue("before the shrink nothing moved: ${before.take(shrink)}", before.take(shrink).all { kotlin.math.abs(it.offset - start.offset) <= 0.5f })
        val moved = before[shrink].offset
        assertTrue("the page moved in the frame of the shrink (${start.offset} -> $moved)", moved > start.offset + 0.5f)
        var handled = false
        rule.runOnUiThread { handled = composeView().accessibilityNodeProvider!!.performAction(upperId, accessibilityFocus, null) }
        assertTrue("the focus moved to row $upper", handled)
        val after = frames(40)
        assertTrue("nothing moved after the shrink's frame: ${after.map { it.offset }}", after.all { kotlin.math.abs(it.offset - moved) <= 0.5f })
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEquals("the offset is final", moved, pageOffset(), 0.5f)
        assertTrue("row $i ends whole above the stack", wholeAboveTheStack(i))
        assertTrue("row $upper, now focused, stays on the page (top ${node(row(upper)).positionInRoot.y}, page top ${pageTopPx()})",
            node(row(upper)).positionInRoot.y >= pageTopPx() - 0.5f)
    }

    /**
     * CODEX-3271-23 (round 12): the banner is reserved over an accessibility-focused row and gets no fill at once, in the
     * reservation itself. Frame by frame: the offset changes only in the frame the viewport shrinks (the row kept shown),
     * never after the strip is released.
     */
    @Test @Config(sdk = [24, 34])
    fun aStripReleasedAtOnceMovesThePageOnlyInTheFrameOfTheShrink() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = rowAtTheStacksTop(8f)
        assertTrue(accessibilityAction(node(row(i)).id, accessibilityFocus))
        banner.onReserved = { banner.wanted = false }
        val rowBottom = node(row(i)).fullBottom()
        val start = frame()
        rule.mainClock.autoAdvance = false
        banner.wanted = true
        val seen = frames(80)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        val shrink = seen.indexOfFirst { kotlin.math.abs(it.viewportBottom - start.viewportBottom) > 0.5f }
        assertTrue("the strip was reserved: $seen", shrink >= 0 && seen[shrink].strip)
        val release = (shrink until seen.size).first { !seen[it].strip }
        val changes = (seen.indices).filter { k -> kotlin.math.abs(seen[k].offset - (if (k == 0) start.offset else seen[k - 1].offset)) > 0.5f }
        // The precondition: the shrunken viewport would cut the focused row, so the frame of the shrink must move once.
        assertTrue("row $i (bottom $rowBottom) runs past the shrunken viewport's end ${seen[shrink].viewportBottom}", rowBottom > seen[shrink].viewportBottom + 1f)
        assertEquals("the offset changed in the frame of the shrink and nowhere else (release at $release): $seen", listOf(shrink), changes)
        assertTrue("nothing after the release moved", seen.drop(release).all { kotlin.math.abs(it.offset - seen[release].offset) <= 0.5f })
        assertEquals("the final offset", seen.last().offset, pageOffset(), 0.5f)
        assertTrue("row $i stays whole above the stack", wholeAboveTheStack(i))
    }

    /**
     * CODEX-3271-38 (round 12): while a page over the tabs covers the menu, the menu's tabs are no nodes a service can
     * reach: none in the tree, and focusing or clicking a tab's id fails. Once the page closes, the menu is back and the
     * selected tab is the one before.
     */
    @Test @Config(sdk = [24, 34])
    fun aPageOverTheTabsTakesTheMenuOutOfTheAccessibilityTree() {
        var over by mutableStateOf(false)
        show(TestBanner(), longPage = true, over = { over }, overList = true)
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        exploration(true)
        val tabIds = Tab.entries.associateWith { node(ShellTags.tab(it)).id }
        val daily = tabIds.getValue(Tab.DAILY)
        assertTrue("before: the tab is a node", rule.onAllNodesWithTag(ShellTags.tab(Tab.DAILY), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        over = true
        rule.waitForIdle()
        quiet()
        // The accessibility tree leaves the cleared menu's tabs out: the provider has no node for any of them.
        for (tab in Tab.entries) {
            val id = tabIds.getValue(tab)
            var info: android.view.accessibility.AccessibilityNodeInfo? = null
            rule.runOnUiThread { info = composeView().accessibilityNodeProvider!!.createAccessibilityNodeInfo(id) }
            assertTrue("the provider has no node for $tab while the page over the tabs shows ($info)", info == null)
        }
        assertTrue("the merged tree has no tab", rule.onAllNodesWithTag(ShellTags.tab(Tab.DAILY)).fetchSemanticsNodes().isEmpty())
        assertEquals("focus and click on Daily fail", listOf(false, false),
            accessibilityActions(daily to accessibilityFocus, daily to android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK))
        over = false
        rule.waitForIdle()
        quiet()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsNotSelected()
    }

    /**
     * CODEX-3271-41 (round 13): a page over the tabs without a banner, in a 320 dp tall window, holds the accessibility
     * focus on a row that stays whole when the navigation inset grows from 0 to 48 px. The page over the tabs ends at the
     * inset's top, so its own new end decides, not the hidden tab's: nothing moves.
     */
    @Test @Config(qualifiers = "+h320dp")
    fun aGrowingInsetMovesNoFocusedRowAPageOverTheTabsStillShows() {
        var over by mutableStateOf(false)
        show(TestBanner(wanted = false), longPage = true, over = { over }, overList = true)
        insets(navigation = 0)
        quiet()
        exploration(true)
        over = true
        rule.waitForIdle()
        quiet()
        val tabEnd = viewportBottomPx()
        val overEnd = node(OVER_LIST).boundsInRoot.bottom
        val growth = 48f
        // A row the hidden tab's new end would cut but the page over the tabs' own new end leaves whole.
        val r = (0 until 40).first { node(overRow(it)).fullBottom() > tabEnd - growth + 1f && node(overRow(it)).fullBottom() <= overEnd - growth }
        assertTrue(accessibilityAction(node(overRow(r)).id, accessibilityFocus))
        fun listOffset() = node(OVER_LIST).config[SemanticsProperties.VerticalScrollAxisRange].value()
        val before = listOffset()
        val top = node(overRow(r)).positionInRoot.y
        insets(navigation = 24)
        quiet()
        assertEquals("the page over the tabs now ends 48 px higher", overEnd - growth, node(OVER_LIST).boundsInRoot.bottom, 1f)
        assertEquals("the page over the tabs did not move", before, listOffset(), 0.5f)
        assertEquals("setting $r stays where it was", top, node(overRow(r)).positionInRoot.y, 0.5f)
    }

    /**
     * As above with a dialog of the page's own over it (the alarm page's time picker) whose button at the page's end has
     * the accessibility focus: the node is the dialog's, not the page's, so the growing inset moves nothing (#3383: the
     * page's dialogs no longer hide the banner, which the page does, but still cover the page's layer).
     */
    @Test @Config(qualifiers = "+h320dp")
    fun aGrowingInsetMovesNoPageUnderItsOwnFocusedDialog() {
        var over by mutableStateOf(false)
        var dialog by mutableStateOf(false)
        show(TestBanner(wanted = false), longPage = true, over = { over }, overList = true, overDialog = { dialog })
        insets(navigation = 0)
        quiet()
        exploration(true)
        over = true
        rule.waitForIdle()
        quiet()
        rule.onNodeWithTag(OVER_LIST).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100f) }
        rule.waitForIdle()
        dialog = true
        rule.waitForIdle()
        quiet()
        val overEnd = node(OVER_LIST).boundsInRoot.bottom
        val button = node(OVER_DIALOG)
        assertTrue("the dialog's button lies across the page's new end", button.fullBottom() > overEnd - 48f + 1f)
        assertTrue(accessibilityAction(button.id, accessibilityFocus))
        fun listOffset() = node(OVER_LIST).config[SemanticsProperties.VerticalScrollAxisRange].value()
        val before = listOffset()
        insets(navigation = 24)
        quiet()
        assertEquals("the page over the tabs now ends 48 px higher", overEnd - 48f, node(OVER_LIST).boundsInRoot.bottom, 1f)
        assertEquals("the page under its dialog did not move", before, listOffset(), 0.5f)
    }

    /**
     * CODEX-3271-42 (round 14): the reviewer's sequence. The forecast is scrolled 150 px, the side menu is open (the strip
     * released) and a menu row low on the screen has the accessibility focus; Back closes the menu and reserves the strip
     * at once. During the menu's exit the provider still returns that row, which lies where the forecast's viewport is but
     * belongs to no registered page: no page moves.
     */
    @Test @Config(sdk = [24, 34])
    fun aFocusOnTheClosingSideMenuMovesNoPage() {
        accessibleLongPage()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 150f) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the forecast is scrolled 150 px", 150f, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse("the open menu released the strip", exists(ShellTags.BANNER_STRIP))
        val oldEnd = viewportBottomPx()
        val stripPx = with(rule.density) { 50.dp.toPx() }
        // A menu row whose centre lies in the forecast's viewport and whose bottom the strip's viewport end would cut.
        val target = MenuRow.entries.map { ShellTags.row(it) }.filter(::exists).map(::node).firstOrNull {
            val centre = it.positionInRoot.y + it.size.height / 2f
            centre < oldEnd && it.fullBottom() > oldEnd - stripPx && it.positionInRoot.y > node(LONG_PAGE).boundsInRoot.top
        } ?: error("no menu row lies across the strip's viewport end ($oldEnd px)")
        assertTrue("the focus was handled", accessibilityAction(target.id, accessibilityFocus))
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        quiet()
        assertTrue("Back reserved the strip again", exists(ShellTags.BANNER_STRIP))
        assertFalse("the menu is closed", exists(ShellTags.MENU))
        assertEquals("the forecast did not move", 150f, pageOffset(), 0.5f)
    }

    /**
     * CODEX-3271-20 (round 10, design E): a row with the accessibility focus, shown whole just above the menu; then the
     * banner is reserved. The shell reads the focus (`findFocus`) before the viewport shrinks and scrolls the page by the
     * overlap with the new padding: the row stays whole above the stack and keeps the focus.
     */
    @Test @Config(sdk = [24, 34])
    fun aLateBannerKeepsTheAccessibilityFocusedRowShown() = lateBannerOverAnAccessibilityFocusedRow(endMargin = null)

    /**
     * CODEX-3271-20 (round 10): the same with the row shown whole just at the viewport's end, so the new viewport would cut
     * all of it: it stays whole above the stack, focused, and its node stays in the tree a service reads.
     */
    @Test @Config(sdk = [24, 34])
    fun aLateBannerKeepsARowItWouldHideWhollyShown() = lateBannerOverAnAccessibilityFocusedRow(endMargin = 4f)

    /**
     * CODEX-3271-20 (round 11): the row's bottom exactly at the viewport's end (the reviewer's 1433-1468 px row with the
     * viewport ending at 1468 px) is shown whole: it is kept shown too.
     */
    @Test @Config(sdk = [24, 34])
    fun aLateBannerKeepsARowEndingExactlyAtTheViewportShown() = lateBannerOverAnAccessibilityFocusedRow(endMargin = 0f)

    /** [endMargin]: the row's bottom that far above the viewport's end; null: the last row whole above the menu as it lies. */
    private fun lateBannerOverAnAccessibilityFocusedRow(endMargin: Float?) {
        val atTheEnd = endMargin != null
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = if (endMargin == null) rowAtTheStacksTop(8f) else (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        if (endMargin != null) {
            val by = node(row(i + 1)).fullBottom() - (viewportBottomPx() - endMargin)
            rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
            assertEquals("row ${i + 1} ends $endMargin px above the viewport's end", viewportBottomPx() - endMargin, node(row(i + 1)).fullBottom(), 0.5f)
        }
        val r = if (atTheEnd) i + 1 else i
        val id = node(row(r)).id
        assertTrue("row $r shows whole", wholeAboveTheStack(r))
        assertTrue("the focus was handled", accessibilityAction(id, accessibilityFocus))
        val before = node(row(r)).fullBottom()
        val beforeTop = node(row(r)).positionInRoot.y
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertTrue("row $r ended at $before px, past the new stack's top ${stackTopPx()} px", before > stackTopPx() + 1f)
        if (atTheEnd) assertTrue("the new viewport would have cut all of row $r (top $beforeTop px)", beforeTop >= stackTopPx() - 1f)
        assertTrue("row $r ends at ${node(row(r)).fullBottom()} px, the stack's top is ${stackTopPx()} px", wholeAboveTheStack(r))
        var focused: Boolean? = null
        rule.runOnUiThread { focused = composeView().accessibilityNodeProvider?.createAccessibilityNodeInfo(id)?.isAccessibilityFocused }
        assertEquals("row $r keeps the accessibility focus", true, focused)
    }

    /**
     * CODEX-3396-8: the window's height and the bar's change in one frame (150 dp, icons only, to 384 dp with labels, the
     * bar about 5 dp taller). An accessibility-focused row ending 2 px above the viewport's end: when the window grows
     * 20 dp more than the bar, the viewport grows and the page stays where it was; when it shrinks 20 dp, the viewport
     * shrinks by both and the row is moved whole above the new end, keeping the focus.
     */
    @Test
    fun aWindowThatGrowsMoreThanTheBarLeavesAFocusedRowAlone() = windowAndBarTogether(grow = true)

    @Test
    fun aWindowThatShrinksWithTheBarGrowingKeepsAFocusedRowWhole() = windowAndBarTogether(grow = false)

    private fun windowAndBarTogether(grow: Boolean) {
        var width by mutableStateOf<Dp?>(150.dp)
        var height by mutableStateOf<Dp?>(700.dp)
        show(TestBanner(wanted = false), width = { width }, height = { height }, longPage = true)
        insets()
        quiet()
        exploration(true)
        quiet()
        val i = (0 until ROWS).first { node(row(it)).fullBottom() > viewportBottomPx() - 2f }
        val by = node(row(i)).fullBottom() - (viewportBottomPx() - 2f)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("row $i ends 2 px above the viewport's end", viewportBottomPx() - 2f, node(row(i)).fullBottom(), 0.5f)
        val id = node(row(i)).id
        assertTrue(accessibilityAction(id, accessibilityFocus))
        val offset = pageOffset()
        val barBefore = bounds(ShellTags.TAB_MENU).let { it.bottom - it.top }
        width = 384.dp
        height = if (grow) 720.dp else 680.dp
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val barAfter = bounds(ShellTags.TAB_MENU).let { it.bottom - it.top }
        assertTrue("the bar grew: $barBefore to $barAfter", barAfter > barBefore + 2.dp && barAfter < barBefore + 20.dp)
        if (grow) {
            assertEquals("the viewport grew: the page stays", offset, pageOffset(), 0.5f)
        } else {
            assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the viewport at ${viewportBottomPx()} px", node(row(i)).fullBottom() <= viewportBottomPx() + 1f)
            assertTrue("row $i's top is on the page", node(row(i)).positionInRoot.y >= pageTopPx() - 0.5f)
        }
        var focused: Boolean? = null
        rule.runOnUiThread { focused = composeView().accessibilityNodeProvider?.createAccessibilityNodeInfo(id)?.isAccessibilityFocused }
        assertEquals("row $i keeps the accessibility focus", true, focused)
    }

    /**
     * Design E: an accessibility-focused row the reader scrolled away from (the service scrolled the page on) is left
     * alone when the banner is reserved: the page stays where it was.
     */
    @Test
    fun aLateBannerLeavesAnAccessibilityFocusedRowScrolledAway() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        assertTrue(accessibilityAction(node(row(i)).id, accessibilityFocus))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 3_000f) }
        rule.waitForIdle()
        assertTrue("row $i is off the page", node(row(i)).fullBottom() <= pageTopPx())
        val read = pageOffset()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("the page stays where it was", read, pageOffset(), 0.5f)
    }

    /** CODEX-3271-12 (design E): a Tab-focused row just above the menu stays whole above the stack when the banner is reserved. */
    @Test
    fun aLateBannerKeepsTheInputFocusedRowAboveTheStack() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        insets()
        quiet()
        leaveTouchMode()
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        rule.onNodeWithTag(row(i)).requestFocus()
        rule.waitForIdle()
        val before = node(row(i)).fullBottom()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertTrue("row $i ended at $before px, past the new stack's top ${stackTopPx()} px", before > stackTopPx() + 1f)
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px", wholeAboveTheStack(i))
        assertEquals("row $i keeps the focus", true, node(row(i)).config.getOrNull(SemanticsProperties.Focused))
    }

    /**
     * CODEX-3271-19: Tab focuses a row; the reader scrolls past it with the mouse wheel; then the banner is reserved. The
     * row is not shown, so the page stays where the reader left it.
     */
    @Test
    fun aGrowingStackLeavesAFocusedRowTheReaderScrolledAwayFrom() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        insets()
        quiet()
        leaveTouchMode()
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        rule.onNodeWithTag(row(i)).requestFocus()
        rule.waitForIdle()
        assertEquals("row $i has the focus", true, node(row(i)).config.getOrNull(SemanticsProperties.Focused))
        var wheels = 0
        while (node(row(i)).fullBottom() > pageTopPx() && wheels++ < 40) {
            rule.onNodeWithTag(LONG_PAGE).performMouseInput { moveTo(center); scroll(3f) }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
        }
        assertTrue("the wheel scrolled row $i off the page's top", node(row(i)).fullBottom() <= pageTopPx())
        quiet()
        val read = pageOffset()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("the page stays where the reader scrolled it", read, pageOffset(), 0.5f)
        assertEquals("row $i keeps the focus", true, node(row(i)).config.getOrNull(SemanticsProperties.Focused))
    }

    /**
     * CODEX-3271-18, -22, -27 (design E), in one frame: show-on-screen of a row past the viewport and the accessibility
     * focus on it; then in one frame show-on-screen of a row already shown, the first row's focus cleared and the shown
     * row focused. Each time the latest request ends whole above the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun consecutiveRequestsAndAMovedFocusEndWithTheLatestAboveTheStack() {
        accessibleLongPage()
        val lower = rowAtTheStacksTop(-20f)
        val lowerId = node(row(lower)).id
        assertEquals(listOf(true, true), accessibilityActions(lowerId to showOnScreen, lowerId to accessibilityFocus))
        assertTrue("row $lower ends whole above the stack", wholeAboveTheStack(lower))
        val upper = (0 until ROWS).first { node(row(it)).positionInRoot.y > pageTopPx() + 20f }
        val upperId = node(row(upper)).id
        val top = node(row(upper)).positionInRoot.y
        assertEquals(listOf(true, true, true), accessibilityActions(upperId to showOnScreen, lowerId to clearAccessibilityFocus, upperId to accessibilityFocus))
        assertTrue("row $upper ends whole above the stack", wholeAboveTheStack(upper))
        assertEquals("row $upper, already shown, did not move", top, node(row(upper)).positionInRoot.y, 0.5f)
    }

    /**
     * CODEX-3271-23 (design E): the banner is reserved over an accessibility-focused row and gets no fill at once, in the
     * reservation itself. The reservation keeps the row shown (by at most the strip's height); the release moves nothing
     * back, and the row stays whole above the stack.
     */
    @Test
    fun aStripReleasedAtOnceLeavesTheFocusedRowShown() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        val stackTop = stackTopPx()
        assertEquals("the page starts at its top", 0f, pageOffset(), 0.5f)
        assertTrue("the focus was handled", accessibilityAction(node(row(i)).id, accessibilityFocus))
        var reserved = 0
        banner.onReserved = {
            reserved++
            banner.wanted = false
        }
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the strip was reserved once", 1, reserved)
        assertTrue("and released", !exists(ShellTags.BANNER_STRIP))
        assertEquals("the stack is back where it was", stackTop, stackTopPx(), 0.5f)
        assertTrue("row $i stays whole above the stack", wholeAboveTheStack(i))
        assertTrue("the page moved by at most the strip's height (${pageOffset()} px)", pageOffset() <= 116f + 1f)
    }

    /**
     * CODEX-3271-25, -28, -30 (design E): with keyboard input, show-on-screen of a row past the viewport, then Shift+Tab
     * three frames later moves the focus to the row above row 1: it ends whole on the page. Then the mouse wheel, and a
     * show-on-screen once it stopped: that row ends whole above the stack. Then the service scrolls the page back and the
     * banner is reserved: the page stays where the service scrolled it.
     */
    @Test
    fun keyboardAndServiceScrollsWithShowOnScreenAndALateBanner() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        insets()
        quiet()
        leaveTouchMode()
        assertEquals("keyboard: the viewport ends at the stack's top", stackTopPx(), viewportBottomPx(), 1f)
        rule.onNodeWithTag(row(1)).requestFocus()
        rule.waitForIdle()
        val far = (0 until ROWS).last { node(row(it)).positionInRoot.y < pageBottomPx() }
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { composeView().accessibilityNodeProvider!!.performAction(node(row(far)).id, showOnScreen, null) }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        rule.onRoot().performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val focused = (0 until ROWS).single { node(row(it)).config.getOrNull(SemanticsProperties.Focused) == true }
        assertTrue("the Shift+Tab row $focused ends whole on the page", wholeAboveTheStack(focused))

        rule.onNodeWithTag(LONG_PAGE).performMouseInput { moveTo(center); scroll(3f) }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val next = rowUnderTheStack()
        assertTrue(accessibilityAction(node(row(next)).id, showOnScreen))
        assertTrue("after the wheel, row $next ends whole above the stack", wholeAboveTheStack(next))

        assertTrue("the service scrolled back", accessibilityAction(node(LONG_PAGE).id, android.view.accessibility.AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD))
        val read = pageOffset()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("the page stays where the service scrolled it", read, pageOffset(), 0.5f)
    }

    /**
     * Seeded random sequences in accessibility mode (design E), cheap: show-on-screen, accessibility focus, banner reserved
     * or released, mouse wheel. Checked after each event with the rows' real layout: the viewport ends at the stack's top,
     * and right after a show-on-screen its row lies whole above the stack. A failure names the seed and its events.
     */
    @Test
    fun randomSequencesKeepTheViewportAndTheLatestRequestAboveTheStack() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val problems = mutableListOf<String>()
        for (seed in 1..40) {
            val random = kotlin.random.Random(seed)
            val log = mutableListOf<String>()
            repeat(3 + random.nextInt(6)) {
                val event = random.nextInt(5)
                val r = if (random.nextBoolean()) 10 + random.nextInt(6) else random.nextInt(20)
                when (event) {
                    0 -> {
                        log += "show($r)"
                        if (accessibilityAction(node(row(r)).id, showOnScreen) && !wholeAboveTheStack(r)) {
                            problems += "seed $seed: row $r ends at ${node(row(r)).fullBottom()} px, the stack's top is ${stackTopPx()} px; events: $log"
                        }
                    }
                    1 -> {
                        log += "focus($r)"
                        accessibilityAction(node(row(r)).id, accessibilityFocus)
                    }
                    2 -> {
                        log += "reserve"
                        banner.wanted = true
                    }
                    3 -> {
                        log += "release"
                        banner.wanted = false
                    }
                    else -> {
                        log += "wheel"
                        rule.onNodeWithTag(LONG_PAGE).performMouseInput { moveTo(center); scroll(if (random.nextBoolean()) 2f else -2f) }
                    }
                }
                rule.waitForIdle()
                quiet()
                if (kotlin.math.abs(viewportBottomPx() - stackTopPx()) > 1f) {
                    problems += "seed $seed: the viewport ends at ${viewportBottomPx()} px, the stack's top is ${stackTopPx()} px; events: $log"
                }
            }
        }
        assertEquals(emptyList<String>(), problems)
    }

    /** Another action through the same provider, a click on a row past the viewport, runs the row's handler and scrolls nothing. */
    @Test @Config(sdk = [24, 34])
    fun anotherAccessibilityActionIsUnaffected() {
        val banner = TestBanner()
        accessibleLongPage(banner)
        val i = rowUnderTheStack() - 1
        val before = pageOffset()
        assertTrue("the click was handled", accessibilityAction(node(row(i)).id, android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK))
        assertEquals("the row's own handler ran", listOf(i), rowTaps)
        assertEquals("nothing scrolled", before, pageOffset(), 0.5f)
        assertEquals("the banner took no click", 0, banner.clicks)
    }

    @Test
    fun BA_10_aNestedHorizontalScrollerTakesNoPadding() {
        show(TestBanner(), longPage = true)
        near("the horizontal scroller is its content's height", 40.dp, height(bounds(NESTED)))
    }

    @Test
    fun BA_10_gestureNavigationWithoutABannerKeepsOnlyItsInset() {
        show(null, longPage = true)
        insets(navigation = 24)
        near("gesture navigation", root().bottom - 24.dp, bounds(ShellTags.BOTTOM_MENU).bottom)
        near(height(bounds(ShellTags.BOTTOM_MENU)) + 24.dp, stackPadding())
    }

    @Test
    fun BA_11_theKeyboardHidesTheBannerAndEndsThePageAtItsTop() {
        val banner = TestBanner()
        show(banner, longPage = true)
        insets()
        assertTrue(exists(ShellTags.BANNER))
        val menu = bounds(ShellTags.TAB_MENU)
        insets(ime = 300)
        assertFalse("hidden at once", exists(ShellTags.BANNER))
        near("the page ends at the keyboard's top", root().bottom - 300.dp, bounds(ShellTags.page(Tab.HOURLY)).bottom)
        assertEquals("the keyboard covers the whole stack: no padding", 0.dp, stackPadding())
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        near("still at the keyboard's top without the strip", root().bottom - 300.dp, bounds(ShellTags.page(Tab.HOURLY)).bottom)
        assertEquals("the menu stays under the keyboard", menu, bounds(ShellTags.TAB_MENU))
        insets(ime = 0)
        quiet()
        assertTrue("the keyboard closed: the banner returns", exists(ShellTags.BANNER))
        assertEquals(menu, bounds(ShellTags.TAB_MENU))
    }

    /**
     * BA-6 (AK, 2026-12-08, #3383): a page over the tabs (settings) covers the menu and shows no banner. In the frame it
     * appears there is no banner view and no strip, the banner hears that it is covered and of no laid-out strip, and
     * the page ends at the navigation bar's inset, with no strip space; the reservation under it follows BA-5. Once it
     * closes the strip and the banner return with no input, the menu never having moved.
     */
    @Test
    fun BA_6_aPageOverTheTabsCoversTheMenuAndShowsNoBanner() {
        val banner = TestBanner()
        var over by mutableStateOf(false)
        show(banner, over = { over })
        insets()
        val menu = bounds(ShellTags.TAB_MENU)
        assertTrue(exists(ShellTags.BANNER))
        rule.mainClock.autoAdvance = false
        over = true
        // The change applied, then one frame and the main looper (the layout pass) with the clock held: the page is
        // composed and laid out, and no second composition has run.
        rule.waitForIdle()
        assertFalse("not composed yet", exists(OVER))
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        assertTrue("composed and laid out", exists(OVER))
        assertTrue("the banner hears it is covered in the page's first frame", banner.covered)
        // CODEX-3386-1: the composition that first draws the page has no banner view and no strip in the tree.
        assertFalse("no banner view in the page's first frame", exists(ShellTags.BANNER))
        assertFalse("no strip in the page's first frame", exists(ShellTags.BANNER_STRIP))
        assertNull("the banner hears of no laid-out strip in the page's first frame", banner.reservedStrip)
        rule.mainClock.advanceTimeByFrame()
        rule.mainClock.advanceTimeByFrame()
        val page = bounds(OVER)
        near("the page over the tabs ends at the navigation bar's inset", root().bottom - 48.dp, page.bottom)
        assertFalse("no banner over the page", exists(ShellTags.BANNER))
        assertFalse("no strip on the page", exists(ShellTags.BANNER_STRIP))
        rule.mainClock.autoAdvance = true
        quiet()
        assertNull(banner.reservedStrip)
        // The menu under the cover takes no tap.
        tapAt((menu.left + menu.right) / 2 + 60.dp, (menu.top + menu.bottom) / 2)
        // Covered, the menu is out of the accessibility tree (CODEX-3271-38); the selection lies in the unmerged tree.
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY), useUnmergedTree = true).assertIsSelected()
        over = false
        rule.waitForIdle()
        quiet()
        assertFalse(exists(OVER))
        assertTrue("the banner returns with no input", exists(ShellTags.BANNER))
        assertEquals("the menu never moved", menu, bounds(ShellTags.TAB_MENU))
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected()
    }

    /**
     * BA-5 through the shell's nested scroll (CODEX-3266-8): a fling goes on after the finger lifts; a no-fill during it
     * releases the strip only 300 ms after the last scroll, not 300 ms after the lift.
     */
    @Test
    fun BA_5_aNoFillDuringAFlingWaitsForTheScrollToStop() {
        val banner = TestBanner(loaded = false)
        show(banner, longPage = true)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        val menu = bounds(ShellTags.TAB_MENU)
        fun scrolled() = rule.onNodeWithTag(LONG_PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(LONG_PAGE).performTouchInput { swipeUp(startY = centerY + 200f, endY = top + 20f, durationMillis = 60) }
        banner.wanted = false
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 100)
        val during = scrolled()
        rule.mainClock.advanceTimeBy(100)
        assertTrue("the fling still moves the page ($during -> ${scrolled()})", scrolled() > during)
        assertTrue("the strip stays while the fling goes on", exists(ShellTags.BANNER_STRIP))
        assertEquals("and the menu does not move", menu, bounds(ShellTags.TAB_MENU))
        rule.mainClock.advanceTimeBy(10_000)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertFalse("released once the scroll stopped", exists(ShellTags.BANNER_STRIP))
        assertEquals(menu, bounds(ShellTags.TAB_MENU))
    }

    @Test
    fun theMenuSurfaceAndTheSelectedPillFollowTheTheme() {
        for (theme in listOf(Theme.LIGHT, Theme.DARK)) {
            val colors = ShellColors.of(theme, Tab.HOURLY)
            assertEquals("$theme bar surface", if (theme == Theme.DARK) androidx.compose.ui.graphics.Color(0xFF1B1B1B) else androidx.compose.ui.graphics.Color.White, colors.menuSurface)
        }
        show(TestBanner(), theme = Theme.DARK)
        assertTrue(exists(ShellTags.TAB_MENU))
    }

    /**
     * CODEX-3396-12 (#3395): an intermediate measure pass of the shell whose height is never placed does not run
     * [PageViewport.commit] or apply `PageViewport`'s accessibility-focus scroll adjustment (distinct from Compose's own
     * `ScrollNode.measure` `maxValue` clamping near the end of a page; CODEX-3396-15).
     */
    @Test
    fun CODEX_3396_12_unplacedSpeculativeMeasureDoesNotMoveReadingPosition() {
        var measureOnlyHeight by mutableStateOf<Dp?>(null)
        val banner = TestBanner(wanted = false)
        rule.setContent {
            androidx.compose.ui.layout.Layout(
                content = {
                    Box(Modifier.fillMaxSize()) {
                        TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {},
                            banner = banner.host(), overlay = null) {
                            TabContent(refreshing = false, page = {
                                val scroll = rememberScrollState()
                                Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                                    repeat(ROWS) { i ->
                                        Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable {}.testTag(row(i)))
                                    }
                                }
                            })
                        }
                    }
                },
                modifier = Modifier.width(384.dp).height(600.dp),
            ) { measurables, constraints ->
                val spec = measureOnlyHeight?.roundToPx()
                if (spec != null) {
                    measurables.single().measure(constraints.copy(minHeight = spec, maxHeight = spec))
                    layout(constraints.maxWidth, constraints.maxHeight) {}
                } else {
                    val placeable = measurables.single().measure(constraints)
                    layout(placeable.width, placeable.height) { placeable.place(0, 0) }
                }
            }
        }
        rule.waitForIdle()
        exploration(true)
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        assertTrue(accessibilityAction(node(row(i)).id, accessibilityFocus))
        assertEquals(0f, pageOffset(), 0.5f)

        measureOnlyHeight = 520.dp
        rule.waitForIdle()
        measureOnlyHeight = null
        rule.waitForIdle()
        assertEquals("unplaced intermediate measure keeps scroll at 0", 0f, pageOffset(), 0.5f)

        val beforeEnd = node(row(i)).fullBottom()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertTrue("row $i ended at $beforeEnd px past the new stack's top ${stackTopPx()} px", beforeEnd > stackTopPx() + 1f)
        assertTrue("placed reservation still moves row $i above ${stackTopPx()} px", wholeAboveTheStack(i))
        assertTrue("scroll moved from 0 after placed shrink", pageOffset() > 0.5f)
    }

    /**
     * CODEX-3396-14 (#3395): opening a [CoverBanner] dialog on the same frame the viewport shrinks keeps the covered
     * tab page from scrolling, even though `CoverBanner` registers in a `DisposableEffect` after composition.
     */
    @Test
    fun CODEX_3396_14_openingACoverInTheSameFrameAsAViewportShrinkDoesNotScrollThePage() {
        var boxHeight by mutableStateOf(600.dp)
        var popupOpen by mutableStateOf(false)
        rule.setContent {
            Box(Modifier.width(384.dp).height(boxHeight)) {
                TodayWeatherShell(
                    ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"),
                    onRefresh = {},
                    onMenuRow = {},
                    onExit = {},
                    banner = TestBanner(wanted = false).host(),
                    popups = {
                        if (popupOpen) Box(Modifier.fillMaxSize()) { CoverBanner() }
                    },
                ) {
                    TabContent(refreshing = false, page = {
                        val scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                            repeat(ROWS) { i ->
                                Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable {}.testTag(row(i)))
                            }
                        }
                    })
                }
            }
        }
        rule.waitForIdle()
        exploration(true)
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        assertTrue(accessibilityAction(node(row(i)).id, accessibilityFocus))
        assertEquals(0f, pageOffset(), 0.5f)

        popupOpen = true
        boxHeight = 480.dp
        rule.waitForIdle()
        assertEquals("opening a tab cover in the same frame as a shrink keeps the page un-scrolled", 0f, pageOffset(), 0.5f)
    }

    /**
     * CODEX-3396-14 (#3395): opening an overlay's own [CoverBanner] dialog on the same frame the viewport shrinks keeps
     * the covered overlay list from scrolling (`BannerCovers.inPage`).
     */
    @Test
    fun CODEX_3396_14_openingAnInPageCoverInTheSameFrameAsAViewportShrinkDoesNotScrollTheOverlay() {
        var boxHeight by mutableStateOf(600.dp)
        var overPopupOpen by mutableStateOf(false)
        show(banner = TestBanner(wanted = false), height = { boxHeight }, longPage = true, over = { true }, overList = true,
            overDialog = { overPopupOpen })
        insets(navigation = 0)
        quiet()
        exploration(true)
        fun listOffset() = node(OVER_LIST).config[SemanticsProperties.VerticalScrollAxisRange].value()
        val overEnd = node(OVER_LIST).boundsInRoot.bottom
        val j = (0 until 40).last { node(overRow(it)).fullBottom() <= overEnd - 1f }
        assertTrue(accessibilityAction(node(overRow(j)).id, accessibilityFocus))
        assertEquals(0f, listOffset(), 0.5f)

        overPopupOpen = true
        boxHeight = 480.dp
        rule.waitForIdle()
        assertEquals("opening an in-page cover in the same frame as a shrink keeps the overlay list un-scrolled",
            0f, listOffset(), 0.5f)
    }

    /**
     * #3388 (BA-6, BA-10, BA-12): a reader at the end of a tab page keeps the exact end (last row whole above the
     * banner strip and clickable) after every BA-6 hiding condition that releases the strip (> 300 ms) and returns:
     * side menu, exit dialog, CoverBanner popup/loading/share sheet, tab hidesBanner (S02 editing), and keyboard.
     */
    @Test
    fun BA_6_scrollPositionRestoresAtEndAfterEveryHidingCondition() {
        val banner = TestBanner()
        var coverOpen by mutableStateOf(false)
        var tabHides by mutableStateOf(false)
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                banner = banner.host(),
                popups = { if (coverOpen) Box(Modifier.fillMaxSize()) { CoverBanner() } },
            ) {
                TabContent(refreshing = false, hidesBanner = tabHides, page = {
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                        repeat(ROWS) { i ->
                            Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag(row(i)))
                        }
                    }
                })
            }
        }
        rule.waitForIdle()
        insets()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val end = pageOffset()
        val stripTop = bounds(ShellTags.BANNER_STRIP).top
        near("last row starts whole above banner", stripTop, rule.onNodeWithTag(row(ROWS - 1)).getUnclippedBoundsInRoot().bottom)

        fun assertRestored(label: String) {
            assertTrue("$label: strip returned", exists(ShellTags.BANNER_STRIP))
            assertEquals("$label: offset restored to exact end", end, pageOffset(), 0.5f)
            near("$label: last row whole above banner", stripTop, rule.onNodeWithTag(row(ROWS - 1)).getUnclippedBoundsInRoot().bottom)
        }

        // Side menu > 300 ms
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertRestored("side menu")

        // Exit dialog > 300 ms
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        rule.waitForIdle()
        quiet()
        assertRestored("exit dialog")

        // CoverBanner (popup / loading / share sheet) > 300 ms
        coverOpen = true
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        coverOpen = false
        rule.waitForIdle()
        quiet()
        assertRestored("cover popup")

        // Tab hidesBanner (S02 editing) > 300 ms
        tabHides = true
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        tabHides = false
        rule.waitForIdle()
        quiet()
        assertRestored("tab hidesBanner")

        // Keyboard > 300 ms
        insets(ime = 300)
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        insets(ime = 0)
        quiet()
        assertRestored("keyboard")

        // Last row is still clickable without scrolling.
        rule.onNodeWithTag(row(ROWS - 1)).performTouchInput { click(Offset(width / 2f, height - 4f)) }
        rule.waitForIdle()
        assertEquals(listOf(ROWS - 1), rowTaps)
    }

    /** #3388 edge cases: partial clamp within one banner-height restores exact offset; middle of page is unchanged; brief (< 300 ms) hide changes nothing. */
    @Test
    fun BA_6_partialClampMiddleOfPageAndBriefHide() {
        val banner = TestBanner()
        show(banner, longPage = true)
        insets()
        quiet()
        val maxEnd = run {
            rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
            rule.waitForIdle()
            quiet()
            pageOffset()
        }

        // 1. Partially clamped: 40 px above max (less than 108 px strip).
        val partial = maxEnd - 40f
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -40f) }
        rule.waitForIdle()
        quiet()
        assertEquals(partial, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertTrue("partially clamped (${pageOffset()} < $partial)", pageOffset() < partial - 10f)
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("exact pre-release offset restored", partial, pageOffset(), 0.5f)

        // 2. Brief open/close (< 300 ms): strip never released, offset untouched.
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        repeat(14) {
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
        }
        assertTrue("strip still reserved under 300 ms", exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        quiet()
        assertEquals("brief hide keeps exact offset", partial, pageOffset(), 0.5f)

        // 3. Middle of page (not clamped when strip released): nothing changes.
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -2000f) }
        rule.waitForIdle()
        quiet()
        val middle = pageOffset()
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertEquals("not clamped in the middle", middle, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("unchanged on return", middle, pageOffset(), 0.5f)
    }

    /** #3388 edge case: manual scroll while banner is hidden (after strip release or with keyboard open) clears pending restore so we never jump against user scroll. */
    @Test
    fun BA_6_manualScrollWhileBannerHiddenClearsPendingRestore() {
        val banner = TestBanner()
        var tabHides by mutableStateOf(false)
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                banner = banner.host(),
            ) {
                TabContent(refreshing = false, hidesBanner = tabHides, page = {
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                        repeat(ROWS) { i ->
                            Text("row $i", Modifier.fillMaxWidth().height(48.dp).testTag(row(i)))
                        }
                    }
                })
            }
        }
        rule.waitForIdle()
        insets()
        quiet()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val end = pageOffset()

        // 1. After strip release (S02 editing): user scrolls up and even back down -> pending restore cleared.
        tabHides = true
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        val clamped = pageOffset()
        assertTrue("clamped on release", clamped < end - 10f)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -200f) }
        rule.waitForIdle()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 200f) }
        rule.waitForIdle()
        assertEquals(clamped, pageOffset(), 0.5f)
        tabHides = false
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("no jump after user scrolled while hidden", clamped, pageOffset(), 0.5f)

        // 2. While keyboard is open: user scrolls slightly up (still above clamped max) -> closing keyboard & strip return do NOT jump back.
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        assertEquals(end, pageOffset(), 0.5f)
        insets(ime = 300)
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -30f) }
        rule.waitForIdle()
        insets(ime = 0)
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("no jump after user scrolled with keyboard open", clamped, pageOffset(), 0.5f)
    }

    /** #3388 edge case: content change (refresh/place change) or tab switch while hidden clears pending restore. */
    @Test
    fun BA_6_contentChangeOrTabSwitchClearsPendingRestore() {
        val banner = TestBanner()
        var rowCount by mutableStateOf(ROWS)
        val nav = ShellNavigation(Tab.HOURLY)
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                banner = banner.host(),
                navigation = nav,
            ) { tab ->
                TabContent(refreshing = false, page = {
                    val scroll = androidx.compose.runtime.key(tab) { rememberScrollState() }
                    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                        repeat(rowCount) { i ->
                            Text("row $i", Modifier.fillMaxWidth().height(48.dp).testTag(row(i)))
                        }
                    }
                })
            }
        }
        rule.waitForIdle()
        insets()
        quiet()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val end = pageOffset()

        // 1. Content grows while menu is open -> pending restore cleared (does not jump after content changed).
        nav.menuOpen = true
        rule.waitForIdle()
        quiet()
        val clamped = pageOffset()
        assertTrue(clamped < end - 10f)
        rowCount = ROWS + 10
        rule.waitForIdle()
        nav.menuOpen = false
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("content height changed while hidden: no stale restore", clamped, pageOffset(), 0.5f)

        // 2. Tab switch while menu is open -> new tab starts at 0, never receives old tab's restore.
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        nav.menuOpen = true
        rule.waitForIdle()
        quiet()
        nav.selected = Tab.DAILY
        nav.menuOpen = false
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("new tab stays at 0", 0f, pageOffset(), 0.5f)
    }

    /** #3388 edge case: TalkBack accessibility-focus adjustment (#3270) and BA-6 scroll restore do not double-scroll. */
    @Test
    fun BA_6_talkBackFocusAndScrollRestoreDoNotDoubleScroll() {
        val banner = TestBanner()
        accessibleLongPage(banner)
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val maxEnd = pageOffset()
        // Partially clamped (40 px from end), with TalkBack focus on the last fully visible row above the stack.
        val partial = maxEnd - 40f
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -40f) }
        rule.waitForIdle()
        quiet()
        val focusedRow = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        assertTrue(accessibilityAction(node(row(focusedRow)).id, accessibilityFocus))

        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        val clamped = pageOffset()
        assertTrue("clamped below partial", clamped < partial - 10f)

        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertTrue("focused row stays whole above the stack", wholeAboveTheStack(focusedRow))
        assertEquals("reconciled without double-scroll: restored to partial offset", partial, pageOffset(), 1f)
    }

    /**
     * GEM-3430-2: scrolling to the end and opening a BA-6 hide in the same frame (before `snapshotFlow` drains), and
     * opening a second hide right after a strip-return restore, must not misclassify the pre-hide scroll or restore as
     * a manual scroll while hidden.
     */
    @Test
    fun GEM_3430_2_scrollAndHideInSameFrameAndBackToBackHidesStillRestore() {
        val banner = TestBanner()
        var coverOpen by mutableStateOf(false)
        rule.setContent {
            TodayWeatherShell(
                ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"),
                onRefresh = {},
                onMenuRow = {},
                onExit = {},
                banner = banner.host(),
                popups = { if (coverOpen) Box(Modifier.fillMaxSize()) { CoverBanner() } },
            ) {
                TabContent(refreshing = false, page = {
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                        repeat(ROWS) { i ->
                            Text("row $i", Modifier.fillMaxWidth().height(48.dp).testTag(row(i)))
                        }
                    }
                })
            }
        }
        rule.waitForIdle()
        insets()
        quiet()

        // 1. Scroll to end and open a hide in the same manual-clock tick before snapshotFlow drains.
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        coverOpen = true
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        quiet()
        assertFalse("strip released under cover", exists(ShellTags.BANNER_STRIP))
        val clamped = pageOffset()
        coverOpen = false
        rule.waitForIdle()
        quiet()
        assertTrue("strip returned", exists(ShellTags.BANNER_STRIP))
        val end = node(LONG_PAGE).config[SemanticsProperties.VerticalScrollAxisRange].maxValue()
        assertTrue("clamped was below end ($clamped < $end)", clamped < end - 10f)
        assertEquals("restored to exact end after same-frame scroll + hide", end, pageOffset(), 0.5f)

        // 2. Immediately open a second hide on the very next frame after strip return (before snapshotFlow drains).
        rule.mainClock.autoAdvance = false
        coverOpen = true
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        quiet()
        assertFalse("second hide released strip", exists(ShellTags.BANNER_STRIP))
        coverOpen = false
        rule.waitForIdle()
        quiet()
        assertTrue("strip returned after second hide", exists(ShellTags.BANNER_STRIP))
        assertEquals("restored to exact end after back-to-back hide", end, pageOffset(), 0.5f)
    }

    /** #3388 edge cases: window resize while hidden clears pending restore, and non-BA-6 no-fill release does not arm restore. */
    @Test
    fun BA_6_windowResizeClearsPendingRestoreAndNoFillDoesNotArmRestore() {
        val banner = TestBanner()
        var height by mutableStateOf<Dp?>(null)
        show(banner, longPage = true, height = { height })
        insets()
        quiet()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        val end = pageOffset()

        // 1. Non-BA-6 strip release (no-fill: banner.wanted = false -> true) does not arm BA-6 restore.
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        val afterNoFill = pageOffset()
        assertTrue("no-fill release expanded viewport and clamped ($afterNoFill < $end)", afterNoFill < end - 10f)
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("non-BA-6 release did not arm BA-6 restore", afterNoFill, pageOffset(), 0.5f)

        // 2. Window resize while BA-6 hidden clears pending restore.
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        quiet()
        assertEquals(end, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        // Resize window shorter and back while menu is open -> pending restore is cleared.
        height = 700.dp
        rule.waitForIdle()
        height = null
        rule.waitForIdle()
        val afterResize = pageOffset()
        rule.onNodeWithTag(ShellTags.MENU_BACK).performClick()
        rule.waitForIdle()
        quiet()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("window resize while hidden cleared pending restore", afterResize, pageOffset(), 0.5f)
    }
}
