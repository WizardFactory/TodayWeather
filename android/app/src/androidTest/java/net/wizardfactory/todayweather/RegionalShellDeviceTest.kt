package net.wizardfactory.todayweather

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertWidthIsAtLeast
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
import net.wizardfactory.todayweather.core.domain.HourlyPill
import net.wizardfactory.todayweather.core.domain.shell.Tab
import net.wizardfactory.todayweather.core.domain.shell.Theme
import net.wizardfactory.todayweather.core.storage.UnitSettings
import net.wizardfactory.todayweather.ui.forecast.ForecastColors
import net.wizardfactory.todayweather.ui.forecast.RegionalForecast
import net.wizardfactory.todayweather.ui.forecast.RegionalHighlights
import net.wizardfactory.todayweather.ui.forecast.RegionalMetricTabs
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
        var selected by mutableStateOf(HourlyPill.WEATHER)
        var showWarning by mutableStateOf(false)
        rule.setContent {
            val forecast = RegionalForecast.of(WeatherEntry(weather, now), "FR", UnitSettings.defaults("FR"),
                clock, true, warnings, null, null)
            val colors = ForecastColors.of(Theme.LIGHT, daily = false)
            Column {
                RegionalHighlights(forecast, colors, onWarning = { showWarning = true }, onAir = {}, onMetric = { selected = it })
                RegionalMetricTabs(forecast.policy.pills, selected, colors) { selected = it }
            }
            if (showWarning && forecast.hasWarning) RegionalWarningDetails(forecast, onClose = { showWarning = false }, onExternal = {})
        }
        val feels = rule.onNodeWithTag("regional-metric-feels")
        feels.assertWidthIsAtLeast(48.dp).assertHeightIsAtLeast(48.dp).performClick().assertIsSelected()
        val alert = rule.onNodeWithTag("regional-warning")
        alert.assertHeightIsAtLeast(48.dp).performClick()
        rule.onNodeWithText("Keep clear of the waterfront.", substring = true).assertExists()
        rule.runOnIdle { clock = expires }
        rule.onNodeWithTag("regional-warning-details").assertDoesNotExist()
        alert.assertDoesNotExist()
    }
}
