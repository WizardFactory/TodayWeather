package net.wizardfactory.todayweather

import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import net.wizardfactory.todayweather.ads.BannerAdapter
import net.wizardfactory.todayweather.ads.BannerLoadFailure
import net.wizardfactory.todayweather.ads.TwAds
import net.wizardfactory.todayweather.analytics.RemoteBannerConfig
import net.wizardfactory.todayweather.analytics.RemoteConfigSource
import net.wizardfactory.todayweather.core.data.AlarmPage
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.LinkPage
import net.wizardfactory.todayweather.core.data.LinkRequest
import net.wizardfactory.todayweather.core.data.LinkRoute
import net.wizardfactory.todayweather.core.data.NationSource
import net.wizardfactory.todayweather.core.data.NotificationAccess
import net.wizardfactory.todayweather.core.data.SettingsActions
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.alarms.AlarmsHost
import net.wizardfactory.todayweather.ui.alarms.AlarmsTags
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.WeatherTabTags
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.nation.NationLoads
import net.wizardfactory.todayweather.ui.nation.NationTags
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.WidgetPrompt
import net.wizardfactory.todayweather.ui.shell.WidgetPromptTags
import net.wizardfactory.todayweather.widget.WidgetOptions
import net.wizardfactory.todayweather.ui.shell.ShellBanner
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.start.LocationPopupTags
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
 * BA-6 for the pages without the tab menu (AK, 2026-12-08, #3383): the app's pages over the tabs (the nationwide and
 * warning pages, the settings pages and the alarm page) and the start choice over the tabs, in the app's own screens
 * ([AppContent]) with the app's real banner decision ([TwAds]) and a banner adapter whose loads answer when told. With
 * one of them shown there is no banner view and no strip and the page ends at the navigation bar's inset; closing it
 * brings the loaded banner back without a new request; a page a link opens at launch makes no request until it closes.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "ko-rKR-w384dp-h832dp-xhdpi")
class PagesOverTabsBannerTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val project = File(System.getProperty("tw.projectDir")!!)
    private val inputs = File(project, "../core-domain/src/test/resources/corpus/inputs")
    private val seoul = Place(false, false, "회현동", "대한민국 서울특별시 중구 회현동", "KR", Location(37.56, 126.98))

    @After fun stop() = scope.cancel()

    private class Memory(initial: AppState) : StateAccess {
        val flow = MutableStateFlow(initial)
        override fun current() = flow.value
        override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
    }

    private class Source : RemoteConfigSource {
        override fun setDefaults(defaults: Map<String, Any>, done: (Boolean) -> Unit) = done(true)
        override fun setSettings(fetchTimeoutSeconds: Long, minimumFetchIntervalSeconds: Long, done: (Boolean) -> Unit) = done(true)
        override fun loadActivated(done: (Boolean) -> Unit) = done(true)
        override fun fetchAndActivate(done: (Boolean) -> Unit) = done(true)
        override fun values() = mapOf("tw_banner_enabled" to "true", "tw_banner_delay_seconds" to "0", RemoteBannerConfig.APP_BANNER_ENABLED to "true")
    }

    /** Every request's width; a load answers only when told ([load]). */
    private class Adapter : BannerAdapter {
        val widths = mutableListOf<Int>()
        private var loaded: (() -> Unit)? = null
        override fun create(widthDp: Int, onLoaded: () -> Unit, onFailed: (BannerLoadFailure) -> Unit) {
            widths += widthDp
            loaded = onLoaded
        }
        override fun destroy() {}
        fun load() = loaded!!.invoke()
    }

    private val adapter = Adapter()
    private val ads = TwAds(scope, RemoteBannerConfig(Source(), scope), { _, _ -> true }) { rule.mainClock.currentTime }
    private lateinit var session: WeatherSession
    /** A link to apply, as the activity hands it over; null once handled. */
    private var pending by mutableStateOf<LinkRequest?>(null)
    private var placePrompt by mutableStateOf<WidgetPrompt?>(null)

    /** The app's screens on Hourly with Seoul saved; [link] is applied at the first composition, as a launch's link. */
    private fun show(link: LinkRequest? = null) {
        ads.attach(adapter)
        ads.setResumed(true)
        ads.onSdkReady()
        val memory = Memory(AppState(places = listOf(Place.currentPositionPlaceholder(), seoul), placeIndex = 1,
            units = UnitSettings.defaults("KR"), settings = Settings(startupPage = "0", theme = "light")))
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { _, _ -> File(inputs, "kma-seoul.json").readText() },
            io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        val nation = NationLoads(NationSource("https://server.test.invalid", HttpGet { _, _ -> File(inputs, "nation.json").readText() },
            HttpGet { _, _ -> File(inputs, "special.json").readText() }, Dispatchers.Unconfined),
            scope, { memory.current().units }, { listOf("ko-KR") }, { "Asia/Seoul" }, Dispatchers.Unconfined)
        val alarms = AlarmsHost { s, openSettings ->
            val notifications = object : NotificationAccess {
                override val available = true
                override fun enabled() = true
                override suspend fun request() = true
            }
            AlarmPage(memory, notifications, post = {}, openSettings = openSettings, scope = s)
        }
        pending = link
        rule.setContent {
            val state by memory.flow.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val wanted by ads.wanted.collectAsState()
            val shown by ads.shown.collectAsState()
            val context = LocalContext.current
            val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) }, session::previous, session::next, {})
            AppContent(state, entries, loading, retry, session, host, "test", onExit = {}, settings = SettingsActions(memory, session) {},
                nation = nation, alarms = alarms, startTab = Tab.HOURLY, link = pending, onLinkHandled = { pending = null },
                widgetPrompt = placePrompt, onWidgetChoice = { placePrompt = null },
                banner = ShellBanner(wanted, shown, heightDp = { 50 }, place = ads::place) { Box(Modifier.fillMaxSize()) })
        }
        session.reload(WeatherSession.Sender.INIT)
        rule.waitForIdle()
        insets()
        settle()
    }

    /** Status bar 24 dp and a 48 dp navigation bar (three buttons). */
    private fun insets() {
        rule.runOnUiThread {
            val builder = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0)).setInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 48, 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, NAVIGATION_DP * 2))
                .setInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, NAVIGATION_DP * 2))
            ViewCompat.dispatchApplyWindowInsets(rule.activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0), builder.build())
        }
        rule.waitForIdle()
    }

    private fun settle() {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(QUIET_MS)
        rule.waitForIdle()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
    private fun bannerShown() = exists(ShellTags.BANNER)

    /** A loaded banner on Hourly, from its one request. */
    private fun loadedBanner(): List<Int> {
        show()
        assertEquals("one request on Hourly", 1, adapter.widths.size)
        adapter.load()
        settle()
        assertTrue("the banner shows on Hourly", bannerShown())
        return adapter.widths.toList()
    }

    private fun tap(tag: String) = rule.onNodeWithTag(tag).performClick()

    private fun androidBack() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    private fun openMenuRow(row: MenuRow) {
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        settle()
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(ShellTags.row(row)).performScrollTo().performClick()
    }

    /**
     * [open] shows the page [page] with the clock held: 12 frames (192 ms) later, before any quiet period (300 ms), the
     * banner view and the strip are gone and the page ends at the navigation bar's inset; it stays so, with no
     * request, for a minute. [close] closes it: the loaded banner shows again on the tab with no other input and no new
     * request.
     */
    private fun pageHidesTheBannerUntilItCloses(page: String, close: () -> Unit, open: () -> Unit) {
        val requests = loadedBanner()
        open()
        // Frame by frame, with the main looper run between frames, as on a device.
        repeat(12) {
            rule.mainClock.advanceTimeByFrame()
            rule.waitForIdle()
        }
        assertTrue("the page shows", exists(page))
        fun noBanner(moment: String) {
            assertFalse("$moment: no banner view", bannerShown())
            assertFalse("$moment: no strip", exists(ShellTags.BANNER_STRIP))
            val bottom = rule.onNodeWithTag(page).fetchSemanticsNode().boundsInRoot.bottom
            val inset = rule.onRoot().fetchSemanticsNode().boundsInRoot.bottom - NAVIGATION_DP * rule.density.density
            assertEquals("$moment: the page ends at the navigation bar's inset, no strip space", inset, bottom, 1f)
        }
        noBanner("12 frames after the tap")
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
        noBanner("a minute later")
        assertEquals("no request while the page shows", requests, adapter.widths)
        close()
        settle()
        assertFalse("closed", exists(page))
        assertTrue("the banner shows on the tab again", bannerShown())
        assertTrue("in its strip", exists(ShellTags.BANNER_STRIP))
        assertEquals("the loaded banner, no new request", requests, adapter.widths)
    }

    @Test
    fun BA_6_theNationalWeatherPageHidesTheBannerUntilItCloses() =
        pageHidesTheBannerUntilItCloses(NationTags.PAGE, { tap(NationTags.BACK) }) { openMenuRow(MenuRow.NATIONAL_WEATHER) }

    @Test
    fun BA_6_theWarningsPageHidesTheBannerUntilItCloses() =
        pageHidesTheBannerUntilItCloses(NationTags.PAGE, { tap(NationTags.BACK) }) { openMenuRow(MenuRow.SPECIAL_WEATHER) }

    @Test
    fun BA_6_aSettingsPageHidesTheBannerUntilItCloses() =
        pageHidesTheBannerUntilItCloses(SettingsTags.PAGE, { tap(SettingsTags.BACK) }) { openMenuRow(MenuRow.UNITS) }

    /** The weather header's bell opens it; Android back closes it (its arrow asks first about the new place's alarm). */
    @Test
    fun BA_6_theAlarmPageHidesTheBannerUntilItCloses() =
        pageHidesTheBannerUntilItCloses(AlarmsTags.PAGE, ::androidBack) {
            rule.mainClock.autoAdvance = false
            rule.onNodeWithTag(WeatherTabTags.BELL).performClick()
        }

    private fun hourly() = rule.onNodeWithTag(ForecastTags.PAGE).fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange]

    /** The tab's viewport under the shell (the page over the tabs does not read it). */
    private fun tabViewportBottom() = rule.onNodeWithTag(ShellTags.PAGE_VIEWPORT, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot.bottom

    private fun frames(n: Int) = repeat(n) {
        rule.mainClock.advanceTimeByFrame()
        rule.waitForIdle()
    }

    /**
     * CODEX-3386-7: Hourly read to its end with the loaded banner, then the weather header's bell opens the alarm page for
     * [openMs] (with [inside] done on it) and Android back closes it. The page and what is inside it (the time picker)
     * are no input of the tab's plan, which is unchanged, so the tab's reservation stays as it was and the tab is found
     * as it was left: in the first frame after the close its strip is there and its viewport and offset are unchanged
     * (still the end), the loaded banner shows in it by the next frame, and no request is made.
     */
    private fun alarmPageKeepsTheTabAsItWasLeft(openMs: Long, close: () -> Unit = ::androidBack, inside: () -> Unit = {}) {
        val requests = loadedBanner()
        rule.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        settle()
        val end = hourly().value()
        assertEquals("Hourly at its end", hourly().maxValue(), end, 0.5f)
        val viewport = tabViewportBottom()
        assertTrue(bannerShown())
        rule.mainClock.autoAdvance = false
        rule.onNodeWithTag(WeatherTabTags.BELL).performClick()
        frames(3)
        assertTrue("the alarm page shows", exists(AlarmsTags.PAGE))
        rule.mainClock.advanceTimeBy(openMs - 48)
        rule.waitForIdle()
        inside()
        assertTrue(exists(AlarmsTags.PAGE))
        assertFalse("no banner view on the page", bannerShown())
        assertFalse("no strip on the page", exists(ShellTags.BANNER_STRIP))
        assertEquals("the tab under the page is unchanged", viewport, tabViewportBottom(), 0.5f)
        assertEquals("its offset too", end, hourly().value(), 0.5f)
        close()
        // Frame by frame up to the one where the page is gone (the alarm page answers back once its state is read).
        var waited = 0
        while (exists(AlarmsTags.PAGE) && waited++ < 30) frames(1)
        assertFalse("closed", exists(AlarmsTags.PAGE))
        assertTrue("the strip in the first frame after the close", exists(ShellTags.BANNER_STRIP))
        assertEquals("no viewport change", viewport, tabViewportBottom(), 0.5f)
        assertEquals("still at the end", end, hourly().value(), 0.5f)
        frames(1)
        assertTrue("the loaded banner in it by the next frame", bannerShown())
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
        assertEquals("a minute later, the same viewport", viewport, tabViewportBottom(), 0.5f)
        assertEquals("and the same end", end, hourly().value(), 0.5f)
        assertEquals("at the end of the range", hourly().maxValue(), hourly().value(), 0.5f)
        assertTrue(bannerShown())
        assertEquals("no new request", requests, adapter.widths)
    }

    /** The reviewer's sequence: the page open well past the quiet period (a minute). */
    @Test
    fun BA_6_theAlarmPageKeepsTheTabAsItWasLeft() = alarmPageKeepsTheTabAsItWasLeft(60_000)

    /** Closed within the quiet period of the bell's tap. */
    @Test
    fun BA_6_anAlarmPageClosedWithinTheQuietPeriodKeepsTheTabAsItWasLeft() = alarmPageKeepsTheTabAsItWasLeft(150)

    /** The time picker inside the page, opened and closed, with the page open past the quiet period. */
    @Test
    fun BA_6_theAlarmPagesTimePickerKeepsTheTabAsItWasLeft() = alarmPageKeepsTheTabAsItWasLeft(1_000) {
        rule.onNodeWithTag(AlarmsTags.ADD).performClick()
        frames(3)
        assertTrue("the time picker shows", exists(AlarmsTags.PICKER))
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        rule.onNodeWithTag(AlarmsTags.PICKER_CLOSE).performClick()
        frames(3)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse(exists(AlarmsTags.PICKER))
    }

    /**
     * CODEX-3386-15: the time picker open inside the alarm page when a link closes the page with it: the tab is found as
     * after a close with the picker closed first, its loaded banner in the frame after the first.
     */
    @Test
    fun BA_6_anAlarmPageALinkClosesWithItsTimePickerKeepsTheTabAsItWasLeft() =
        alarmPageKeepsTheTabAsItWasLeft(1_000, close = { pending = LinkRequest(4, LinkRoute.App) }) {
            rule.onNodeWithTag(AlarmsTags.ADD).performClick()
            frames(3)
            assertTrue("the time picker shows", exists(AlarmsTags.PICKER))
            rule.mainClock.advanceTimeBy(1_000)
            rule.waitForIdle()
        }

    /** A page over a page (units, then one unit's list) keeps it hidden; back to the units page and to the tab brings it back. */
    @Test
    fun BA_6_aPageOverAnotherPageKeepsTheBannerHidden() {
        val requests = loadedBanner()
        openMenuRow(MenuRow.UNITS)
        rule.mainClock.autoAdvance = true
        settle()
        rule.onNodeWithTag(SettingsTags.row(0)).performClick()
        settle()
        assertFalse(bannerShown())
        assertFalse(exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(SettingsTags.BACK).performClick()
        settle()
        assertTrue("still on the units page", exists(SettingsTags.PAGE))
        assertFalse("still no banner", bannerShown())
        rule.onNodeWithTag(SettingsTags.BACK).performClick()
        settle()
        assertTrue(bannerShown())
        assertEquals(requests, adapter.widths)
    }

    /**
     * A link opens the warnings page at launch, before any banner request: none is made while it shows, even after a
     * minute; Android back closes it and the banner is requested for the tab, then shows when it loads.
     */
    @Test
    fun BA_6_aPageALinkOpensAtLaunchMakesNoRequestUntilItCloses() {
        show(LinkRequest(1, LinkRoute.Page(LinkPage.WARNINGS)))
        assertTrue("the warnings page shows", exists(NationTags.PAGE))
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
        assertEquals("no request while the page shows", emptyList<Int>(), adapter.widths)
        assertFalse(exists(ShellTags.BANNER_STRIP))
        androidBack()
        settle()
        assertFalse(exists(NationTags.PAGE))
        assertEquals("one request once the tab shows", 1, adapter.widths.size)
        adapter.load()
        settle()
        assertTrue(bannerShown())
    }

    /**
     * CODEX-3386-12, the reviewer's sequence: the saved-place picker shows over Hourly with its loaded banner, a link opens the
     * warnings page over it, another link closes the page a minute later and the dialog stays. The dialog is the
     * shell's, so the tab's plan keeps it under the page: in the first frame after the close the tab is as it was under the
     * dialog alone (its viewport, no strip, no banner view), and stays so; answering the dialog brings the banner back
     * with no new request.
     */
    @Test
    fun BA_6_aShellPopupThatOutlivesAPageKeepsTheTabAsUnderThePopupAlone() {
        val requests = loadedBanner()
        placePrompt = WidgetPrompt.Choose(listOf(WidgetOptions.key(seoul)))
        settle()
        assertTrue("the picker shows", exists(WidgetPromptTags.choice(0)))
        assertFalse("no banner view under it", bannerShown())
        assertFalse("its strip is released", exists(ShellTags.BANNER_STRIP))
        val alone = tabViewportBottom()
        pending = LinkRequest(2, LinkRoute.Page(LinkPage.WARNINGS))
        settle()
        assertTrue("the warnings page shows", exists(NationTags.PAGE))
        rule.mainClock.advanceTimeBy(60_000)
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
        pending = LinkRequest(3, LinkRoute.App)
        var waited = 0
        while (exists(NationTags.PAGE) && waited++ < 30) frames(1)
        assertFalse("closed", exists(NationTags.PAGE))
        assertTrue("the picker stays", exists(WidgetPromptTags.choice(0)))
        fun asUnderThePopup(moment: String) {
            assertEquals("$moment: the tab's viewport as under the popup alone", alone, tabViewportBottom(), 0.5f)
            assertFalse("$moment: no strip", exists(ShellTags.BANNER_STRIP))
            assertFalse("$moment: no banner view", bannerShown())
        }
        asUnderThePopup("the first frame after the close")
        frames(1)
        asUnderThePopup("the next frame")
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        asUnderThePopup("a second later")
        androidBack()
        settle()
        assertFalse("answered", exists(WidgetPromptTags.choice(0)))
        assertTrue("the banner shows again", bannerShown())
        assertTrue(exists(ShellTags.BANNER_STRIP))
        assertEquals("no new request", requests, adapter.widths)
    }

    /**
     * CODEX-3386-17, the reviewer's sequence: a link opens the warnings page at launch, before any banner request; Android
     * back closes it and the saved-place picker arrives with it. The tab returns under the dialog: no request is made while the
     * dialog shows, frame by frame; answering it requests the banner for the tab.
     */
    @Test
    fun BA_6_aShellPopupArrivingAsAPageClosesRequestsNothingUnderIt() {
        show(LinkRequest(1, LinkRoute.Page(LinkPage.WARNINGS)))
        assertTrue("the warnings page shows", exists(NationTags.PAGE))
        rule.mainClock.advanceTimeBy(10_000)
        rule.waitForIdle()
        assertEquals("no request while the page shows", emptyList<Int>(), adapter.widths)
        rule.mainClock.autoAdvance = false
        androidBack()
        placePrompt = WidgetPrompt.Choose(listOf(WidgetOptions.key(seoul)))
        var shown = false
        repeat(30) {
            frames(1)
            if (exists(WidgetPromptTags.choice(0))) shown = true
            if (shown) assertEquals("no request while the picker shows (page shown: ${exists(NationTags.PAGE)})", emptyList<Int>(), adapter.widths)
        }
        assertTrue("the picker shows", shown)
        assertFalse("closed", exists(NationTags.PAGE))
        rule.mainClock.autoAdvance = true
        settle()
        rule.mainClock.advanceTimeBy(10_000)
        rule.waitForIdle()
        assertEquals("still none under the picker", emptyList<Int>(), adapter.widths)
        androidBack()
        settle()
        assertFalse("answered", exists(WidgetPromptTags.choice(0)))
        assertEquals("one request once the tab shows", 1, adapter.widths.size)
    }

    /** The start choice (O02), a dialog over the tabs, hides the banner as the other dialogs do; its answer brings it back. */
    @Test
    fun BA_6_theStartChoiceHidesTheBanner() {
        val requests = loadedBanner()
        rule.runOnUiThread { session.openStartPopup() }
        settle()
        assertTrue(exists(LocationPopupTags.START_CHOICE))
        assertFalse("no banner view under the start choice", bannerShown())
        assertFalse("no strip", exists(ShellTags.BANNER_STRIP))
        androidBack()
        settle()
        assertFalse(exists(LocationPopupTags.START_CHOICE))
        assertTrue(bannerShown())
        assertEquals(requests, adapter.widths)
    }

    /**
     * #3388 (BA-6, BA-10, BA-12): Hourly read to its end with the loaded banner keeps its end after a BA-6 hide that
     * releases the strip (> 300 ms) and returns: the side menu, the exit dialog, and side menu -> nationwide weather ->
     * back, with no user scroll and no new banner request.
     */
    @Test
    fun BA_6_hourlyReadToEndKeepsPositionAfterSideMenuExitDialogAndMenuToNation() {
        val requests = loadedBanner()
        rule.onNodeWithTag(ForecastTags.PAGE).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 1_000_000f) }
        settle()
        val end = hourly().value()
        assertTrue("Hourly scrolled past the top ($end)", end > 100f)
        assertEquals("Hourly at its end", hourly().maxValue(), end, 0.5f)
        val viewport = tabViewportBottom()

        // 1. Side menu open > 300 ms, then closed.
        tap(ShellTags.MENU_BUTTON)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("menu released the strip", exists(ShellTags.BANNER_STRIP))
        assertTrue("expanded viewport clamped Hourly below end (${hourly().value()} < $end)", hourly().value() < end - 10f)
        tap(ShellTags.MENU_BACK)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("banner returned after menu", bannerShown())
        assertTrue("strip reserved after menu", exists(ShellTags.BANNER_STRIP))
        assertEquals("viewport restored after menu", viewport, tabViewportBottom(), 0.5f)
        assertEquals("Hourly restored to exact end after menu", end, hourly().value(), 0.5f)
        assertEquals("at the end of the range after menu", hourly().maxValue(), hourly().value(), 0.5f)

        // 2. Exit dialog open > 300 ms, then closed.
        androidBack()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("exit dialog shows", exists(ShellTags.EXIT_DIALOG))
        assertFalse("exit dialog released the strip", exists(ShellTags.BANNER_STRIP))
        androidBack()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("exit dialog closed", exists(ShellTags.EXIT_DIALOG))
        assertTrue("banner returned after exit dialog", bannerShown())
        assertEquals("Hourly restored to exact end after exit dialog", end, hourly().value(), 0.5f)
        assertEquals("at the end of the range after exit dialog", hourly().maxValue(), hourly().value(), 0.5f)

        // 3. Side menu open > 300 ms -> Nationwide weather -> Back.
        tap(ShellTags.MENU_BUTTON)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("menu released the strip", exists(ShellTags.BANNER_STRIP))
        rule.onNodeWithTag(ShellTags.row(MenuRow.NATIONAL_WEATHER)).performScrollTo().performClick()
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertTrue("nationwide page shows", exists(NationTags.PAGE))
        tap(NationTags.BACK)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        assertFalse("nationwide page closed", exists(NationTags.PAGE))
        assertTrue("banner returned after menu -> nation", bannerShown())
        assertEquals("Hourly restored to exact end after menu -> nation", end, hourly().value(), 0.5f)
        assertEquals("at the end of the range after menu -> nation", hourly().maxValue(), hourly().value(), 0.5f)
        assertEquals("no new banner request", requests, adapter.widths)
    }

    private companion object {
        const val NAVIGATION_DP = 48
        const val QUIET_MS = 350L
    }
}
