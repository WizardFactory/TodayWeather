package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import org.junit.Assert.assertFalse
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ScrollAxisRange
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A page's scroll offset across what changes the window's system bars (#3297), with the window's own bars as Robolectric
 * emulates them ([RobolectricSystemUi]): a status bar and three-button or gesture navigation, edge to edge as the app lays
 * out (enableShellSystemBars).
 * - An App Open presentation (spec PR-3, PR-4): TwAds holds the banner, which hides its view while its strip stays
 *   planned (#3297 design F), the ad hides the system bars, then it is dismissed and the next interaction ends the hold.
 *   The page keeps its offset near its end and far from it.
 * - The activity's recreation at a page's end: the first frame lays out with the bars from before, so the end stays the end.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [24, 34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellScrollOffsetTest {
    private companion object {
        const val LONG_PAGE = "long-page"
        const val ROWS = 300
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val banner = TestBanner()
    private lateinit var systemUi: RobolectricSystemUi

    @Before
    fun keepSystemUi() {
        systemUi = RobolectricSystemUi.keep()
    }

    @After
    fun restoreSystemUi() {
        systemUi.restore()
    }

    /** A new window with a status bar and [navigation], then the shell with a long page in it. */
    private fun show(navigation: String, strip: Boolean = true) {
        systemUi.set(RobolectricSystemUi.STANDARD_STATUS_BAR, navigation)
        rule.activityRule.scenario.recreate()
        setContent()
        quiet()
        assertEquals("the strip", strip, exists(ShellTags.BANNER_STRIP))
    }

    /** The shell's height (null: the window's), as a window resized while the ad shows (CODEX-3348-3). */
    private var height by mutableStateOf<Dp?>(null)

    private fun setContent() {
        rule.activityRule.scenario.onActivity { activity ->
            activity.enableShellSystemBars()
            activity.setContent {
                val h = height
                Box(if (h != null) Modifier.height(h) else Modifier) {
                    TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {}, onMenuRow = {}, onExit = {},
                        banner = banner.host()) {
                        TabContent(refreshing = false, page = {
                            val scroll = rememberScrollState()
                            Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(LONG_PAGE)) {
                                repeat(ROWS) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp)) }
                            }
                        })
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true).fetchSemanticsNode()
    private fun viewportBottom() = node(ShellTags.PAGE_VIEWPORT).boundsInRoot.bottom
    private fun stripTop() = node(ShellTags.BANNER_STRIP).boundsInRoot.top

    /**
     * App Open is presented (#3297 design F): TwAds holds the banner, which hides its view while it still wants its strip,
     * and the ad covers the app until its dismissal.
     */
    private fun present() {
        banner.held = true
        banner.presented = true
        rule.waitForIdle()
    }

    /** The ad is dismissed: the bars come back and it no longer covers the app; the hold lasts until the next interaction. */
    private fun dismiss() {
        systemBars(shown = true)
        banner.presented = false
        rule.waitForIdle()
        quiet()
    }

    /** The next interaction ends the hold: the banner shows again. */
    private fun endHold() {
        banner.held = false
        rule.waitForIdle()
        quiet()
    }

    /** CODEX-3348-7: the strip stays reserved and empty, and the viewport ends where it ended. */
    private fun assertEmptyStripAt(where: String, viewport: Float, strip: Float) {
        assertTrue("$where: the strip is reserved", exists(ShellTags.BANNER_STRIP))
        assertFalse("$where: the banner is hidden", exists(ShellTags.BANNER))
        assertEquals("$where: the strip's top", strip, stripTop(), 0.5f)
        assertEquals("$where: the viewport's end", viewport, viewportBottom(), 0.5f)
    }

    private fun quiet() {
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun range(): ScrollAxisRange = rule.onNodeWithTag(LONG_PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
    private fun offset() = range().value()
    private fun end() = range().maxValue()

    private fun scrollBy(px: Float) {
        rule.onNodeWithTag(LONG_PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, px) }
        rule.waitForIdle()
        quiet()
    }

    /** The ad's activity over the app hides the system bars, as an App Open ad does; its dismissal shows them again. */
    private fun systemBars(shown: Boolean) {
        rule.activityRule.scenario.onActivity {
            val controller = WindowCompat.getInsetsController(it.window, it.window.decorView)
            if (shown) controller.show(WindowInsetsCompat.Type.systemBars()) else controller.hide(WindowInsetsCompat.Type.systemBars())
        }
        rule.waitForIdle()
        quiet()
    }

    /** Spec PR-3, PR-4: presented over a page [fromEnd] px from its end, dismissed, then the hold ends: the offset stays. */
    private fun appOpenKeepsTheOffset(fromEnd: Float) {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        scrollBy(1_000_000f)
        scrollBy(-fromEnd)
        val before = offset()
        assertEquals("the page starts $fromEnd px from its end", fromEnd, end() - before, 0.5f)
        val viewport = viewportBottom()
        val strip = stripTop()
        // Presented: TwAds holds the banner and no longer wants its strip; the ad's activity hides the system bars.
        present()
        systemBars(shown = false)
        assertEquals("under the ad", before, offset(), 0.5f)
        assertEmptyStripAt("under the ad", viewport, strip)
        // Dismissed: the bars come back; the banner stays hidden until the next interaction.
        dismiss()
        assertEquals("after the dismissal", before, offset(), 0.5f)
        assertEmptyStripAt("after the dismissal", viewport, strip)
        endHold()
        assertEquals("after the hold", before, offset(), 0.5f)
        assertTrue(exists(ShellTags.BANNER))
    }

    /**
     * Closer to its end than the viewport would grow under the ad: the status bar (48 px), three-button navigation
     * (112 px) and the strip (100 px) together.
     */
    @Test
    fun appOpenKeepsTheOffsetOfAPageNearItsEnd() = appOpenKeepsTheOffset(150f)

    @Test
    fun appOpenKeepsTheOffsetOfAPageFarFromItsEnd() = appOpenKeepsTheOffset(5_000f)

    /** A return without an ad: nothing changes. */
    @Test
    fun aPlainReturnKeepsTheOffset() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        scrollBy(1_000_000f)
        scrollBy(-300f)
        val before = offset()
        rule.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        rule.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        rule.waitForIdle()
        quiet()
        assertEquals(before, offset(), 0.5f)
    }

    /** The activity's recreation at a page's end with [navigation]: the page is at its end afterwards. */
    private fun recreationKeepsTheEnd(navigation: String) {
        show(navigation)
        scrollBy(1_000_000f)
        val end = offset()
        assertEquals("at the end", end(), end, 0.5f)
        rule.activityRule.scenario.recreate()
        setContent()
        quiet()
        assertTrue("the strip is still reserved", exists(ShellTags.BANNER_STRIP))
        assertEquals("the same end", end, end(), 0.5f)
        assertEquals("still at the end", end, offset(), 0.5f)
    }

    /** CODEX-3348-1: the activity is recreated while the ad hides the system bars; after it the page is where it was. */
    @Test
    fun aRecreationUnderTheAdKeepsTheOffset() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        scrollBy(1_000_000f)
        scrollBy(-150f)
        val before = offset()
        present()
        systemBars(shown = false)
        rule.activityRule.scenario.recreate()
        setContent()
        // The new window: the ad still shows over it and hides the bars.
        systemBars(shown = false)
        assertEquals("recreated under the ad", before, offset(), 0.5f)
        dismiss()
        assertEquals("after the dismissal", before, offset(), 0.5f)
        endHold()
        assertEquals("after the hold", before, offset(), 0.5f)
    }

    /** CODEX-3348-2: the side menu scrolled to its end keeps its offset while the ad hides the system bars. */
    @Test
    @Config(qualifiers = "ko-rKR-w384dp-h480dp-xhdpi")
    fun theSideMenuAtItsEndKeepsItsOffsetUnderTheAd() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION, strip = false)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.waitForIdle()
        quiet()
        val list = rule.onNode(SemanticsMatcher.keyIsDefined(SemanticsProperties.VerticalScrollAxisRange) and hasAnyAncestor(hasTestTag(ShellTags.MENU)))
        fun menuRange() = list.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]
        list.performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        rule.waitForIdle()
        val end = menuRange().value()
        assertTrue("the menu scrolls", end > 0f)
        present()
        systemBars(shown = false)
        assertEquals("under the ad", end, menuRange().value(), 0.5f)
        dismiss()
        assertEquals("after the dismissal", end, menuRange().value(), 0.5f)
    }

    /**
     * CODEX-3348-3: the window shrinks while the ad shows, so short that BA-7 omits the banner: the strip goes at once,
     * and does not come back after the hold.
     */
    @Test
    fun aWindowThatShrinksUnderTheAdDropsTheStripAtOnce() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        present()
        systemBars(shown = false)
        height = 400.dp
        rule.waitForIdle()
        assertFalse("omitted in the new window at once", exists(ShellTags.BANNER_STRIP))
        assertEquals(null, banner.slot)
        dismiss()
        assertFalse("still omitted after the dismissal", exists(ShellTags.BANNER_STRIP))
        endHold()
        assertFalse("and after the hold", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-3: while the ad is presented the window goes 832 -> 400 -> 832 dp: the strip is omitted at 400 dp (BA-7)
     * and placed again at 832 dp, at once, as for any wanted strip.
     */
    @Test
    fun aWindowThatShrinksAndGrowsBackUnderTheAdGetsItsStripBack() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        val strip = stripTop()
        val viewport = viewportBottom()
        present()
        height = 400.dp
        rule.waitForIdle()
        assertFalse("omitted at 400 dp", exists(ShellTags.BANNER_STRIP))
        height = null
        rule.waitForIdle()
        assertEmptyStripAt("832 dp again", viewport, strip)
    }

    /**
     * CODEX-3348-8: hold at 832 dp, the window shrinks to 400 dp, the activity is recreated at 400 dp, then the window is
     * 832 dp again: the strip returns, empty. The hold is TwAds's, which outlives the activity.
     */
    @Test
    fun aRecreationAtTheNarrowWindowUnderTheAdKeepsTheStripToReturn() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        val strip = stripTop()
        val viewport = viewportBottom()
        present()
        systemBars(shown = false)
        height = 400.dp
        rule.waitForIdle()
        assertFalse("omitted at 400 dp", exists(ShellTags.BANNER_STRIP))
        rule.activityRule.scenario.recreate()
        setContent()
        systemBars(shown = false)
        assertFalse("still omitted after the recreation", exists(ShellTags.BANNER_STRIP))
        height = null
        rule.waitForIdle()
        assertEmptyStripAt("832 dp again", viewport, strip)
    }

    /** CODEX-3348-3: the activity is recreated under the ad in a window too short for the banner: the strip is omitted. */
    @Test
    fun aRecreationUnderTheAdIntoAShortWindowOmitsTheStrip() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        present()
        systemBars(shown = false)
        rule.activityRule.scenario.recreate()
        height = 400.dp
        setContent()
        quiet()
        assertFalse("omitted in the new window", exists(ShellTags.BANNER_STRIP))
        assertEquals(null, banner.slot)
        // And in a window that fits again, the wanted strip returns, empty.
        height = null
        rule.waitForIdle()
        assertTrue("placed again", exists(ShellTags.BANNER_STRIP))
        assertFalse("empty", exists(ShellTags.BANNER))
    }

    /**
     * CODEX-3348-4: a release queued by a lift before the presentation does not run while the ad is presented, and runs
     * at the stable moment after it.
     */
    @Test
    fun aReleaseQueuedBeforeThePresentationWaitsForTheAdToEnd() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        scrollBy(1_000_000f)
        scrollBy(-150f)
        val before = offset()
        val viewport = viewportBottom()
        val strip = stripTop()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        // TwAds stops wanting the strip while the finger is down; the lift queues the release for the quiet moment.
        banner.wanted = false
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.waitForIdle()
        present()
        quiet()
        assertEmptyStripAt("the quiet moment under the ad", viewport, strip)
        assertEquals(before, offset(), 0.5f)
        systemBars(shown = false)
        quiet()
        assertEmptyStripAt("the bars hidden", viewport, strip)
        dismiss()
        assertFalse("released after the ad", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-4, the reviewer's order: a no-fill under the finger, the lift queues the release for 300 ms later, App
     * Open is presented 298 ms after the lift, and the timer fires before any frame: the strip machine reads the
     * presentation at that moment, so the strip stays and the page does not move.
     */
    @Test
    fun aPresentationJustBeforeTheQuietTimerKeepsTheStrip() {
        show(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)
        scrollBy(1_000_000f)
        scrollBy(-150f)
        val before = offset()
        val viewport = viewportBottom()
        val strip = stripTop()
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        banner.wanted = false
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.mainClock.advanceTimeBy(298, ignoreFrameDuration = true)
        banner.held = true
        banner.presented = true
        rule.mainClock.advanceTimeBy(10, ignoreFrameDuration = true)
        rule.mainClock.autoAdvance = true
        rule.waitForIdle()
        assertEmptyStripAt("the timer under the ad", viewport, strip)
        assertEquals(before, offset(), 0.5f)
    }

    @Test
    fun recreationAtTheEndWithThreeButtonNavigationStaysAtTheEnd() = recreationKeepsTheEnd(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)

    @Test
    fun recreationAtTheEndWithGestureNavigationStaysAtTheEnd() = recreationKeepsTheEnd(RobolectricSystemUi.GESTURAL_NAVIGATION)
}
