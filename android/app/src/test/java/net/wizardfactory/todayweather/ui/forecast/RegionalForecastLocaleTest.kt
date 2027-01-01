package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.LocaleList
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import java.time.Instant
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppLocale
import net.wizardfactory.todayweather.core.data.ForecastPresentation
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.HttpStatusException
import net.wizardfactory.todayweather.core.data.SelectionProduct
import net.wizardfactory.todayweather.core.data.SelectionTarget
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherRequests
import net.wizardfactory.todayweather.core.domain.ForecastSelectionScope
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.domain.shell.Theme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowNetworkCapabilities

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RegionalForecastLocaleTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun originalWarningCompletesAfterWeatherFailureWithoutADismissalDispatch() {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
        val city = Place(false, false, "Madrid", country = "ES", location = Location(40.42, -3.7))
        val now = Instant.parse("2026-12-14T00:00:00Z").toEpochMilli()
        val units = UnitSettings.defaults("ES")
        val preview = WeatherEntry(JsonObject(emptyMap()), now - 900_000, responseCountry = "ES", responseLocation = city.location)
        val starts = CopyOnWriteArrayList<String>()
        val cancellations = CopyOnWriteArrayList<String>()
        val weather = CompletableDeferred<Unit>()
        val warning = CompletableDeferred<Unit>()
        val body = """
            {"location":{"lat":40.42,"lon":-3.7,"country":"ES"},"checkedAt":"2026-12-14T00:00:00.000Z",
             "sources":[{"issuer":"AEMET","state":"current","asOf":"2026-12-13T23:00:00.000Z","freshUntil":"2026-12-14T00:02:00.000Z"}],
             "warnings":[{"id":"original","issuer":"AEMET","issuerLabel":"AEMET","event":"Strong wind","level":"naranja",
              "effectiveAt":"2026-12-13T23:00:00.000Z","expiresAt":"2026-12-14T00:02:00.000Z"}]}
        """.trimIndent()
        val language = WeatherRequests.acceptLanguage(AppLocale.systemTags())
        val selection = ForecastSelectionScope(WeatherRepository.key(city), "ES", "", language, units.airUnit,
            WeatherRequests.VERSION, "live")
        val target = SelectionTarget(SelectionProduct.WARNINGS, 40.42, -3.7, language,
            WeatherRequests.warningUnitsQuery(units), "warnings")
        assertTrue("Fixture has B warning facts", ForecastPresentation.canReplace(Json.parseToJsonElement(body).jsonObject, target, selection, now))
        val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, _ ->
            val endpoint = if (url.substringBefore('?').endsWith("/warnings")) "warnings" else "weather"
            starts.add(endpoint)
            try {
                if (endpoint == "weather") {
                    weather.await()
                    throw HttpStatusException(503)
                }
                warning.await()
                body
            } catch (error: CancellationException) {
                cancellations.add(endpoint)
                throw error
            }
        }, clock = { now }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val retry = mutableStateOf(false)
        val open = mutableStateOf(false)
        val colors = ForecastColors.of(Theme.LIGHT, false)
        val loader = CoroutineScope(Dispatchers.Unconfined)
        val rendered = AtomicReference<RegionalForecast>()
        try {
            rule.setContent {
                val forecast = rememberRegionalForecast(repository, city, preview, "ES", active = true,
                    retryShown = retry.value, units = units, now = { now })
                androidx.compose.runtime.SideEffect { rendered.set(forecast) }
                Column(Modifier.fillMaxSize()) {
                    ForecastMessages(forecast.presentation?.messages.orEmpty(), colors, {}, { open.value = true })
                    if (open.value && forecast.hasWarning) RegionalWarningDetails(forecast, { open.value = false }, {})
                }
            }
            rule.waitUntil { starts == listOf("warnings") }
            val languages = AppLocale.systemTags()
            val attempt = loader.async { repository.load(city, units, languages, force = true) }
            rule.waitUntil { starts == listOf("warnings", "weather") }
            weather.complete(Unit)
            rule.waitUntil { attempt.isCompleted }
            rule.runOnIdle { retry.value = true }
            rule.waitForIdle()
            assertEquals(WeatherRepository.PresentationLoad.FAILED,
                repository.presentationLoad(city, units, WeatherRequests.acceptLanguage(languages)))
            assertEquals(emptyList<String>(), cancellations.toList())
            rule.runOnIdle { retry.value = false }
            warning.complete(Unit)
            try {
                rule.waitUntil(5_000) { rule.onAllNodesWithTag("regional-warning").fetchSemanticsNodes().size == 1 }
            } finally {
                println("Madrid Android startup starts=$starts cancelled=$cancellations detail=${rendered.get()?.warnings} header=${rendered.get()?.presentation}")
            }
            rule.onNodeWithTag("regional-warning").assertIsDisplayed().performClick()
            rule.onNodeWithTag("regional-warning-details").assertIsDisplayed()
            rule.waitForIdle()
            assertEquals(listOf("warnings", "weather"), starts.toList())
            assertFalse(cancellations.contains("warnings"))
            println("Madrid Android startup starts=$starts cancelled=$cancellations with disk, 503 and retry dismissal")
        } finally {
            loader.cancel()
        }
    }

    @Test
    fun wrappedUiKeepsTheRawDeviceRegionInAllThreeCoordinateRequests() {
        val original = LocaleList.getDefault()
        try {
            val tags = mutableStateOf("fr-CA")
            LocaleList.setDefault(LocaleList.forLanguageTags(tags.value))
            val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
            val capabilities = ShadowNetworkCapabilities.newInstance()
            shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
            val place = Place(false, false, "Paris", country = "FR", location = Location(48.86, 2.35))
            val weather = JsonObject(emptyMap())
            val entry = WeatherEntry(weather, System.currentTimeMillis(), coordinateAirForecastAvailable = true,
                coordinatePollenForecastAvailable = true, liveWeather = weather)
            val sent = mutableMapOf<String, String>()
            val repository = WeatherRepository("https://server.test.invalid", null, HttpGet { url, headers ->
                sent[url.substringBefore('?').substringAfterLast('/')] = headers.getValue("Accept-Language")
                "{}"
            }, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
            rule.setContent {
                val localized = AppLocale.wrap(rule.activity, listOf(tags.value))
                CompositionLocalProvider(LocalContext provides localized, LocalConfiguration provides localized.resources.configuration) {
                    rememberRegionalForecast(repository, place, entry, "FR", active = true,
                        retryShown = false, units = UnitSettings.defaults("CA"))
                }
            }
            val feeds = listOf("warnings", "air-forecast", "pollen-forecast")
            assertEquals(feeds.associateWith { "fr-CA" }, rule.runOnIdle { sent.toMap() })
            rule.runOnIdle {
                sent.clear()
                LocaleList.setDefault(LocaleList.forLanguageTags("it-CH"))
                tags.value = "it-CH"
            }
            assertEquals(feeds.associateWith { "en-CH" }, rule.runOnIdle { sent.toMap() })
        } finally {
            LocaleList.setDefault(original)
        }
    }
}
