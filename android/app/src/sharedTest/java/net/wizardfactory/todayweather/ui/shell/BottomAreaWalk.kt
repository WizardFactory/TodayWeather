package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.performSemanticsAction
import kotlin.math.abs
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Dp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import net.wizardfactory.todayweather.AppContent
import net.wizardfactory.todayweather.core.data.GeocodeClient
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.LocationAccess
import net.wizardfactory.todayweather.core.data.PlacesPage
import net.wizardfactory.todayweather.core.data.StartFlow
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.start.PermissionStatus
import net.wizardfactory.todayweather.core.domain.start.TownSearch
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.search.BundledTowns
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import net.wizardfactory.todayweather.ui.forecast.PhotoLoader
import net.wizardfactory.todayweather.ui.forecast.WeatherTabHost
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.places.PlacesHost
import net.wizardfactory.todayweather.ui.places.PlacesTags
import net.wizardfactory.todayweather.ui.settings.SettingsTags

/**
 * BA-12 (#3259, specs/issue-3246.md) for the JVM and the emulator (src/sharedTest): the production pages over the
 * offline corpus fixtures with a [TestBanner] in one of its [Case]s. Hourly, Daily, Air and Saved Places scrolled to the
 * end lie entirely above the bottom area, and a tap at the bottom edge of the last actionable item runs that item's own
 * handler (Hourly's last row opens the air forecast's source popup, Daily's and Air's last cards take the tap, the last
 * place row opens its place), never a tab or the banner.
 */
