package net.wizardfactory.todayweather.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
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
 * The shell with the app's real banner decision, [TwAds], as MainActivity wires it (#3297 design F), and a banner
 * adapter that answers as told: CODEX-3348-14, the window's width changes while App Open's ad is presented.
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

    /** Every request of a width in [noFill] fails; others stay loading. */
    private class Adapter(val noFill: Set<Int>) : BannerAdapter {
        val widths = mutableListOf<Int>()
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: () -> Unit) {
            widths += widthDp
            if (widthDp in noFill) onFailed()
        }
        override fun destroy() {}
    }

    private var width by mutableStateOf<Dp>(300.dp)

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun settle() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    /**
     * No fill at 268 dp (a 300 dp window), App Open is presented, the window widens to 360 dp (a 328 dp strip, no no-fill
     * there) and back: the new window's plan follows the banner's wish for its own width, at each change.
     */
    @Test
    fun aWidthChangeUnderTheAdFollowsTheNewWindowsWish() {
        val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { 0L }
        val adapter = Adapter(noFill = setOf(268))
        ads.attach(adapter)
        ads.onSdkReady()
        rule.setContent {
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            val presented by ads.presented.collectAsState()
            val banner = ShellBanner(wanted, shown, heightDp = { 50 }, place = ads::place, presented = { presented || ads.presented.value }) {
                Box(Modifier.fillMaxSize().testTag("ad"))
            }
            Box(Modifier.width(width)) {
                TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner)
            }
        }
        settle()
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
}
