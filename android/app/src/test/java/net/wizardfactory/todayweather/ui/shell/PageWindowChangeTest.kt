package net.wizardfactory.todayweather.ui.shell

import android.app.Activity
import android.view.View
import androidx.activity.OnBackPressedDispatcher
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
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
import net.wizardfactory.todayweather.core.domain.shell.Strip
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

/**
 * A page over the tabs does not change the tab's strip underneath (BA-6, #3383, CODEX-3386-7 to -16): while it shows,
 * the tab's reservation follows the tab's own plan under BA-5, as it would without the page, and that plan keeps what
 * hides the banner on the tabs (a shell popup, the exit question, S02's editing, the tab's keyboard going down) while
 * it ignores what the page shows (a popup inside it, also as the page closes with it). One differential table: each [Row] runs twice with the same window changes, touches, popups,
 * App Open ad and clock, once with a page over the tabs and once without one (the control), with the app's real banner
 * decision ([TwAds]) and App Open's real process owner, and with a loaded banner or one discarded meanwhile ([Banner]).
 *
 * At every frame the tab's viewport (so its reservation) is the control's. While the page shows nothing of the banner
 * is drawn (no strip box, no banner view) and nothing is requested; once it has closed the strip and whether the banner
 * last heard it is covered are the control's, and
 * after it settles the tab and its strip are the control's. Where the final window has a strip and the banner needs a
 * new one (discarded, or a new width) each run's last request is at that window's strip; a loaded banner in a window of
 * the same width is requested again in neither run. In both runs the banner never hears a laid-out strip matching its
 * slot unless it is the strip of the window it was laid out in, and every request is at the strip of the window it is
 * made in.
 */