class BottomAreaWalk(
    private val rule: AndroidComposeTestRule<*, out ComponentActivity>,
    private val scope: CoroutineScope,
    /** A corpus input by name (`kma-seoul.json`, `vc-london.json`, `geocode-seoul.json`). */
    private val read: (String) -> String,
    /** Lets the strip settle: the quiet period after the last touch or scroll ([StripReservation.QUIET_MS]). */
    private val quiet: () -> Unit,
    private val capture: (String) -> Unit = {},
) {
    enum class Case { LOADED, LATE_FILL, NO_FILL, NONE }

    private val seoul = Place(false, false, "서울", "대한민국 서울특별시", "KR", Location(37.567, 126.978))
    private val busan = Place(false, false, "부산광역시", "대한민국 부산광역시", "KR", Location(35.18, 129.08))
    private val london = Place(false, false, "London", "London, UK", "GB", Location(51.51, -0.13))

    private class Memory(initial: AppState) : StateAccess {
        val flow = MutableStateFlow(initial)
        override fun current() = flow.value
        override fun change(update: (AppState) -> AppState) { flow.value = update(flow.value) }
    }

    private object Device : LocationAccess {
        override fun enabled() = true
        override fun status() = PermissionStatus.GRANTED
        override suspend fun request() = PermissionStatus.GRANTED
        override suspend fun position() = Location(37.5665, 126.978)
        override suspend fun requestHighAccuracy() = true
    }

    private lateinit var memory: Memory
    var banner: TestBanner? = null
        private set

    /** Shows the app's screens with the banner of [case], loads the fixture and settles the banner into its final state. */
    fun show(case: Case) {
        val banner = when (case) {
            Case.NONE -> null
            Case.LOADED -> TestBanner()
            Case.LATE_FILL, Case.NO_FILL -> TestBanner(loaded = false)
        }
        this.banner = banner
        val memory = Memory(AppState(places = listOf(Place.currentPositionPlaceholder(), seoul, busan, london), placeIndex = 1,
            units = UnitSettings.defaults("KR"), settings = Settings(startupPage = "0")).closeStart().copy(placeIndex = 1))
        this.memory = memory
        val http = HttpGet { url, _ ->
            when {
                "/geocode/" in url -> read("geocode-seoul.json")
                "51.51" in url -> read("vc-london.json")
                else -> read("kma-seoul.json")
            }
        }
        val repository = WeatherRepository("https://server.test.invalid", null, http, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repository, scope, memory, { listOf("ko-KR") }, { null })
        rule.setContent {
            val app by memory.flow.collectAsState()
            val entries by repository.weather.collectAsState()
            val loading by repository.loading.collectAsState()
            val retry by session.retry.collectAsState()
            val context = LocalContext.current
            val host = WeatherTabHost(forecastTexts(context), PhotoLoader(context), { repository.cached(it) }, session::previous, session::next, {})
            val places = PlacesHost(null, { TownSearch(BundledTowns.load(context)) }) { s ->
                PlacesPage(memory, repository, session, StartFlow(memory, repository, GeocodeClient("https://server.test.invalid", http), Device,
                    { listOf("ko-KR") }), Device, s, removeAlarms = {}, openPlace = {})
            }
            AppContent(app, entries, loading, retry, session, host, "test", onExit = {}, places = places, banner = banner?.host())
        }
        rule.waitForIdle()
        rule.runOnUiThread { session.reload(WeatherSession.Sender.INIT) }
        // Robolectric runs the load at the idle; an emulator may need longer.
        rule.waitForIdle()
        rule.waitUntil(15_000) { repository.weather.value.isNotEmpty() && repository.loading.value.isEmpty() }
        rule.waitForIdle()
        quiet()
        // A late fill arrives in the reserved strip; a no-fill stops wanting it, and the strip is reclaimed.
        when (case) {
            Case.LATE_FILL -> banner!!.loaded = true
            Case.NO_FILL -> banner!!.wanted = false
            else -> {}
        }
        rule.waitForIdle()
        quiet()
    }

    /** Whether the strip is reserved now. */
    fun stripShown() = rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isNotEmpty()

    /** Walks the four pages; returns what does not hold, with [name] in each line. */
    fun walk(name: String): List<String> {
        val problems = mutableListOf<String>()
        /**
         * Scrolls [page] (the page's scroll container) to its end, or [last] into view; then [last]'s bottom, the page's
         * last row, must show whole above the bottom area (a card taller than the viewport may start above it).
         */
        fun check(where: String, last: SemanticsNodeInteraction, page: String? = null) {
            if (page != null) {
                rule.onNodeWithTag(page).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
            } else {
                last.performScrollTo()
            }
            rule.waitForIdle()
            quiet()
            val top = rule.onNodeWithTag(ShellTags.BOTTOM_MENU).getBoundsInRoot().top
            val shown = last.getBoundsInRoot()
            val whole = last.getUnclippedBoundsInRoot()
            if (whole.bottom > top + Dp(0.5f)) problems += "$name $where: the last item ends at ${whole.bottom}, under the bottom area's top $top"
            if (abs((shown.bottom - whole.bottom).value) > 0.5f) problems += "$name $where: the last item's bottom is cut ($shown of $whole)"
            capture("$name-$where")
        }
        fun shows(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
        /**
         * Taps [last] at [y] dp above its bottom (its last row, next to the bottom area), or at its middle; returns whether
         * its handler opened a popup (the air source rows) or a page (the units rows), which it closes.
         */
        fun tapLast(where: String, last: SemanticsNodeInteraction, x: Float = 0.5f, y: Float? = 12f): Boolean {
            val clicks = banner?.clicks ?: 0
            last.performTouchInput { click(Offset(width * x, if (y != null) height - y * density else height / 2f)) }
            rule.waitForIdle()
            if ((banner?.clicks ?: 0) != clicks) problems += "$name $where: the tap reached the banner"
            val opened = shows(PopupTags.POPUP) || shows(SettingsTags.PAGE)
            if (opened) {
                capture("$name-$where-handler")
                rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
                rule.waitForIdle()
                quiet()
            }
            return opened
        }
        fun selected(tab: Tab) = rule.onAllNodesWithTag(ShellTags.page(tab)).fetchSemanticsNodes().isNotEmpty()

        fun lastBlock(tag: (Int) -> String) = (12 downTo 0).map(tag).first { rule.onAllNodesWithTag(it).fetchSemanticsNodes().isNotEmpty() }
        // Seoul (KMA): the last card of Hourly and Daily, which takes its own tap.
        for (tab in listOf(Tab.HOURLY, Tab.DAILY)) {
            rule.onNodeWithTag(ShellTags.tab(tab)).performClick()
            rule.waitForIdle()
            val last = rule.onNodeWithTag(lastBlock(ForecastTags::block))
            check("seoul-${tab.state}", last, ForecastTags.PAGE)
            // Their last cards end with rows of their own (Hourly: the air forecast's source, whose popup opens).
            val opened = tapLast("seoul-${tab.state}", last)
            if (tab == Tab.HOURLY && !opened) problems += "$name ${tab.state}: the last row did not run its handler"
            if (!selected(tab)) problems += "$name ${tab.state}: the tap left the tab"
        }

        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick()
        rule.waitForIdle()
        val lastCard = rule.onNodeWithTag(lastBlock(AirTags::block))
        check("air", lastCard, AirTags.PAGE)
        tapLast("air", lastCard)
        if (!selected(Tab.AIR)) problems += "$name air: the tap left the tab"

        // Saved Places last: its last row opens that place (London) on the startup tab.
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).performClick()
        rule.waitForIdle()
        val lastRow = rule.onNodeWithTag(PlacesTags.row(3))
        check("places", lastRow)
        // The row's name is its tap target (`goPage`).
        tapLast("places", lastRow, x = 0.15f, y = null)
        if (!selected(Tab.HOURLY) || memory.current().placeIndex != 3) problems += "$name places: the last row did not open its place"
        return problems
    }

}
