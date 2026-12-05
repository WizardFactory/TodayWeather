package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.ads.BannerAdapter
import net.wizardfactory.todayweather.ads.TwAds
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The shell with the app's real banner decision, [TwAds], wired as MainActivity wires it (#3297 design F), a long page and
 * a banner adapter whose loads answer when told. The presentation's start and end are `TwAds`' own calls, at exact times
 * with no frame or idle wait between them (CODEX-3348-4, -14, -17, -18).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class ShellTwAdsTest {
    @get:Rule val rule = createComposeRule()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    @After fun stop() = scope.cancel()

    private class Source : RemoteConfigSource {
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) = done(true)
        override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
        override fun values() = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0", RemoteBannerConfig.APP_BANNER_ENABLED to "true")
    }

    /** Requests of a width in [noFill] fail at once; the others stay loading until [fail] answers the last of them. */
    private class Adapter(val noFill: Set<Int> = emptySet()) : BannerAdapter {
        val widths = mutableListOf<Int>()
        private var failed: (() -> Unit)? = null
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: () -> Unit) {
            widths += widthDp
            if (widthDp in noFill) onFailed() else failed = onFailed
        }
        override fun destroy() {}
        fun fail() = failed!!.invoke()
    }

    private var width by mutableStateOf<Dp>(300.dp)
    private val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime }

    private fun show(adapter: Adapter) {
        ads.attach(adapter)
        ads.onSdkReady()
        rule.setContent {
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            val presented by ads.presented.collectAsState()
            val banner = ShellBanner(wanted, shown, heightDp = { 50 }, place = ads::place, presented = { presented || ads.presented.value },
                presentation = ads) { Box(Modifier.fillMaxSize()) }
            Box(Modifier.width(width)) {
                TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner) {
                    TabContent(refreshing = false, page = {
                        val scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(PAGE)) {
                            repeat(300) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp)) }
                        }
                    })
                }
            }
        }
        settle()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun offset() = rule.onNodeWithTag(PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()

    private fun settle() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun scrollBy(px: Float) {
        rule.onNodeWithTag(PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, px) }
        settle()
    }

    /** A no-fill answers while a finger is down, then the finger lifts at an exact time: the release is queued. */
    private fun noFillUnderAFingerThenLift(adapter: Adapter) {
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        rule.waitForIdle()
        adapter.fail()
        rule.waitForIdle()
        assertFalse("no fill: no longer wanted", ads.wanted.value)
        assertTrue("kept under the finger", exists(ShellTags.BANNER_STRIP))
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
    }

    private fun advanceExactly(ms: Long) = rule.mainClock.advanceTimeBy(ms, ignoreFrameDuration = true)

    /**
     * CODEX-3348-17: the ad shows 50 ms after the lift and closes at 298 ms: the strip and the offset stay until 300 ms
     * after the close, then the release applies.
     */
    @Test
    fun anAdClosedJustBeforeTheQuietTimerKeepsTheStripForAQuietPeriodAfterIt() {
        width = 360.dp
        val adapter = Adapter()
        show(adapter)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        scrollBy(1_000_000f)
        scrollBy(-150f)
        val before = offset()
        noFillUnderAFingerThenLift(adapter)
        advanceExactly(50)
        ads.holdForFullScreen()
        advanceExactly(248)
        ads.fullScreenEnded()
        advanceExactly(StripReservation.QUIET_MS - 10)
        assertTrue("less than 300 ms after the close", exists(ShellTags.BANNER_STRIP))
        assertEquals(before, offset(), 0.5f)
        rule.mainClock.autoAdvance = true
        settle()
        assertFalse("released at the quiet moment after the close", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-18: an ad shows 298 ms after the lift and fails at 302 ms; the release applies after it. Then the window
     * widens, a second ad shows, and the banner gets no fill at the new width with the window unchanged: the strip stays
     * while the second ad is presented.
     */
    @Test
    fun aPresentationThatFailsWithinAFrameLeavesTheNextOneItsProtection() {
        val adapter = Adapter()
        show(adapter)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        noFillUnderAFingerThenLift(adapter)
        advanceExactly(298)
        ads.holdForFullScreen()
        advanceExactly(4)
        ads.fullScreenEnded()
        ads.releaseFullScreenHold()
        rule.mainClock.autoAdvance = true
        settle()
        assertFalse("the no-fill's release, after the failed ad", exists(ShellTags.BANNER_STRIP))

        // Past the 5 s spacing of banner requests, so the wider strip's banner is requested.
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        width = 360.dp
        settle()
        assertTrue("the strip of the wider window", exists(ShellTags.BANNER_STRIP))
        assertEquals("the 328 dp banner was requested", 328, adapter.widths.last())
        ads.holdForFullScreen()
        settle()
        adapter.fail()
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse(ads.wanted.value)
        assertTrue("presented", ads.presented.value)
        assertTrue("kept while the second ad covers the window", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-14: no fill at 268 dp (a 300 dp window), App Open is presented, the window widens to 360 dp (a 328 dp
     * strip, no no-fill there) and back: the new window's plan follows the banner's wish for its own width, at each change.
     */
    @Test
    fun aWidthChangeUnderTheAdFollowsTheNewWindowsWish() {
        val adapter = Adapter(noFill = setOf(268))
        show(adapter)
        assertEquals("the 268 dp banner was requested", listOf(268), adapter.widths)
        assertFalse("no fill at 268 dp: no strip", ads.wanted.value)
        assertFalse(exists(ShellTags.BANNER_STRIP))

        ads.holdForFullScreen()
        settle()
        width = 360.dp
        settle()
        assertTrue("wanted at 328 dp", ads.wanted.value)
        assertTrue("the strip of the new window", exists(ShellTags.BANNER_STRIP))
        assertFalse("empty: held", exists(ShellTags.BANNER))

        width = 300.dp
        settle()
        assertFalse("not wanted at 268 dp", ads.wanted.value)
        assertFalse("no strip in the old window", exists(ShellTags.BANNER_STRIP))
        assertTrue("still presented", ads.presented.value)
    }

    private companion object {
        const val PAGE = "page"
    }
}
