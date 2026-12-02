package net.wizardfactory.todayweather.ui.shell

import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.performSemanticsAction
import kotlin.math.abs
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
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
 * BA-12 (#3259, #3270, specs/issue-3246.md) for the JVM and the emulator (src/sharedTest): the production pages over the
 * offline corpus fixtures with a [TestBanner] in one of its [Case]s. Each of Hourly, Daily, Air and Saved Places is
 * scrolled to its end: its last card or row lies whole above the floating stack (the banner strip's top while one is
 * reserved, else the menu block's: content scrolled under the stack does not count), the page's bottom content padding
 * fills the stack's height, and its lowest action that shows runs its own handler (CODEX-3266-6): Hourly's air forecast source row opens its popup, Daily's daily air table opens Air, Air's
 * last unselected station becomes selected and the last place row opens its place; no tap reaches a tab or the banner.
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

    /** What the corpus fixtures end with (CODEX-3271-8): each page's last block, the block of its last action, the last station. */
    private companion object {
        const val HOURLY_LAST_BLOCK = 4
        const val HOURLY_ACTION_BLOCK = 4
        const val DAILY_LAST_BLOCK = 3
        const val DAILY_ACTION_BLOCK = 2
        const val AIR_LAST_BLOCK = 6
        const val LAST_STATION = 2
    }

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

    /** The floating stack's top: the banner strip's while one is reserved, else the menu block's (with its top padding). */
    fun stackTop(): Dp = stackNode().getBoundsInRoot().top

    /** [stackTop] in the root's pixels. */
    fun stackTopPx(): Float = stackNode().fetchSemanticsNode().boundsInRoot.top

    private fun stackNode() = rule.onNodeWithTag(if (stripShown()) ShellTags.BANNER_STRIP else ShellTags.BOTTOM_MENU)

    /** Whether the strip is reserved now. */
    fun stripShown() = rule.onAllNodesWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNodes().isNotEmpty()

    /** The selected place's index in the saved state. */
    fun placeIndex() = memory.current().placeIndex

    /** Walks the four pages; returns what does not hold, with [name] in each line. */
    fun walk(name: String): List<String> {
        val problems = mutableListOf<String>()
        /**
         * Scrolls [page] (the page's scroll container) to its end, as a reader does; then [last]'s bottom, the page's last
         * row, must show whole above the floating stack (a card taller than the viewport may start above it). Not
         * `performScrollTo`: it counts the area under the stack as visible and stops with the row under the menu (release
         * CI run 46758598106, Saved Places in landscape with gesture navigation).
         */
        fun check(where: String, last: SemanticsNodeInteraction, page: String) {
            rule.onNodeWithTag(page).performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, 100_000f) }
            rule.waitForIdle()
            quiet()
            val top = stackTop()
            val shown = last.getBoundsInRoot()
            val whole = last.getUnclippedBoundsInRoot()
            if (whole.bottom > top + Dp(0.5f)) problems += "$name $where: the last item ends at ${whole.bottom}, under the stack's top $top"
            val range = rule.onNodeWithTag(page).fetchSemanticsNode().config.getOrNull(SemanticsProperties.VerticalScrollAxisRange)
            if (range != null && range.maxValue() > 0f) {
                // Scrolled to the end of a page longer than its viewport, its bottom content padding lies exactly under the stack.
                val padding = rule.onNodeWithTag(ShellTags.STACK_PADDING).getUnclippedBoundsInRoot()
                val bottom = rule.onRoot().getBoundsInRoot().bottom
                if (abs((padding.top - top).value) > 0.5f || abs((padding.bottom - bottom).value) > 0.5f) {
                    problems += "$name $where: the page's end padding $padding is not the stack from $top to $bottom"
                }
            }
            if (abs((shown.bottom - whole.bottom).value) > 0.5f) problems += "$name $where: the last item's bottom is cut ($shown of $whole)"
            capture("$name-$where")
        }
        fun shows(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
        /**
         * Taps [last] at [y] dp above its bottom (its last row, next to the stack), or at its middle; returns whether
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

        fun describe(node: SemanticsNode) = listOfNotNull(node.config.getOrNull(SemanticsProperties.TestTag),
            node.config.getOrNull(SemanticsProperties.Text)?.joinToString(), node.config.getOrNull(SemanticsProperties.Selected)?.let { "selected=$it" },
            node.boundsInRoot.toString()).joinToString(" ")
        /**
         * The page's last action: of its actionable elements, the one lowest on the page (scrolled into view, whole and
         * above the floating stack, or reported), and on Air its last unselected station.
         */
        fun lastAction(page: String, where: String, unselected: Boolean = false): SemanticsNode? {
            fun all() = rule.onAllNodes(SemanticsMatcher.keyIsDefined(SemanticsActions.OnClick) and hasAnyAncestor(hasTestTag(page)))
                .fetchSemanticsNodes().filter { !unselected || it.config.getOrNull(SemanticsProperties.Selected) == false }
            val lowest = all().maxByOrNull { (it.positionInRoot.y + it.size.height) * 10_000 + it.positionInRoot.x } ?: run {
                problems += "$name $where: no action on the page"
                return null
            }
            val matcher = SemanticsMatcher("node ${lowest.id}") { it.id == lowest.id }
            rule.onNode(matcher).performScrollTo()
            rule.waitForIdle()
            quiet()
            val node = rule.onNode(matcher).fetchSemanticsNode()
            val top = stackTopPx()
            val whole = Rect(node.positionInRoot, node.size.toSize())
            if (whole.bottom > top + 1f || node.boundsInRoot.height < whole.height - 1f) {
                problems += "$name $where: the last action ${describe(node)} is not whole above the stack (top $top)"
            }
            return node
        }

        /**
         * The page's last block, which must be the fixture's [expected] one (CODEX-3271-8): a removed last card then fails
         * here instead of the card before it passing as the last.
         */
        fun lastBlock(tag: (Int) -> String, expected: Int, where: String): String {
            val found = (12 downTo 0).map(tag).first { rule.onAllNodesWithTag(it).fetchSemanticsNodes().isNotEmpty() }
            if (found != tag(expected)) problems += "$name $where: the last block is $found, not the fixture's ${tag(expected)}"
            return found
        }
        /** The node carries [tag] or has an ancestor with it (CODEX-3271-8: the expected last action, before its tap). */
        fun within(node: SemanticsNode, tag: String, where: String) {
            if (generateSequence(node) { it.parent }.none { it.config.getOrNull(SemanticsProperties.TestTag) == tag }) {
                problems += "$name $where: the last action ${describe(node)} is not in $tag"
            }
        }
        fun tapNode(node: SemanticsNode) {
            val clicks = banner?.clicks ?: 0
            rule.onNode(SemanticsMatcher("node ${node.id}") { it.id == node.id }).performClick()
            rule.waitForIdle()
            if ((banner?.clicks ?: 0) != clicks) problems += "$name: the tap on ${describe(node)} reached the banner"
        }

        // Hourly (Seoul, KMA): scrolled to the end, its lowest action is the air forecast's source row; its popup opens.
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).performClick()
        rule.waitForIdle()
        check("seoul-forecast", rule.onNodeWithTag(lastBlock(ForecastTags::block, HOURLY_LAST_BLOCK, "forecast")), ForecastTags.PAGE)
        val hourlyAction = lastAction(ForecastTags.PAGE, "forecast")?.also { within(it, ForecastTags.block(HOURLY_ACTION_BLOCK), "forecast") }
        if (hourlyAction != null) {
            tapNode(hourlyAction)
            if (!shows(PopupTags.POPUP)) problems += "$name forecast: ${describe(hourlyAction)} did not open the source popup"
            else {
                capture("$name-seoul-forecast-handler")
                rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
                rule.waitForIdle()
                quiet()
            }
        }

        // Daily: the last card (the day details) shows whole; the lowest action, the daily air table, opens Air (`goAirInfoPage`).
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.waitForIdle()
        check("seoul-dailyforecast", rule.onNodeWithTag(lastBlock(ForecastTags::block, DAILY_LAST_BLOCK, "dailyforecast")), ForecastTags.PAGE)
        val dailyAction = lastAction(ForecastTags.PAGE, "dailyforecast")?.also { within(it, ForecastTags.block(DAILY_ACTION_BLOCK), "dailyforecast") }
        if (dailyAction != null) {
            tapNode(dailyAction)
            if (!selected(Tab.AIR)) problems += "$name dailyforecast: ${describe(dailyAction)} did not open Air"
        }

        // Air: the last card (the stations) shows whole; a tap on its last unselected station selects that station.
        if (!selected(Tab.AIR)) {
            rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick()
            rule.waitForIdle()
        }
        val lastCard = rule.onNodeWithTag(lastBlock(AirTags::block, AIR_LAST_BLOCK, "air"))
        check("air", lastCard, AirTags.PAGE)
        val station = lastAction(AirTags.PAGE, "air", unselected = true)?.also { within(it, AirTags.station(LAST_STATION), "air") }
        if (station != null) {
            tapNode(station)
            val now = rule.onNode(SemanticsMatcher("node ${station.id}") { it.id == station.id }).fetchSemanticsNode()
            if (now.config.getOrNull(SemanticsProperties.Selected) != true) problems += "$name air: ${describe(station)} was not selected"
        }
        if (!selected(Tab.AIR)) problems += "$name air: the tap left the tab"

        // Saved Places last: its last row opens that place (London) on the startup tab.
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).performClick()
        rule.waitForIdle()
        val lastRow = rule.onNodeWithTag(PlacesTags.row(3))
        check("places", lastRow, PlacesTags.PAGE)
        // The row's name is its tap target (`goPage`).
        tapLast("places", lastRow, x = 0.15f, y = null)
        if (!selected(Tab.HOURLY) || memory.current().placeIndex != 3) problems += "$name places: the last row did not open its place"
        return problems
    }

}
