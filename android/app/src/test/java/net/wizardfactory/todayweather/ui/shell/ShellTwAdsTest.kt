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
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.test.getUnclippedBoundsInRoot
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
import net.wizardfactory.todayweather.ads.BannerLoadFailure
import net.wizardfactory.todayweather.ads.ReadyAppOpenAd
import net.wizardfactory.todayweather.ads.TwAds
import net.wizardfactory.todayweather.analytics.AppOpenRemoteConfig
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.domain.ads.AllowanceDay
import net.wizardfactory.todayweather.core.domain.ads.DailyAllowance
import net.wizardfactory.todayweather.core.domain.shell.FullScreenPresentation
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
 * The shell with the app's real banner decision ([TwAds]) and App Open's real process owner ([AppOpenService]), wired as
 * MainActivity wires them (#3297), a long page and a banner adapter whose loads answer when told. App Open's ads are
 * presented and closed through the owner's own calls, at exact times with no frame or idle wait between them
 * (CODEX-3348-4, -14, -17, -18, -19, -20).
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

    /**
     * Requests of a width in [noFill] fail at once; the others stay loading until [fail] or [load] answers the last of
     * them.
     */
    private class Adapter(val noFill: Set<Int> = emptySet()) : BannerAdapter {
        val widths = mutableListOf<Int>()
        val visibleStates = mutableListOf<Boolean>()
        private var failed: ((BannerLoadFailure) -> Unit)? = null
        private var loaded: (() -> Unit)? = null
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
            widths += widthDp
            if (widthDp in noFill) onFailed(BannerLoadFailure.NO_FILL) else {
                failed = onFailed
                loaded = onLoaded
            }
        }
        override fun destroy() {}
        override fun setVisible(visible: Boolean) {
            visibleStates += visible
        }
        fun fail(failure: BannerLoadFailure = BannerLoadFailure.NO_FILL) = failed!!.invoke(failure)
        fun load() = loaded!!.invoke()
    }

    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the presenter presents")
    }

    /**
     * A main activity's presenter, as MainActivity's, with its view model's banner [ads], which follows its token's
     * presentation as `OpenedModel` makes it follow (PR-4, #3372). A recreated activity is a new presenter with the same
     * [token] and banner. [ends] counts the ends the presenter itself heard (PR-3's, on its resume). [resume] and [pause]
     * are its activity's, in MainActivity's order (`TwAds.resumeAfter`, CODEX-3375-5): App Open's presenter and, for a
     * resume that is an entry, App Open's entry ([entry]: whether it is an opportunity), then the banner's activity
     * resumed (CODEX-3375-1).
     */
    private inner class Presenter(val ads: TwAds, override val token: Any = Any()) : AppOpenPresenter {
        var events: AppOpenEvents? = null
        var ends = 0
        init {
            ads.follow(appOpen.presentation(token))
        }
        override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
            this.events = events
        }
        override fun weatherSettled() = true
        override fun presenting() {}
        override fun ended(failed: Boolean) {
            ends++
        }
        fun resume(entry: Boolean? = null) = ads.resumeAfter {
            appOpen.attach(this)
            entry?.let { appOpen.entry(this, opportunity = it, cold = false) }
        }
        fun pause() {
            appOpen.detach(this)
            ads.setResumed(false)
        }
    }

    /** App Open's process owner with its ads loading at once, chance 100 and room for 99 a day. */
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

    private var width by mutableStateOf<Dp>(300.dp)
    /** A new activity's composition of the same view model's shell (a recreation, CODEX-3375-3). */
    private var activity by mutableStateOf(0)
    private var height by mutableStateOf<Dp?>(null)
    /** A page over the tabs shows (a menu row opens it). */
    private var over by mutableStateOf(false)
    private var bannerClockOffset = 0L
    /** Activity A's banner and presenter; the shell's by default. */
    private val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) {
        rule.mainClock.currentTime + bannerClockOffset
    }
    private val presenter = Presenter(ads)

    /** Another main activity, B, with its own view model: its banner and presenter (CODEX-3348-21). */
    private val other = Presenter(TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime })

    /** The activity whose shell is composed. */
    private var shellOf = presenter
    private val shellAds get() = shellOf.ads

    /** [of]'s shell with [adapter]'s banner, and App Open warm (the cold launch had its weather first). */
    private fun show(adapter: Adapter, of: Presenter = presenter) {
        setUp(adapter, of)
        compose()
    }

    private fun setUp(adapter: Adapter, of: Presenter) {
        shellOf = of
        shellAds.attach(adapter)
        shellAds.setResumed(true)
        shellAds.onSdkReady()
        appOpen.sdkReady()
        appOpen.attach(presenter)
        appOpen.entry(presenter, opportunity = true, cold = true)
        appOpen.weatherSettled()
    }

    private var bannerContent: (@androidx.compose.runtime.Composable () -> Unit)? = null

    private fun compose() {
        val ads = shellAds
        // As the view model holds it: the presentation of its own token, created once.
        val presentation: FullScreenPresentation = appOpen.presentation(shellOf.token)
        rule.setContent {
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            val banner = ShellBanner(wanted, shown, heightDp = { 50 }, place = ads::place, presentation = presentation) {
                bannerContent?.invoke() ?: Box(Modifier.fillMaxSize())
            }
            val h = height
            key(activity) { Box(Modifier.width(width).then(if (h != null) Modifier.height(h) else Modifier)) {
                // A menu row closes the menu and opens a page over the tabs, as the app's settings rows do.
                val navigation = rememberShellNavigation(Tab.HOURLY)
                TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {},
                    onMenuRow = {
                        navigation.menuOpen = false
                        over = true
                    },
                    onExit = {}, banner = banner, navigation = navigation,
                    overlay = if (!over) null else ({ Box(Modifier.fillMaxSize().testTag(OVER)) })) {
                    TabContent(refreshing = false, page = {
                        val scroll = rememberScrollState()
                        Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll).testTag(PAGE)) {
                            repeat(300) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp)) }
                        }
                    })
                }
            } }
        }
        settle()
    }

    /** A return to the app: App Open presents its ad from [by]. */
    private fun present(by: Presenter = presenter) {
        appOpen.entry(by, opportunity = true, cold = false)
        assertTrue("App Open presents", appOpen.presenting)
    }

    private fun close(by: Presenter = presenter) = by.events!!.dismissed()

    private fun fail(by: Presenter = presenter) = by.events!!.failedToShow()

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
        assertFalse("no fill: no longer wanted", shellAds.wanted.value)
        assertTrue("kept under the finger", exists(ShellTags.BANNER_STRIP))
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
    }

    private fun advanceExactly(ms: Long) = rule.mainClock.advanceTimeBy(ms, ignoreFrameDuration = true)

    @Test
    fun aNetworkFailureReleasesTheStripAndResumeReservesItBeforeLoadingAgain() {
        val adapter = Adapter()
        show(adapter)
        val width = adapter.widths.single()
        assertTrue(exists(ShellTags.BANNER_STRIP))

        rule.runOnIdle { adapter.fail(BannerLoadFailure.NETWORK) }
        settle()
        assertFalse(exists(ShellTags.BANNER_STRIP))
        assertFalse(ads.wanted.value)
        assertFalse(ads.shown.value)

        rule.runOnIdle {
            presenter.pause()
            bannerClockOffset += 120_000
        }
        assertEquals(listOf(width), adapter.widths)
        rule.runOnIdle {
            presenter.resume()
            assertTrue("resume offers the strip to the shell", ads.wanted.value)
            assertEquals("the shell has not laid out the strip yet", listOf(width), adapter.widths)
        }
        settle()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals(listOf(width, width), adapter.widths)
        rule.runOnIdle { adapter.load() }
        assertTrue(ads.shown.value)
    }

    /**
     * CODEX-3396-7 (#3395, BA-7): a 54 dp strip in a window as high as leaves the viewport 362 dp with it while the bar
     * shows icons only (48 dp, the widest such window); at 384 dp the bar's labels make it taller and the viewport would
     * keep less than 360 dp. In the first frame drawn at 384 dp, and every frame until the plan omits the strip, no banner
     * is drawn, TwAds does not show it and nothing is requested; back at the narrow width the loaded banner shows with no new
     * request: first straight back under a finger (the strip still reserved, CODEX-3396-9), then after the strip was released.
     */
    @Test
    @Config(sdk = [34])
    // The labels' real widths decide the bar's form: native text measurement.
    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    fun aBarThatGrowsPastBa7HidesTheBannerFromItsFirstFrameAndItReturnsWithoutARequest() {
        height = 600.dp
        val adapter = Adapter()
        show(adapter)
        fun bar() = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        fun viewport() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        // The widest window whose bar shows icons only (48 dp), found on this screen.
        while (bar() > 48.5.dp) {
            width -= 10.dp
            settle()
        }
        val narrow = width
        // The first request, at 300 dp, fills; past the spacing the narrow window's banner is requested and fills.
        width = 300.dp
        settle()
        adapter.load()
        settle()
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        width = narrow
        settle()
        assertEquals("requested at $narrow", narrow.value.toInt(), adapter.widths.last())
        adapter.load()
        settle()
        // The window's height that leaves the viewport 362 dp with the banner, whatever the system bars take.
        height = 600.dp - (viewport() - 362.dp)
        settle()
        assertTrue("shown at $narrow", shellAds.shown.value && drawn())
        assertEquals("the viewport keeps 362 dp with the banner", 362f, viewport().value, 0.5f)
        val requests = adapter.widths.toList()
        val problems = mutableListOf<String>()
        fun across(to: Dp, release: Boolean) {
            rule.mainClock.autoAdvance = false
            width = to
            var frames = 0
            while (rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.right - it.left } != to && frames++ < 5) rule.mainClock.advanceTimeByFrame()
            for (frame in 1..4) {
                if (frame > 1) rule.mainClock.advanceTimeByFrame()
                if (to == 384.dp && drawn()) problems += "$to, frame $frame: the banner is drawn"
                if (to == 384.dp && shellAds.shown.value) problems += "$to, frame $frame: TwAds shows it"
                if (adapter.widths != requests) problems += "$to, frame $frame: requests ${adapter.widths}"
                // Straight back the strip stays reserved: it pads the viewport (BA-10, CODEX-3396-9).
                if (!release && viewport() >= 362.5.dp) problems += "$to, frame $frame: the strip is released (viewport ${viewport()})"
            }
            rule.mainClock.autoAdvance = true
            if (release) settle() else rule.waitForIdle()
        }
        // A finger stays down through the first trip, so the reservation keeps the narrow strip (BA-5).
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        rule.waitForIdle()
        across(384.dp, release = false)
        across(narrow, release = false)
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        settle()
        assertTrue("shown again straight back: $problems", shellAds.shown.value && drawn())
        across(384.dp, release = true)
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        settle()
        assertFalse("released at 384 dp (bar ${bar()})", exists(ShellTags.BANNER_STRIP))
        across(narrow, release = true)
        assertTrue("shown again after the release: $problems", shellAds.shown.value && drawn())
        assertEquals(emptyList<String>(), problems)
        assertEquals("no new request", requests, adapter.widths)
    }

    /**
     * CODEX-3396-9 (#3395, BA-7): the narrow window's banner is not loaded yet (it waits for the 5 s spacing) when the
     * window widens past BA-7 and comes straight back, within the quiet period, after the spacing has run out. The strip
     * stays reserved in every frame of the trip; nothing is requested while the strip is withdrawn, and the narrow banner
     * is requested once, in the first frame whose strip is laid out at the narrow width again.
     */
    @Test
    @Config(sdk = [34])
    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    fun aFastRoundTripPastBa7KeepsTheReservationAndRequestsOnlyFromTheNewLayout() {
        height = 600.dp
        val adapter = Adapter()
        show(adapter)
        fun bar() = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        fun barWidth() = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.right - it.left }
        fun viewport() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        while (bar() > 48.5.dp) {
            width -= 10.dp
            settle()
        }
        val narrow = width
        // The 300 dp banner fills; a narrower window's banner is requested past the spacing, and the narrow window's strip
        // is reserved within the spacing after it, so its banner waits.
        width = 300.dp
        settle()
        adapter.load()
        settle()
        width = narrow - 10.dp
        settle()
        width = narrow
        settle()
        height = 600.dp - (viewport() - 362.dp)
        settle()
        assertTrue("the narrow strip is reserved", exists(ShellTags.BANNER_STRIP))
        val requests = adapter.widths.toList()
        assertEquals("not requested at $narrow yet: $requests", (narrow - 10.dp).value.toInt(), requests.last())
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        rule.waitForIdle()
        assertEquals("the wait is due but not yet run", requests, adapter.widths)

        // The reserved strip pads the viewport (BA-10): while it is reserved the viewport keeps at most 362 dp. Its banner
        // box is placed only by a pass that keeps BA-7 and its plan.
        fun reserved() = viewport() < 362.5.dp
        fun laidOut() = rule.onAllNodesWithTag(ShellTags.BANNER_BOX).fetchSemanticsNodes().any { it.layoutInfo.isPlaced }
        assertTrue("laid out at $narrow", laidOut())
        val problems = mutableListOf<String>()
        // A finger stays down through the trip, so the reservation keeps the narrow strip (BA-5).
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        width = 384.dp
        var frame = 0
        while (barWidth() != 384.dp && frame++ < 5) rule.mainClock.advanceTimeByFrame()
        for (at in 1..4) {
            if (!reserved()) problems += "384 dp, frame $at: the strip is released (viewport ${viewport()})"
            if (laidOut()) problems += "384 dp, frame $at: the strip is laid out"
            if (adapter.widths != requests) problems += "384 dp, frame $at: requests ${adapter.widths}"
            rule.mainClock.advanceTimeByFrame()
        }
        width = narrow
        var back = 0
        while (adapter.widths == requests && back++ < 8) {
            rule.mainClock.advanceTimeByFrame()
            if (!reserved()) problems += "back, frame $back: the strip is released (viewport ${viewport()})"
        }
        if (!laidOut() || barWidth() != narrow) problems += "requested in frame $back before the strip is laid out at $narrow (bar ${barWidth()})"
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        assertEquals(emptyList<String>(), problems)
        assertEquals("one request, at $narrow", requests + narrow.value.toInt(), adapter.widths)
        adapter.load()
        settle()
        assertTrue("shown at $narrow", shellAds.shown.value && drawn())
    }

    /**
     * CODEX-3396-11 (#3395, BA-7): with a real platform `View` inside `AndroidView` and a loaded banner showing, moving
     * `A -> B (BA-7 fail) -> A` detaches and hides the native view synchronously on frame B (`isAttachedToWindow`, `isShown`,
     * `getGlobalVisibleRect`, and `BannerAdapter.setVisible(false)`) and shows it again on A without another ad request.
     */
    @Test
    @Config(sdk = [34])
    @org.robolectric.annotation.GraphicsMode(org.robolectric.annotation.GraphicsMode.Mode.NATIVE)
    fun CODEX_3396_11_ba7FailureDetachesAndHidesNativeBannerViewAtOnce() {
        height = 600.dp
        val adapter = Adapter()
        var nativeView: android.view.View? = null
        bannerContent = {
            androidx.compose.ui.viewinterop.AndroidView(
                factory = { ctx ->
                    (nativeView ?: android.view.View(ctx).also { nativeView = it }).also { v ->
                        (v.parent as? android.view.ViewGroup)?.removeView(v)
                    }
                },
                modifier = Modifier.fillMaxSize(),
            )
        }
        show(adapter)
        fun bar() = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        fun barWidth() = rule.onNodeWithTag(ShellTags.TAB_MENU).getUnclippedBoundsInRoot().let { it.right - it.left }
        fun viewport() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT).getUnclippedBoundsInRoot().let { it.bottom - it.top }
        while (bar() > 48.5.dp) {
            width -= 10.dp
            settle()
        }
        val narrow = width
        width = 300.dp
        settle()
        adapter.load()
        settle()
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        width = narrow
        settle()
        assertEquals("requested at $narrow", narrow.value.toInt(), adapter.widths.last())
        adapter.load()
        settle()
        height = 600.dp - (viewport() - 362.dp)
        settle()
        assertTrue("shown at $narrow", shellAds.shown.value && drawn())
        val view = nativeView!!
        assertTrue("shown and attached at $narrow", view.isAttachedToWindow && view.isShown && view.getGlobalVisibleRect(android.graphics.Rect()))
        assertEquals(true, adapter.visibleStates.last())
        val requests = adapter.widths.toList()

        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { down(center) }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        width = 384.dp
        var frame = 0
        while (barWidth() != 384.dp && frame++ < 6) rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        assertTrue("detached from parent on BA-7 fail frame", view.parent == null)
        assertFalse("detached synchronously on BA-7 fail frame", view.isAttachedToWindow)
        assertFalse("not shown on BA-7 fail frame", view.isShown)
        assertFalse("banner node removed on BA-7 fail frame", drawn())
        assertEquals("adapter notified hidden", false, adapter.visibleStates.last())

        width = narrow
        rule.onNodeWithTag(ShellTags.page(Tab.HOURLY)).performTouchInput { up() }
        rule.mainClock.autoAdvance = true
        settle()
        assertTrue("re-attached and shown back at $narrow", view.isAttachedToWindow && view.isShown)
        assertEquals("adapter notified visible again", true, adapter.visibleStates.last())
        assertEquals("no new ad request on return", requests, adapter.widths)
    }

    /** The banner is laid out on screen: its node is placed (not only composed). */
    private fun drawn() = rule.onAllNodesWithTag(ShellTags.BANNER).fetchSemanticsNodes().any { it.layoutInfo.isPlaced && it.layoutInfo.coordinates.isAttached }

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
        present()
        advanceExactly(248)
        close()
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
        present()
        advanceExactly(4)
        fail()
        rule.mainClock.autoAdvance = true
        settle()
        assertFalse("the no-fill's release, after the failed ad", exists(ShellTags.BANNER_STRIP))

        // Past the 5 s spacing of banner requests, so the wider strip's banner is requested.
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        width = 360.dp
        settle()
        assertTrue("the strip of the wider window", exists(ShellTags.BANNER_STRIP))
        assertEquals("the 360 dp banner was requested", 360, adapter.widths.last())
        present()
        settle()
        adapter.fail()
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse(ads.wanted.value)
        assertTrue("presented", appOpen.presenting)
        assertTrue("kept while the second ad covers the window", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-14: no fill at 300 dp (a 300 dp window), App Open is presented, the window widens to 360 dp (a 360 dp
     * strip, no no-fill there) and back: the new window's plan follows the banner's wish for its own width, at each change.
     */
    @Test
    fun aWidthChangeUnderTheAdFollowsTheNewWindowsWish() {
        val adapter = Adapter(noFill = setOf(300))
        show(adapter)
        assertEquals("the 300 dp banner was requested", listOf(300), adapter.widths)
        assertFalse("no fill at 300 dp: no strip", ads.wanted.value)
        assertFalse(exists(ShellTags.BANNER_STRIP))

        present()
        settle()
        width = 360.dp
        settle()
        assertTrue("wanted at 360 dp", ads.wanted.value)
        assertTrue("the strip of the new window", exists(ShellTags.BANNER_STRIP))
        assertFalse("empty: held", exists(ShellTags.BANNER))

        width = 300.dp
        settle()
        assertFalse("not wanted at 300 dp", ads.wanted.value)
        assertFalse("no strip in the old window", exists(ShellTags.BANNER_STRIP))
        assertTrue("still presented", appOpen.presenting)
    }

    /**
     * CODEX-3348-19: activity A presents the ad and pauses; another main activity B registers as the presenter. A's banner
     * gets no fill and the ad closes: A's shell, still shown, hears the end from App Open's process owner at once, though A
     * itself hears it only when it resumes (PR-3); the strip goes at the quiet moment after the close.
     */
    @Test
    fun theEndReachesAShellWhosePresenterPausedUnderTheAd() {
        width = 360.dp
        val adapter = Adapter()
        show(adapter)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        present()
        settle()
        presenter.pause()
        appOpen.attach(Presenter(TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { 0L }))
        adapter.fail()
        settle()
        assertFalse(ads.wanted.value)
        assertTrue("kept while the ad covers the window", exists(ShellTags.BANNER_STRIP))
        close()
        assertFalse(appOpen.presenting)
        assertEquals("A hears its end only when it resumes", 0, presenter.ends)
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("released after the close", exists(ShellTags.BANNER_STRIP))
    }

    /**
     * CODEX-3348-20: a no-fill under the finger, the lift, the ad at 50 ms and the window's height 600 -> 590 dp at 70 ms
     * (both keep the banner, BA-7): the lift's quiet period still holds, exactly as without the ad.
     */
    @Test
    fun aResizeUnderTheAdKeepsTheLiftsQuietPeriodAsWithoutAnAd() {
        assertEquals("the strip at 150, 290 and 340 ms after the lift", listOf(true, true, false), resizeAfterTheLift(withAd = true))
    }

    /** The control of [aResizeUnderTheAdKeepsTheLiftsQuietPeriodAsWithoutAnAd]: the same steps without an ad. */
    @Test
    fun aResizeWithoutAnAdKeepsTheLiftsQuietPeriod() {
        assertEquals("the strip at 150, 290 and 340 ms after the lift", listOf(true, true, false), resizeAfterTheLift(withAd = false))
    }

    /** A 600 dp tall window, a no-fill under the finger and the lift, [withAd] at 50 ms, 590 dp at 70 ms: the strip at 150, 290 and 340 ms. */
    private fun resizeAfterTheLift(withAd: Boolean): List<Boolean> {
        width = 360.dp
        height = 600.dp
        val adapter = Adapter()
        show(adapter)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        noFillUnderAFingerThenLift(adapter)
        advanceExactly(50)
        if (withAd) present()
        advanceExactly(20)
        height = 590.dp
        val seen = mutableListOf<Boolean>()
        advanceExactly(80)
        seen += exists(ShellTags.BANNER_STRIP)
        advanceExactly(140)
        seen += exists(ShellTags.BANNER_STRIP)
        // The release's frame follows the timer; a timer restarted by the resize would run at 370 ms.
        advanceExactly(50)
        seen += exists(ShellTags.BANNER_STRIP)
        return seen
    }

    /**
     * CODEX-3348-21 (case 3): A presents its ad; B's banner gets no fill with no input: B's strip goes at its ordinary
     * stable moment, as in the control without an ad ([aNoFillWithoutInputAndWithoutAnAd]).
     */
    @Test
    fun anotherActivitysNoFillDuringTheAdIsReleasedAsWithoutAnAd() {
        assertEquals("B's strip 50 ms and 5 s after its no-fill", listOf(false, false), noFillWithoutInput(of = other, adBy = presenter))
    }

    /** The control of [anotherActivitysNoFillDuringTheAdIsReleasedAsWithoutAnAd]. */
    @Test
    fun aNoFillWithoutInputAndWithoutAnAd() {
        assertEquals("B's strip 50 ms and 5 s after its no-fill", listOf(false, false), noFillWithoutInput(of = other, adBy = null))
    }

    /** CODEX-3348-21 (case 3): the same no-fill in A, whose ad covers it: A's strip stays until 300 ms after the close. */
    @Test
    fun thePresentersNoFillDuringItsAdWaitsForTheEnd() {
        assertEquals(listOf(true, true), noFillWithoutInput(of = presenter, adBy = presenter))
        close()
        advanceExactly(StripReservation.QUIET_MS - 10)
        assertTrue("less than 300 ms after the close", exists(ShellTags.BANNER_STRIP))
        advanceExactly(50)
        assertFalse("released at the quiet moment after the close", exists(ShellTags.BANNER_STRIP))
    }

    /** [of]'s shell, an ad presented by [adBy] (none: null), then [of]'s banner gets no fill with no input: the strip at 50 ms and 5 s. */
    private fun noFillWithoutInput(of: Presenter, adBy: Presenter?): List<Boolean> {
        width = 360.dp
        val adapter = Adapter()
        show(adapter, of)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        if (adBy != null) present(adBy)
        settle()
        rule.mainClock.autoAdvance = false
        adapter.fail()
        val seen = mutableListOf<Boolean>()
        advanceExactly(50)
        seen += exists(ShellTags.BANNER_STRIP)
        advanceExactly(5_000)
        seen += exists(ShellTags.BANNER_STRIP)
        return seen
    }

    /** CODEX-3348-21 (case 4): B's side menu opened during A's ad: B's strip follows BA-6 as in the control. */
    @Test
    fun anotherActivitysSideMenuDuringTheAdReleasesItsStripAsWithoutAnAd() {
        assertEquals(SIDE_MENU_CONTROL, sideMenu(adBy = presenter))
    }

    /** The control of [anotherActivitysSideMenuDuringTheAdReleasesItsStripAsWithoutAnAd]. */
    @Test
    fun theSideMenuWithoutAnAd() {
        assertEquals(SIDE_MENU_CONTROL, sideMenu(adBy = null))
    }

    /** B's shell, an ad by [adBy] (none: null), B's menu button clicked: the strip 100 ms and 1 s after the click. */
    private fun sideMenu(adBy: Presenter?): List<Boolean> {
        width = 360.dp
        show(Adapter(), other)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        if (adBy != null) present(adBy)
        settle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        val seen = mutableListOf<Boolean>()
        advanceExactly(100)
        seen += exists(ShellTags.BANNER_STRIP)
        advanceExactly(900)
        seen += exists(ShellTags.BANNER_STRIP)
        assertTrue("the side menu is open", exists(ShellTags.MENU))
        return seen
    }

    /**
     * CODEX-3348-21 (case 5): A's shell created under A's ad (a recreation) is under it: after the close, a release
     * waits for the quiet period that the end starts.
     */
    @Test
    fun theShellOfThePresenterCreatedDuringItsAdWaitsAfterTheEnd() {
        assertEquals(listOf(true, false), createdDuringTheAd(of = presenter, adBy = presenter))
    }

    /** CODEX-3348-21 (case 5): B's shell created during A's ad is not under it: as in the control. */
    @Test
    fun anotherActivitysShellCreatedDuringTheAdIsAsWithoutAnAd() {
        assertEquals(listOf(false, false), createdDuringTheAd(of = other, adBy = presenter))
    }

    /** The control of [anotherActivitysShellCreatedDuringTheAdIsAsWithoutAnAd]. */
    @Test
    fun aShellCreatedWithoutAnAd() {
        assertEquals(listOf(false, false), createdDuringTheAd(of = other, adBy = null))
    }

    /**
     * [of]'s shell composed while [adBy]'s ad (none: null) is presented; the ad closes and at once a page hides [of]'s
     * banner, with no input: the strip 50 and 340 ms after.
     */
    private fun createdDuringTheAd(of: Presenter, adBy: Presenter?): List<Boolean> {
        width = 360.dp
        val adapter = Adapter()
        setUp(adapter, of)
        if (adBy != null) present(adBy)
        compose()
        assertTrue(exists(ShellTags.BANNER_STRIP))
        rule.mainClock.autoAdvance = false
        if (adBy != null) close(adBy)
        // The banner's view is hidden (setShowAds; in A, so no request and no no-fill there).
        shellAds.setShowAds(false)
        val seen = mutableListOf<Boolean>()
        advanceExactly(50)
        seen += exists(ShellTags.BANNER_STRIP)
        advanceExactly(290)
        seen += exists(ShellTags.BANNER_STRIP)
        return seen
    }

    private fun bannerShown() = exists(ShellTags.BANNER)
    private fun stripBounds() = rule.onNodeWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNode().boundsInRoot

    /** [of]'s shell with a loaded banner on screen, its page 150 px from its end. */
    private fun loadedAndScrolled(of: Presenter = presenter): Adapter {
        width = 360.dp
        val adapter = Adapter()
        show(adapter, of)
        adapter.load()
        settle()
        assertTrue("the banner shows", bannerShown())
        scrollBy(1_000_000f)
        scrollBy(-150f)
        return adapter
    }

    /**
     * PR-4 (#3372): the ad closes while A is paused under it: the banner view shows again at the end the SDK reports,
     * before A resumes and with no input; the strip and the page's offset are unchanged.
     */
    @Test
    fun PR_4_theBannerReturnsAtTheSdksEndWhileThePresenterIsPaused() = returnsAtTheSdksEnd(besideResumed = false)

    /**
     * PR-4 (#3372): split screen: A is visible but not resumed while B, beside it, is the resumed presenter; A's ad
     * closes: A's banner shows again at once, with no resume of A and no input, and B's is unaffected.
     */
    @Test
    fun PR_4_theBannerReturnsAtTheSdksEndWhileThePresenterIsVisibleButNotResumed() = returnsAtTheSdksEnd(besideResumed = true)

    private fun returnsAtTheSdksEnd(besideResumed: Boolean) {
        loadedAndScrolled()
        val offset = offset()
        val strip = stripBounds()
        present()
        presenter.pause()
        if (besideResumed) other.resume()
        settle()
        assertFalse("hidden while the ad is presented", bannerShown())
        assertEquals("the strip stays while held", strip, stripBounds())
        close()
        settle()
        assertEquals("A has not resumed", 0, presenter.ends)
        assertTrue("back at the SDK's end, before A resumes and with no input", bannerShown())
        assertEquals(strip, stripBounds())
        assertEquals(offset, offset(), 0.5f)
        assertEquals(0, other.ends)
        // A resumes: it hears its end (PR-3) and the banner stays.
        presenter.resume()
        settle()
        assertEquals(1, presenter.ends)
        assertTrue(bannerShown())
    }

    /**
     * CODEX-3375-5: while A is in the background its strip changes width and the spacing passes, so its resume has a
     * request to make; the resume is an entry and App Open's ready ad presents from it (PR-2). The presentation holds the
     * banner first: nothing is requested before or during it, and exactly one request follows at its end.
     */
    @Test
    fun CODEX_3375_5_aResumeThatPresentsAppOpenRequestsTheBannerOnlyAfterTheAd() {
        val adapter = resumedWithANewWidth(opportunity = true)
        assertTrue("App Open presents from the resume", appOpen.presenting)
        assertEquals("no banner request before or during the presentation", listOf(360), adapter.widths)
        assertFalse(bannerShown())
        close()
        settle()
        assertEquals("one request at the end", 2, adapter.widths.size)
        assertEquals(listOf(360, WIDER_STRIP_DP), adapter.widths)
    }

    /** CODEX-3375-5's control: a resume with no ad at its entry requests the new width in that resume. */
    @Test
    fun CODEX_3375_5_aResumeWithoutAnAdRequestsTheBannerAtOnce() {
        val adapter = resumedWithANewWidth(opportunity = false)
        assertFalse(appOpen.presenting)
        assertEquals("one request in the resume", listOf(360, WIDER_STRIP_DP), adapter.widths)
    }

    /** A's loaded 360 dp banner; A pauses, its window widens and the spacing passes; A resumes as an entry. */
    private fun resumedWithANewWidth(opportunity: Boolean): Adapter {
        val adapter = loadedAndScrolled()
        presenter.pause()
        width = 380.dp
        settle()
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        assertEquals("nothing requested while paused", listOf(360), adapter.widths)
        presenter.resume(entry = opportunity)
        return adapter
    }

    /** PR-4: an ad that fails to show returns the banner as a close does. */
    @Test
    fun PR_4_aPresentationThatFailsToShowReturnsTheBanner() {
        loadedAndScrolled()
        present()
        settle()
        assertFalse(bannerShown())
        fail()
        settle()
        assertTrue(bannerShown())
    }

    /**
     * PR-4 (#3372), CODEX-3375-3: A is recreated under its ad, in MainActivity's order: A pauses under the ad, its
     * onDestroy detaches and destroys its banner, the new activity's onCreate attaches a new one to the same view model and
     * composes its shell, then the ad closes. Nothing is requested under the ad or at its end before the new activity
     * resumes; its resume requests exactly one banner, through the new adapter, and hears the end (PR-3).
     */
    @Test
    fun PR_4_aPresenterRecreatedUnderItsAdRequestsItsBannerAtItsResume() {
        val old = loadedAndScrolled()
        present()
        settle()
        presenter.pause()
        ads.detach(old)
        val recreated = Presenter(ads, presenter.token)
        val adapter = Adapter()
        ads.attach(adapter)
        activity++
        settle()
        assertTrue("the new shell keeps the strip planned", exists(ShellTags.BANNER_STRIP))
        assertFalse("held while the ad covers the recreated activity", bannerShown())
        assertEquals("the old activity's one request", listOf(360), old.widths)
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        close()
        settle()
        assertEquals("nothing requested before the new activity resumes", emptyList<Int>(), adapter.widths)
        assertFalse(bannerShown())
        recreated.resume()
        settle()
        assertEquals("exactly one request, by the new adapter, at its resume", listOf(360), adapter.widths)
        assertEquals(listOf(360), old.widths)
        assertEquals("the recreated activity hears the end", 1, recreated.ends)
        adapter.load()
        settle()
        assertTrue(bannerShown())
        assertEquals(listOf(360), adapter.widths)
    }

    /**
     * PR-4 (#3372): after A's ad a new view model of A's activity (the activity finished under the ad and opened again)
     * starts with its own banner, not held; A's old token leaves nothing behind.
     */
    @Test
    fun PR_4_aNewViewModelAfterTheAdStartsWithItsBannerShown() {
        width = 360.dp
        setUp(Adapter(), presenter)
        present()
        presenter.pause()
        close()
        val reopened = Presenter(TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime })
        val adapter = Adapter()
        shellOf = reopened
        shellAds.attach(adapter)
        shellAds.onSdkReady()
        reopened.resume()
        compose()
        adapter.load()
        settle()
        assertTrue("the new view model's banner shows", bannerShown())
    }

    /** PR-4 (#3372, as #3348): B's banner shows throughout A's ad and after it. */
    @Test
    fun PR_4_anotherActivitysBannerIsUnaffected() {
        loadedAndScrolled(of = other)
        present(presenter)
        settle()
        assertTrue("B's banner during A's ad", bannerShown())
        close(presenter)
        settle()
        assertTrue("B's banner after it", bannerShown())
        assertEquals(0, other.ends)
    }

    /**
     * PR-4 (#3372): the end forces nothing: a banner a page hid during the ad stays hidden, and one whose load had not
     * answered shows when it loads.
     */
    @Test
    fun PR_4_atTheEndTheOrdinaryRulesDecide() {
        loadedAndScrolled()
        present()
        settle()
        shellAds.setShowAds(false)
        close()
        settle()
        assertFalse("hidden by the page", bannerShown())
        shellAds.setShowAds(true)
        settle()
        assertTrue(bannerShown())
    }

    /** PR-4 (#3372): a banner still loading when the ad closes shows at its load, as without an ad. */
    @Test
    fun PR_4_aBannerLoadingAtTheCloseShowsWhenItLoads() {
        width = 360.dp
        val adapter = Adapter()
        show(adapter)
        assertTrue(exists(ShellTags.BANNER_STRIP))
        present()
        settle()
        close()
        settle()
        assertFalse("nothing loaded yet", bannerShown())
        adapter.load()
        settle()
        assertTrue(bannerShown())
    }

    /**
     * BA-6 (CODEX-3386-2): a menu row that opens a page over the tabs hands the menu's cover to the page's, so the banner
     * never hears of an uncovered strip in between. The wider window's strip waits for the 5 s spacing of requests; the
     * menu opens just before the spacing passes and its row is tapped just after, within the menu's 300 ms release wait,
     * while the strip is still laid out: no request is made, then or while the page shows.
     */
    @Test
    fun BA_6_aMenuRowThatOpensAPageRequestsNoBannerOnTheWay() {
        val adapter = Adapter()
        val start = rule.mainClock.currentTime
        show(adapter)
        assertEquals("the 300 dp banner was requested", listOf(300), adapter.widths)
        adapter.load()
        settle()
        width = 360.dp
        settle()
        assertTrue("the wider window's strip", exists(ShellTags.BANNER_STRIP))
        assertEquals("its request waits for the spacing", listOf(300), adapter.widths)
        rule.mainClock.autoAdvance = false
        advanceExactly(start + TwAds.SPACING_MS - 100 - rule.mainClock.currentTime)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        // Frame by frame, with the main looper run between frames, as on a device.
        fun frames(n: Int) = repeat(n) {
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
        }
        frames(6)
        assertTrue("the side menu is open", exists(ShellTags.MENU))
        assertTrue("its strip waits for the quiet period", exists(ShellTags.BANNER_STRIP))
        // The spacing has passed; 200 ms after the menu button's click.
        advanceExactly(start + TwAds.SPACING_MS + 100 - rule.mainClock.currentTime)
        rule.waitForIdle()
        rule.onNodeWithTag(ShellTags.row(MenuRow.UNITS)).performScrollTo().performClick()
        frames(6)
        assertTrue("the page shows", exists(OVER))
        assertEquals("no request on the way from the menu to the page", listOf(300), adapter.widths)
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
        assertEquals("none while the page shows", listOf(300), adapter.widths)
    }

    /**
     * BA-5, BA-6, #3297 (CODEX-3386-6, -7): a page over the tabs opens as App Open's ad ends, its route changed before the
     * SDK's end callback and its plan reported in the next frame. The plan under the page is the tab's own, unchanged, so
     * the strip under the page stays through the ad's quiet period and as long as the page shows (the tab's viewport
     * under it does not change). The page has no banner view and no strip, and the banner hears
     * it is covered and requests nothing. When the page closes the tab is as it was: its strip in the first frame, the
     * viewport unchanged, the loaded banner in it by the next frame, with no new request.
     */
    @Test
    fun BA_5_aPageOpenedAsTheAdEndsKeepsTheTabsStripUntilItCloses() {
        width = 360.dp
        val adapter = Adapter()
        show(adapter)
        adapter.load()
        settle()
        assertTrue(bannerShown())
        fun tabViewportBottom() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom
        val withStrip = tabViewportBottom()
        present()
        settle()
        rule.mainClock.autoAdvance = false
        over = true
        close()
        advanceExactly(32)
        rule.waitForIdle()
        assertTrue("the page shows", exists(OVER))
        assertFalse("no banner view on the page", exists(ShellTags.BANNER))
        assertFalse("no strip on the page", exists(ShellTags.BANNER_STRIP))
        assertEquals("the tab's strip stays within the quiet period after the end", withStrip, tabViewportBottom(), 0.5f)
        advanceExactly(StripReservation.QUIET_MS + 100L)
        rule.waitForIdle()
        assertEquals("and past it, while the page shows", withStrip, tabViewportBottom(), 0.5f)
        advanceExactly(60_000)
        rule.waitForIdle()
        assertEquals("a minute later", withStrip, tabViewportBottom(), 0.5f)
        over = false
        // The change applied, then one frame and the main looper with the clock held (as ShellBottomAreaTest's BA-6).
        rule.waitForIdle()
        assertTrue("not composed yet", exists(OVER))
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        assertFalse("closed", exists(OVER))
        assertTrue("the strip in the first frame after the close", exists(ShellTags.BANNER_STRIP))
        assertEquals("no viewport change", withStrip, tabViewportBottom(), 0.5f)
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
        assertTrue("the loaded banner in it by the next frame", bannerShown())
        rule.mainClock.autoAdvance = true
        settle()
        assertEquals(withStrip, tabViewportBottom(), 0.5f)
        assertEquals("no request but the first", listOf(360), adapter.widths)
    }

    /**
     * CODEX-3386-9, without a page (a base defect the page's close made reachable): the banner's ad is discarded and its
     * strip released (consent withdrawn), the spacing passes, and the strip comes back as the window widens, its box first
     * laid out in the wider window while the composition still planned the old one. The banner hears of the laid-out strip
     * only with the slot of the window it was laid out in, so only the new width is requested.
     */
    @Test
    fun CODEX_3386_9_aStripBoxFirstLaidOutInAWiderWindowRequestsOnlyItsWidth() {
        width = 360.dp
        val adapter = Adapter()
        show(adapter)
        assertEquals(listOf(360), adapter.widths)
        shellAds.setPermitted(false)
        settle()
        assertFalse("released while requests are not permitted", exists(ShellTags.BANNER_STRIP))
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        shellAds.setPermitted(true)
        fun frame() {
            rule.waitForIdle()
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
        }
        // The banner's wish reaches a composition, whose plan reserves the strip; its box is composed in the next.
        frame()
        assertFalse("the strip's box is not laid out yet", exists(ShellTags.BANNER_STRIP))
        width = 380.dp
        repeat(6) { frame() }
        rule.mainClock.autoAdvance = true
        settle()
        assertEquals("only the wider window's banner", listOf(360, WIDER_STRIP_DP), adapter.widths)
    }

    private companion object {
        /** B's strip 100 ms and 1 s after its menu button's click without an ad (BA-6). */
        val SIDE_MENU_CONTROL = listOf(true, false)

        const val PAGE = "page"
        const val OVER = "over-page"

        /** The strip of a 380 dp window (16 dp margins). */
        const val WIDER_STRIP_DP = 380
    }
}
