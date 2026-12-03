package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
 * - An App Open presentation (spec PR-3, PR-4): TwAds holds the banner and stops wanting its strip, the ad hides the system
 *   bars, then it is dismissed and the next interaction ends the hold. The page keeps its offset near its end and far from it.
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
    private fun show(navigation: String) {
        systemUi.set(RobolectricSystemUi.STANDARD_STATUS_BAR, navigation)
        rule.activityRule.scenario.recreate()
        setContent()
        quiet()
        assertTrue("the strip is reserved", exists(ShellTags.BANNER_STRIP))
    }

    private fun setContent() {
        rule.activityRule.scenario.onActivity { activity ->
            activity.enableShellSystemBars()
            activity.setContent {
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
        rule.waitForIdle()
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
        // Presented: TwAds holds the banner and no longer wants its strip; the ad's activity hides the system bars.
        banner.held = true
        banner.wanted = false
        rule.waitForIdle()
        systemBars(shown = false)
        assertEquals("under the ad", before, offset(), 0.5f)
        // Dismissed: the bars come back; the banner stays hidden until the next interaction.
        systemBars(shown = true)
        assertEquals("after the dismissal", before, offset(), 0.5f)
        // The next interaction ends the hold and the banner wants its strip again.
        banner.held = false
        banner.wanted = true
        rule.waitForIdle()
        quiet()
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

    @Test
    fun recreationAtTheEndWithThreeButtonNavigationStaysAtTheEnd() = recreationKeepsTheEnd(RobolectricSystemUi.THREE_BUTTON_NAVIGATION)

    @Test
    fun recreationAtTheEndWithGestureNavigationStaysAtTheEnd() = recreationKeepsTheEnd(RobolectricSystemUi.GESTURAL_NAVIGATION)
}
