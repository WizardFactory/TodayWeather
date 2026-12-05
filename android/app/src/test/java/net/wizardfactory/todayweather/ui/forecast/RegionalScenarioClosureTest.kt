package net.wizardfactory.todayweather.ui.forecast

import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.activity.ComponentActivity
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.Continuation
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.AppContent
import net.wizardfactory.todayweather.R
import net.wizardfactory.todayweather.core.data.HttpGet
import net.wizardfactory.todayweather.core.data.LinkRequest
import net.wizardfactory.todayweather.core.data.LinkRoute
import net.wizardfactory.todayweather.core.domain.share.WeatherView
import net.wizardfactory.todayweather.core.data.StateAccess
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.data.WeatherSession
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.storage.AppState
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.core.storage.closeStart
import net.wizardfactory.todayweather.MenuHandoffs
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowNetworkCapabilities

/** #3313 gaps exercised through production AppContent with an in-process upstream and a simulated online network. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "en-rUS-w360dp-h640dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RegionalScenarioClosureTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val madrid = city("Madrid", "ES", 40.4, -3.7)
    private val london = city("London", "GB", 51.51, -0.13)
    private val mexico = city("Mexico City", "MX", 19.43, -99.13)
    private val unknown = city("Unmapped City", "ZZ", -33.45, -70.67)
    private val tokyo = city("Tokyo", "JP", 35.68, 139.76)
    private val calm = city("Calm Coast", "JP", 35.6, 139.6)
    private val formatter = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    @After fun stop() = scope.cancel()

    @Test
    fun SC3_lateMadridWarningCannotAppearInLondonAndUnknownPortalIsOmitted() {
        val held = AtomicReference<Continuation<String>>()
        var londonRequests = 0
        val time = now()
        val ui = show(listOf(madrid, london, unknown), HttpGet { url, _ ->
            when {
                "40.4,-3.7/warnings" in url -> suspendCoroutine { held.set(it) }
                "51.51,-0.13/warnings" in url -> {
                    londonRequests++
                    """{"location":{"lat":51.51,"lon":-0.13},"checkedAt":"${stamp(time)}","sources":[{"issuer":"metoffice","state":"unsupported"}],"warnings":[]}"""
                }
                else -> "{}"
            }
        })
        rule.waitUntil(5_000) { held.get() != null }
        rule.runOnIdle { ui.select(1) }
        rule.waitUntil(5_000) { londonRequests == 1 }
        rule.onNodeWithText("London").assertExists()
        rule.onNodeWithTag("regional-warning-footer").assertExists()
        rule.runOnIdle { held.getAndSet(null).resume(warning(time, time + 900_000)) }
        rule.waitForIdle()
        rule.onNodeWithTag("regional-warning").assertDoesNotExist()
        rule.onNodeWithText("Madrid delayed warning", substring = true).assertDoesNotExist()
        rule.onNodeWithTag("regional-warning-footer").assertExists()
        rule.runOnIdle { ui.select(2) }
        rule.onNodeWithText("Unmapped City").assertExists()
        rule.onNodeWithTag("regional-warning-footer").assertDoesNotExist()
        rule.onNodeWithTag("regional-warning").assertDoesNotExist()
        println("SC-3/4: Madrid's held HTTP result delivered after London requested its unsupported status. The London footer remains and no stale banner appears. Unmapped country omits the agency footer.")
    }

    @Test
    fun SC3_deadlineClearsBannerOpenDetailAndDailyMarkerWithoutRefetch() {
        val time = now()
        var requests = 0
        val opened = mutableListOf<String>()
        show(listOf(madrid), HttpGet { _, _ ->
            requests++
            warning(time, time + 20_000)
        }, opened = { opened += it })
        val marker = "● " + rule.activity.getString(R.string.regional_warning)
        val banner = rule.onNodeWithTag("regional-warning")
        val details = rule.onNodeWithTag("regional-warning-details")
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("regional-warning").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag("regional-warning-footer").assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick()
        rule.onNodeWithText(marker).assertExists()
        banner.performScrollTo().performClick()
        details.assertExists()
        rule.onNodeWithText("Fixture warning instruction").assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.regional_official_warnings)).performScrollTo().performClick()
        assertEquals(listOf("https://www.aemet.es/es/eltiempo/prediccion/avisos"), opened)
        val baseline = requests
        rule.waitUntil(25_000) { rule.onAllNodesWithTag("regional-warning").fetchSemanticsNodes().isEmpty() }
        assertTrue("source freshness elapsed", now() >= time + 20_000)
        banner.assertDoesNotExist()
        details.assertDoesNotExist()
        rule.onNodeWithText(marker).assertDoesNotExist()
        assertEquals(baseline, requests)
        println("SC-3/4: Daily warning suppressed duplicate footer and opened AEMET. Banner, open detail and daily dot expired together from freshUntil without a new HTTP request or UI input.")
    }

    @Test
    fun SC5_calmMissingGustAndCityWithoutWindResetTheViewToWeather() {
        val time = now()
        val ui = show(listOf(tokyo, calm, london), HttpGet { _, _ -> "{}" }, entries = mapOf(
            tokyo to entry(time, """{"at":$time,"windMps":9,"windGustMps":12,"uvIndex":1}"""),
            calm to entry(time, """{"at":$time,"windMps":2,"uvIndex":1}"""),
            london to entry(time, """{"at":$time,"uvIndex":1}"""),
        ))
        val wind = rule.onNodeWithTag("regional-metric-wind")
        wind.performScrollTo().performClick().assertIsSelected()
        rule.onNodeWithText("Wind gusts 12 m/s", substring = true).assertExists()
        rule.runOnIdle { ui.select(1) }
        wind.assertIsSelected()
        rule.onNodeWithText("Wind 2 m/s").assertExists()
        rule.onNodeWithText("Wind gusts", substring = true).assertDoesNotExist()
        for (type in listOf("wind_gust", "aqi", "uv", "wbgt_heat", "heat_feels", "pollen", "night_heat")) {
            rule.onNodeWithTag("regional-highlight-$type").assertDoesNotExist()
        }
        rule.runOnIdle { ui.select(2) }
        wind.assertDoesNotExist()
        rule.onNodeWithTag("regional-metric-weather").assertIsSelected()
        rule.runOnIdle { ui.select(0) }
        rule.onNodeWithTag("regional-metric-weather").assertIsSelected()
        println("SC-5: calm city keeps sustained wind without gust text or any Tier 1 chip. City without wind resets selected Wind to Weather and returning to Tokyo does not resurrect Wind.")
    }

    @Test
    fun SC6_forecastOnlyChipOpensAndClosingReturnsKeyboardFocusToHourlyChip() {
        val time = now()
        show(listOf(mexico), HttpGet { url, _ ->
            if ("/air-forecast" in url) airForecast(time) else "{}"
        }, country = "MX", entries = mapOf(mexico to entry(time).copy(coordinateAirForecastAvailable = true)))
        val chip = rule.onNodeWithTag("regional-highlight-aqi")
        rule.waitUntil(5_000) { rule.onAllNodesWithTag("regional-highlight-aqi").fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
        rule.runOnUiThread {
            val decor = rule.activity.window.decorView
            val root = decor.javaClass.getMethod("getViewRootImpl").invoke(decor)
            root.javaClass.getDeclaredMethod("ensureTouchMode", Boolean::class.javaPrimitiveType)
                .apply { isAccessible = true }.invoke(root, false)
        }
        chip.performScrollTo().requestFocus().assertIsFocused().performKeyInput { pressKey(Key.Enter) }
        rule.onNodeWithTag("regional-air-details").assertExists()
        rule.onNodeWithText("Fixture OpenWeather attribution").assertExists()
        rule.onNodeWithText("AQI 140", substring = true).assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.regional_air_observed)).assertDoesNotExist()
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).assertIsFocused()
            .performKeyInput { pressKey(Key.Enter) }
        rule.onNodeWithTag("regional-air-details").assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        chip.assertIsFocused()
        println("SC-6: forecast-only Mexico open/close via keyboard on production Hourly; OpenWeather only, no station or fourth tab, and focus restored to the AQI chip.")
    }

    @Test
    fun TB7_nativeAirRouteOpensHourlyAndWaitsForCoordinateForecast() {
        val time = now()
        val held = AtomicReference<Continuation<String>>()
        val ui = show(listOf(mexico), HttpGet { url, _ ->
            if ("/air-forecast" in url) suspendCoroutine { held.set(it) } else "{}"
        }, country = "MX", entries = mapOf(mexico to entry(time).copy(coordinateAirForecastAvailable = true)))
        rule.onNodeWithTag(ShellTags.tab(Tab.DAILY)).performClick().assertIsSelected()
        rule.waitUntil(5_000) { held.get() != null }
        rule.runOnIdle { ui.link.value = LinkRequest(1, LinkRoute.Weather(WeatherView.AIR, "aqi", 0, null)) }
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        rule.onNodeWithTag("regional-air-details").assertDoesNotExist()
        rule.runOnIdle { held.getAndSet(null).resume(airForecast(time)) }
        rule.onNodeWithTag("regional-air-details").assertExists()
        rule.onNodeWithText("Fixture OpenWeather attribution").assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).performClick()
        rule.onNodeWithTag("regional-air-details").assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        println("TB-7: parsed native Air route selects Hourly from Daily and opens the forecast-only sheet when the deferred result arrives.")
    }

    private class Memory(initial: AppState) : StateAccess {
        val state = MutableStateFlow(initial)
        val link = MutableStateFlow<LinkRequest?>(null)
        override fun current() = state.value
        override fun change(update: (AppState) -> AppState) { state.value = update(state.value) }
        fun select(index: Int) = change { it.copy(placeIndex = index) }
    }

    private fun show(
        cities: List<Place>, http: HttpGet, country: String = "US",
        entries: Map<Place, WeatherEntry> = cities.associateWith { entry(now()) }, opened: (String) -> Unit = {},
    ): Memory {
        val manager = rule.activity.getSystemService(ConnectivityManager::class.java)
        val capabilities = ShadowNetworkCapabilities.newInstance()
        shadowOf(capabilities).addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        shadowOf(manager).setNetworkCapabilities(manager.activeNetwork, capabilities)
        val units = UnitSettings.defaults(country).with("windSpeedUnit", "m/s")
        val memory = Memory(AppState(places = cities, units = units).closeStart().copy(placeIndex = 0))
        val repo = WeatherRepository("https://fixture.invalid", null, http, io = Dispatchers.Unconfined, compute = Dispatchers.Unconfined)
        val session = WeatherSession(repo, scope, memory, { listOf("en-US") }, { null })
        val host = WeatherTabHost(forecastTexts(rule.activity), PhotoLoader(rule.activity), {}, {}, {}, {})
        val keyed = entries.mapKeys { WeatherRepository.key(it.key) }
        rule.setContent {
            val state by memory.state.collectAsState()
            val link by memory.link.collectAsState()
            AppContent(state, keyed, emptySet(), false, session, host, "test", onExit = {}, startTab = Tab.HOURLY,
                handoffs = MenuHandoffs(openSystem = opened), deviceRegion = country, regionalWeather = repo, link = link)
        }
        return memory
    }

    private fun city(name: String, country: String, lat: Double, lon: Double) =
        Place(false, false, name, name, country, Location(lat, lon))

    private fun now() = System.currentTimeMillis()
    private fun stamp(time: Long) = formatter.format(Instant.ofEpochMilli(time))

    private fun entry(time: Long, hourly: String = """{"at":$time,"uvIndex":1}"""): WeatherEntry {
        val date = stamp(time).take(10).replace("-", "")
        val data = Json.parseToJsonElement("""{"dayChart":[{"values":[{"date":"$date","tmn":3,"tmx":22}]}],"hourlyDetails":[$hourly]}""").jsonObject
        return WeatherEntry(data, time, timeZoneId = "UTC", liveWeather = data)
    }

    private fun airForecast(time: Long) = """{
        "source":"openweather","attribution":"Fixture OpenWeather attribution","retrievedAt":"${stamp(time)}",
        "rows":[{"at":"${stamp(time + 3_600_000)}","indexes":{"us":140},"pollutants":{"pm25":31}}]
    }""".trimIndent()

    private fun warning(time: Long, freshUntil: Long) = """{
        "location":{"lat":40.4,"lon":-3.7},"checkedAt":"${stamp(time)}",
        "sources":[{"issuer":"aemet","state":"current","asOf":"${stamp(time)}","freshUntil":"${stamp(freshUntil)}"}],
        "warnings":[{"issuer":"aemet","id":"madrid-fixture","event":"Madrid delayed warning","level":"rojo",
          "effectiveAt":"${stamp(time - 500)}","expiresAt":"${stamp(time + 900_000)}",
          "instruction":"Fixture warning instruction","sourceUrl":"https://www.aemet.es/es/eltiempo/prediccion/avisos"}]
    }""".trimIndent()
}
