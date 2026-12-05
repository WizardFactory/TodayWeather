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
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsSelected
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
                    net.wizardfactory.todayweather.core.domain.RegionalPolicy.nullschoolUrl(35.68, 139.76)))))
                record("SC-4", "Android ACTION_VIEW captured for JMA and centered Tokyo Wind Map. External browser result intercepted.",
                    "sc4-tokyo-wind-link")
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
            compose.onNodeWithTag("regional-highlight-pollen").assertHeightIsAtLeast(48.dp).performClick()
            compose.onNodeWithText("85 grains/m³", substring = true).assertExists()
            compose.onNodeWithText("Copernicus Atmosphere Monitoring Service", substring = true).assertExists()
            record("SC-5", "Berlin CAMS BIRCH 85 grains/m³ and CAMS attribution", "sc5-berlin-pollen")
            compose.runOnIdle { model.value = tokyo; pill.value = HourlyPill.FEELS }
            compose.onNodeWithText("WBGT", substring = true).assertExists()
            compose.onNodeWithText("UV 8", substring = true).assertExists()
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
            compose.onNodeWithTag("regional-highlight-aqi").assertHeightIsAtLeast(48.dp).performClick()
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
            compose.onNodeWithTag("regional-highlight-uv").assertExists()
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
