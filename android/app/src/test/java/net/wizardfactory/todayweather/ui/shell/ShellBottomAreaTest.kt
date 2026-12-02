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
                        Column(Modifier.fillMaxSize().verticalScroll(scroll).stackBringIntoView(scroll).testTag(LONG_PAGE)) {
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

    /** Accessibility on, with touch exploration, as a screen reader turns it on. */
    private fun accessibility() {
        org.robolectric.Shadows.shadowOf(rule.activity.getSystemService(android.view.accessibility.AccessibilityManager::class.java)).apply {
            setEnabled(true)
            setTouchExplorationEnabled(true)
        }
    }

    /** The window leaves touch mode, as its first key does on a device (ViewRootImpl), so clickables take the focus. */
    private fun leaveTouchMode() {
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType).apply { isAccessible = true }.invoke(root, false)
        }
        rule.waitForIdle()
    }

    /** Performs [action] on the node [id] through the compose view's real accessibility node provider, as a service does. */
    private fun accessibilityAction(id: Int, action: Int): Boolean {
        accessibility()
        var handled = false
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider ?: error("no accessibility node provider")
            handled = provider.performAction(id, action, null)
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        return handled
    }

    private val showOnScreen = android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction.ACTION_SHOW_ON_SCREEN.id

    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
    private fun androidx.compose.ui.semantics.SemanticsNode.fullBottom() = positionInRoot.y + size.height
    private fun pageOffset() = node(LONG_PAGE).config[SemanticsProperties.VerticalScrollAxisRange].value()
    /** The stack's top: the strip's while one is reserved, else the menu block's. */
    private fun stackTopPx() = node(if (exists(ShellTags.BANNER_STRIP)) ShellTags.BANNER_STRIP else ShellTags.BOTTOM_MENU).boundsInRoot.top

    /** The first row whose bottom runs under the stack's top: it shows, partly, above the banner. */
    private fun rowUnderTheStack(): Int = (0 until ROWS).first { node(row(it)).fullBottom() > stackTopPx() + 1f }

    /**
     * CODEX-3271-11 through the real node provider: show-on-screen of a row that runs under the stack ends with the row
     * whole above the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenBringsANodeUnderTheStackAboveIt() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        val i = rowUnderTheStack()
        assertTrue("the provider took the request", accessibilityAction(node(row(i)).id, showOnScreen))
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px",
            node(row(i)).fullBottom() <= stackTopPx() + 1f)
    }

    /** CODEX-3271-11: the same for a node inside the low horizontal scroller; Compose scrolls that scroller as well. */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenBringsANodeInANestedScrollerAboveTheStack() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        val wide = rule.onAllNodes(androidx.compose.ui.test.hasText("wide") and
            androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(NESTED_LOW)), useUnmergedTree = true).fetchSemanticsNodes().single()
        assertTrue("the low scroller starts under the stack", wide.fullBottom() > stackTopPx() + 1f)
        assertTrue(accessibilityAction(wide.id, showOnScreen))
        val after = node(NESTED_LOW)
        assertTrue("the low scroller ends at ${after.fullBottom()} px, the stack's top is ${stackTopPx()} px", after.fullBottom() <= stackTopPx() + 1f)
    }

    /** Show-on-screen of a row already above the stack, or of a node outside the page (a menu tab), scrolls nothing. */
    @Test @Config(sdk = [24, 34])
    fun accessibilityShowOnScreenOfAVisibleRowOrTheMenuScrollsNothing() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 300f) }
        rule.waitForIdle()
        val before = pageOffset()
        val visible = (0 until ROWS).first { node(row(it)).boundsInRoot.top > node(LONG_PAGE).boundsInRoot.top + 200f }
        accessibilityAction(node(row(visible)).id, showOnScreen)
        assertEquals("a row above the stack: no scroll", before, pageOffset(), 0.5f)
        accessibilityAction(node(ShellTags.tab(Tab.DAILY)).id, showOnScreen)
        assertEquals("a menu tab: no scroll", before, pageOffset(), 0.5f)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
    }

    /** Another action through the same provider, a click on a row under the stack, runs the row's handler and scrolls nothing. */
    @Test @Config(sdk = [24, 34])
    fun anotherAccessibilityActionIsUnaffected() {
        val banner = TestBanner()
        show(banner, longPage = true)
        insets()
        quiet()
        val i = rowUnderTheStack()
        val before = pageOffset()
        assertTrue("the click was handled",
            accessibilityAction(node(row(i)).id, android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK))
        assertEquals("the row's own handler ran", listOf(i), rowTaps)
        assertEquals("nothing scrolled", before, pageOffset(), 0.5f)
        assertEquals("the banner took no click", 0, banner.clicks)
    }

    /**
     * CODEX-3271-18: in the same frame, show-on-screen of a row under the stack and then of a row already shown; only the
     * latest request is corrected, so the shown row stays where Compose alone leaves it (it needs no scroll).
     */
    @Test @Config(sdk = [24, 34])
    fun onlyTheLatestShowOnScreenIsCorrected() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        val under = rowUnderTheStack()
        val shown = (0 until ROWS).first { node(row(it)).positionInRoot.y > node(ShellTags.page(Tab.HOURLY)).positionInRoot.y + 100f }
        val top = node(row(shown)).positionInRoot.y
        val before = pageOffset()
        val ids = listOf(node(row(under)).id, node(row(shown)).id)
        accessibility()
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider ?: error("no accessibility node provider")
            handled = ids.map { provider.performAction(it, showOnScreen, null) }
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("both requests were handled", listOf(true, true), handled)
        assertEquals("row $shown stays where Compose leaves it", top, node(row(shown)).positionInRoot.y, 0.5f)
        assertEquals("nothing scrolled", before, pageOffset(), 0.5f)
    }

    /**
     * CODEX-3271-19: Tab focuses a row; the reader scrolls past it with the mouse wheel; then the banner is reserved. The
     * row did not show before the stack grew, so the page stays where the reader left it.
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
        val pageTop = node(ShellTags.page(Tab.HOURLY)).positionInRoot.y
        var wheels = 0
        while (node(row(i)).fullBottom() > pageTop && wheels++ < 40) {
            rule.onNodeWithTag(LONG_PAGE).performMouseInput { moveTo(center); scroll(3f) }
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
        }
        assertTrue("the wheel scrolled row $i off the page's top", node(row(i)).fullBottom() <= pageTop)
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
     * CODEX-3271-20: an accessibility service focuses a row that shows whole just above the menu (and shows it on
     * screen); then the banner is reserved over it. The row ends whole above the new stack and keeps the focus.
     */
    @Test
    fun aGrowingStackKeepsTheAccessibilityFocusedRowAboveIt() = lateBannerOverAnAccessibilityFocusedRow(injectInsets = true)

    /**
     * CODEX-3271-24: the same on API 24 (the shell reads Compose's delegate through AndroidX's reflection there) with the
     * window's own insets, where the stand-in insets would leave no room for the banner.
     */
    @Test @Config(sdk = [24])
    fun aGrowingStackKeepsTheAccessibilityFocusedRowAboveItOnApi24() = lateBannerOverAnAccessibilityFocusedRow(injectInsets = false)

    private fun lateBannerOverAnAccessibilityFocusedRow(injectInsets: Boolean) {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        if (injectInsets) insets()
        quiet()
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        accessibility()
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider ?: error("no accessibility node provider")
            val id = node(row(i)).id
            handled = listOf(provider.performAction(id, android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null),
                provider.performAction(id, showOnScreen, null))
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the focus and show-on-screen were handled", listOf(true, true), handled)
        val before = node(row(i)).fullBottom()
        banner.wanted = true
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        // The row moves only by the correction: where it ended before, the new stack covers it.
        assertTrue("row $i ended at $before px, under the new stack's top ${stackTopPx()} px", before > stackTopPx() + 1f)
        assertTrue("row $i now ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px",
            node(row(i)).fullBottom() <= stackTopPx() + 1f)
        var focused: Boolean? = null
        rule.runOnUiThread { focused = composeView().accessibilityNodeProvider?.createAccessibilityNodeInfo(node(row(i)).id)?.isAccessibilityFocused }
        assertEquals("row $i keeps the accessibility focus", true, focused)
    }

    /**
     * CODEX-3271-22: show-on-screen of a row under the stack, then in the same frame its accessibility focus is cleared
     * and a row already shown higher up takes it. The moved focus drops the correction: the upper row stays where Compose
     * alone leaves it.
     */
    @Test @Config(sdk = [24, 34])
    fun aMovedAccessibilityFocusDropsTheShowOnScreenCorrection() {
        show(TestBanner(), longPage = true)
        // API 24 keeps the window's own insets (CODEX-3271-24): the stand-in ones would count as a keyboard there.
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        val lowerRow = rowUnderTheStack()
        // Compose alone does not scroll: the lower row lies inside the page, only under the stack.
        assertTrue("row $lowerRow lies inside the page", node(row(lowerRow)).fullBottom() <= node(ShellTags.page(Tab.HOURLY)).boundsInRoot.bottom)
        val lower = node(row(lowerRow)).id
        val upperRow = (0 until ROWS).first { node(row(it)).positionInRoot.y > node(ShellTags.page(Tab.HOURLY)).positionInRoot.y + 20f }
        val upper = node(row(upperRow)).id
        val top = node(row(upperRow)).positionInRoot.y
        val before = pageOffset()
        accessibility()
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider ?: error("no accessibility node provider")
            val focus = android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS
            val clear = android.view.accessibility.AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS
            handled = listOf(provider.performAction(lower, focus, null), provider.performAction(lower, showOnScreen, null),
                provider.performAction(lower, clear, null), provider.performAction(upper, focus, null))
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("all four actions were handled", listOf(true, true, true, true), handled)
        assertEquals("row $upperRow stays where Compose leaves it", top, node(row(upperRow)).positionInRoot.y, 0.5f)
        assertEquals("nothing scrolled", before, pageOffset(), 0.5f)
    }

    /**
     * CODEX-3271-23: the banner is reserved over an accessibility-focused row and gets no fill at once, in the reservation
     * itself; the strip is released before the correction runs, and the page does not move.
     */
    @Test
    fun aStripReleasedAtOnceMovesNothing() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        insets()
        quiet()
        val i = (0 until ROWS).last { node(row(it)).fullBottom() <= stackTopPx() - 1f }
        val stackTop = stackTopPx()
        assertEquals("the page starts at its top", 0f, pageOffset(), 0.5f)
        accessibility()
        var handled = false
        rule.runOnUiThread {
            handled = composeView().accessibilityNodeProvider!!.performAction(node(row(i)).id,
                android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        }
        rule.waitForIdle()
        assertTrue("the focus was handled", handled)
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
     * CODEX-3271-25: Tab focuses a row near the page's top; show-on-screen of a row under the stack starts a correction;
     * three frames later Shift+Tab moves the focus to the row above. The correction was one immediate scroll, so nothing
     * moves after the key: the newly focused row ends whole inside the page.
     */
    @Test
    fun shiftTabAfterACorrectionLeavesTheNewlyFocusedRowShown() {
        show(TestBanner(), longPage = true)
        insets()
        quiet()
        leaveTouchMode()
        rule.onNodeWithTag(row(1)).requestFocus()
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("row 1 has the focus", true, node(row(1)).config.getOrNull(SemanticsProperties.Focused))
        // The lowest row still inside the page, deep under the stack: Compose alone does not scroll for it, the correction
        // moves the page far (more than row 0's distance from the page's top).
        val pageBottom = node(ShellTags.page(Tab.HOURLY)).boundsInRoot.bottom
        val underRow = (0 until ROWS).last { node(row(it)).fullBottom() <= pageBottom }
        assertTrue("row $underRow runs under the stack", node(row(underRow)).fullBottom() > stackTopPx() + 100f)
        val under = node(row(underRow)).id
        accessibility()
        rule.mainClock.autoAdvance = false
        rule.runOnUiThread { composeView().accessibilityNodeProvider!!.performAction(under, showOnScreen, null) }
        repeat(3) { rule.mainClock.advanceTimeByFrame() }
        rule.onRoot().performKeyInput { withKeyDown(Key.ShiftLeft) { pressKey(Key.Tab) } }
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("row 0 has the focus", true, node(row(0)).config.getOrNull(SemanticsProperties.Focused))
        val pageTop = node(ShellTags.page(Tab.HOURLY)).positionInRoot.y
        assertTrue("row 0 starts at ${node(row(0)).positionInRoot.y} px, inside the page from $pageTop px",
            node(row(0)).positionInRoot.y >= pageTop - 0.5f && node(row(0)).fullBottom() <= stackTopPx() + 1f)
    }

    /**
     * CODEX-3271-26: a row that the menu partly covers has the accessibility focus; show-on-screen of it and a banner
     * reserved in the same frame. The request stays and is measured against the new stack: the row ends above it.
     */
    @Test @Config(sdk = [24, 34])
    fun aShowOnScreenWithABannerReservedInTheSameFrameEndsAboveTheNewStack() {
        val banner = TestBanner(wanted = false)
        show(banner, longPage = true)
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        val i = rowUnderTheStack()
        val id = node(row(i)).id
        accessibility()
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider!!
            handled = listOf(provider.performAction(id, android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null),
                provider.performAction(id, showOnScreen, null))
            banner.wanted = true
        }
        rule.waitForIdle()
        quiet()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the focus and the request were handled", listOf(true, true), handled)
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px", node(row(i)).fullBottom() <= stackTopPx() + 1f)
    }

    /**
     * CODEX-3271-27: show-on-screen of a row the stack partly covers, then the accessibility focus on the same row; the
     * focus on the requested node keeps the request, and the row ends above the stack.
     */
    @Test @Config(sdk = [24, 34])
    fun theAccessibilityFocusOnTheRequestedRowKeepsItsRequest() {
        show(TestBanner(), longPage = true)
        if (android.os.Build.VERSION.SDK_INT > 24) insets()
        quiet()
        val i = rowUnderTheStack()
        val id = node(row(i)).id
        accessibility()
        var handled = listOf<Boolean>()
        rule.runOnUiThread {
            val provider = composeView().accessibilityNodeProvider!!
            handled = listOf(provider.performAction(id, showOnScreen, null),
                provider.performAction(id, android.view.accessibility.AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null))
        }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertEquals("the request and the focus were handled", listOf(true, true), handled)
        assertTrue("row $i ends at ${node(row(i)).fullBottom()} px, the stack's top is ${stackTopPx()} px", node(row(i)).fullBottom() <= stackTopPx() + 1f)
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
                    Column(Modifier.fillMaxSize().verticalScroll(scroll).stackBringIntoView(scroll)) {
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
