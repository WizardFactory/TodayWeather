package net.wizardfactory.todayweather

import android.os.Bundle
import android.os.LocaleList
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.ForecastTags
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LocaleReopenDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun twoSavedCitiesRefreshAfterClosingTheActivityAndChangingTheDeviceLocale() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
        val seoul = Place(false, false, "Seoul", "Seoul", "KR", Location(37.56, 126.98))
        val london = Place(false, false, "London", "London", "GB", Location(51.51, -0.13))
        val original = LocaleList.getDefault()
        try {
            instrumentation.runOnMainSync { LocaleList.setDefault(LocaleList.forLanguageTags("en-US")) }
            runBlocking {
                app.appState.dataStore.updateData {
                    it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), seoul, london),
                        placeIndex = 1, settings = Settings(refreshInterval = "0"), units = UnitSettings.defaults("US"),
                        explicitUnitKeys = emptySet()).afterStart()
                }
            }
            LocaleWeatherFixture.requests.clear()
            fun waitForPlace(place: Place, locale: String) {
                val key = WeatherRepository.key(place)
                compose.waitUntil(20_000) {
                    app.weather.weather.value.containsKey(key) && key !in app.weather.loading.value &&
                        LocaleWeatherFixture.requests.any { it.locale == locale && it.hasCoordinates(place) }
                }
            }

            ActivityScenario.launch(MainActivity::class.java).use {
                waitForPlace(seoul, "en-US")
                compose.onNodeWithTag(ForecastTags.HEADER).performTouchInput { swipeLeft() }
                waitForPlace(london, "en-US")
                compose.onNodeWithTag(ForecastTags.HEADER).performTouchInput { swipeRight() }
                compose.waitUntil(5_000) { app.appState.savedState?.placeIndex == 1 }
            }
            instrumentation.runOnMainSync { LocaleList.setDefault(LocaleList.forLanguageTags("fr-CA")) }

            ActivityScenario.launch(MainActivity::class.java).use {
                waitForPlace(seoul, "fr-CA")
                compose.onNodeWithTag(ForecastTags.HEADER).performTouchInput { swipeLeft() }
                waitForPlace(london, "fr-CA")
                assertEquals(2, app.appState.current()?.placeIndex)
                val refreshed = LocaleWeatherFixture.requests.filter { it.locale == "fr-CA" }
                for (place in listOf(seoul, london)) {
                    val request = refreshed.first { it.hasCoordinates(place) }
                    assertTrue(request.url, "temperatureUnit=C&windSpeedUnit=km/h&pressureUnit=hPa&distanceUnit=km&precipitationUnit=mm&airUnit=airnow" in request.url)
                }
                instrumentation.sendStatus(2, Bundle().apply {
                    putString("locale-reopen", "en-US → fr-CA, same process, Seoul and London both requested with all Canadian defaults")
                })
            }
        } finally {
            instrumentation.runOnMainSync { LocaleList.setDefault(original) }
        }
    }
}

/** Recorded HTTP boundary for the offline MainActivity reopen regression. */
internal object LocaleWeatherFixture : HttpGet {
    data class Request(val url: String, val locale: String) {
        fun hasCoordinates(place: Place): Boolean =
            place.location?.let { "/coord/${it.lat},${it.long}?" in url } == true
    }

    val requests = CopyOnWriteArrayList<Request>()

    override suspend fun get(url: String, headers: Map<String, String>): String {
        if ("/coord/" !in url || "temperatureUnit=" !in url) return "{}"
        requests += Request(url, headers.getValue("Accept-Language"))
        val fixture = when {
            "51.51" in url -> "vc-london.json"
            "temperatureUnit=F" in url -> "kma-seoul-f.json"
            else -> "kma-seoul.json"
        }
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        return assets.open("corpus/inputs/$fixture").bufferedReader().use { it.readText() }
    }
}