@RunWith(ParameterizedRobolectricTestRunner::class)
@Config(sdk = [24, 34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class PageWindowChangeTest(private val row: Row, private val state: Banner) {
    enum class Banner { LOADED, NONE }

    /**
     * A path: the window the shell starts in ([from]) and ends in ([to]), and whether the page shows from the start
     * ([pageFirst]); the rows with a cover show it in their change.
     */
    enum class Row(val from: Window, val to: Window, val pageFirst: Boolean = true) {
        /** CODEX-3386-7: the page shows a minute and closes in the same window. */
        SAME_WINDOW(Window.NARROW, Window.NARROW),

        /** The window widens while the page shows; the page closes a second later. */
        RESIZE_UNDER_THE_PAGE(Window.NARROW, Window.WIDE),

        /** CODEX-3386-9: the window widens and the page closes in one change. */
        RESIZE_WITH_THE_CLOSE(Window.NARROW, Window.WIDE),

        /** The window widens a frame before the close. */
        RESIZE_A_FRAME_BEFORE_THE_CLOSE(Window.NARROW, Window.WIDE),

        /** The window widens a frame after the close. */
        RESIZE_A_FRAME_AFTER_THE_CLOSE(Window.NARROW, Window.WIDE),

        /** CODEX-3386-10: the window widens and the page opens a frame later, shows 30 frames and closes. */
        RESIZE_A_FRAME_BEFORE_THE_PAGE_OPENS(Window.NARROW, Window.WIDE, pageFirst = false),

        /** CODEX-3386-10: the window becomes too low for a strip (BA-7) and the page opens a frame later. */
        LOWERED_A_FRAME_BEFORE_THE_PAGE_OPENS(Window.TALL, Window.LOW, pageFirst = false),

        /** CODEX-3386-11: a lift, the page's close 200 ms later and the window widened 20 ms after that. */
        LIFT_CLOSE_AND_RESIZE(Window.NARROW, Window.WIDE),

        /** The activity is recreated under the page into the same window (a dark mode or locale change). */
        RECREATED_SAME_WINDOW(Window.NARROW, Window.NARROW),

        /** Recreated under the page into a wider window. */
        RECREATED_WIDER(Window.NARROW, Window.WIDE),

        /** Recreated under the page into a narrower window. */
        RECREATED_NARROWER(Window.WIDE, Window.NARROW),

        /** CODEX-3386-8: recreated under the page into a window too low for a strip. */
        RECREATED_WITHOUT_A_SLOT(Window.TALL, Window.LOW),

        /** App Open's ad over the page; the window widens under both; the ad ends, then the page closes. */
        AD_OVER_THE_PAGE_RESIZED(Window.NARROW, Window.WIDE),

        /** App Open's ad over the page; the activity is recreated wider under both; the ad ends, then the page closes. */
        AD_OVER_THE_PAGE_RECREATED(Window.NARROW, Window.WIDE),

        /**
         * CODEX-3386-12: a shell popup (O07's message) shows, a link opens the page over it, another closes the page a
         * minute later and the popup stays; it is answered later.
         */
        SHELL_POPUP_OUTLIVES_THE_PAGE(Window.NARROW, Window.NARROW, pageFirst = false),

        /** As above, with the window widened under the page and the popup. */
        SHELL_POPUP_OUTLIVES_THE_PAGE_RESIZED(Window.NARROW, Window.WIDE, pageFirst = false),

        /** A shell popup arrives while the page shows and outlives it. */
        SHELL_POPUP_OVER_THE_PAGE(Window.NARROW, Window.NARROW),

        /** The exit question (Android back on a tab) shows, the page opens over it and closes; the question is answered later. */
        EXIT_DIALOG_OUTLIVES_THE_PAGE(Window.NARROW, Window.NARROW, pageFirst = false),

        /** S02's editing (its search field) hides the banner, the page opens over it and closes; the editing ends later. */
        EDITING_OUTLIVES_THE_PAGE(Window.NARROW, Window.NARROW, pageFirst = false),

        /** A popup inside the page (the alarm page's time picker) shows and closes, then the page closes. */
        POPUP_INSIDE_THE_PAGE(Window.NARROW, Window.NARROW),

        /** CODEX-3386-15: a popup inside the page shows, then a link closes the page with it. */
        PAGE_CLOSES_WITH_ITS_POPUP(Window.NARROW, Window.NARROW),

        /**
         * CODEX-3386-16: the keyboard is up on the tab (S02's search); a link opens the page as it starts going down, 8 dp
         * a frame, and another link closes the page with the keyboard at 88 dp, still going down.
         */
        KEYBOARD_GOING_AS_THE_PAGE_OPENS(Window.NARROW, Window.NARROW, pageFirst = false),
    }

    /** A window of the test's host: its width and height. */
    enum class Window(val width: Dp, val height: Dp) {
        NARROW(360.dp, 720.dp),
        WIDE(380.dp, 720.dp),
        TALL(360.dp, 720.dp),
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

    private class Ad : ReadyAppOpenAd {
        override fun show(activity: Activity, events: AppOpenEvents) = error("the presenter presents")
    }

    /** A strip the banner heard was laid out, the slot it heard with it, and the host's window when it heard them. */
    private data class Heard(val slot: Strip?, val laidOut: Strip, val window: Window)

    /** A request: its width, the host's window and whether the page showed when it was made. */
    private data class Request(val width: Int, val window: Window, val pageShown: Boolean)

    /**
     * One frame of the tab: whether the page shows, the strip's height (dp; null: none), the banner view, the tab's
     * viewport bottom and whether the banner last heard that it is covered.
     */
    private data class Seen(val over: Boolean, val stripDp: Float?, val banner: Boolean, val viewportBottom: Float, val covered: Boolean)

    /**
     * One run of the row: its own activity state, banner ([TwAds]) and App Open owner, with a page over the tabs or not
     * ([page]). What it saw frame by frame is its [timeline].
     */
    private inner class Run(val page: Boolean) {
        var window by mutableStateOf(row.from)
        /** The activity exists; false between a recreated activity's destruction and its successor's creation. */
        var alive by mutableStateOf(true)
        var over by mutableStateOf(false)
        /** A popup of the shell's (O07), S02's editing, a popup inside the page and Android back for the exit question. */
        var shellPopup by mutableStateOf(false)
        var editing by mutableStateOf(false)
        var pagePopup by mutableStateOf(false)
        var back: OnBackPressedDispatcher? = null
        var view: View? = null
        /** Whether the banner last heard that it is covered. */
        var covered = false
        /** The requests made before the row's start (the first, at the start window's strip). */
        var before = 0
        val appOpen = AppOpenService(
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
        val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime }
        val token = Any()
        /** As the view model holds it: the presentation of its own token, created once. */
        val presentation = appOpen.presentation(token)
        var events: AppOpenEvents? = null
        val presenter = object : AppOpenPresenter {
            override val token: Any = this@Run.token
            override fun present(ad: ReadyAppOpenAd, events: AppOpenEvents) {
                this@Run.events = events
            }
            override fun weatherSettled() = true
            override fun presenting() {}
            override fun ended(failed: Boolean) {}
        }
        val requests = mutableListOf<Request>()
        private var loaded: (() -> Unit)? = null
        val adapter = object : BannerAdapter {
            override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: () -> Unit) {
                requests += Request(widthDp, window, over)
                loaded = onLoaded
            }
            override fun destroy() {}
        }
        val heard = mutableListOf<Heard>()
        private var lastHeard: Triple<Strip?, Strip?, Boolean>? = null
        val timeline = mutableListOf<Seen>()

        fun load() = loaded!!.invoke()

        init {
            ads.follow(presentation)
            ads.attach(adapter)
            ads.setResumed(true)
            ads.onSdkReady()
            appOpen.sdkReady()
            appOpen.attach(presenter)
            appOpen.entry(presenter, opportunity = true, cold = true)
            appOpen.weatherSettled()
        }

        private val place = { slot: Strip?, reserved: Strip?, covered: Boolean ->
            val report = Triple(slot, reserved, covered)
            if (lastHeard != report && reserved != null) heard += Heard(slot, reserved, window)
            lastHeard = report
            this.covered = covered
            ads.place(slot, reserved, covered)
        }

        @Composable
        fun Content() {
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            // Adaptive banners differ in height by width, so the strip of each window is told apart by its height.
            val banner = ShellBanner(wanted, shown, heightDp = { it / 6 }, place = place, presentation = presentation) {
                Box(Modifier.fillMaxSize())
            }
            // An activity's saved state, restored in the next one (a recreation).
            val saved = rememberSaveableStateHolder()
            val w = window
            back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
            view = LocalView.current
            if (alive) saved.SaveableStateProvider("activity") {
                Box(Modifier.width(w.width).height(w.height).testTag(HOST)) {
                    val navigation = rememberShellNavigation(Tab.HOURLY)
                    TodayWeatherShell(ShellState(Theme.LIGHT, "KR", Tab.HOURLY, "2.2.0"), onRefresh = {}, onMenuRow = {}, onExit = {},
                        banner = banner, navigation = navigation,
                        overlay = if (!over) null else ({
                            Box(Modifier.fillMaxSize().testTag(OVER)) {
                                if (pagePopup) IonicPopup("", listOf("page"), listOf(PopupButton("OK") { pagePopup = false }), onBack = { pagePopup = false })
                            }
                        }),
                        popups = {
                            if (shellPopup) IonicPopup("", listOf("shell"), listOf(PopupButton("OK") { shellPopup = false }), onBack = { shellPopup = false })
                        }) {
                        TabContent(refreshing = false, hidesBanner = editing, page = {
                            val scroll = rememberScrollState()
                            Column(Modifier.fillMaxSize().scrollOwner(scroll).verticalScroll(scroll)) {
                                repeat(300) { i -> Text("row $i", Modifier.fillMaxWidth().height(48.dp)) }
                            }
                        })
                    }
                }
            }
        }
    }

    private val runs = listOf(Run(page = false), Run(page = true))
    private var current by mutableStateOf(0)
    private val run get() = runs[current]

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private fun settle() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(StripReservation.QUIET_MS + 50)
        rule.waitForIdle()
    }

    private fun seen(): Seen {
        val density = rule.density.density
        val strip = rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().firstOrNull()?.boundsInRoot?.height?.div(density)
        val viewport = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom
        return Seen(exists(OVER), strip, exists(ShellTags.BANNER), viewport, run.covered)
    }

    /** One frame, with the main looper run before it (a change's notice) and after it, as on a device. */
    private fun frame() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
    }

    /** [n] frames, each recorded in the run's timeline. */
    private fun record(n: Int) = repeat(n) {
        frame()
        run.timeline += seen()
    }

    /** Time passes by exactly [ms], then the frame is recorded. */
    private fun recordAfter(ms: Long) {
        rule.mainClock.advanceTimeBy(ms, ignoreFrameDuration = true)
        rule.waitForIdle()
        run.timeline += seen()
    }

    /** The page opens or closes in the run with a page; the control does nothing at the same moment. */
    private fun page(shown: Boolean) {
        if (run.page) run.over = shown
    }

    private fun recreateInto(to: Window) {
        run.alive = false
        frame()
        run.window = to
        run.alive = true
    }

    /** Android back in the run's activity. */
    private fun back() = rule.runOnUiThread { run.back!!.onBackPressed() }

    /** A cover of the shell shows ([shown]) or goes, in both runs alike. */
    private fun shellCover(shown: Boolean) {
        when (row) {
            Row.EXIT_DIALOG_OUTLIVES_THE_PAGE -> back()
            Row.EDITING_OUTLIVES_THE_PAGE -> run.editing = shown
            else -> run.shellPopup = shown
        }
    }

    /** The keyboard at [dp] from the window's bottom (0: none), as the window's insets report it to the shell's view. */
    private fun keyboard(dp: Int) {
        rule.runOnUiThread {
            val px = (dp * rule.density.density).toInt()
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px))
                .setVisible(WindowInsetsCompat.Type.ime(), dp > 0)
                .build()
            ViewCompat.dispatchApplyWindowInsets(run.view!!, insets)
        }
    }

    /** BA-6 in either run: a cover of the shell shown past a quiet period has released the tab's strip. */
    private fun released(moment: String) =
        assertNull("$moment: the shell's cover released the tab's strip: ${run.timeline}", run.timeline.last().stripDp)

    private fun presentAppOpen() {
        run.appOpen.entry(run.presenter, opportunity = true, cold = false)
        assertTrue("App Open presents", run.appOpen.presenting)
    }

    /** The row's window changes, touches, ad and page, frame by frame with the clock held. */
    private fun change() {
        val to = row.to
        when (row) {
            Row.SAME_WINDOW -> {
                record(2)
                recordAfter(60_000)
                page(false)
                record(6)
            }
            Row.RESIZE_UNDER_THE_PAGE -> {
                record(1)
                run.window = to
                record(6)
                recordAfter(1_000)
                page(false)
                record(6)
            }
            Row.RESIZE_WITH_THE_CLOSE -> {
                run.window = to
                page(false)
                record(6)
            }
            Row.RESIZE_A_FRAME_BEFORE_THE_CLOSE -> {
                run.window = to
                record(1)
                page(false)
                record(6)
            }
            Row.RESIZE_A_FRAME_AFTER_THE_CLOSE -> {
                page(false)
                record(1)
                run.window = to
                record(6)
            }
            Row.RESIZE_A_FRAME_BEFORE_THE_PAGE_OPENS, Row.LOWERED_A_FRAME_BEFORE_THE_PAGE_OPENS -> {
                run.window = to
                record(1)
                page(true)
                record(30)
                page(false)
                record(24)
            }
            Row.LIFT_CLOSE_AND_RESIZE -> {
                rule.onNodeWithTag(HOST).performTouchInput {
                    down(center)
                    up()
                }
                recordAfter(200)
                page(false)
                recordAfter(20)
                run.window = to
                record(30)
            }
            Row.RECREATED_SAME_WINDOW, Row.RECREATED_WIDER, Row.RECREATED_NARROWER, Row.RECREATED_WITHOUT_A_SLOT -> {
                recreateInto(to)
                record(8)
                recordAfter(60_000)
                page(false)
                record(6)
            }
            Row.AD_OVER_THE_PAGE_RESIZED, Row.AD_OVER_THE_PAGE_RECREATED -> {
                presentAppOpen()
                record(2)
                if (row == Row.AD_OVER_THE_PAGE_RESIZED) run.window = to else recreateInto(to)
                record(8)
                run.events!!.dismissed()
                record(2)
                recordAfter(1_000)
                page(false)
                record(6)
            }
            Row.SHELL_POPUP_OUTLIVES_THE_PAGE, Row.SHELL_POPUP_OUTLIVES_THE_PAGE_RESIZED, Row.EXIT_DIALOG_OUTLIVES_THE_PAGE,
            Row.EDITING_OUTLIVES_THE_PAGE -> {
                shellCover(true)
                record(2)
                recordAfter(1_000)
                released("the cover a second before the page")
                page(true)
                record(6)
                if (row == Row.SHELL_POPUP_OUTLIVES_THE_PAGE_RESIZED) {
                    run.window = to
                    record(6)
                }
                recordAfter(60_000)
                page(false)
                record(6)
                recordAfter(1_000)
                released("a second after the close, the cover still up")
                shellCover(false)
                record(30)
            }
            Row.SHELL_POPUP_OVER_THE_PAGE -> {
                record(2)
                shellCover(true)
                record(6)
                recordAfter(1_000)
                page(false)
                record(6)
                recordAfter(1_000)
                released("a second after the close, the cover still up")
                shellCover(false)
                record(30)
            }
            Row.PAGE_CLOSES_WITH_ITS_POPUP -> {
                record(2)
                if (run.page) run.pagePopup = true
                record(6)
                recordAfter(1_000)
                // The link closes the page, and the popup in it with it.
                page(false)
                record(8)
                run.pagePopup = false
                record(2)
            }
            Row.KEYBOARD_GOING_AS_THE_PAGE_OPENS -> {
                var ime = 300
                keyboard(ime)
                record(2)
                recordAfter(1_000)
                released("the keyboard a second before the page")
                page(true)
                while (ime > 88) {
                    ime -= 8
                    keyboard(ime)
                    record(1)
                }
                page(false)
                while (ime > 0) {
                    ime = maxOf(0, ime - 8)
                    keyboard(ime)
                    record(1)
                }
                record(30)
            }
            Row.POPUP_INSIDE_THE_PAGE -> {
                record(2)
                // Only the run with the page has it, as only that run has the page.
                if (run.page) run.pagePopup = true
                record(6)
                recordAfter(1_000)
                run.pagePopup = false
                record(6)
                recordAfter(1_000)
                page(false)
                record(6)
            }
        }
    }

    /** The row in [run]: the same start, change and settling in either run; returns the run's final frame. */
    private fun scenario(index: Int): Seen {
        current = index
        rule.mainClock.autoAdvance = true
        settle()
        assertNotNull("the start window has a strip", seen().stripDp)
        if (state == Banner.LOADED) {
            run.load()
            settle()
            assertTrue("the banner shows", exists(ShellTags.BANNER))
        }
        run.before = run.requests.size
        if (row.pageFirst) page(true)
        settle()
        if (state == Banner.NONE) {
            // Requests are not permitted, then permitted again (consent): the ad is discarded, so one must be requested.
            run.ads.setPermitted(false)
            settle()
            run.ads.setPermitted(true)
            settle()
        }
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        change()
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        // Past the spacing of requests, so a request the change's first frames made does not hide a later one: TwAds's
        // clock is the test's, its wait timer runs on the main looper's.
        rule.mainClock.advanceTimeBy(TwAds.SPACING_MS)
        ShadowLooper.idleMainLooper(TwAds.SPACING_MS, TimeUnit.MILLISECONDS)
        rule.waitForIdle()
        return seen()
    }

    @Test
    fun theTabUnderAPageFollowsItsOwnPlanAsWithoutThePage() {
        // Below API 30 the window's insets carry no keyboard type, so a keyboard cannot be dispatched to the view here.
        if (row == Row.KEYBOARD_GOING_AS_THE_PAGE_OPENS) assumeTrue("a keyboard in the view's insets", android.os.Build.VERSION.SDK_INT >= 30)
        rule.setContent { key(current) { runs[current].Content() } }
        val controlFinal = scenario(0)
        val pageFinal = scenario(1)
        val control = runs[0]
        val paged = runs[1]

        assertFalse("the control shows no page", control.timeline.any { it.over })
        assertEquals(control.timeline.size, paged.timeline.size)
        control.timeline.zip(paged.timeline).forEachIndexed { i, (without, with) ->
            val frames = "frame ${i + 1}: with the page ${paged.timeline}, without ${control.timeline}"
            assertEquals("the tab's viewport, $frames", without.viewportBottom, with.viewportBottom, 0.5f)
            if (with.over) {
                assertNull("no strip box while the page shows, $frames", with.stripDp)
                assertFalse("no banner view while the page shows, $frames", with.banner)
            } else {
                assertEquals("the strip once the page has closed, $frames", without.stripDp, with.stripDp)
                assertEquals("what the banner last heard of a cover once the page has closed, $frames", without.covered, with.covered)
            }
        }
        assertFalse("closed", pageFinal.over)
        assertEquals("settled: the tab and its strip", controlFinal.copy(banner = false), pageFinal.copy(banner = false))
        assertEquals("settled: the banner shows as without the page", controlFinal.banner, pageFinal.banner)
        val final = stripWidthOf(row.to)
        val newWidth = final != stripWidthOf(row.from)
        for (r in runs) {
            val since = r.requests.drop(r.before)
            val which = if (r.page) "with the page" else "without the page"
            if (final != null && (state == Banner.NONE || newWidth)) {
                // CODEX-3386-13: the request the final window needs is made, at its strip.
                assertEquals("$which: the last request since the start, at the final window's strip: ${r.requests}", final, since.lastOrNull()?.width)
            } else if (final != null) {
                assertTrue("$which: the loaded banner is not requested again in a window of its width: ${r.requests}", since.isEmpty())
            }
        }
        assertTrue("nothing requested while the page shows: ${paged.requests}", paged.requests.none { it.pageShown })
        for (r in runs) {
            // A strip kept through a quiet period may be laid out in a new window (BA-5); it never matches a slot then.
            assertTrue("the banner hears no laid-out strip matching its slot but the strip of the window it hears it in: ${r.heard}",
                r.heard.all { it.slot != it.laidOut || it.laidOut.widthDp == stripWidthOf(it.window) })
            assertTrue("every request is at the strip of the window it is made in: ${r.requests}",
                r.requests.all { it.width == stripWidthOf(it.window) })
        }
    }

    /** The strip's width in a window, null where the window has none (BA-7). */
    private fun stripWidthOf(window: Window): Int? = when (window) {
        Window.LOW -> null
        Window.NARROW, Window.TALL -> NARROW_STRIP_DP
        Window.WIDE -> WIDE_STRIP_DP
    }

    companion object {
        const val OVER = "over-page"
        const val HOST = "host"
        const val NARROW_STRIP_DP = 328
        const val WIDE_STRIP_DP = 348

        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0} {1}")
        fun rows(): List<Array<Any>> = Row.entries.flatMap { row -> Banner.entries.map { arrayOf<Any>(row, it) } }
    }
}
