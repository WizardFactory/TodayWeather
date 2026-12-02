package net.wizardfactory.todayweather.ui.shell

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.background
import androidx.compose.ui.test.getBoundsInRoot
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
 * The shell's floating stack (#3270, the iOS layout of #3261; specs/issue-3246.md BA-1 to BA-11) with a [TestBanner]:
 * the page under the whole stack, the inset counted once, the banner 8 dp above the menu at its width (600 dp at most),
 * the strip's margins and gap taking their touches, the page's bottom content padding equal to the stack (the strip, not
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
        fun row(i: Int) = "row-$i"
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    /** Taps on each row of the long page. */
    private val rowTaps = mutableListOf<Int>()

    /** Pull-to-refresh requests of the long page. */
    private var refreshes = 0

    private fun show(banner: TestBanner?, theme: Theme = Theme.LIGHT, width: () -> Dp? = { null }, longPage: Boolean = false, height: () -> Dp? = { null },
                     over: () -> Boolean = { false }) {
        render = {
            val w = width()
            val h = height()
            Box((if (w != null) Modifier.width(w) else Modifier).then(if (h != null) Modifier.height(h) else Modifier)) {
                TodayWeatherShell(ShellState(theme, "KR", Tab.HOURLY, "2.1.0"), onRefresh = { refreshes++ }, onMenuRow = {}, onExit = {}, banner = banner?.host(),
                    overlay = { if (over()) Box(Modifier.fillMaxSize().testTag(OVER)) }) {
                    if (!longPage) TabContent() else TabContent(refreshing = false, page = {
                        val scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().verticalScroll(scroll).stackBringIntoView().testTag(LONG_PAGE)) {
                            // A horizontal scroller inside the page: the stack's padding is not its own.
                            Row(Modifier.horizontalScroll(rememberScrollState()).testTag(NESTED)) { Text("wide", Modifier.width(800.dp).height(40.dp)) }
                            repeat(ROWS) { i ->
                                Text("row $i", Modifier.fillMaxWidth().height(48.dp).clickable { rowTaps += i }.testTag(row(i)))
                                // A second horizontal scroller, low on the page: at the start it lies beside the menu.
                                if (i == 13) Row(Modifier.horizontalScroll(rememberScrollState()).testTag(NESTED_LOW)) { Text("wide", Modifier.width(1600.dp).height(40.dp)) }
                            }
                            StackSpacer()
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
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigation * 2))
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

    /** The page's end padding ([StackSpacer]): the stack over it, less the keyboard (0: none). */
    private fun stackPadding(): Dp = if (!exists(ShellTags.STACK_PADDING)) 0.dp
    else height(rule.onNodeWithTag(ShellTags.STACK_PADDING).getUnclippedBoundsInRoot())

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
        near("8 dp under the menu", block.bottom - BottomArea.MENU_PADDING_DP.dp, menu.bottom)
        near("the banner 8 dp above the menu", menu.top - BottomArea.GAP_DP.dp, ad.bottom)
        near("the strip starts at the banner's top", ad.top, strip.top)
        near("and ends at the menu's surface", menu.top, strip.bottom)
        near("the strip is the window's width", root().right - root().left, strip.right - strip.left)
    }

    @Test
    fun BA_2_theBannerHasTheMenusWidthAndItsSurroundingsTakeTheirTouches() {
        val banner = TestBanner()
        show(banner, longPage = true)
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        assertEquals(384 - 32, banner.reserved)
        near("16 dp margin", 16.dp, ad.left)
        near("the menu's left edge", menu.left, ad.left)
        near("the menu's right edge", menu.right, ad.right)
        near("50 dp, the banner's height", 50.dp, height(ad))
        // Rows lie under the whole stack: a tap in the gap or the margins beside the ad reaches no row, no tab, no banner.
        for ((x, y) in listOf(192.dp to (ad.bottom + menu.top) / 2, 8.dp to (ad.top + ad.bottom) / 2, root().right - 6.dp to (ad.top + ad.bottom) / 2,
            8.dp to (ad.bottom + menu.top) / 2)) {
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
        for ((x, y) in listOf(192.dp to (ad.bottom + menu.top) / 2, 8.dp to (ad.top + ad.bottom) / 2, root().right - 6.dp to (ad.top + ad.bottom) / 2)) {
            wiggle(x, y)
        }
        assertEquals("nothing beside or below the ad reacted", 1, banner.clicks)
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
            paddingAtRequest = tagged(ShellTags.STACK_PADDING).firstOrNull()?.let { with(rule.density) { it.size.height.toDp() } }
        }
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        assertEquals("a strip was reported", 384 - 32, banner.reserved)
        assertEquals("the strip is on screen when the banner is requested", true, stripAtRequest)
        near("and the pages' padding includes it", menuBlock + 50.dp, paddingAtRequest ?: 0.dp)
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
        assertEquals(Strip(384 - 32, 50), banner.reservedStrip)
        banner.heightDp = 60
        height = 700.dp
        rule.waitForIdle()
        quiet()
        assertEquals("the strip at the new adaptive height", Strip(384 - 32, 60), banner.reservedStrip)
        assertEquals(Strip(384 - 32, 60), banner.slotStrip)
        near("the strip's area grew", (60 + 8).dp, height(bounds(ShellTags.BANNER_STRIP)))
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

    /** CODEX-3271-5: a 220 dp window narrows the margins to 7 dp; the banner has exactly the menu's 206 dp width. */
    @Test
    fun BA_2_aNarrowWindowGivesTheBannerTheMenusWidth() {
        val banner = TestBanner()
        show(banner, width = { 220.dp })
        val menu = bounds(ShellTags.TAB_MENU)
        val ad = bounds(ShellTags.BANNER)
        near("7 dp margin", 7.dp, menu.left)
        near("the menu is 206 dp", 206.dp, menu.right - menu.left)
        assertEquals(206, banner.reserved)
        near("the ad at the menu's left edge", menu.left, ad.left)
        near("and its right edge", menu.right, ad.right)
    }

    @Test
    @Config(qualifiers = "w1024dp-h768dp-land")
    fun BA_2_aWideWindowCapsTheMenuAndTheBannerAt600Dp() {
        val banner = TestBanner()
        show(banner)
        assertEquals(600, banner.reserved)
        val ad = bounds(ShellTags.BANNER)
        val menu = bounds(ShellTags.TAB_MENU)
        near("the menu is 600 dp wide", 600.dp, menu.right - menu.left)
        near("centered", (root().right - 600.dp) / 2, menu.left)
        near("the banner at the menu's left edge", menu.left, ad.left)
        near("and its right edge", menu.right, ad.right)
    }

    @Test
    fun BA_3_theStripIsReservedBeforeTheFillAndTheFillMovesNothing() {
        val banner = TestBanner(loaded = false)
        show(banner, longPage = true)
        assertEquals("reserved while loading", 384 - 32, banner.reserved)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertFalse("inert while it loads", exists(ShellTags.BANNER))
        val menu = bounds(ShellTags.TAB_MENU)
        val padding = stackPadding()
        near("the padding includes the reserved strip before the fill", height(bounds(ShellTags.BOTTOM_MENU)) + 50.dp, padding)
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
    @Config(qualifiers = "w360dp-h520dp-port", fontScale = 1f)
    fun BA_7_theDefaultTextSizeKeepsTheBannerInAShortWindow() {
        val banner = TestBanner()
        show(banner)
        assertTrue(exists(ShellTags.BANNER))
        assertTrue(BottomArea.fits(window(), menuBlock(), 50))
    }

    @Test
    @Config(qualifiers = "w360dp-h520dp-port", fontScale = 2f)
    fun BA_7_largeFontOmitsTheBanner() {
        val banner = TestBanner()
        show(banner, longPage = true)
        assertFalse("the measured menu at the largest text leaves less than 360 dp with a banner", BottomArea.fits(window(), menuBlock(), 50))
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
        assertTrue("inset from the window's sides", menu.left >= 16.dp - 0.5.dp && root().right - menu.right >= 16.dp - 0.5.dp)
    }

    @Test
    @Config(qualifiers = "de-rDE-w320dp-h694dp-port", fontScale = 2f)
    fun BA_8_labelsWrapAndTheMenuGrowsAtTheLargestText() {
        show(null)
        val menu = bounds(ShellTags.TAB_MENU)
        assertTrue("taller than one 48 dp row", menu.bottom - menu.top > 56.dp)
        val labels = listOf(R.string.LOC_SAVED_LOCATIONS, R.string.LOC_HOURLY_FORECAST, R.string.LOC_DAILY_FORECAST, R.string.LOC_AIR_INFORMATION)
            .map { rule.activity.getString(it) }
        assertEquals("no label is cut", emptyList<String>(), ShellFit.texts(rule, "menu", null).filter { problem -> labels.any { label -> "\"$label\"" in problem } })
        for (tab in Tab.entries) assertTrue(bounds(ShellTags.tab(tab)).let { it.right - it.left >= 48.dp })
    }

    @Test
    fun BA_9_aNewWidthReservesAStripOfThatWidth() {
        val banner = TestBanner()
        var width by mutableStateOf<Dp?>(null)
        show(banner, width = { width })
        assertEquals(384 - 32, banner.reserved)
        width = 300.dp
        rule.waitForIdle()
        quiet()
        assertEquals(300 - 32, banner.reserved)
        near(300.dp - 32.dp, bounds(ShellTags.BANNER).let { it.right - it.left })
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
     * Release CI run 46790383800 (PullRefreshDeviceTest): the page's content runs on under the stack, so a drag that starts
     * there, beside the menu or under it, scrolls the page (as on iOS); the menu's own tabs and the banner's strip keep
     * their touches.
     */
    @Test
    fun aDragStartingBesideTheMenuScrollsThePage() {
        show(TestBanner(wanted = false), longPage = true)
        insets()
        fun offset() = rule.onNodeWithTag(LONG_PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        val menu = bounds(ShellTags.TAB_MENU)
        val y = (menu.top + menu.bottom) / 2
        rule.onRoot().performTouchInput {
            swipe(Offset(6.dp.toPx(), y.toPx()), Offset(6.dp.toPx(), y.toPx() - 300.dp.toPx()), durationMillis = 300)
        }
        rule.waitForIdle()
        assertTrue("the page scrolled (${offset()})", offset() > 0f)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
    }

    /**
     * CODEX-3271-15: at the page's top, a downward drag that starts beside the menu pulls to refresh, as one that starts on
     * the page above the stack does.
     */
    @Test
    fun aDownwardDragBesideTheMenuPullsToRefresh() {
        show(TestBanner(wanted = false), longPage = true)
        insets()
        val menu = bounds(ShellTags.TAB_MENU)
        val y = (menu.top + menu.bottom) / 2
        rule.onRoot().performTouchInput {
            swipe(Offset(6.dp.toPx(), y.toPx()), Offset(6.dp.toPx(), y.toPx() + 200.dp.toPx()), durationMillis = 400)
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("one refresh from a pull that started beside the menu", 1, refreshes)
    }

    /**
     * CODEX-3271-16: the area under the stack exposes no accessibility node of its own: every node whose bounds lie there
     * belongs to the page's content, the menu or the banner's strip.
     */
    @Test
    fun theAreaUnderTheStackExposesOnlyThePageMenuAndBanner() {
        show(TestBanner(), longPage = true)
        insets()
        val top = bounds(ShellTags.BANNER_STRIP).top
        fun all(node: androidx.compose.ui.semantics.SemanticsNode): List<androidx.compose.ui.semantics.SemanticsNode> =
            listOf(node) + node.children.flatMap(::all)
        val owners = setOf(LONG_PAGE, ShellTags.TAB_MENU, ShellTags.BOTTOM_MENU, ShellTags.BANNER_STRIP)
        val strays = all(rule.onRoot(useUnmergedTree = true).fetchSemanticsNode()).filter { node ->
            node.boundsInRoot.height > 0f && node.boundsInRoot.top >= top.value * rule.density.density - 1f &&
                generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsProperties.TestTag) in owners }
        }.map { "${it.id} ${it.config} ${it.boundsInRoot}" }
        assertEquals(emptyList<String>(), strays)
    }

    /**
     * CODEX-3271-17: a horizontal scroller whose visible part lies beside the menu moves with a horizontal swipe that starts
     * there, as on the page above the stack.
     */
    @Test
    fun aHorizontalSwipeOnAScrollerBesideTheMenuMovesIt() {
        show(TestBanner(wanted = false), longPage = true)
        insets()
        fun offset() = rule.onNodeWithTag(NESTED_LOW, useUnmergedTree = true).fetchSemanticsNode()
            .config[SemanticsProperties.HorizontalScrollAxisRange].value()
        val menu = bounds(ShellTags.TAB_MENU)
        val y = (menu.top + menu.bottom) / 2
        val scroller = rule.onNodeWithTag(NESTED_LOW, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertTrue("the scroller runs beside the menu ($scroller, menu $menu)", scroller.top < y && scroller.bottom > y)
        rule.onRoot().performTouchInput {
            val x = (root().right - 6.dp).toPx()
            swipe(Offset(x, y.toPx()), Offset(x - 250.dp.toPx(), y.toPx()), durationMillis = 300)
        }
        rule.waitForIdle()
        assertTrue("the scroller moved (${offset()})", offset() > 0f)
    }

    private fun composeView() = (rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup).getChildAt(0)

    /** Touch exploration on or off, as a screen reader turns it on (design D follows it), and accessibility enabled. */
    private fun exploration(on: Boolean) {
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(on)
        }
        rule.waitForIdle()
    }

    /** The window leaves touch mode, as its first key does on a device (ViewRootImpl): keyboard input (design D). */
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

    /** The long page with the strip reserved, in accessibility mode (touch exploration on): its viewport ends at the stack. */
    private fun accessibleLongPage(banner: TestBanner = TestBanner()) {
        show(banner, longPage = true)
        // API 24 keeps the window's own insets: the stand-in ones would count as a keyboard there.
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        exploration(true)
        quiet()
    }

    /**
     * Design D: with touch exploration on, the page's viewport ends at the stack's top and the page takes no end padding;
     * nothing of it lies under the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun withTouchExplorationThePageViewportEndsAtTheStack() {
        accessibleLongPage()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("the viewport ends at the stack's top", stackTopPx(), viewportBottomPx(), 1f)
        assertFalse("no end padding", exists(ShellTags.STACK_PADDING))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        assertTrue("scrolled to the end, the last row ends above the stack", wholeAboveTheStack(ROWS - 1))
    }

    /** Design D: keyboard input (Compose's input mode) ends the viewport at the stack's top too. */
    @Test
    fun withKeyboardInputThePageViewportEndsAtTheStack() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        assertEquals("touch: the page runs under the stack", pageBottomPx(), viewportBottomPx(), 1f)
        leaveTouchMode()
        assertEquals("keyboard: the viewport ends at the stack's top", stackTopPx(), viewportBottomPx(), 1f)
        assertFalse("no end padding", exists(ShellTags.STACK_PADDING))
    }

    private fun pageBottomPx() = node(ShellTags.page(Tab.HOURLY)).boundsInRoot.bottom

    /**
     * Design D's switch: touch exploration turned on and off changes only the viewport's padding; the reader stays on the
     * same rows (the scroll position and the first row shown).
     */
    @Test
    fun switchingTouchExplorationKeepsTheReadingPosition() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000f) }
        rule.waitForIdle()
        fun firstShown() = (0 until ROWS).first { node(row(it)).positionInRoot.y >= pageTopPx() - 0.5f }
        val offset = pageOffset()
        val first = firstShown()
        val top = node(row(first)).positionInRoot.y
        assertTrue("touch: the end padding", exists(ShellTags.STACK_PADDING))
        exploration(true)
        assertEquals("on: the viewport ends at the stack's top", stackTopPx(), viewportBottomPx(), 1f)
        assertFalse("on: no end padding", exists(ShellTags.STACK_PADDING))
        assertEquals("on: the same scroll position", offset, pageOffset(), 0.5f)
        assertEquals("on: the same first row, at the same place", top, node(row(first)).positionInRoot.y, 0.5f)
        exploration(false)
        assertEquals("off: the page runs under the stack", pageBottomPx(), viewportBottomPx(), 1f)
        assertTrue("off: the end padding again", exists(ShellTags.STACK_PADDING))
        assertEquals("off: the same scroll position", offset, pageOffset(), 0.5f)
        assertEquals("off: the same first row", first, firstShown())
    }

    /**
     * CODEX-3271-11 (design D): show-on-screen through the real node provider of a row past the viewport's end, and of a
     * node inside the low horizontal scroller, ends each whole above the stack; Compose's own handling does it.
     */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenBringsANodeUnderTheStackAboveIt() {
        accessibleLongPage()
        val i = rowUnderTheStack()
        assertTrue("the provider took the request", accessibilityAction(node(row(i)).id, showOnScreen))
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px", wholeAboveTheStack(i))
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, -node(LONG_PAGE).config[SemanticsProperties.VerticalScrollAxisRange].value()) }
        rule.waitForIdle()
        val wide = rule.onAllNodes(androidx.compose.ui.test.hasText("wide") and
            androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(NESTED_LOW)), useUnmergedTree = true).fetchSemanticsNodes().single()
        assertTrue("the low scroller starts past the viewport", wide.fullBottom() > stackTopPx() + 1f)
        // A service reaches a node the viewport partly shows: scroll until 20 px of the scroller show.
        val by = wide.positionInRoot.y + 20f - stackTopPx()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
        rule.waitForIdle()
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
     * CODEX-3271-12, -20, -24, -26 (design D): a row whose accessibility focus and show-on-screen put it whole just
     * above the menu; then the banner is reserved (also in the same frame as the request). The viewport now ends at the
     * new stack's top, so the banner never lies over the row: what shows of it ends above the stack, it keeps the focus,
     * and a show-on-screen brings it whole above the stack again.
     */
    @Test @Config(sdk = [24, 34])
    fun aLateBannerNeverCoversTheAccessibilityFocusedRow() {
        val banner = TestBanner(wanted = false)
        accessibleLongPage(banner)
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        val id = node(row(i)).id
        assertEquals("the focus and request were handled", listOf(true, true), accessibilityActions(id to accessibilityFocus, id to showOnScreen))
        val before = node(row(i)).fullBottom()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertTrue("row $i ended at $before px, past the new stack's top ${stackTopPx()} px", before > stackTopPx() + 1f)
        assertEquals("the viewport ends at the new stack's top", stackTopPx(), viewportBottomPx(), 1f)
        assertTrue("what shows of row $i (${node(row(i)).boundsInRoot}) ends above the stack", node(row(i)).boundsInRoot.bottom <= stackTopPx() + 1f)
        var focused: Boolean? = null
        rule.runOnUiThread { focused = composeView().accessibilityNodeProvider?.createAccessibilityNodeInfo(id)?.isAccessibilityFocused }
        assertEquals("row $i keeps the accessibility focus", true, focused)
        assertTrue(accessibilityAction(id, showOnScreen))
        assertTrue("show-on-screen brings row $i whole above the stack", wholeAboveTheStack(i))
    }

    /** CODEX-3271-12 (design D): a Tab-focused row just above the menu stays whole above the stack when the banner is reserved. */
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
     * CODEX-3271-18, -22, -27 (design D), in one frame: show-on-screen of a row past the viewport and the accessibility
     * focus on it; then in one frame show-on-screen of a row already shown, the first row's focus cleared and the shown
     * row focused. Each time the latest request ends whole above the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun consecutiveRequestsAndAMovedFocusEndWithTheLatestAboveTheStack() {
        accessibleLongPage()
        val lower = rowUnderTheStack()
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
     * CODEX-3271-23 (design D): the banner is reserved over an accessibility-focused row and gets no fill at once, in the
     * reservation itself; the page does not move.
     */
    @Test
    fun aStripReleasedAtOnceMovesNothing() {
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
        assertEquals("the page did not move", 0f, pageOffset(), 0.5f)
    }

    /**
     * CODEX-3271-25, -28, -30 (design D): with keyboard input, show-on-screen of a row past the viewport, then Shift+Tab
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
        exploration(false)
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
     * Seeded random sequences in accessibility mode (design D), cheap: show-on-screen, accessibility focus, banner reserved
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

    /**
     * CODEX-3271-14: a page that drew its content under the stack is replaced by one that draws none there;
     * the margin beside the menu shows the new page's background, not the old page's pixels.
     */
    @Test
    fun aPageThatLeavesTakesItsOverflowWithIt() {
        var magenta by mutableStateOf(true)
        rule.setContent {
            TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {}) {
                if (!magenta) TabContent() else TabContent(page = {
                    val scroll = rememberScrollState()
                    Column(Modifier.fillMaxSize().verticalScroll(scroll).stackBringIntoView()) {
                        androidx.compose.foundation.layout.Spacer(Modifier.fillMaxWidth().height(3000.dp)
                            .then(Modifier.background(androidx.compose.ui.graphics.Color.Magenta)))
                    }
                })
            }
        }
        rule.waitForIdle()
        val menu = bounds(ShellTags.TAB_MENU)
        fun marginPixel(): Int {
            val image = rule.onRoot().captureToImage().asAndroidBitmap()
            val d = rule.density.density
            return image.getPixel((menu.left.value / 2 * d).toInt(), ((menu.top.value + menu.bottom.value) / 2 * d).toInt())
        }
        assertEquals("the scrolled page runs under the stack", android.graphics.Color.MAGENTA, marginPixel())
        magenta = false
        rule.waitForIdle()
        val pixel = marginPixel()
        assertTrue("the margin shows the new page's background (${Integer.toHexString(pixel)})", pixel != android.graphics.Color.MAGENTA)
    }

    @Test
    fun BA_10_aNestedHorizontalScrollerTakesNoPadding() {
        show(TestBanner(), longPage = true)
        near("the horizontal scroller is its content's height", 40.dp, height(bounds(NESTED)))
        rule.onAllNodesWithTag(ShellTags.STACK_PADDING).assertCountEquals(1)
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

    /** A page over the tabs (settings) covers the menu; the banner floats over it and the page ends above the banner. */
    @Test
    fun aPageOverTheTabsCoversTheMenuAndEndsAboveTheBanner() {
        val banner = TestBanner()
        var over by mutableStateOf(false)
        show(banner, over = { over })
        insets()
        val menu = bounds(ShellTags.TAB_MENU)
        over = true
        rule.waitForIdle()
        val page = bounds(OVER)
        val strip = bounds(ShellTags.BANNER_STRIP)
        near("the page over the tabs ends at the banner's top", strip.top, page.bottom)
        assertTrue("the banner still shows over it", exists(ShellTags.BANNER))
        // The menu under the cover takes no tap.
        tapAt((menu.left + menu.right) / 2 + 60.dp, (menu.top + menu.bottom) / 2)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        over = false
        rule.waitForIdle()
        assertFalse(exists(OVER))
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
            assertTrue("$theme pill differs from the surface", colors.tabIndicator != colors.menuSurface)
        }
        show(TestBanner(), theme = Theme.DARK)
        assertTrue(exists(ShellTags.TAB_MENU))
    }
}
