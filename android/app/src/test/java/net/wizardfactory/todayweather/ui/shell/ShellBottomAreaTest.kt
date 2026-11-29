package net.wizardfactory.todayweather.ui.shell

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.platform.testTag
import androidx.compose.material3.Text
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.domain.shell.BottomArea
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
 * The shell's bottom area (#3259, specs/issue-3246.md BA-1 to BA-11) with a [TestBanner]: the order and the inset, the
 * non-interactive gap and margins, the strip reserved before the fill and kept through it, the transitions only at a
 * stable moment, the hides, the 360 dp omission at large text, the menu's targets and semantics, a new width and the
 * keyboard. BA-12 on the pages is `BottomAreaFitTest` and `BottomAreaDeviceTest` (device).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellBottomAreaTest {
    private companion object {
        const val LONG_PAGE = "long-page"
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun show(banner: TestBanner?, theme: Theme = Theme.LIGHT, width: () -> Dp? = { null }, longPage: Boolean = false) {
        rule.setContent {
            val w = width()
            Box(if (w != null) Modifier.width(w) else Modifier) {
                TodayWeatherShell(ShellState(theme, "KR", Tab.HOURLY, "2.1.0"), onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner?.host()) {
                    if (!longPage) TabContent() else TabContent(page = {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag(LONG_PAGE)) {
                            repeat(300) { Text("row $it", Modifier.height(48.dp)) }
                        }
                    })
                }
            }
        }
        rule.waitForIdle()
    }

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

    private fun quiet() {
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun near(message: String, expected: Dp, actual: Dp) = assertEquals(message, expected.value, actual.value, 0.6f)

    @Test
    fun BA_1_theViewportTheMenuTheGapTheStripAndTheInsetStackInOrder() {
        val banner = TestBanner()
        show(banner)
        insets()
        val page = bounds(ShellTags.page(Tab.HOURLY))
        val block = bounds(ShellTags.BOTTOM_MENU)
        val menu = bounds(ShellTags.TAB_MENU)
        val strip = bounds(ShellTags.BANNER_STRIP)
        val ad = bounds(ShellTags.BANNER)
        near("the viewport ends at the bottom area", block.top, page.bottom)
        near("the strip follows the menu block", block.bottom, strip.top)
        near("16 dp of gap between the menu and the banner", menu.bottom + BottomArea.GAP_DP.dp, ad.top)
        near("the inset once, under the strip", root().bottom - 48.dp, strip.bottom)
        near("8 dp under the banner", strip.bottom - BottomArea.STRIP_BOTTOM_DP.dp, ad.bottom)
        assertTrue("the banner is below the menu", ad.top >= menu.bottom)
    }

    @Test
    fun BA_2_theBannerHasTheStripsInnerWidthAndItsSurroundingsAreInert() {
        val banner = TestBanner()
        show(banner)
        val ad = bounds(ShellTags.BANNER)
        assertEquals(384 - 32, banner.reserved)
        near("16 dp margin", 16.dp, ad.left)
        near("the strip's inner width", (384 - 32).dp, ad.right - ad.left)
        near("50 dp, the banner's height", 50.dp, ad.bottom - ad.top)
        // A tap in the gap, in the strip's margins and under the banner reaches no tab and no banner.
        val menu = bounds(ShellTags.TAB_MENU)
        val strip = bounds(ShellTags.BANNER_STRIP)
        for ((x, y) in listOf(192.dp to (menu.bottom + ad.top) / 2, 8.dp to (ad.top + ad.bottom) / 2, 192.dp to (ad.bottom + strip.bottom) / 2)) {
            rule.onRoot().performTouchInput { click(androidx.compose.ui.geometry.Offset(x.toPx(), y.toPx())) }
            rule.waitForIdle()
        }
        assertEquals(0, banner.clicks)
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        rule.onNodeWithTag(ShellTags.BANNER).performClick()
        assertEquals("the banner itself is tappable", 1, banner.clicks)
    }

    @Test
    fun BA_3_theStripIsReservedBeforeTheFillAndTheFillMovesNothing() {
        val banner = TestBanner(loaded = false)
        show(banner)
        assertEquals("reserved while loading", 384 - 32, banner.reserved)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertFalse("inert while it loads", exists(ShellTags.BANNER))
        val menu = bounds(ShellTags.TAB_MENU)
        val page = bounds(ShellTags.page(Tab.HOURLY))
        banner.loaded = true
        rule.waitForIdle()
        assertTrue(exists(ShellTags.BANNER))
        assertEquals("BA-5: the fill does not move the menu", menu, bounds(ShellTags.TAB_MENU))
        assertEquals(page, bounds(ShellTags.page(Tab.HOURLY)))
    }

    @Test
    fun BA_4_BA_5_aNoFillDuringATouchKeepsTheStripUntilTheStableMomentAfter() {
        val banner = TestBanner(loaded = false)
        show(banner)
        val menu = bounds(ShellTags.TAB_MENU)
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        // The load fails while the finger is down: TwAds no longer wants the strip.
        banner.wanted = false
        rule.waitForIdle()
        quiet()
        assertEquals("kept while the touch goes on", menu, bounds(ShellTags.TAB_MENU))
        assertTrue(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.waitForIdle()
        assertEquals("not at the lift: a fling may follow", menu, bounds(ShellTags.TAB_MENU))
        quiet()
        assertFalse("reclaimed at the stable moment", exists(ShellTags.BANNER_STRIP))
        assertNull(banner.reserved)
        assertTrue("the menu moved down by the strip", bounds(ShellTags.TAB_MENU).top > menu.top)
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
        show(banner)
        assertFalse("the measured menu at the largest text leaves less than 360 dp with a banner", BottomArea.fits(window(), menuBlock(), 50))
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertNull("no slot: nothing is requested", banner.slot)
        near("BA-10: the viewport extends to the menu", bounds(ShellTags.BOTTOM_MENU).top, bounds(ShellTags.page(Tab.HOURLY)).bottom)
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
    private fun menuBlock() = bounds(ShellTags.BOTTOM_MENU).let { it.bottom.value - it.top.value }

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
    fun BA_10_withoutABannerThereIsNoStripAndNoGap() {
        show(TestBanner(wanted = false))
        insets()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        near("the inset once, under the menu", root().bottom - 48.dp, bounds(ShellTags.BOTTOM_MENU).bottom)
        near(bounds(ShellTags.BOTTOM_MENU).top, bounds(ShellTags.page(Tab.HOURLY)).bottom)
    }

    @Test
    fun BA_10_gestureNavigationWithoutABannerKeepsOnlyItsInset() {
        show(null)
        insets(navigation = 24)
        near("gesture navigation", root().bottom - 24.dp, bounds(ShellTags.BOTTOM_MENU).bottom)
    }

    @Test
    fun BA_11_theKeyboardHidesTheBannerAndEndsTheViewportAtItsTop() {
        val banner = TestBanner()
        show(banner)
        insets()
        assertTrue(exists(ShellTags.BANNER))
        val menu = bounds(ShellTags.TAB_MENU)
        insets(ime = 300)
        assertFalse("hidden at once", exists(ShellTags.BANNER))
        near("the page ends at the keyboard's top", root().bottom - 300.dp, bounds(ShellTags.page(Tab.HOURLY)).bottom)
        quiet()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        near("still at the keyboard's top without the strip", root().bottom - 300.dp, bounds(ShellTags.page(Tab.HOURLY)).bottom)
        insets(ime = 0)
        quiet()
        assertTrue("the keyboard closed: the banner returns", exists(ShellTags.BANNER))
        assertEquals(menu, bounds(ShellTags.TAB_MENU))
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
        rule.onNodeWithTag(LONG_PAGE).performTouchInput { swipeUp(startY = bottom - 20f, endY = top + 20f, durationMillis = 60) }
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
    }

    @Test
    fun theMenuSurfaceAndTheSelectedPillFollowTheTheme() {
        for (theme in listOf(Theme.LIGHT, Theme.DARK)) {
            val colors = ShellColors.of(theme, Tab.HOURLY)
            assertTrue("$theme pill differs from the surface", colors.tabIndicator != colors.tabBar)
        }
        show(TestBanner(), theme = Theme.DARK)
        assertTrue(exists(ShellTags.TAB_MENU))
    }
}
