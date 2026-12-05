package net.wizardfactory.todayweather

import android.app.LocaleManager
import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.LocaleList
import android.os.ParcelFileDescriptor
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.espresso.intent.Intents
import androidx.test.espresso.intent.matcher.IntentMatchers.hasAction
import androidx.test.espresso.intent.matcher.IntentMatchers.hasData
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.CoordinateAirForecast
import net.wizardfactory.todayweather.core.data.CoordinatePollenForecast
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.data.WeatherRepository
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.Location
import net.wizardfactory.todayweather.core.storage.Place
import net.wizardfactory.todayweather.core.storage.Settings
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.ForecastColors
import net.wizardfactory.todayweather.ui.forecast.RegionalAirDetails
import net.wizardfactory.todayweather.ui.forecast.RegionalDailyRanges
import net.wizardfactory.todayweather.ui.forecast.RegionalForecast
import net.wizardfactory.todayweather.ui.forecast.RegionalHighlights
import net.wizardfactory.todayweather.ui.forecast.RegionalHourlyMetrics
import net.wizardfactory.todayweather.ui.forecast.RegionalMetricTabs
import net.wizardfactory.todayweather.ui.forecast.RegionalWarningDetails
import net.wizardfactory.todayweather.ui.forecast.forecastTexts
import net.wizardfactory.todayweather.ui.settings.SettingsTags
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.ShellTags
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.hamcrest.Matchers.allOf

class RegionalScenarioEvidenceDeviceTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = ApplicationProvider.getApplicationContext<TestTodayWeatherApp>()
    private val colors = ForecastColors.of(Theme.LIGHT, daily = false)
    private val now = Instant.parse("2026-04-14T08:00:00Z").toEpochMilli()
    private val hour = 3_600_000L

    @Test
    fun koreanTokyoRetainsAirAndOpensTheJmaAndCoordinateWindIntents() {
        val localeManager = app.getSystemService(LocaleManager::class.java)
        val before = localeManager.applicationLocales
        val tokyo = Place(false, false, "Tokyo", "Tokyo", "JP", Location(35.68, 139.76))
        Intents.init()
        Intents.intending(hasAction(Intent.ACTION_VIEW)).respondWith(Instrumentation.ActivityResult(Activity.RESULT_OK, null))
        try {
            localeManager.applicationLocales = LocaleList.forLanguageTags("ko-KR")
            compose.waitUntil(10_000) { app.resources.configuration.locales[0].toLanguageTag() == "ko-KR" }
            runBlocking {
                app.appState.dataStore.updateData {
                    it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), tokyo), placeIndex = 1,
                        settings = Settings(refreshInterval = "0"), explicitUnitKeys = emptySet()).afterStart()
                }
            }
            ActivityScenario.launch(MainActivity::class.java).use { activity ->
                compose.waitUntil(20_000) {
                    app.weather.weather.value[WeatherRepository.key(tokyo)]?.responseCountry == "JP"
                }
                assertEquals("KR", AppLocale.deviceRegion())
                compose.onNodeWithTag(ShellTags.tab(Tab.AIR)).performClick().assertIsSelected()
                listOf(Tab.LOCATIONS, Tab.HOURLY, Tab.DAILY, Tab.AIR).forEach { tab ->
                    measure("bottom four-tab", ShellTags.tab(tab), selected = tab == Tab.AIR)
                }
                record("SC-1", "ko-KR, fixture Tokyo country JP, four-tab Air selected", "sc1-ko-kr-tokyo-air")
                compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).performClick().assertIsSelected()
                compose.onNodeWithTag("regional-warning-footer").performScrollTo()
                record("SC-4", "Tokyo JMA footer on KR shell", "sc4-tokyo-jma-footer")
                compose.onNodeWithTag("regional-warning-footer").performClick()
                Intents.intended(allOf(hasAction(Intent.ACTION_VIEW), hasData(Uri.parse("https://www.jma.go.jp/bosai/warning/"))))
                compose.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
                compose.onNodeWithTag(ShellTags.row(MenuRow.NATIONAL_AIR)).assertExists()
                compose.onNodeWithTag(ShellTags.row(MenuRow.NULLSCHOOL_WIND)).performScrollTo()
                record("SC-1", "Korean nationwide menus with a Tokyo-centered Wind Map", "sc1-ko-kr-tokyo-menu")
                compose.onNodeWithTag(ShellTags.row(MenuRow.NULLSCHOOL_WIND)).performClick()
                Intents.intended(allOf(hasAction(Intent.ACTION_VIEW), hasData(Uri.parse(
                    "https://earth.nullschool.net/#current/wind/surface/level/orthographic=139.76,35.68,3000"))))
                record("SC-4", "Android ACTION_VIEW captured for JMA and centered Tokyo Wind Map. External browser result intercepted.",
                    "sc4-tokyo-wind-link")
            }
            val london = Place(false, false, "London", "London", "GB", Location(51.51, -0.13))
            runBlocking {
                app.appState.dataStore.updateData { it.copy(places = listOf(it.places.first(), london), placeIndex = 1) }
            }
            ActivityScenario.launch(MainActivity::class.java).use {
                compose.waitUntil(20_000) {
                    app.weather.weather.value[WeatherRepository.key(london)]?.responseCountry == "GB"
                }
                compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).performClick().assertIsSelected()
                compose.onNodeWithTag("regional-warning-footer").performScrollTo().performClick()
                Intents.intended(allOf(hasAction(Intent.ACTION_VIEW), hasData(Uri.parse(
                    "https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings"))))
                compose.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
                compose.onNodeWithTag(ShellTags.row(MenuRow.NULLSCHOOL_WIND)).performScrollTo().performClick()
                Intents.intended(allOf(hasAction(Intent.ACTION_VIEW), hasData(Uri.parse(
                    "https://earth.nullschool.net/#current/wind/surface/level/orthographic=-0.13,51.51,3000"))))
                record("SC-4", "Android ACTION_VIEW captured for Met Office and London Wind Map at negative longitude", "sc4-london-wind-link")
            }
        } finally {
            localeManager.applicationLocales = before
            Intents.release()
        }
    }

    @Test
    fun savedAirStartupPersistsThroughTheActualNonKoreanChooser() {
        val localeManager = app.getSystemService(LocaleManager::class.java)
        val before = localeManager.applicationLocales
        val seoul = Place(false, false, "Seoul", "Seoul", "KR", Location(37.56, 126.98))
        runBlocking {
            app.appState.dataStore.updateData {
                it.copy(places = listOf(Place.currentPositionPlaceholder().copy(disable = true), seoul),
                    placeIndex = 1, settings = Settings(startupPage = "3", refreshInterval = "0"),
                    explicitUnitKeys = emptySet()).afterStart()
            }
        }
        try {
            for ((tag, region) in listOf("en-US" to "US", "ja" to null, "de-AT" to "AT")) {
                localeManager.applicationLocales = LocaleList.forLanguageTags(tag)
                compose.waitUntil(10_000) { app.resources.configuration.locales[0].toLanguageTag() == tag }
                ActivityScenario.launch(MainActivity::class.java).use {
                    compose.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
                    compose.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
                    if (tag == "en-US") listOf(Tab.LOCATIONS, Tab.HOURLY, Tab.DAILY).forEach { tab ->
                        measure("bottom three-tab", ShellTags.tab(tab), selected = tab == Tab.HOURLY)
                    }
                    assertEquals(region, AppLocale.deviceRegion())
                    compose.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
                    compose.onNodeWithTag(ShellTags.row(MenuRow.STARTUP_PAGE)).performClick()
                    compose.onNodeWithTag(SettingsTags.PAGE).assertExists()
                    compose.onNodeWithTag(SettingsTags.row(0)).assertExists()
                    compose.onNodeWithTag(SettingsTags.row(1)).assertExists()
                    compose.onNodeWithTag(SettingsTags.row(2)).assertExists()
                    compose.onNodeWithTag(SettingsTags.row(3)).assertDoesNotExist()
                    assertEquals("3", app.appState.savedState?.settings?.startupPage)
                    record("SC-2", "$tag region=$region first Activity selects Hourly; only three chooser rows; stored startupPage=3", "sc2-$tag-chooser")
                }
            }
        } finally {
            localeManager.applicationLocales = before
        }
    }

    @Test
    fun berlinPollenAndTokyoHeatAndWindRenderWithUnits() {
        val expires = now + 23 * hour
        val pollen = CoordinatePollenForecast(
            "Copernicus Atmosphere Monitoring Service (CAMS) via Open-Meteo (CC BY 4.0)", "DE",
            Json.parseToJsonElement("""[{"dateLocal":"2026-04-14","hours":24,"plants":[{"code":"BIRCH","concentration":85}],"types":[]}]""").jsonArray,
            expires, "cams_europe", "Europe/Berlin", "grains/m3", "daily-max", "2026-04-14T00:00:00.000Z",
        )
        val berlin = RegionalForecast.of(
            WeatherEntry(json("{}"), now, timeZoneId = "Europe/Berlin", coordinatePollenForecastAvailable = true),
            "DE", UnitSettings.defaults("DE"), now, true, null, null, pollen,
        )
        val entry = WeatherEntry(json("""{"hourlyDetails":[{"at":$now,"wbgtC":28,"uvIndex":8,"windMps":9,"windGustMps":12}]}"""), now, timeZoneId = "Asia/Tokyo")
        val tokyo = RegionalForecast.of(entry, "JP", UnitSettings.defaults("JP"), now, true, null, null, null)
        val model = mutableStateOf(berlin)
        val pill = mutableStateOf(HourlyPill.WEATHER)
        display {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                RegionalHighlights(model.value, colors, {}, {}, { pill.value = it })
                RegionalHourlyMetrics(model.value, pill.value, colors, forecastTexts(app), {}, {})
            }
        }.use {
            measure("tier 1", "regional-highlight-pollen")
            compose.onNodeWithTag("regional-highlight-pollen").performClick()
            compose.onNodeWithText("85 grains/m³", substring = true).assertExists()
            compose.onNodeWithText("Copernicus Atmosphere Monitoring Service", substring = true).assertExists()
            record("SC-5", "Berlin CAMS BIRCH 85 grains/m³ and CAMS attribution", "sc5-berlin-pollen")
            compose.runOnIdle { model.value = tokyo; pill.value = HourlyPill.FEELS }
            measure("tier 1", "regional-highlight-wbgt_heat")
            compose.onNodeWithText("WBGT · 24h peak 28 °C · Severe warning").assertExists()
            compose.onNodeWithText("UV 8 · WBGT 28 °C").assertExists()
            record("SC-5", "Tokyo WBGT 28°C and UV 8 in metric rows", "sc5-tokyo-heat")
            compose.runOnIdle { pill.value = HourlyPill.WIND }
            compose.onNodeWithText("12 m/s", substring = true).assertExists()
            record("SC-5", "Tokyo gust 12 m/s in Wind metric rows", "sc5-tokyo-wind")
        }
    }

    @Test
    fun mexicoCityChipSeparatesAqiAndForecastAndHandlesMissingFeeds() {
        val modelAir = CoordinateAirForecast("openweather", "OpenWeather fixture attribution", now + hour, "America/Mexico_City",
            Json.parseToJsonElement("""[{"at":${now + 30 * 60_000},"indexes":{"us":140},"pollutants":{"pm25":31}}]""").jsonArray)
        val observed = WeatherEntry(json("""{"currentWeather":{"arpltn":{"source":"airnow","aqiValue":135}},"airInfoList":[{"last":{"stationName":"Mexico City","source":"airnow","aqiValue":135,"attribution":"Station fixture attribution"}}]}"""),
            now, timeZoneId = "America/Mexico_City")
        fun forecast(entry: WeatherEntry?, air: CoordinateAirForecast?) =
            RegionalForecast.of(entry, "MX", UnitSettings.defaults("MX"), now, true, null, air, null)
        val model = mutableStateOf(forecast(observed, modelAir))
        val dialog = mutableStateOf(false)
        display {
            RegionalHighlights(model.value, colors, {}, { dialog.value = true }, {})
            if (dialog.value) RegionalAirDetails(model.value, "aqi") { dialog.value = false }
        }.use {
            measure("tier 1", "regional-highlight-aqi")
            compose.onNodeWithTag("regional-highlight-aqi").performClick()
            compose.onNodeWithText("AQI 135", substring = true).assertExists()
            compose.onNodeWithText("Station fixture attribution", substring = true).assertExists()
            compose.onNodeWithText("OpenWeather fixture attribution").assertExists()
            record("SC-6", "AQI 135 chip opens observed station and attributed coordinate forecast in one sheet", "sc6-mexico-air")
            compose.onNodeWithText(app.getString(R.string.LOC_CLOSE)).performClick()
            compose.onNodeWithTag("regional-air-details").assertDoesNotExist()
            compose.runOnIdle { model.value = forecast(null, modelAir); dialog.value = true }
            compose.onNodeWithText("OpenWeather fixture attribution").assertExists()
            compose.onNodeWithText("Station fixture attribution", substring = true).assertDoesNotExist()
            record("SC-6", "forecast-only sheet retains forecast attribution", "sc6-mexico-forecast-only")
            compose.runOnIdle { model.value = forecast(null, null); dialog.value = false }
            compose.onNodeWithTag("regional-highlight-aqi").assertDoesNotExist()
            record("SC-6", "both sources absent removes AQI chip", "sc6-mexico-unavailable")
        }
    }

    @Test
    fun sydneyDaylightAndSantiagoNightAndDailyRangeRender() {
        val sydneyTime = Instant.parse("2026-04-14T00:00:00Z").toEpochMilli()
        val sydney = json("""{"dayChart":[{"values":[{"date":"20260414","sunrise":"06:00","sunset":"18:00"}]}],"hourlyDetails":[{"at":$sydneyTime,"uvIndex":4},{"at":${sydneyTime + hour},"uvIndex":7},{"at":${sydneyTime + 2 * hour},"uvIndex":1}]}""")
        val santiago = json("""{"dayChart":[{"values":[{"date":"20260414","tmn":3,"tmx":22,"pop":65,"precip":12}]}],"hourlyDetails":[{"at":$now,"uvIndex":1}]}""")
        val day = RegionalForecast.of(WeatherEntry(sydney, sydneyTime, timeZoneId = "Australia/Sydney"),
            "AU", UnitSettings.defaults("AU"), sydneyTime, true, null, null, null)
        val night = RegionalForecast.of(WeatherEntry(santiago, now, timeZoneId = "America/Santiago"),
            "CL", UnitSettings.defaults("CL"), now, true, null, null, null)
        val model = mutableStateOf(day)
        display {
            Column {
                RegionalHighlights(model.value, colors, {}, {}, {})
                RegionalDailyRanges(model.value, colors)
            }
        }.use {
            measure("tier 1", "regional-highlight-uv")
            compose.onNodeWithText("UV ≥ 3", substring = true).assertExists()
            record("SC-7", "Sydney single daytime UV protection window", "sc7-sydney-uv")
            compose.runOnIdle { model.value = night }
            compose.onNodeWithTag("regional-highlight-uv").assertDoesNotExist()
            compose.onNodeWithTag("regional-range-2026-04-14").assertExists()
            compose.onNodeWithText("Low 3", substring = true).assertExists()
            compose.onNodeWithText("High 22", substring = true).assertExists()
            compose.onNodeWithText("65% · 12 mm", substring = true).assertExists()
            record("SC-7", "Santiago nighttime omits UV; Daily range 3–22°C with 65% and 12 mm", "sc7-santiago-daily")
        }
    }

    @Test
    fun warningAndMetricTabsExposeMeasuredTouchableSemantics() {
        val end = now + hour
        val source = CoordinateWarnings.Source("aemet", CoordinateWarnings.State.Current, now, end, json("{}"))
        val warning = CoordinateWarnings.Warning("aemet", "wind", "Strong wind", now, end, null, json("""{"level":"rojo"}"""))
        val warnings = CoordinateWarnings(40.42, -3.70, now, listOf(source), listOf(warning))
        val open = mutableStateOf(false)
        val selected = mutableStateOf(HourlyPill.WEATHER)
        val pills = listOf(HourlyPill.WEATHER, HourlyPill.WIND, HourlyPill.FEELS, HourlyPill.AIR_POLLEN)
        val forecast = RegionalForecast.of(null, "ES", UnitSettings.defaults("ES"), now, true, warnings, null, null)
        display {
            Column {
                RegionalHighlights(forecast, colors, { open.value = true }, {}, { selected.value = it })
                RegionalMetricTabs(pills, selected.value, colors) { selected.value = it }
            }
            if (open.value) RegionalWarningDetails(forecast, { open.value = false }, {})
        }.use {
            measure("warning", "regional-warning")
            compose.onNodeWithTag("regional-warning").performClick()
            compose.onNodeWithTag("regional-warning-details").assertExists()
            compose.onNodeWithText(app.getString(R.string.LOC_CLOSE)).performClick()
            for (pill in pills) {
                val tag = "regional-metric-${pill.id}"
                val button = compose.onNodeWithTag(tag).performScrollTo()
                button.performClick().assertIsSelected()
                measure("tier 2", tag, selected = true)
            }
            record("SC-8", "warning opens and closes; four Tier 2 selectors expose selected semantics", "sc8-warning-metric-tabs")
        }
    }

    private fun measure(kind: String, tag: String, selected: Boolean? = null) {
        val node = compose.onNodeWithTag(tag).assertHasClickAction().assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        if (selected == true) node.assertIsSelected()
        if (selected == false) node.assertIsNotSelected()
        val full = node.getUnclippedBoundsInRoot()
        val visible = node.fetchSemanticsNode().boundsInRoot
        val density = app.resources.displayMetrics.density
        check(visible.width >= 48 * density && visible.height >= 48 * density) {
            "$tag is clipped below 48 dp: full=$full visible=$visible density=$density"
        }
        instrumentation.sendStatus(2, Bundle().apply {
            putString("SC-8-bounds", "$kind $tag ${full.right - full.left} × ${full.bottom - full.top}; visiblePx=$visible selected=$selected")
        })
    }

    private fun display(content: @Composable () -> Unit): ActivityScenario<ComponentActivity> {
        app.getSystemService(LocaleManager::class.java).applicationLocales = LocaleList.forLanguageTags("en-US")
        compose.waitUntil(10_000) { app.resources.configuration.locales[0].toLanguageTag() == "en-US" }
        return ActivityScenario.launch(ComponentActivity::class.java).also { scenario ->
            scenario.onActivity { it.setContent(content = content) }
        }
    }

    private fun json(body: String) = Json.parseToJsonElement(body).jsonObject

    private fun record(case: String, result: String, screenshot: String) {
        compose.waitForIdle()
        ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(
            "screencap -p /data/local/tmp/tw-3313-layout/$screenshot.png",
        )).use { it.readBytes() }
        instrumentation.sendStatus(2, Bundle().apply { putString(case, result) })
    }
}
