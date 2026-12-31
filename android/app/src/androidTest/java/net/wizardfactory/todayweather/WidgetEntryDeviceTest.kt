package net.wizardfactory.todayweather

import android.content.Intent
import android.graphics.Bitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.air.AirTags
import net.wizardfactory.todayweather.ui.shell.PopupTags
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.ui.shell.WidgetPromptTags
import net.wizardfactory.todayweather.widget.Kind
import net.wizardfactory.todayweather.widget.WidgetOptions
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith

/**
 * #3487 on a device, with `-e regionalNavigation fixture` (offline weather): the intents a widget's tap targets start,
 * delivered to the open app as the launcher delivers them (an explicit `OPEN` intent with its extras, `singleTop`), open
 * the place the widget showed on its tab. Startup is Daily, so an Hourly widget is the opposite mode.
 */
@RunWith(AndroidJUnit4::class)
class WidgetEntryDeviceTest {
    private val seoul = Place(false, false, "서울", "서울특별시 중구", "KR", Location(37.567, 126.978))
    private val daegu = Place(false, false, "대구", "대구광역시 중구", "KR", Location(35.871, 128.601))
    private val busan = Place(false, false, "부산", "부산광역시 중구", "KR", Location(35.179, 129.075))
    private val daejeon = Place(false, false, "대전", "대전광역시 서구", "KR", Location(36.350, 127.385))

    private val rule = createAndroidComposeRule<MainActivity>()
    @get:Rule val chain: RuleChain = RuleChain.outerRule(StateRule { state ->
        if (!RegionalNavigationFixture.enabled()) state else state.copy(
            places = listOf(Place.currentPositionPlaceholder(), seoul, daegu, busan), placeIndex = 1,
            settings = state.settings.copy(startupPage = "1"), units = UnitSettings.defaults("KR"),
        )
    }).around(rule)

    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    private val app get() = context.applicationContext as TestTodayWeatherApp

    private fun tap(place: Place, kind: Kind, view: WeatherView?, metric: String? = null, flags: Int = 0) {
        context.startActivity(WidgetOptions.openIntent(context, WidgetOptions.key(place), kind, view, metric).addFlags(flags))
    }

    private fun change(update: (AppState) -> AppState) = runBlocking { app.appState.dataStore.updateData(update) }

    private fun selected(): Place? = app.appState.current()?.let { it.places.getOrNull(it.placeIndex) }

    private fun shows(place: Place, tab: Tab) {
        rule.waitUntil(10_000) { selected()?.name == place.name }
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag(ShellTags.tab(tab)).assertIsSelected() }.isSuccess }
    }

    @Test
    fun eachTargetOpensItsPlaceAndTabAndAGonePlaceOffersAChoice() {
        assumeTrue("needs regionalNavigation=fixture", RegionalNavigationFixture.enabled())
        // MainActivity keeps the newest intent (`setIntent`); ActivityScenario follows its activity by the launch
        // intent, so the launch intent goes back before the scenario closes it.
        val launch = rule.activity.intent
        try {
            taps()
        } finally {
            rule.runOnUiThread { rule.activity.intent = launch }
        }
    }

    private fun taps() {
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).assertIsSelected() }.isSuccess }

        tap(daegu, Kind.FORECAST, WeatherView.HOURLY)
        shows(daegu, Tab.HOURLY)
        capture("forecast-hourly-daegu")

        // Busan moved into Daegu's row before the tap is taken: the shown place, by key.
        change { it.copy(places = listOf(it.places[0], seoul, busan, daegu), placeIndex = 1) }
        tap(daegu, Kind.CLOCK, WeatherView.DAILY)
        shows(daegu, Tab.DAILY)
        assertEquals(3, app.appState.current()?.placeIndex)

        // A pollutant's cell opens that pollutant; the panel opens the overall index.
        val inAirHeader = hasAnyAncestor(hasTestTag(AirTags.HEADER))
        val pm10 = hasText(rule.activity.getString(R.string.LOC_PM10)) and inAirHeader
        val overview = hasText(rule.activity.getString(R.string.LOC_AIR_STATUS)) and inAirHeader
        tap(busan, Kind.AIR, WeatherView.AIR, "pm10")
        shows(busan, Tab.AIR)
        rule.waitUntil(10_000) { rule.onAllNodes(pm10, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
        capture("air-pm10-busan")
        tap(busan, Kind.AIR, WeatherView.AIR)
        shows(busan, Tab.AIR)
        rule.waitUntil(10_000) { rule.onAllNodes(overview, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }

        // A place-only tap (CURRENT) keeps the tab.
        tap(seoul, Kind.CURRENT, null)
        shows(seoul, Tab.AIR)

        // Recents opening an old tap again changes nothing.
        tap(daegu, Kind.FORECAST, WeatherView.HOURLY, flags = Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        rule.waitForIdle()
        Thread.sleep(500)
        assertEquals("서울", selected()?.name)

        // Daegu deleted and Daejeon added in its row: a choice of the enabled places; Close changes nothing.
        change { it.copy(places = listOf(it.places[0], seoul, busan, daejeon), placeIndex = 1) }
        val choices = { rule.onAllNodes(hasTestTag(WidgetPromptTags.choice(2))).fetchSemanticsNodes().isNotEmpty() }
        tap(daegu, Kind.FORECAST, WeatherView.HOURLY)
        rule.waitUntil(10_000, choices)
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).performClick()
        rule.waitUntil(10_000) { !choices() }
        rule.waitForIdle()
        assertEquals("서울", selected()?.name)
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertIsSelected()
        tap(daegu, Kind.FORECAST, WeatherView.HOURLY)
        rule.waitUntil(10_000, choices)
        capture("gone-place-choice")
        assertEquals("서울", selected()?.name)
        rule.onNodeWithTag(WidgetPromptTags.choice(1)).performClick()
        shows(busan, Tab.HOURLY)
        assertEquals(listOf(null, "서울", "부산", "대전"), app.appState.current()?.places?.map { it.name })

        // No enabled place: Locations opens under the note.
        change { s -> s.copy(places = s.places.map { it.copy(disable = true) }) }
        tap(busan, Kind.FORECAST, WeatherView.DAILY)
        rule.waitUntil(10_000) { runCatching { rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).assertIsSelected() }.isSuccess }
        val note = rule.activity.getString(
            R.string.widget_entry_no_place,
            rule.activity.getString(R.string.saved_locations),
        )
        rule.onNode(hasText(note) and hasAnyAncestor(hasTestTag(PopupTags.POPUP)), useUnmergedTree = true).assertIsDisplayed()
        capture("no-place-note")
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_OK)).performClick()
        rule.waitUntil(10_000) { rule.onAllNodes(hasTestTag(PopupTags.POPUP)).fetchSemanticsNodes().isEmpty() }
        rule.onNodeWithTag(ShellTags.tab(Tab.LOCATIONS)).assertIsSelected()
    }

    private fun capture(name: String) {
        rule.waitForIdle()
        val shot = checkNotNull(InstrumentationRegistry.getInstrumentation().uiAutomation.takeScreenshot())
        val dir = File(rule.activity.getExternalFilesDir(null), "widget-entry").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { check(shot.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        shot.recycle()
    }
}
