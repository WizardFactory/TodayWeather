package net.wizardfactory.todayweather

import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import net.wizardfactory.todayweather.core.data.CoordinateWarnings
import net.wizardfactory.todayweather.core.data.WeatherEntry
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.ForecastReadingDetails
import net.wizardfactory.todayweather.ui.forecast.ForecastReadingRoutes
import net.wizardfactory.todayweather.ui.forecast.ForecastColors
import net.wizardfactory.todayweather.ui.forecast.RegionalAirDetails
import net.wizardfactory.todayweather.ui.forecast.RegionalForecast
import net.wizardfactory.todayweather.ui.forecast.RegionalHighlights
import net.wizardfactory.todayweather.ui.forecast.RegionalWarningDetails
import net.wizardfactory.todayweather.ui.shell.MenuRow
import net.wizardfactory.todayweather.ui.shell.ShellBanner
import net.wizardfactory.todayweather.ui.shell.ShellState
import net.wizardfactory.todayweather.ui.shell.ShellTags
import net.wizardfactory.todayweather.ui.shell.TodayWeatherShell
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RegionalShellDeviceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun sc1_sc2_sc4_sc8_tabsAndMenuFollowDeviceRegionWhileTheBannerStaysAnchored() {
        var region by mutableStateOf<String?>("KR")
        val banner = ShellBanner(wanted = true, shown = true, heightDp = { 50 }, place = { _, _, _ -> }) {
            Box(Modifier.fillMaxSize())
        }
        rule.setContent {
            TodayWeatherShell(ShellState(Theme.LIGHT, region, Tab.AIR, "test", viewedCountry = "JP"),
                onRefresh = {}, onMenuRow = {}, onExit = {}, banner = banner)
        }
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertIsSelected()
        rule.waitUntil(5_000) {
            runCatching { rule.onNodeWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNode(); true }.getOrDefault(false)
        }
        val bannerBefore = rule.onNodeWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNode().boundsInRoot
        rule.runOnIdle { region = null }
        rule.onNodeWithTag(ShellTags.tab(Tab.AIR)).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.tab(Tab.HOURLY)).assertIsSelected()
        for (tab in listOf(Tab.LOCATIONS, Tab.HOURLY, Tab.DAILY)) {
            rule.onNodeWithTag(ShellTags.tab(tab)).assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp)
        }
        assertEquals(bannerBefore, rule.onNodeWithTag(ShellTags.BANNER_STRIP).fetchSemanticsNode().boundsInRoot)
        rule.onNodeWithTag(ShellTags.MENU_BUTTON).performClick()
        rule.onNodeWithTag(ShellTags.row(MenuRow.NATIONAL_AIR)).assertDoesNotExist()
        rule.onNodeWithTag(ShellTags.row(MenuRow.OFFICIAL_WARNINGS)).assertExists()
        rule.onNodeWithTag(ShellTags.row(MenuRow.NULLSCHOOL_WIND)).assertExists()
    }

    @Test
    fun sc3_sc5_sc8_warningAndMetricControlsRenderAndRespondOnDevice() {
        val now = 1_798_790_400_000L
        val expires = now + 60_000
        val weather = Json.parseToJsonElement("""{"hourlyDetails":[{"at":$now,"wbgtC":28,"uvIndex":7}]}""").jsonObject
        val source = CoordinateWarnings.Source("meteo-france", CoordinateWarnings.State.Current, now, expires, Json.parseToJsonElement("{}").jsonObject)
        val warning = CoordinateWarnings.Warning("meteo-france", "wind", "Offshore wind", now, expires, null,
            Json.parseToJsonElement("""{"description":"Keep clear of the waterfront."}""").jsonObject)
        val warnings = CoordinateWarnings(48.86, 2.35, now, listOf(source), listOf(warning))
        var clock by mutableStateOf(now)
        var selected by mutableStateOf<Long?>(null)
        var showReading by mutableStateOf(false)
        var showWarning by mutableStateOf(false)
        rule.setContent {
            val forecast = RegionalForecast.of(WeatherEntry(weather, now), "FR", UnitSettings.defaults("FR"),
                clock, true, warnings, null, null)
            val colors = ForecastColors.of(Theme.LIGHT, daily = false)
            Column {
                RegionalHighlights(forecast, colors, onWarning = { showWarning = true }, onAir = {}, onMetric = {})
                ForecastReadingRoutes(forecast, colors, daily = false, selected = selected, requestedDate = null,
                    focusModifier = { Modifier }, select = { time, _ -> selected = time; showReading = true })
            }
            if (showReading) selected?.let { ForecastReadingDetails(forecast, it, false, { selected = it }, { showReading = false }) }
            if (showWarning && forecast.hasWarning) RegionalWarningDetails(forecast, onClose = { showWarning = false }, onExternal = {})
        }
        val picker = rule.onNodeWithTag("forecast-hour-list")
        picker.assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp).performClick()
        val hour = rule.onNodeWithTag("forecast-choice-$now")
        hour.assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp).performClick()
        rule.onNodeWithTag("forecast-reading-details").assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).performClick()
        hour.assertIsSelected()
        val alert = rule.onNodeWithTag("regional-warning")
        alert.assertHeightIsAtLeast(48.dp).performClick()
        rule.onNodeWithText("Keep clear of the waterfront.", substring = true).assertExists()
        rule.runOnIdle { clock = expires }
        rule.onNodeWithTag("regional-warning-details").assertDoesNotExist()
        alert.assertDoesNotExist()
    }

    @Test
    fun aemetProviderLevelsPaintBothWarningSurfacesAndExposeTheSeverityAsText() {
        val now = 1_798_790_400_000L
        val expires = now + 60_000
        val source = CoordinateWarnings.Source("AEMET", CoordinateWarnings.State.Current, now, expires, json("{}"))
        var level by mutableStateOf("rojo")
        var showing by mutableStateOf(false)
        rule.setContent {
            val warning = CoordinateWarnings.Warning("AEMET", "one", "Wind", now, expires, null,
                json("""{"level":"$level","area":{"name":"Madrid"}}"""))
            val warnings = CoordinateWarnings(40.4, -3.7, now, listOf(source), listOf(warning))
            val forecast = RegionalForecast.of(null, "ES", UnitSettings.defaults("ES"), now, true, warnings, null, null)
            RegionalHighlights(forecast, ForecastColors.of(Theme.LIGHT, daily = false),
                onWarning = { showing = true }, onAir = {}, onMetric = {})
            if (showing) RegionalWarningDetails(forecast, onClose = { showing = false }, onExternal = {})
        }
        for ((severity, surface) in listOf("rojo" to 0xFFFCE5E5.toInt(), "naranja" to 0xFFFFE6CC.toInt())) {
            rule.runOnIdle { level = severity }
            val banner = rule.onNodeWithText("Wind · $severity", substring = true)
            banner.assertHasClickAction().assertHeightIsAtLeast(48.dp)
            assertWarningBackground(rule.onNodeWithTag("regional-warning"), surface)
            banner.performClick()
            rule.onNodeWithText(severity).assertExists()
            assertWarningBackground(rule.onNodeWithTag("regional-warning-event"), surface)
            rule.onNodeWithText("Madrid").assertExists()
            rule.onNodeWithText(rule.activity.getString(R.string.LOC_CLOSE)).performClick()
        }
    }

    @Test
    fun stationOnlyAirSheetShowsObservedAndModelValuesAtTheSameHour() {
        val now = 1_798_790_400_000L
        val hour = now - 60_000
        val weather = json("""
            {"airInfoList":[{"last":{"stationName":"Tokyo","observedAt":$hour},"pollutants":{
                "aqi":{"hourly":[{"date":$hour,"val":47},{"date":$hour,"val":89,"pubDate":${hour - 60_000}}]},
                "o3":{"hourly":[{"date":$hour,"val":0.041}]}
            }}]}
        """.trimIndent())
        val forecast = RegionalForecast.of(WeatherEntry(weather, now), "JP", UnitSettings.defaults("JP"), now, true, null, null, null)
        rule.setContent { if (forecast.hasAir) RegionalAirDetails(forecast, "aqi", onClose = {}) }
        rule.onNodeWithText(rule.activity.getString(R.string.regional_air_observed)).assertExists()
        rule.onNodeWithText("AQI 47", substring = true).assertExists()
        rule.onNodeWithText("O₃ 0.041 ppm", substring = true).assertExists()
        rule.onNodeWithText(rule.activity.getString(R.string.regional_air_model_forecast)).assertExists()
        rule.onNodeWithText("AQI 89", substring = true).assertExists()
    }

    private fun assertWarningBackground(node: SemanticsNodeInteraction, color: Int) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val pixels = node.captureToImage().asAndroidBitmap()
        assertEquals(color, pixels.getPixel(pixels.width / 2, pixels.height - 4))
    }

    private fun json(body: String) = Json.parseToJsonElement(body).jsonObject
}
