package net.wizardfactory.todayweather.widget

import net.wizardfactory.todayweather.ExternalEntries
import net.wizardfactory.todayweather.ExternalTarget
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import net.wizardfactory.todayweather.MainActivity
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import android.content.Intent
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 34])
class WidgetOptionsTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val home = Place(false, false, name = "Home", address = "Same street")
    private val work = home.copy(name = "Office")
    private val current = Place(true, false, location = Location(37.5, 127.0))

    @Test fun settingsAreIndependentAndRemovalAffectsOnlyThatInstance() {
        val weather = WidgetOptions(WidgetOptions.key(home), yesterday = true, style = WidgetStyle.PAPER)
        val forecast = WidgetOptions(WidgetOptions.key(work), daily = true, style = WidgetStyle.BLUE)
        WidgetOptions.save(context, 9, weather)
        WidgetOptions.save(context, 17, forecast)
        assertEquals(weather, WidgetOptions.read(context, 9))
        assertEquals(forecast, WidgetOptions.read(context, 17))
        WidgetOptions.remove(context, 9)
        assertEquals(WidgetOptions(), WidgetOptions.read(context, 9))
        assertEquals(forecast, WidgetOptions.read(context, 17))
    }

    @Test fun oldWidgetsStartAutomaticAndManualModeBelongsOnlyToItsInstance() {
        val prefs = context.getSharedPreferences("widget_options", Context.MODE_PRIVATE)
        prefs.edit().putString("style_4", WidgetStyle.BLUE.name).commit()
        val old = WidgetOptions.read(context, 4)
        assertEquals(WidgetStyle.BLUE, old.style)
        assertEquals(false, old.manualRefresh)
        WidgetOptions.save(context, 4, old.copy(manualRefresh = true))
        assertEquals(true, WidgetOptions.read(context, 4).manualRefresh)
        assertEquals(false, WidgetOptions.read(context, 5).manualRefresh)
        WidgetOptions.remove(context, 4)
        assertEquals(false, WidgetOptions.read(context, 4).manualRefresh)
    }

    @Test fun pinnedLocationSurvivesReorderAndGeocodeFillButDoesNotFallBackAfterDeletion() {
        val options = WidgetOptions(WidgetOptions.key(home))
        val filled = home.copy(location = Location(37.5, 126.9))
        val reordered = AppState(places = listOf(work, filled), placeIndex = 0)
        assertNotEquals(WidgetOptions.key(work), options.placeKey)
        assertEquals(filled, WidgetOptions.resolve(reordered, options.placeKey))
        assertEquals(work, WidgetOptions.resolve(reordered, null))
        assertNull(WidgetOptions.resolve(reordered.copy(places = listOf(work)), options.placeKey))
        assertNull(WidgetOptions.resolve(reordered.copy(places = listOf(work, filled.copy(disable = true))), options.placeKey))
    }

    @Test fun currentPositionKeyIsIndependentOfMovementAndIntentCarriesTheStableSelection() {
        val moved = current.copy(location = Location(35.1, 129.0), name = "Busan", address = "A new street")
        assertEquals(WidgetOptions.key(current), WidgetOptions.key(moved))
        val intent = WidgetOptions.openIntent(context, WidgetOptions.key(home))
        assertEquals(MainActivity::class.java.name, intent.component?.className)
        assertEquals(WidgetOptions.OPEN, intent.action)
        assertEquals(WidgetOptions.key(home), intent.getStringExtra(WidgetOptions.PLACE_KEY))
    }

    // #3487: a tap carries the place it showed and the tab it asks for; the app names the place by key when it takes it.

    private val seoul = Place(false, false, name = "서울", address = "서울특별시", location = Location(37.567, 126.978))
    private val daegu = Place(false, false, name = "대구", address = "대구광역시", location = Location(35.871, 128.601))
    private val busan = Place(false, false, name = "부산", address = "부산광역시", location = Location(35.179, 129.075))
    private val daejeon = Place(false, false, name = "대전", address = "대전광역시", location = Location(36.350, 127.385))
    private val three = AppState(places = listOf(Place.currentPositionPlaceholder(), seoul, daegu, busan), placeIndex = 1)

    private fun tap(key: String?, kind: Kind?, view: WeatherView?, metric: String? = null) =
        WidgetOptions.entry(WidgetOptions.openIntent(context, key, kind, view, metric))!!

    @Test fun aTapCarriesItsPlaceKindTabAndPollutantAndDistinctTargetsStayDistinct() {
        val daily = WidgetOptions.openIntent(context, WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY)
        val hourly = WidgetOptions.openIntent(context, WidgetOptions.key(daegu), Kind.CLOCK, WeatherView.HOURLY)
        val pm10 = WidgetOptions.openIntent(context, WidgetOptions.key(daegu), Kind.AIR, WeatherView.AIR, "pm10")
        assertEquals(WidgetTarget(WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY, null), WidgetOptions.entry(daily))
        assertEquals(WidgetTarget(WidgetOptions.key(daegu), Kind.CLOCK, WeatherView.HOURLY, null), WidgetOptions.entry(hourly))
        assertEquals(WidgetTarget(WidgetOptions.key(daegu), Kind.AIR, WeatherView.AIR, "pm10"), WidgetOptions.entry(pm10))
        // A PendingIntent ignores extras: each destination differs by its data, which carries no address.
        assertEquals(3, setOf(daily.data, hourly.data, pm10.data).size)
        assertTrue(listOf(daily, hourly, pm10).none { "대구" in it.dataString.orEmpty() })
        // The intent of an older version: the place alone.
        val legacy = Intent(context, MainActivity::class.java).setAction(WidgetOptions.OPEN).putExtra(WidgetOptions.PLACE_KEY, "current")
        assertEquals(WidgetTarget("current", null, null, null), WidgetOptions.entry(legacy))
    }

    @Test fun currentAirWidgetCarriesEverySupportedPollutantWithoutMatchingASavedCoordinate() {
        val alias = home.copy(location = current.location)
        val state = AppState(places = listOf(current, alias), placeIndex = 1)
        for (metric in listOf("pm25", "pm10", "o3")) {
            val target = tap(WidgetOptions.key(current), Kind.AIR, WeatherView.AIR, metric)
            assertEquals(metric, target.metric)
            assertEquals(WidgetOutcome.Open(0), target.outcome(state, heldThroughStart = false))
            assertEquals(WidgetOutcome.Open(1), tap(WidgetOptions.key(alias), Kind.AIR, WeatherView.AIR, metric)
                .outcome(state, heldThroughStart = false))
        }
    }

    @Test fun recentsAndExtrasThisVersionDoesNotWriteOpenNothing() {
        val key = WidgetOptions.key(daegu)
        val recents = WidgetOptions.openIntent(context, key, Kind.FORECAST, WeatherView.DAILY).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(WidgetOptions.entry(recents))
        assertNull(WidgetOptions.entry(WidgetOptions.openIntent(context, key, Kind.CURRENT, WeatherView.DAILY)))
        assertNull(WidgetOptions.entry(WidgetOptions.openIntent(context, key, Kind.FORECAST, WeatherView.AIR)))
        assertNull(WidgetOptions.entry(WidgetOptions.openIntent(context, key, Kind.FORECAST, WeatherView.DAILY, "pm10")))
        assertNull(WidgetOptions.entry(WidgetOptions.openIntent(context, key, Kind.AIR, WeatherView.AIR, "no2")))
        assertNull(WidgetOptions.entry(WidgetOptions.openIntent(context, null, Kind.FORECAST, WeatherView.DAILY)))
        assertNull(WidgetOptions.entry(Intent(Intent.ACTION_VIEW)))
        val unknownKind = WidgetOptions.openIntent(context, key).putExtra("net.wizardfactory.todayweather.widget.KIND", "RADAR")
        assertNull(WidgetOptions.entry(unknownKind))
    }

    @Test fun thePlaceIsNamedByKeyWhenTakenSoAReorderOpensTheSamePlace() {
        val target = tap(WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY)
        assertEquals(WidgetOutcome.Open(2), target.outcome(three, heldThroughStart = false))
        // Busan moved into Daegu's old row before the app took the tap.
        val reordered = three.copy(places = listOf(Place.currentPositionPlaceholder(), seoul, busan, daegu))
        assertEquals(WidgetOutcome.Open(3), target.outcome(reordered, heldThroughStart = false))
    }

    @Test fun aGonePlaceOffersOnlyEnabledSavedPlacesAndNeverTheRowThatTookItsSlot() {
        val target = tap(WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY)
        // Daegu deleted, then Daejeon added in its old row.
        val replaced = three.copy(places = listOf(Place.currentPositionPlaceholder(), seoul, daejeon, busan))
        val choices = listOf(seoul, daejeon, busan).map(WidgetOptions::key)
        assertEquals(WidgetOutcome.Choose(target, choices), target.outcome(replaced, heldThroughStart = false))
        // Daegu turned off: it is not offered, nor is the disabled current position.
        val off = three.copy(places = listOf(Place.currentPositionPlaceholder(), seoul, daegu.copy(disable = true), busan))
        assertEquals(WidgetOutcome.Choose(target, listOf(seoul, busan).map(WidgetOptions::key)), target.outcome(off, heldThroughStart = false))
        // Two rows with one key: neither is chosen for the tap, and neither is offered.
        val twice = three.copy(places = listOf(seoul, daegu, daegu.copy(location = Location(35.9, 128.6)), busan))
        assertEquals(WidgetOutcome.Choose(target, listOf(seoul, busan).map(WidgetOptions::key)), target.outcome(twice, heldThroughStart = false))
    }

    @Test fun withoutAnEnabledPlaceTheTapRetiresAndAHeldTapDoesNotChooseTheFirstPlace() {
        val target = tap(WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY)
        assertEquals(WidgetOutcome.NoPlace, target.outcome(AppState(places = emptyList()), heldThroughStart = false))
        val allOff = three.copy(places = three.places.map { it.copy(disable = true) })
        assertEquals(WidgetOutcome.NoPlace, target.outcome(allOff, heldThroughStart = false))
        val firstPlace = AppState(places = listOf(daejeon), placeIndex = 0)
        assertEquals(WidgetOutcome.Stay, target.outcome(firstPlace, heldThroughStart = true))
        assertEquals(WidgetOutcome.Open(0), tap(WidgetOptions.key(daejeon), Kind.FORECAST, null).outcome(firstPlace, heldThroughStart = true))
        assertEquals(WidgetOutcome.Stay, WidgetTarget(null, null, null, null).outcome(three, heldThroughStart = false))
    }

    @Test fun theNewestTapWaitsAndAFreshTapOnTheSameWidgetIsANewEntry() {
        val entries = ExternalEntries()
        val daily = tap(WidgetOptions.key(daegu), Kind.FORECAST, WeatherView.DAILY)
        val hourly = tap(WidgetOptions.key(busan), Kind.FORECAST, WeatherView.HOURLY)
        entries.submit(ExternalTarget.Widget(daily))
        entries.submit(ExternalTarget.Widget(hourly))
        entries.submit(ExternalTarget.Widget(WidgetTarget(null, null, null, null)))
        val newest = entries.entries.value!!
        assertEquals(ExternalTarget.Widget(hourly), newest.target)
        assertTrue(entries.consume(newest))
        assertFalse("taken once", entries.consume(newest))
        entries.submit(ExternalTarget.Widget(hourly))
        val again = entries.entries.value!!
        assertEquals(ExternalTarget.Widget(hourly), again.target)
        assertNotEquals(newest.id, again.id)
    }
}
