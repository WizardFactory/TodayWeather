package net.wizardfactory.todayweather.ui.shell

import android.app.Activity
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
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import net.wizardfactory.todayweather.ads.AppEntries
import net.wizardfactory.todayweather.ads.AppOpenEvents
import net.wizardfactory.todayweather.ads.AppOpenPresenter
import net.wizardfactory.todayweather.ads.AppOpenService
import net.wizardfactory.todayweather.ads.BannerAdapter
import net.wizardfactory.todayweather.ads.ReadyAppOpenAd
import net.wizardfactory.todayweather.ads.TwAds
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.core.domain.shell.BottomArea
import net.wizardfactory.todayweather.core.domain.shell.Strip
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

/**
 * The window changes while a page over the tabs holds the tab's strip (BA-6, #3383, CODEX-3386-8, -9): every path the
 * shell can take, in one table, with the app's real banner decision ([TwAds]) and App Open's real process owner.
 *
 * The page's hold keeps the tab's strip for the window it was laid out in, and only for that one. For each [Row] and each
 * banner state ([Banner]: loaded, or discarded under the page so the return must request one), after the return:
 * - no strip of another window is on the tab once the layout has had the frames any resize without a page takes
 *   ([Row.lag]: the window is learned in a layout pass, its plan composed in the next frame and laid out in the one after;
 *   0 when the window changed before the close: the tab's plan for it applied under the page);
 * - the offset rule that applies: from that frame on, the tab's viewport is the one it settles at, with no further
 *   change, so a new window's plan applies under the page or as without a page, never a quiet period after the close;
 *   in the same window the tab is as it was left (the hold);
 * - the banner hears of no laid-out strip but the strip of the window it hears it in, and no banner is requested at a
 *   width other than the final window's strip.
 * The two last rows are the controls without a page: a resize, and the strip's box re-attaching as the width changes.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@Config(sdk = [24, 34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class PageWindowChangeTest(private val row: Row, private val state: Banner) {
    enum class Banner { LOADED, NONE }

    /**
     * A path: the window the shell starts in ([from]), the one it ends in ([to]), whether a page shows over the tabs
     * ([page]) and the frames of the old window's strip that any resize has ([lag]).
     */
    enum class Row(val from: Window, val to: Window, val page: Boolean, val lag: Int) {
        /** The page shows a minute and closes in the same window: the tab as it was left. */
        SAME_WINDOW(Window.NARROW, Window.NARROW, true, 0),

        /** The window widens while the page shows; the page closes later. */
        RESIZE_UNDER_THE_PAGE(Window.NARROW, Window.WIDE, true, 0),

        /** CODEX-3386-9: the window widens and the page closes in one change; the close is planned for the old window. */
        RESIZE_WITH_THE_CLOSE(Window.NARROW, Window.WIDE, true, 2),

        /** The window widens a frame before the close; the close is planned for the new window. */
        CLOSE_PLANNED_FOR_THE_NEW_WINDOW(Window.NARROW, Window.WIDE, true, 1),

        /** The page closes; the window widens in the next frame, within the close's quiet period. */
        RESIZE_JUST_AFTER_THE_CLOSE(Window.NARROW, Window.WIDE, true, 2),

        /** The activity is recreated under the page into the same window (a dark mode or locale change). */
        RECREATED_SAME_WINDOW(Window.NARROW, Window.NARROW, true, 0),

        /** Recreated under the page into a wider window. */
        RECREATED_WIDER(Window.NARROW, Window.WIDE, true, 0),

        /** Recreated under the page into a narrower window. */
        RECREATED_NARROWER(Window.WIDE, Window.NARROW, true, 0),

        /** CODEX-3386-8: recreated under the page into a window too low for a strip (BA-7). */
        RECREATED_WITHOUT_A_SLOT(Window.NARROW, Window.LOW, true, 0),

        /** App Open's ad over the page; the window widens under both; the ad ends, then the page closes. */
        AD_OVER_THE_PAGE_RESIZED(Window.NARROW, Window.WIDE, true, 0),

        /** App Open's ad over the page; the activity is recreated wider under both; the ad ends, then the page closes. */
        AD_OVER_THE_PAGE_RECREATED(Window.NARROW, Window.WIDE, true, 0),

        /** Control: no page; the window widens. */
        NO_PAGE_RESIZE(Window.NARROW, Window.WIDE, false, 2),

        /** Control: no page; the strip comes back (the banner allowed again) and its box is laid out as the window widens. */
        NO_PAGE_STRIP_BACK_AS_IT_RESIZES(Window.NARROW, Window.WIDE, false, 2),
    }

    /** A window of the test's host: its width and height. */
    enum class Window(val width: Dp, val height: Dp) {
        NARROW(360.dp, 720.dp),
        WIDE(380.dp, 720.dp),
        LOW(360.dp, 390.dp),
    }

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

    /** Requests stay loading until [load] answers the last of them; each is kept with the host's window at the time. */
    private inner class Adapter : BannerAdapter {
        val widths = mutableListOf<Int>()
        val windows = mutableListOf<Window>()
        private var loaded: (() -> Unit)? = null
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: () -> Unit) {
            widths += widthDp
            windows += window
            loaded = onLoaded
        }
        override fun destroy() {}
        fun load() = loaded!!.invoke()
    }

    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the presenter presents")
    }

    private inner class Presenter(val ads: TwAds, override val token: Any = Any()) : AppOpenPresenter {
        var events: AppOpenEvents? = null
        init {
            ads.follow(appOpen.presentation(token))
        }
        override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
            this.events = events
        }
        override fun weatherSettled() = true
        override fun presenting() {}
        override fun ended(failed: Boolean) {}
    }

    private val appOpen = AppOpenService(
        request = { loaded, _ -> loaded(Ad()) },
        allowance = DailyAllowance({ null as AllowanceDay? }, { true }),
        entries = AppEntries({ 0L }),
        config = AppOpenRemoteConfig(null).apply {
            activated(mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0", "tw_app_open_enabled" to "true",
                "tw_app_open_chance" to "100", "tw_app_open_daily_cap" to "99"))
        },
        canRequestAds = { true },
        unitUsable = true,
        today = { 1L },
        clock = { 0L },
        draw = { 0 },
        track = { _, _ -> true },
        setupDone = { true },
    )

    private var window by mutableStateOf(row.from)
    /** The activity exists; false between a recreated activity's destruction and its successor's creation. */
    private var alive by mutableStateOf(true)
    private var over by mutableStateOf(false)
    private val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime }
    private val presenter = Presenter(ads)
    private val adapter = Adapter()

    /** A strip the banner heard was laid out, and the host's window when it heard it. */
    private data class Heard(val laidOut: Strip, val window: Window)

    /** The laid-out strips the banner heard from the shell, each report once (TwAds ignores a repeat). */
    private val heard = mutableListOf<Heard>()
    private var lastHeard: Triple<Strip?, Strip?, Boolean>? = null

    private fun compose() {
        ads.attach(adapter)
        ads.setResumed(true)
        ads.onSdkReady()
        appOpen.sdkReady()
        appOpen.attach(presenter)
        appOpen.entry(presenter, opportunity = true, cold = true)
        appOpen.weatherSettled()
        val presentation = appOpen.presentation(presenter.token)
        val place = { slot: Strip?, reserved: Strip?, covered: Boolean ->
            val report = Triple(slot, reserved, covered)
            if (lastHeard != report && reserved != null) heard += Heard(reserved, window)
            lastHeard = report
            ads.place(slot, reserved, covered)
        }
        rule.setContent {
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            // Adaptive banners differ in height by width, so the strip of each window is told apart by its height.
            val banner = ShellBanner(wanted, shown, heightDp = { it / 6 }, place = place, presentation = presentation) { Box(Modifier.fillMaxSize()) }
            // An activity's saved state, restored in the next one (a recreation).
            val saved = rememberSaveableStateHolder()
            val w = window
            if (alive) saved.SaveableStateProvider("activity") {
                Box(Modifier.width(w.width).height(w.height)) {
                    val navigation = rememberShellNavigation(Tab.HOURLY)
                    TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {}, onMenuRow = {}, onExit = {},
                        banner = banner, navigation = navigation,
                        overlay = if (!over) null else ({ Box(Modifier.fillMaxSize().testTag(OVER)) })) {
                        TabContent(refreshing = false, page = {
                            val scroll = rememberScrollState()
                            Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll)) {
                                repeat(300) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp)) }
                            }
                        })
                    }
                }
            }
        }
        settle()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun settle() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    /** One frame of the tab: whether the page shows, the strip's height (dp; null: none) and the tab's viewport bottom. */
    private data class Seen(val over: Boolean, val stripDp: Float?, val viewportBottom: Float)

    private fun seen(): Seen {
        val density = rule.density.density
        val strip = rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().firstOrNull()?.boundsInRoot?.height?.div(density)
        val viewport = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom
        return Seen(exists(OVER), strip, viewport)
    }

    /** One frame, with the main looper run before it (a change's notice) and after it, as on a device. */
    private fun frame() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
    }

    private fun frames(n: Int) = List(n) { frame(); seen() }

    private fun recreateInto(to: Window) {
        alive = false
        rule.waitForIdle()
        window = to
        alive = true
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
    }

    /** The strip's guard height in a window (dp), null where the window has none; its banner's width. */
    private fun stripOf(window: Window): Pair<Float, Int>? = when (window) {
        Window.LOW -> null
        Window.NARROW -> BottomArea.guardDp(NARROW_STRIP_DP / 6) to NARROW_STRIP_DP
        Window.WIDE -> BottomArea.guardDp(WIDE_STRIP_DP / 6) to WIDE_STRIP_DP
    }

    /** The row's path from the start of the change to the return; the frames recorded from the return. */
    private fun change(): List<Seen> {
        when (row) {
            Row.SAME_WINDOW -> {
                rule.mainClock.advanceTimeBy(60_000)
                rule.waitForIdle()
                rule.mainClock.autoAdvance = false
                over = false
            }
            Row.RESIZE_UNDER_THE_PAGE -> {
                window = row.to
                settle()
                rule.mainClock.autoAdvance = false
                over = false
            }
            Row.RESIZE_WITH_THE_CLOSE -> {
                rule.mainClock.autoAdvance = false
                window = row.to
                over = false
            }
            Row.CLOSE_PLANNED_FOR_THE_NEW_WINDOW -> {
                rule.mainClock.autoAdvance = false
                window = row.to
                frame()
                assertTrue("the page still shows in the resize's frame", exists(OVER))
                over = false
            }
            Row.RESIZE_JUST_AFTER_THE_CLOSE -> {
                rule.mainClock.autoAdvance = false
                over = false
                frame()
                assertFalse("closed", exists(OVER))
                window = row.to
            }
            Row.RECREATED_SAME_WINDOW, Row.RECREATED_WIDER, Row.RECREATED_NARROWER, Row.RECREATED_WITHOUT_A_SLOT -> {
                recreateInto(row.to)
                assertTrue("the saved route shows the page again", exists(OVER))
                rule.mainClock.autoAdvance = false
                over = false
            }
            Row.AD_OVER_THE_PAGE_RESIZED, Row.AD_OVER_THE_PAGE_RECREATED -> {
                appOpen.entry(presenter, opportunity = true, cold = false)
                assertTrue("App Open presents over the page", appOpen.presenting)
                settle()
                if (row == Row.AD_OVER_THE_PAGE_RESIZED) {
                    window = row.to
                    settle()
                } else {
                    recreateInto(row.to)
                }
                presenter.events!!.dismissed()
                settle()
                rule.mainClock.autoAdvance = false
                over = false
            }
            Row.NO_PAGE_RESIZE -> {
                rule.mainClock.autoAdvance = false
                window = row.to
            }
            Row.NO_PAGE_STRIP_BACK_AS_IT_RESIZES -> {
                ads.setShowAds(false)
                settle()
                assertFalse("released while the banner is not allowed", exists(ShellTags.BANNER_STRIP))
                rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
                rule.waitForIdle()
                rule.mainClock.autoAdvance = false
                ads.setShowAds(true)
                // The banner's wish reaches a composition, whose plan reserves the strip; its box is composed in the next.
                frame()
                assertFalse("the strip's box is not laid out yet", exists(ShellTags.BANNER_STRIP))
                window = row.to
            }
        }
        return frames(6)
    }

    @Test
    fun theReturnShowsNoStripOfAnotherWindowAndRequestsOnlyTheNewWindowsBanner() {
        compose()
        assertNotNull("the start window has a strip", seen().stripDp)
        if (state == Banner.LOADED) {
            adapter.load()
            settle()
            assertTrue("the banner shows", exists(ShellTags.BANNER))
        }
        if (row.page) {
            over = true
            settle()
            assertTrue(exists(OVER))
        }
        if (state == Banner.NONE) {
            // Requests are not permitted, then permitted again (consent): its ad is discarded, so the return must request one.
            ads.setPermitted(false)
            settle()
            ads.setPermitted(true)
            settle()
        }
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        rule.waitForIdle()
        val requested = adapter.widths.size
        val loadedWidth = if (state == Banner.LOADED) adapter.widths.last() else null
        heard.clear()

        val recorded = change()
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        val final = seen()

        val expected = stripOf(row.to)
        assertTrue("every recorded frame is the tab's: $recorded", recorded.none { it.over })
        assertEquals("the final strip is the final window's", expected?.first, final.stripDp)
        recorded.drop(row.lag).forEachIndexed { i, frame ->
            assertEquals("frame ${i + row.lag + 1} after the return: $recorded, final $final", final, frame)
        }
        assertTrue("the banner hears of no strip laid out but the strip of the window it hears it in: $heard",
            heard.all { it.laidOut.widthDp == stripOf(it.window)?.second })
        // Past the spacing of requests, so a request the change's first frames made does not hide a later one: TwAds's
        // clock is the test's, its wait timer runs on the main looper's.
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        ShadowLooper.idleMainLooper(TwAds.SPACING_MS, TimeUnit.MILLISECONDS)
        rule.waitForIdle()
        val requests = adapter.widths.zip(adapter.windows).drop(requested)
        assertTrue("every request is at the strip of the window it is made in: $requests, heard: $heard",
            requests.all { (width, window) -> width == stripOf(window)?.second })
        when {
            expected == null -> assertEquals("no request in a window without a strip", emptyList<Int>(), requests.map { it.first })
            expected.second == loadedWidth -> assertEquals("the loaded banner fits: no request", emptyList<Int>(), requests.map { it.first })
            else -> assertEquals("the last request is the final window's banner: $requests", expected.second, requests.lastOrNull()?.first)
        }
    }

    companion object {
        const val OVER = "over-page"
        const val NARROW_STRIP_DP = 328
        const val WIDE_STRIP_DP = 348

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun rows(): List<Array<Any>> = Row.entries.flatMap { row -> Banner.entries.map { arrayOf<Any>(row, it) } }
    }
}

